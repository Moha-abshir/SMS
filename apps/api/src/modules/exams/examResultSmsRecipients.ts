import { and, classes, eq, examResultSmsItems, examinations, examScores, guardians, inArray, isNull, markSubmissions, subjects } from '@school/shared';
import { db } from '../../config/db.js';
import { formatKenyanSmsNumber } from '../../services/hostpinnacle.service.js';
import { formatExamResultSms } from './examResultSmsFormat.js';
import { getExamRoster } from './examRoster.js';
import { isClassIncludedInExam } from './examScope.js';
import { getJuniorPointScale, getPrimaryRubric, isJuniorGrade } from './schoolwide-overview.service.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function prepareExamSmsRecipients(tx: Transaction, examId: string) {
  const [examRow] = await tx.select({ excludedClassIds: examinations.excludedClassIds })
    .from(examinations).where(eq(examinations.id, examId));
  const roster = await getExamRoster(examId, undefined, tx);
  if (!roster.length) return;
  const classIds = [...new Set(roster.map((learner) => learner.classId))];
  const guardianIds = [...new Set(roster.map((learner) => learner.primaryGuardianId))];
  const gradeRows = (await tx.select().from(classes).where(inArray(classes.id, classIds)).orderBy(classes.numericOrder, classes.name, classes.id))
    .filter((grade) => isClassIncludedInExam(grade, examRow?.excludedClassIds));
  if (!gradeRows.length) return;
  const guardianRows = await tx.select({ id: guardians.id, phone: guardians.phoneNumber }).from(guardians)
    .where(and(inArray(guardians.id, guardianIds), isNull(guardians.deletedAt)));
  const phoneByGuardian = new Map(guardianRows.map((guardian) => [guardian.id, formatKenyanSmsNumber(guardian.phone)]));
  const scores = await tx.select({
    studentId: examScores.studentId, subjectId: examScores.subjectId,
    name: subjects.name, code: subjects.code, marks: examScores.marksObtained, max: examScores.maxMarks,
  }).from(examScores).innerJoin(subjects, eq(examScores.subjectId, subjects.id))
    .where(and(eq(examScores.examId, examId), isNull(examScores.deletedAt)));
  const paperRows = await tx.select({
    classId: markSubmissions.classId, subjectId: markSubmissions.subjectId, name: subjects.name, code: subjects.code,
  }).from(markSubmissions).innerJoin(subjects, eq(markSubmissions.subjectId, subjects.id))
    .where(and(eq(markSubmissions.examId, examId), isNull(markSubmissions.deletedAt)));
  const scoresByLearner = new Map<string, Map<string, typeof scores[number]>>();
  for (const score of scores) {
    if (!scoresByLearner.has(score.studentId)) scoresByLearner.set(score.studentId, new Map());
    scoresByLearner.get(score.studentId)!.set(score.subjectId, score);
  }

  const recipients: (typeof examResultSmsItems.$inferInsert)[] = [];
  for (const grade of gradeRows) {
    const candidates = roster.filter((learner) => learner.classId === grade.id);
    const papers = new Map<string, { name: string; code: string; max: number }>();
    for (const learner of candidates) {
      for (const score of scoresByLearner.get(learner.id)?.values() ?? []) {
        papers.set(score.subjectId, { name: score.name, code: score.code, max: Math.max(score.max, papers.get(score.subjectId)?.max || 0) });
      }
    }
    for (const paper of paperRows) {
      if (paper.classId === grade.id && !papers.has(paper.subjectId)) papers.set(paper.subjectId, { ...paper, max: 100 });
    }
    const subjectsForGrade = [...papers.entries()].sort(([, a], [, b]) => a.name.localeCompare(b.name));
    const junior = isJuniorGrade(grade);
    const results = candidates.map((learner) => {
      const ownScores = scoresByLearner.get(learner.id);
      const recorded = [...(ownScores?.values() ?? [])];
      const total = +recorded.reduce((sum, score) => sum + Number(score.marks), 0).toFixed(2);
      const mean = recorded.length ? +(recorded.reduce((sum, score) => sum + Number(score.marks) / score.max * 100, 0) / recorded.length).toFixed(1) : null;
      const max = subjectsForGrade.reduce((sum, [id, paper]) => sum + (ownScores?.get(id)?.max ?? paper.max), 0);
      return { learner, ownScores, total, max, mean };
    });
    const ranked = results.filter((result) => result.mean !== null).sort((a, b) => b.mean! - a.mean!);
    const ranks = new Map(ranked.map((result, index) => [result.learner.id, index + 1]));
    for (const result of results) {
      const { learner } = result;
      const studentName = [learner.firstName, learner.middleName, learner.lastName].filter(Boolean).join(' ');
      const phone = phoneByGuardian.get(learner.primaryGuardianId);
      const rank = ranks.get(learner.id);
      const message = rank ? formatExamResultSms({
        name: studentName, className: grade.name, total: result.total, max: result.max, rank, rankedCount: ranked.length,
        subjects: subjectsForGrade.map(([id, paper]) => {
          const score = result.ownScores?.get(id);
          const percentage = score ? Number(score.marks) / score.max * 100 : 0;
          return { ...paper, marks: score ? Number(score.marks) : null, grade: junior ? `${getJuniorPointScale(percentage).points}p` : getPrimaryRubric(percentage) };
        }),
      }) : null;
      const issue = learner.deletedAt ? 'Learner record removed' : !rank ? 'No exam marks recorded'
        : !phone ? 'No valid primary guardian mobile' : !message ? 'Results exceed two SMS segments' : null;
      recipients.push({
        examId, studentId: learner.id, studentName, classId: grade.id, className: grade.name, gradeOrder: grade.numericOrder,
        sequence: recipients.length, guardianId: learner.primaryGuardianId, phone, message,
        state: issue ? 'SKIPPED' : 'PENDING', issue,
      });
    }
  }
  for (let offset = 0; offset < recipients.length; offset += 250) {
    await tx.insert(examResultSmsItems).values(recipients.slice(offset, offset + 250));
  }
}

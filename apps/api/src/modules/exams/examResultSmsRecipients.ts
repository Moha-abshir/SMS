import { and, classes, eq, examResultSmsItems, examinations, examScores, guardians, inArray, isNull, markSubmissions, subjects } from '@school/shared';
import { db } from '../../config/db.js';
import { formatKenyanSmsNumber } from '../../services/hostpinnacle.service.js';
import { formatExamResultSms } from './examResultSmsFormat.js';
import { getExamRoster } from './examRoster.js';
import { isClassIncludedInExam } from './examScope.js';
import { assignCompetitionRanks } from './examScoring.js';
import { getJuniorPointScale, getPrimaryRubric, isJuniorGrade } from './schoolwide-overview.service.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function buildExamSmsRecipients(tx: Transaction, examId: string) {
  const [examRow] = await tx
    .select({ title: examinations.title, excludedClassIds: examinations.excludedClassIds })
    .from(examinations)
    .where(eq(examinations.id, examId));
  const roster = await getExamRoster(examId, undefined, tx);
  if (!roster.length) return [] as (typeof examResultSmsItems.$inferInsert)[];
  const classIds = [...new Set(roster.map((learner) => learner.classId))];
  const guardianIds = [...new Set(roster.map((learner) => learner.primaryGuardianId))];
  const gradeRows = (await tx.select().from(classes).where(inArray(classes.id, classIds)).orderBy(classes.numericOrder, classes.name, classes.id))
    .filter((grade) => isClassIncludedInExam(grade, examRow?.excludedClassIds));
  if (!gradeRows.length) return [] as (typeof examResultSmsItems.$inferInsert)[];
  const guardianRows = await tx.select({ id: guardians.id, phone: guardians.phoneNumber }).from(guardians)
    .where(and(inArray(guardians.id, guardianIds), isNull(guardians.deletedAt)));
  const phoneByGuardian = new Map(guardianRows.map((guardian) => [guardian.id, formatKenyanSmsNumber(guardian.phone)]));
  const scores = await tx.select({
    studentId: examScores.studentId, subjectId: examScores.subjectId,
    name: subjects.name, code: subjects.code, marks: examScores.marksObtained, max: examScores.maxMarks,
    isAbsent: examScores.isAbsent,
  }).from(examScores).innerJoin(subjects, eq(examScores.subjectId, subjects.id))
    .where(and(eq(examScores.examId, examId), isNull(examScores.deletedAt), isNull(subjects.deletedAt)));
  const paperRows = await tx.select({
    classId: markSubmissions.classId, subjectId: markSubmissions.subjectId, name: subjects.name, code: subjects.code,
  }).from(markSubmissions).innerJoin(subjects, eq(markSubmissions.subjectId, subjects.id))
    .where(and(eq(markSubmissions.examId, examId), isNull(markSubmissions.deletedAt), isNull(subjects.deletedAt)));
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
      const allEntries = [...(ownScores?.values() ?? [])];
      const recorded = allEntries.filter((score) => !score.isAbsent && score.marks !== null);
      const hasAbsent = allEntries.some((score) => score.isAbsent);
      const total = +recorded.reduce((sum, score) => sum + Number(score.marks), 0).toFixed(2);
      const mean = recorded.length ? +(recorded.reduce((sum, score) => sum + Number(score.marks) / score.max * 100, 0) / recorded.length).toFixed(1) : null;
      const max = hasAbsent
        ? recorded.reduce((sum, score) => sum + score.max, 0)
        : subjectsForGrade.reduce((sum, [id, paper]) => sum + (ownScores?.get(id)?.max ?? paper.max), 0);
      return { learner, ownScores, total, max, mean, hasAbsent };
    });
    const rankLookup = assignCompetitionRanks(results, (result) => (result.mean !== null && !result.hasAbsent ? result.mean : null));
    const rankedCount = results.filter((result) => result.mean !== null && !result.hasAbsent).length;
    for (const result of results) {
      const { learner } = result;
      const studentName = [learner.firstName, learner.middleName, learner.lastName].filter(Boolean).join(' ');
      const phone = phoneByGuardian.get(learner.primaryGuardianId);
      const rank = rankLookup.get(result) ?? null;
      const message = result.mean !== null ? formatExamResultSms({
        examTitle: examRow?.title,
        name: studentName, className: grade.name, total: result.total, max: result.max, rank, rankedCount,
        subjects: subjectsForGrade.map(([id, paper]) => {
          const score = result.ownScores?.get(id);
          const isAbsent = Boolean(score?.isAbsent);
          const numericMarks = score && !isAbsent && score.marks !== null ? Number(score.marks) : null;
          const percentage = numericMarks !== null && score ? numericMarks / score.max * 100 : 0;
          const jScale = junior ? getJuniorPointScale(percentage) : null;
          return {
            ...paper,
            isAbsent,
            marks: numericMarks,
            grade: jScale ? `${jScale.points}p/${jScale.label}` : getPrimaryRubric(percentage),
          };
        }),
      }) : null;
      const issue = learner.deletedAt ? 'Learner record removed'
        : result.mean === null ? (result.hasAbsent ? 'Absent for all exam papers' : 'No exam marks recorded')
        : !phone ? 'No valid primary guardian mobile' : !message ? 'Results exceed two SMS segments' : null;
      recipients.push({
        examId, studentId: learner.id, studentName, classId: grade.id, className: grade.name, gradeOrder: grade.numericOrder,
        sequence: recipients.length, guardianId: learner.primaryGuardianId, phone, message,
        state: issue ? 'SKIPPED' : 'PENDING', issue,
      });
    }
  }
  return recipients;
}

export async function prepareExamSmsRecipients(tx: Transaction, examId: string) {
  const recipients = await buildExamSmsRecipients(tx, examId);
  for (let offset = 0; offset < recipients.length; offset += 250) {
    await tx.insert(examResultSmsItems).values(recipients.slice(offset, offset + 250));
  }
}

/**
 * Safely re-queues ONLY `SKIPPED` items after guardian phone/record updates.
 * Never touches `SUBMITTED`, `UNCONFIRMED`, `SENDING`, or `PENDING` rows.
 */
export async function refreshSkippedExamSmsItems(tx: Transaction, examId: string): Promise<number> {
  const skippedRows = await tx
    .select({ studentId: examResultSmsItems.studentId })
    .from(examResultSmsItems)
    .where(and(eq(examResultSmsItems.examId, examId), eq(examResultSmsItems.state, 'SKIPPED')));
  if (!skippedRows.length) return 0;

  const skippedIds = new Set(skippedRows.map((row) => row.studentId));
  const freshRecipients = await buildExamSmsRecipients(tx, examId);
  const freshByStudent = new Map(freshRecipients.map((r) => [r.studentId, r]));

  let retriedCount = 0;
  for (const studentId of skippedIds) {
    const fresh = freshByStudent.get(studentId);
    if (!fresh) continue;
    await tx
      .update(examResultSmsItems)
      .set({
        guardianId: fresh.guardianId,
        phone: fresh.phone ?? null,
        message: fresh.message ?? null,
        state: fresh.issue ? 'SKIPPED' : 'PENDING',
        issue: fresh.issue ?? null,
      })
      .where(
        and(
          eq(examResultSmsItems.examId, examId),
          eq(examResultSmsItems.studentId, studentId),
          eq(examResultSmsItems.state, 'SKIPPED'),
        ),
      );
    if (!fresh.issue) retriedCount += 1;
  }
  return retriedCount;
}

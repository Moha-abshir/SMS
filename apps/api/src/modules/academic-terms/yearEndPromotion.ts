import { createHash } from 'node:crypto';
import {
  academicTerms, and, asc, auditLogs, classes, eq, inArray, isNull, sql, students,
  systemSettings, users, yearEndPromotions,
} from '@school/shared';
import type { CompletionStatus, PromotionPreview } from '@school/shared/types';
import { db } from '../../config/db.js';
import { captureStartedExamRosters } from '../exams/examRoster.js';
import { CurrentFeesService } from '../finance/currentFees.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { TermTransitionError } from './termTransition.js';

const progression = ['playgroup', 'pp1', 'pp2', ...Array.from({ length: 12 }, (_, i) => `grade${i + 1}`)];
const classKey = (name: string) => name.toLowerCase().replace(/\s+/g, '');
const schoolDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' });

async function prepare(reader: Pick<typeof db, 'select' | 'execute'>) {
  const [settings] = await reader.select().from(systemSettings).where(isNull(systemSettings.deletedAt));
  if (!settings) throw new TermTransitionError('Configure the academic year in School Settings first.');
  const fromYear = settings.currentAcademicYear;
  const toYear = fromYear + 1;
  const [outgoing, incoming, cohorts, active, activeExam, preposted, pendingDeferrals, pendingIntakes] = await Promise.all([
    reader.select().from(academicTerms).where(and(eq(academicTerms.year, fromYear), eq(academicTerms.termNumber, 3), isNull(academicTerms.deletedAt))),
    reader.select().from(academicTerms).where(and(eq(academicTerms.year, toYear), eq(academicTerms.termNumber, 1), isNull(academicTerms.deletedAt))),
    reader.select({
      id: classes.id, name: classes.name, teacherId: classes.classTeacherId,
      teacherFirst: users.firstName, teacherLast: users.lastName,
    }).from(classes).leftJoin(users, eq(classes.classTeacherId, users.id))
      .where(isNull(classes.deletedAt)).orderBy(asc(classes.numericOrder), asc(classes.id)),
    reader.select({ id: students.id, classId: students.classId, admissionDate: students.admissionDate })
      .from(students).where(and(eq(students.status, 'ACTIVE'), isNull(students.deletedAt))).orderBy(asc(students.id)),
    reader.execute(sql`SELECT 1 FROM examinations e JOIN academic_terms t ON t.id=e.term_id
      WHERE e.deleted_at IS NULL AND t.deleted_at IS NULL
        AND ((t.year=${fromYear} AND e.status NOT IN ('LOCKED','DRAFT'))
          OR (t.year=${toYear} AND e.status<>'DRAFT')) LIMIT 1`),
    reader.execute(sql`SELECT 1 FROM student_bills b JOIN academic_terms t ON t.id=b.term_id
      WHERE b.deleted_at IS NULL AND t.year=${toYear} LIMIT 1`),
    reader.execute(sql`SELECT 1 FROM fee_deferrals d JOIN academic_terms t ON t.id=d.term_id
      WHERE d.status='PENDING' AND t.deleted_at IS NULL AND t.year=${fromYear} LIMIT 1`),
    reader.execute(sql`SELECT 1 FROM fee_payment_intakes i JOIN academic_terms t ON t.id=i.term_id
      WHERE i.status='PENDING' AND t.deleted_at IS NULL AND t.year=${fromYear} LIMIT 1`),
  ]);
  const end = outgoing[0];
  const next = incoming[0];
  const today = schoolDate.format(new Date());
  const blockers: string[] = [];
  if (!end?.isCurrent) blockers.push('Select Term 3 of the outgoing year as the current term.');
  if (end && today <= end.endDate) blockers.push('Promotion is available after the outgoing term ends.');
  if (!next || next.startDate > next.endDate || (end && next.startDate <= end.endDate)) {
    blockers.push('Configure valid Term 1 dates for the incoming year.');
  }
  if (activeExam.length) blockers.push('Conclude outgoing examinations and leave incoming exams as drafts before promotion.');
  if (preposted.length) blockers.push('The incoming year already has posted learner bills. Review these before promotion.');
  if (pendingDeferrals.length) blockers.push('Decide pending fee carry-forward requests for the outgoing year before promotion.');
  if (pendingIntakes.length) blockers.push('Review pending secretary fee payment submissions for the outgoing year before promotion.');
  const byName = new Map(cohorts.map(cohort => [classKey(cohort.name), cohort]));
  if (byName.size !== cohorts.length) blockers.push('Resolve duplicate grade names before promotion.');
  const eligible = active.filter(learner => end && learner.admissionDate <= end.endDate);
  const learnersByClass = new Map<string, string[]>();
  for (const learner of eligible) {
    const ids = learnersByClass.get(learner.classId) ?? [];
    ids.push(learner.id);
    learnersByClass.set(learner.classId, ids);
  }
  const assignedTeachers = cohorts.map(cohort => cohort.teacherId).filter(Boolean);
  if (new Set(assignedTeachers).size !== assignedTeachers.length) blockers.push('Review teachers assigned to more than one class.');

  const groups = cohorts.flatMap((cohort) => {
    const learnerIds = learnersByClass.get(cohort.id) ?? [];
    if (!learnerIds.length && !cohort.teacherId) return [];
    const key = classKey(cohort.name);
    const position = progression.indexOf(key);
    const destination = position < 0 ? undefined : byName.get(progression[position + 1]);
    const leavingSchool = !destination && (key === 'grade12' ||
      (key === 'grade9' && !['grade10', 'grade11', 'grade12'].some(grade => byName.has(grade))));
    if (!destination && !leavingSchool) blockers.push(`Set up the next grade for ${cohort.name}.`);
    return [{
      classId: cohort.id, className: cohort.name,
      destinationId: destination?.id ?? null, destinationName: destination?.name ?? null,
      teacherId: cohort.teacherId, teacherName: cohort.teacherId ? [cohort.teacherFirst, cohort.teacherLast].filter(Boolean).join(' ') : null,
      learners: learnerIds.length, learnerIds, leavingSchool,
    }];
  });
  if (groups.reduce((total, group) => total + group.learners, 0) !== eligible.length) {
    blockers.push('Some learners are assigned to a class that is unavailable. Correct their placements first.');
  }
  if (!eligible.length) blockers.push('There are no outgoing learners to promote.');
  const staffingGaps = cohorts.filter(cohort => !groups.some(group => group.destinationId === cohort.id && group.teacherId))
    .map(cohort => cohort.name);
  const classTeachers = cohorts.map(({ id, teacherId }) => ({ classId: id, teacherId }));
  const token = createHash('sha256').update(JSON.stringify({
    fromYear, toYear, end, next, groups, classTeachers, blockers, futureAdmissions: active.length - eligible.length,
  })).digest('hex');
  const preview: PromotionPreview = {
    fromYear, toYear, nextTermStarts: next?.startDate ?? null, token, blockers, staffingGaps,
    futureAdmissions: active.length - eligible.length,
    groups: groups.map(({ destinationId, teacherId, learnerIds, ...group }) => group),
  };
  return { settings, next, groups, classTeachers, preview };
}

export async function previewYearEndPromotion() {
  return (await prepare(db)).preview;
}

export async function runYearEndPromotion(input: {
  fromYear: number;
  token: string;
  completionStatus?: CompletionStatus;
}, actorId: string) {
  const outcome = await db.transaction(async (tx) => {
    await CurrentFeesService.lock(tx);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('exam-timetable-edit',0))`);
    // The year update replans attendance reminders. Take their lock before
    // touching teachers or learners so the reminder worker can finish first.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('staff-notification-deadlines',0))`);
    await tx.execute(sql`LOCK TABLE classes, students IN SHARE ROW EXCLUSIVE MODE`);
    const [completed] = await tx.select().from(yearEndPromotions).where(eq(yearEndPromotions.fromYear, input.fromYear));
    if (completed) throw new TermTransitionError('This academic year has already been promoted.', 409);
    const { settings, next, groups, classTeachers, preview } = await prepare(tx);
    if (preview.fromYear !== input.fromYear || preview.token !== input.token) {
      throw new TermTransitionError('The promotion preview changed. Review it again before promoting.', 409);
    }
    if (preview.blockers.length || !next) throw new TermTransitionError(preview.blockers[0] ?? 'Configure the incoming term.');
    if (groups.some(group => group.leavingSchool && group.learners) && !input.completionStatus) {
      throw new TermTransitionError('Select an outcome for learners leaving the school.');
    }
    await CurrentFeesService.apply(tx, actorId);
    await captureStartedExamRosters(tx);
    const placements = groups.flatMap(group => group.learnerIds.map(studentId => ({
      studentId, classId: group.classId, destinationId: group.destinationId,
      completionStatus: group.leavingSchool ? input.completionStatus : undefined,
    })));
    await tx.insert(yearEndPromotions).values({
      fromYear: preview.fromYear, toYear: preview.toYear, approvedById: actorId, placements, classTeachers,
    });
    for (const group of groups) {
      if (!group.learnerIds.length) continue;
      await tx.update(students).set(group.destinationId ? {
        classId: group.destinationId, updatedBy: actorId,
      } : { status: input.completionStatus!, updatedBy: actorId })
        .where(inArray(students.id, group.learnerIds));
    }
    // Each destination receives its incoming cohort's teacher. Existing assignments
    // are read first so nobody moves through more than one grade.
    for (const { classId, teacherId } of classTeachers) {
      const nextTeacher = groups.find(group => group.destinationId === classId)?.teacherId ?? null;
      if (nextTeacher !== teacherId) {
        await tx.update(classes).set({ classTeacherId: nextTeacher }).where(eq(classes.id, classId));
      }
    }
    // Rebuild next-year self-contained allocations from the incoming teachers.
    // Subject allocations for grades taught by specialists stay available for the DOS.
    await tx.execute(sql`
      UPDATE teacher_subject_allocations a SET deleted_at=now(), updated_at=now()
      FROM classes c WHERE c.id=a.class_id AND c.deleted_at IS NULL
      AND c.level_category IN ('PPE','LOWER_PRIMARY') AND a.academic_year=${preview.toYear}
      AND a.deleted_at IS NULL AND a.teacher_id IS DISTINCT FROM c.class_teacher_id
    `);
    await tx.execute(sql`
      INSERT INTO teacher_subject_allocations (academic_year,class_id,subject_id,teacher_id)
      SELECT ${preview.toYear}, c.id, s.id, c.class_teacher_id
      FROM classes c JOIN subjects s ON s.level_category=c.level_category AND s.deleted_at IS NULL
      WHERE c.deleted_at IS NULL AND c.level_category IN ('PPE','LOWER_PRIMARY') AND c.class_teacher_id IS NOT NULL
      ON CONFLICT (academic_year,class_id,subject_id,teacher_id) DO UPDATE SET deleted_at=NULL,updated_at=now()
    `);
    await tx.update(academicTerms).set({ isCurrent: false })
      .where(and(eq(academicTerms.isCurrent, true), isNull(academicTerms.deletedAt)));
    await tx.update(academicTerms).set({ isCurrent: true }).where(eq(academicTerms.id, next.id));
    await tx.update(systemSettings).set({ currentAcademicYear: preview.toYear }).where(eq(systemSettings.id, settings.id));
    await CurrentFeesService.apply(tx, actorId);
    const result = {
      toYear: preview.toYear,
      promoted: placements.filter(row => row.destinationId).length,
      completed: placements.filter(row => !row.destinationId).length,
    };
    await tx.insert(auditLogs).values({
      actorId,
      userIdentifier: actorId,
      action: 'ACADEMIC_YEAR_PROMOTED',
      entityName: 'year_end_promotions',
      entityId: settings.id,
      oldValues: { currentAcademicYear: preview.fromYear },
      newValues: {
        currentAcademicYear: preview.toYear,
        promoted: result.promoted,
        completed: result.completed,
        completionStatus: input.completionStatus ?? null,
      },
    });
    return result;
  });
  SettingsService.invalidateCache();
  return outcome;
}

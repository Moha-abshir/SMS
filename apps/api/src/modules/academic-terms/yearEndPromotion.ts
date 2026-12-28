import { createHash } from 'node:crypto';
import {
  academicTerms, and, asc, auditLogs, classes, eq, guardians, inArray, isNull, sql, students,
  systemSettings, users, yearEndPromotions,
} from '@school/shared';
import type { CompletionStatus, PendingGraduationLearner, PromotionPreview } from '@school/shared/types';
import { db } from '../../config/db.js';
import { captureStartedExamRosters } from '../exams/examRoster.js';
import { CurrentFeesService } from '../finance/currentFees.service.js';
import { feeAccountProjection } from '../finance/feeAccounts.js';
import { cents, currentFinanceTerm, money, outstandingCents } from '../finance/financeRules.js';
import { recordSingleLearnerSettlementInTx } from '../finance/parentPayments.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { TermTransitionError } from './termTransition.js';

// School supports Playgroup through Grade 9 only.
const progression = ['playgroup', 'pp1', 'pp2', ...Array.from({ length: 9 }, (_, i) => `grade${i + 1}`)];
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
    reader.select({
      id: students.id,
      classId: students.classId,
      admissionDate: students.admissionDate,
      firstName: students.firstName,
      middleName: students.middleName,
      lastName: students.lastName,
      assessmentNumber: students.assessmentNumber,
      guardianId: guardians.id,
      guardianName: guardians.fullName,
      guardianPhone: guardians.phoneNumber,
    }).from(students)
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .where(and(eq(students.status, 'ACTIVE'), isNull(students.deletedAt)))
      .orderBy(asc(students.id)),
    reader.execute(sql`SELECT 1 FROM examinations e JOIN academic_terms t ON t.id=e.term_id
      WHERE e.deleted_at IS NULL AND t.deleted_at IS NULL
        AND ((t.year=${fromYear} AND e.status NOT IN ('LOCKED','DRAFT'))
          OR (t.year=${toYear} AND e.status<>'DRAFT')) LIMIT 1`),
    reader.execute(sql`SELECT 1 FROM student_bills b JOIN academic_terms t ON t.id=b.term_id
      WHERE b.deleted_at IS NULL AND t.year=${toYear} LIMIT 1`),
    reader.execute(sql`SELECT 1 FROM fee_deferrals d JOIN academic_terms t ON t.id=d.term_id
      WHERE d.status='PENDING' AND t.deleted_at IS NULL AND t.year<=${fromYear} LIMIT 1`),
    reader.execute(sql`SELECT 1 FROM fee_payment_intakes i JOIN academic_terms t ON t.id=i.term_id
      WHERE i.status='PENDING' AND t.deleted_at IS NULL AND t.year<=${fromYear} LIMIT 1`),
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
  const learnerById = new Map(eligible.map(learner => [learner.id, learner]));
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
    const leavingSchool = !destination && key === 'grade9';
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

  // Evaluate Grade 9 fee clearance: cleared learners graduate, unpaid go to PENDING_GRADUATION.
  const grade9Ids = groups.filter(group => group.leavingSchool).flatMap(group => group.learnerIds);
  const balanceByStudent = new Map<string, number>();
  let hasIncompleteGrade9 = false;
  let hasInconsistentGrade9 = false;
  if (grade9Ids.length && end) {
    const { base } = await feeAccountProjection({ academicYear: fromYear, termNumber: 3 }, reader);
    const rows = await reader.execute<{ id: string; outstanding: string; balanceComplete: boolean; recordsConsistent: boolean }>(sql`
      ${base}
      SELECT id, outstanding::text, "balanceComplete", "recordsConsistent" FROM accounts
      WHERE id IN (${sql.join(grade9Ids.map(id => sql`${id}::uuid`), sql`,`)})
    `);
    for (const row of rows) {
      if (!row.balanceComplete) hasIncompleteGrade9 = true;
      if (!row.recordsConsistent) hasInconsistentGrade9 = true;
      balanceByStudent.set(row.id, outstandingCents(row.outstanding));
    }
    if (hasIncompleteGrade9) {
      blockers.push('Configure Term 3 fees for Grade 9 before running year-end promotion.');
    }
    if (hasInconsistentGrade9) {
      blockers.push('Reconcile Grade 9 learner fee accounts before running year-end promotion.');
    }
  }

  const clearedGrade9Ids: string[] = [];
  const unpaidGrade9Learners: PendingGraduationLearner[] = [];
  const classNameById = new Map(cohorts.map(c => [c.id, c.name]));

  for (const id of grade9Ids) {
    const dueMinor = balanceByStudent.get(id) ?? 0;
    if (dueMinor <= 0) {
      clearedGrade9Ids.push(id);
    } else {
      const learner = learnerById.get(id)!;
      unpaidGrade9Learners.push({
        id: learner.id,
        fullName: [learner.firstName, learner.middleName, learner.lastName].filter(Boolean).join(' '),
        assessmentNumber: learner.assessmentNumber,
        className: classNameById.get(learner.classId) ?? 'Grade 9',
        guardianId: learner.guardianId,
        guardianName: learner.guardianName,
        guardianPhone: learner.guardianPhone,
        outstandingBalance: money(dueMinor),
      });
    }
  }
  unpaidGrade9Learners.sort((a, b) => a.fullName.localeCompare(b.fullName));

  const staffingGaps = cohorts.map(cohort => cohort.name);
  const classTeachers = cohorts.map(({ id, teacherId }) => ({ classId: id, teacherId }));
  const token = createHash('sha256').update(JSON.stringify({
    fromYear, toYear, end, next, groups, classTeachers, blockers,
    clearedGrade9Ids, unpaidGrade9Learners,
    futureAdmissions: active.length - eligible.length,
  })).digest('hex');
  const preview: PromotionPreview = {
    fromYear, toYear, nextTermStarts: next?.startDate ?? null, token, blockers, staffingGaps,
    futureAdmissions: active.length - eligible.length,
    graduationSummary: {
      clearedCount: clearedGrade9Ids.length,
      unpaidCount: unpaidGrade9Learners.length,
      unpaidLearners: unpaidGrade9Learners,
    },
    groups: groups.map(({ destinationId, teacherId, learnerIds, ...group }) => group),
  };
  return { settings, next, groups, classTeachers, clearedGrade9Ids, unpaidGrade9Learners, preview };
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
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('staff-notification-deadlines',0))`);
    await tx.execute(sql`LOCK TABLE classes, students IN SHARE ROW EXCLUSIVE MODE`);
    const [completed] = await tx.select().from(yearEndPromotions).where(eq(yearEndPromotions.fromYear, input.fromYear));
    if (completed) throw new TermTransitionError('This academic year has already been promoted.', 409);
    const { settings, next, groups, classTeachers, clearedGrade9Ids, unpaidGrade9Learners, preview } = await prepare(tx);
    if (preview.fromYear !== input.fromYear || preview.token !== input.token) {
      throw new TermTransitionError('The promotion preview changed. Review it again before promoting.', 409);
    }
    if (preview.blockers.length || !next) throw new TermTransitionError(preview.blockers[0] ?? 'Configure the incoming term.');

    await CurrentFeesService.apply(tx, actorId);
    await captureStartedExamRosters(tx);

    const unpaidIds = new Set(unpaidGrade9Learners.map(item => item.id));
    const clearedIds = new Set(clearedGrade9Ids);
    const placements = groups.flatMap(group => group.learnerIds.map(studentId => ({
      studentId,
      classId: group.classId,
      destinationId: group.destinationId,
      completionStatus: group.leavingSchool
        ? (unpaidIds.has(studentId) ? 'PENDING_GRADUATION' as const : 'GRADUATED' as const)
        : undefined,
    })));
    await tx.insert(yearEndPromotions).values({
      fromYear: preview.fromYear, toYear: preview.toYear, approvedById: actorId, placements, classTeachers,
    });
    for (const group of groups) {
      if (!group.learnerIds.length) continue;
      if (group.destinationId) {
        await tx.update(students).set({
          classId: group.destinationId, updatedBy: actorId, updatedAt: new Date(),
        }).where(inArray(students.id, group.learnerIds));
      } else if (group.leavingSchool) {
        const toGraduate = group.learnerIds.filter(id => clearedIds.has(id));
        const toHold = group.learnerIds.filter(id => unpaidIds.has(id));
        if (toGraduate.length) {
          await tx.update(students).set({
            status: 'GRADUATED', updatedBy: actorId, updatedAt: new Date(),
          }).where(inArray(students.id, toGraduate));
        }
        if (toHold.length) {
          await tx.update(students).set({
            status: 'PENDING_GRADUATION', updatedBy: actorId, updatedAt: new Date(),
          }).where(inArray(students.id, toHold));
        }
      }
    }
    // Unlink all classes from their outgoing class teachers so the Deputy Head can confirm
    // new-year assignments (with previous-year suggestions surfaced in Allocations).
    await tx.update(classes)
      .set({ classTeacherId: null, updatedAt: new Date() })
      .where(isNull(classes.deletedAt));
    await tx.execute(sql`
      UPDATE teacher_subject_allocations a SET deleted_at=now(), updated_at=now()
      FROM classes c WHERE c.id=a.class_id AND c.deleted_at IS NULL
      AND c.level_category IN ('PPE','LOWER_PRIMARY') AND a.academic_year=${preview.toYear}
      AND a.deleted_at IS NULL
    `);
    await tx.update(academicTerms).set({ isCurrent: false })
      .where(and(eq(academicTerms.isCurrent, true), isNull(academicTerms.deletedAt)));
    await tx.update(academicTerms).set({ isCurrent: true }).where(eq(academicTerms.id, next.id));
    await tx.update(systemSettings).set({ currentAcademicYear: preview.toYear }).where(eq(systemSettings.id, settings.id));
    // PENDING_GRADUATION learners are excluded from activeFeeLearner(), so they are NOT billed for toYear Term 1.
    await CurrentFeesService.apply(tx, actorId);
    const [notifCheck] = await tx.execute<{ ok: boolean }>(sql`
      SELECT (
        to_regprocedure('notify_staff(uuid[],text,text,text,text,text,text)') IS NOT NULL
        AND to_regprocedure('notification_role_users(text[])') IS NOT NULL
      ) AS ok
    `);
    if (notifCheck?.ok) {
      await tx.execute(sql`
        SELECT notify_staff(
          notification_role_users('DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'),
          ${`year-end-promotion-allocations:${preview.toYear}`},
          'allocations',
          'Assign class teachers for new year',
          ${`Academic year ${preview.toYear} has started. All classes were unlinked during promotion—review suggested class teachers and confirm assignments.`},
          '/allocations',
          'Assign class teachers'
        )
      `);
    }
    const result = {
      toYear: preview.toYear,
      promoted: placements.filter(row => row.destinationId).length,
      graduated: clearedGrade9Ids.length,
      pendingGraduation: unpaidGrade9Learners.length,
      completed: clearedGrade9Ids.length,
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
        graduated: result.graduated,
        pendingGraduation: result.pendingGraduation,
      },
    });
    return result;
  });
  SettingsService.invalidateCache();
  return outcome;
}

export async function listPendingGraduations(): Promise<PendingGraduationLearner[]> {
  const rows = await db
    .select({
      student: students,
      className: classes.name,
      guardianId: guardians.id,
      guardianName: guardians.fullName,
      guardianPhone: guardians.phoneNumber,
    })
    .from(students)
    .innerJoin(classes, eq(students.classId, classes.id))
    .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
    .where(and(eq(students.status, 'PENDING_GRADUATION'), isNull(students.deletedAt)))
    .orderBy(asc(students.firstName), asc(students.lastName));

  if (!rows.length) return [];

  const term = await currentFinanceTerm().catch(() => null);
  const balanceByStudent = new Map<string, string>();
  if (term) {
    const { base } = await feeAccountProjection({
      academicYear: term.year,
      termNumber: term.termNumber,
    });
    const ids = rows.map(row => row.student.id);
    const accounts = await db.execute<{ id: string; outstanding: string }>(sql`
      ${base}
      SELECT id, outstanding::text FROM accounts
      WHERE id IN (${sql.join(ids.map(id => sql`${id}::uuid`), sql`,`)})
    `);
    for (const acc of accounts) {
      balanceByStudent.set(acc.id, money(outstandingCents(acc.outstanding)));
    }
  }

  return rows.map(row => ({
    id: row.student.id,
    fullName: [row.student.firstName, row.student.middleName, row.student.lastName].filter(Boolean).join(' '),
    assessmentNumber: row.student.assessmentNumber,
    className: row.className,
    guardianId: row.guardianId,
    guardianName: row.guardianName,
    guardianPhone: row.guardianPhone,
    outstandingBalance: balanceByStudent.get(row.student.id) ?? '0.00',
    updatedAt: row.student.updatedAt.toISOString(),
  }));
}

export async function completePendingGraduation(
  studentId: string,
  actorId: string,
  settlement?: {
    settleBalance: true;
    amountPaid: string | number;
    paymentMethod: 'CASH' | 'MANUAL_MPESA';
    mpesaRefCode?: string;
    notes?: string;
    requestKey?: string;
  },
) {
  return db.transaction(async (tx) => {
    await CurrentFeesService.lock(tx);
    const [existing] = await tx
      .select()
      .from(students)
      .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
      .for('update');
    if (!existing) throw new TermTransitionError('Learner not found.', 404);
    if (existing.status !== 'PENDING_GRADUATION') {
      throw new TermTransitionError('This learner is not awaiting graduation clearance.', 409);
    }

    const term = await currentFinanceTerm(tx, true);
    const { base } = await feeAccountProjection(
      { academicYear: term.year, termNumber: term.termNumber },
      tx as unknown as typeof db,
    );
    const [account] = await tx.execute<{ outstanding: string }>(sql`
      ${base}
      SELECT outstanding::text FROM accounts WHERE id = ${studentId}::uuid
    `);
    const dueMinor = account ? outstandingCents(account.outstanding) : 0;

    let settledPayment: { paymentId: string; receiptNumber: string; amountPaid: string } | null = null;
    if (dueMinor > 0) {
      if (!settlement?.settleBalance) {
        throw new TermTransitionError(
          `Learner still has an outstanding fee balance of KES ${money(dueMinor)} and cannot graduate until cleared.`,
        );
      }
      if (cents(settlement.amountPaid) !== dueMinor) {
        throw new TermTransitionError(
          `Enter the exact remaining fee balance of KES ${money(dueMinor)} to graduate this learner.`,
        );
      }
      if (settlement.paymentMethod === 'MANUAL_MPESA' && !settlement.mpesaRefCode?.trim()) {
        throw new TermTransitionError('An M-Pesa reference code is required.');
      }
      settledPayment = await recordSingleLearnerSettlementInTx(
        tx,
        {
          studentId,
          guardianId: existing.primaryGuardianId,
          amountPaid: money(dueMinor),
          paymentMethod: settlement.paymentMethod,
          mpesaRefCode: settlement.mpesaRefCode,
          notes: settlement.notes?.trim() || 'Grade 9 graduation fee clearance',
          requestKey: settlement.requestKey,
        },
        actorId,
        { allowNonActive: true },
      );
    }

    const [updated] = await tx
      .update(students)
      .set({ status: 'GRADUATED', updatedBy: actorId, updatedAt: new Date() })
      .where(eq(students.id, studentId))
      .returning();

    await tx.insert(auditLogs).values({
      actorId,
      userIdentifier: actorId,
      action: 'STUDENT_GRADUATED',
      entityName: 'students',
      entityId: studentId,
      oldValues: { status: 'PENDING_GRADUATION' },
      newValues: {
        status: 'GRADUATED',
        reason: 'Grade 9 fee clearance completed',
        settledAmount: settledPayment?.amountPaid ?? null,
        paymentId: settledPayment?.paymentId ?? null,
        receiptNumber: settledPayment?.receiptNumber ?? null,
      },
    });

    return {
      student: updated,
      paymentId: settledPayment?.paymentId ?? null,
      receiptNumber: settledPayment?.receiptNumber ?? null,
      settledAmount: settledPayment?.amountPaid ?? null,
    };
  });
}

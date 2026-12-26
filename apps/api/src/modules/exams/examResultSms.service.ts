import { createNotificationWorker } from '../notifications/notificationWorker.js';
import { randomUUID } from 'node:crypto';
import { and, eq, examResultSmsItems as items, examResultSmsJobs as jobs, examinations, guardians, isNull, sql, students } from '@school/shared';
import { measureSms, type ExamSmsProgress } from '@school/shared/types';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { formatKenyanSmsNumber, HostPinnacleService } from '../../services/hostpinnacle.service.js';
import { prepareExamSmsRecipients, refreshSkippedExamSmsItems } from './examResultSmsRecipients.js';

export class ExamResultSmsError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const configured = () => Boolean(env.HOSTPINNACLE_API_KEY && env.HOSTPINNACLE_SENDER_ID);

export async function queueExamResultSms(examId: string, actorId: string): Promise<{ retriedCount: number; alreadyRunning?: boolean; requeued?: boolean }> {
  const [exam] = await db.select({ status: examinations.status }).from(examinations)
    .where(and(eq(examinations.id, examId), isNull(examinations.deletedAt)));
  if (!exam) throw new ExamResultSmsError('Examination not found.', 404);
  if (exam.status !== 'LOCKED') throw new ExamResultSmsError('Conclude the examination before sending results.', 409);

  if (!configured()) throw new ExamResultSmsError('Configure the HostPinnacle API key and approved Sender ID before sending results.', 409);

  const outcome = await db.transaction(async (tx) => {
    const [existing] = await tx.select({ state: jobs.state }).from(jobs).where(eq(jobs.examId, examId)).for('update');
    if (!existing) {
      await tx.insert(jobs).values({ examId, requestedBy: actorId }).onConflictDoNothing();
      return { retriedCount: 0, requeued: true };
    }
    if (existing.state === 'QUEUED' || existing.state === 'RUNNING') {
      return { retriedCount: 0, alreadyRunning: true };
    }
    const [itemCountRow] = await tx.execute<{ total: number }>(
      sql`SELECT count(*)::int AS total FROM exam_result_sms_items WHERE exam_id = ${examId}::uuid`,
    );
    if (existing.state === 'FAILED' && (Number(itemCountRow?.total) || 0) === 0) {
      await tx.update(jobs).set({ state: 'QUEUED', leaseToken: null, leaseUntil: null }).where(eq(jobs.examId, examId));
      return { retriedCount: 0, requeued: true };
    }
    const retriedCount = await refreshSkippedExamSmsItems(tx, examId);
    if (retriedCount > 0) {
      await tx.update(jobs).set({ state: 'RUNNING', leaseToken: null, leaseUntil: null }).where(eq(jobs.examId, examId));
    }
    return { retriedCount };
  });

  if (outcome.requeued || outcome.alreadyRunning || outcome.retriedCount > 0) {
    wakeExamResultSmsWorker();
  }
  return outcome;
}

export async function getExamResultSmsProgress(examId: string): Promise<ExamSmsProgress | null> {
  return db.transaction(async (tx) => {
    const [job] = await tx.select({ state: jobs.state }).from(jobs).where(eq(jobs.examId, examId));
    if (!job) return null;
    const grades = await tx.select({
      classId: items.classId, className: items.className, total: sql<number>`count(*)::int`,
      submitted: sql<number>`count(*) FILTER (WHERE ${items.state} = 'SUBMITTED')::int`,
      skipped: sql<number>`count(*) FILTER (WHERE ${items.state} = 'SKIPPED')::int`,
      unconfirmed: sql<number>`count(*) FILTER (WHERE ${items.state} = 'UNCONFIRMED')::int`,
    }).from(items).where(eq(items.examId, examId)).groupBy(items.classId, items.className, items.gradeOrder)
      .orderBy(items.gradeOrder, items.className, items.classId);
    const issues = await tx.select({
      studentId: items.studentId, studentName: items.studentName, className: items.className, issue: sql<string>`${items.issue}`,
    }).from(items).where(and(eq(items.examId, examId), sql`${items.issue} IS NOT NULL`)).orderBy(items.sequence).limit(100);
    return {
      state: job.state, grades, issues,
      activeClassId: job.state === 'RUNNING' ? grades.find((grade) => grade.submitted + grade.skipped + grade.unconfirmed < grade.total)?.classId ?? null : null,
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export async function processExamResultSms() {
  if (!configured()) return false;
  const token = randomUUID();
  const [job] = await db.execute<{ examId: string; state: typeof jobs.$inferSelect.state }>(sql`
    UPDATE exam_result_sms_jobs SET lease_token = ${token}::uuid, lease_until = now() + interval '60 seconds'
    WHERE exam_id = (
      SELECT exam_id FROM exam_result_sms_jobs
      WHERE state IN ('QUEUED', 'RUNNING')
        AND (lease_until IS NULL OR lease_until < now())
      ORDER BY created_at, exam_id LIMIT 1
    )
    AND state IN ('QUEUED', 'RUNNING') AND (lease_until IS NULL OR lease_until < now())
    RETURNING exam_id AS "examId", state
  `);
  if (!job) return false;
  const lease = and(eq(jobs.examId, job.examId), eq(jobs.leaseToken, token));

  try {
    if (job.state === 'QUEUED') {
      await db.transaction(async (tx) => {
        const [owner] = await tx.select({ examId: jobs.examId }).from(jobs).where(lease).for('update');
        if (!owner) return;
        const [exam] = await tx.select({ status: examinations.status }).from(examinations)
          .where(and(eq(examinations.id, job.examId), isNull(examinations.deletedAt)));
        if (exam?.status !== 'LOCKED') {
          await tx.update(jobs).set({ state: 'FAILED' }).where(lease);
          return;
        }
        await prepareExamSmsRecipients(tx, job.examId);
        await tx.update(jobs).set({ state: 'RUNNING' }).where(lease);
      });
      return true;
    }

    const item = await db.transaction(async (tx) => {
      const [owner] = await tx.select({ examId: jobs.examId }).from(jobs).where(lease).for('update');
      if (!owner) return;
      // An interrupted send may have reached the provider. Preserve it for review instead of sending it twice.
      await tx.update(items).set({ state: 'UNCONFIRMED', issue: 'Submission interrupted. Check HostPinnacle before resending.' })
        .where(and(eq(items.examId, job.examId), eq(items.state, 'SENDING')));
      const [next] = await tx.select().from(items).where(and(eq(items.examId, job.examId), eq(items.state, 'PENDING')))
        .orderBy(items.sequence).limit(1);
      if (!next) {
        await tx.update(jobs).set({ state: 'COMPLETED' }).where(lease);
        return;
      }
      await tx.update(items).set({ state: 'SENDING' }).where(and(eq(items.examId, job.examId), eq(items.studentId, next.studentId)));
      return next;
    });
    if (!item) return true;

    const itemKey = and(eq(items.examId, item.examId), eq(items.studentId, item.studentId), eq(items.state, 'SENDING'));
    if (!item.message || measureSms(item.message).segments > 2) {
      await db.update(items).set({ state: 'SKIPPED', issue: 'Results exceed two SMS segments.' }).where(itemKey);
      return true;
    }
    let credits: number;
    try {
      credits = await HostPinnacleService.estimateMessageCredits(item.message);
    } catch {
      await db.update(items).set({ state: 'SKIPPED', issue: 'HostPinnacle could not verify the SMS cost.' }).where(itemKey);
      return true;
    }
    if (credits > 2) {
      await db.update(items).set({ state: 'SKIPPED', issue: 'HostPinnacle priced these results above two SMS credits.' }).where(itemKey);
      return true;
    }
    const [learner] = await db
      .select({ deletedAt: students.deletedAt, guardianId: students.primaryGuardianId })
      .from(students)
      .where(eq(students.id, item.studentId));
    if (!learner || learner.deletedAt) {
      await db.update(items).set({ state: 'SKIPPED', issue: 'Learner record removed.' }).where(itemKey);
      return true;
    }

    const [contact] = await db.select({ id: guardians.id, phone: guardians.phoneNumber })
      .from(guardians)
      .where(and(eq(guardians.id, learner.guardianId), isNull(guardians.deletedAt)));

    if (!item.phone || contact?.id !== item.guardianId || formatKenyanSmsNumber(contact.phone) !== item.phone) {
      await db.update(items).set({ state: 'SKIPPED', issue: 'Primary guardian contact changed after queuing.' }).where(itemKey);
      return true;
    }
    const [owner] = await db.update(jobs).set({ leaseUntil: sql`now() + interval '60 seconds'` })
      .where(and(lease, sql`${jobs.leaseUntil} > now()`)).returning({ examId: jobs.examId });
    if (!owner) return true;

    let transactionId: string;
    try {
      ({ transactionId } = await HostPinnacleService.send(item.phone, item.message));
    } catch {
      await db.update(items).set({ state: 'UNCONFIRMED', issue: 'HostPinnacle did not confirm submission. Check the provider before resending.' }).where(itemKey);
      return true;
    }
    await db.update(items).set({ state: 'SUBMITTED', transactionId }).where(itemKey);
    return true;
  } finally {
    await db.update(jobs).set({ leaseToken: null, leaseUntil: null }).where(lease);
  }
}

export const wakeExamResultSmsWorker = createNotificationWorker(
  processExamResultSms,
  async () => {
    if (!configured()) return null;
    const [lease] = await db.execute<{ due: number | null }>(sql`SELECT (extract(epoch FROM lease_until) * 1000)::double precision AS due FROM exam_result_sms_jobs
      WHERE state IN ('QUEUED','RUNNING') ORDER BY created_at, exam_id LIMIT 1`);
    return lease?.due == null ? null : new Date(lease.due);
  },
  'Exam results SMS worker failed',
);

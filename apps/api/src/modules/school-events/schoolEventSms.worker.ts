import { createNotificationWorker } from '../notifications/notificationWorker.js';
import { and, eq, isNull, schoolEventMessages as messages, schoolEventNotices as notices, schoolEvents, sql } from '@school/shared';
import { db } from '../../config/db.js';
import { HostPinnacleService } from '../../services/hostpinnacle.service.js';
import { eventContacts } from './schoolEventContacts.js';
import { eventSmsConfigured } from './schoolEvents.service.js';

export async function processSchoolEventSms() {
  if (!eventSmsConfigured()) return false;
  await db.update(messages).set({
    state: 'UNCONFIRMED', leaseUntil: null,
    issue: 'Submission was interrupted. Check HostPinnacle before resending.',
  }).where(and(eq(messages.state, 'SENDING'), sql`${messages.leaseUntil} < now()`));

  const [job] = await db.execute<{
    id: string; noticeId: string; contactId: string; kind: typeof messages.$inferSelect.kind; name: string; phone: string; message: string;
  }>(sql`
    UPDATE school_event_messages SET state = 'SENDING', lease_until = now() + interval '60 seconds'
    WHERE id = (
      SELECT m.id FROM school_event_messages m
      JOIN school_event_notices n ON n.id = m.notice_id
      WHERE m.state = 'PENDING' ORDER BY n.created_at, m.id LIMIT 1 FOR UPDATE OF m SKIP LOCKED
    )
    RETURNING id, notice_id AS "noticeId", contact_id AS "contactId", kind, name, phone, message
  `);
  if (!job) return false;
  const inFlight = and(eq(messages.id, job.id), eq(messages.state, 'SENDING'));
  const [[event], [contact]] = await Promise.all([
    db.select({ id: schoolEvents.id }).from(notices).innerJoin(schoolEvents, eq(notices.eventId, schoolEvents.id))
      .where(and(eq(notices.id, job.noticeId), isNull(schoolEvents.deletedAt))),
    eventContacts(job.kind, { ids: [job.contactId] }),
  ]);
  if (!event || contact?.phone !== job.phone || contact?.name !== job.name) {
    await db.update(messages).set({ state: 'SKIPPED', leaseUntil: null, issue: event
      ? 'The recipient’s name or mobile changed after this announcement was queued.'
      : 'This event is no longer available.' }).where(inFlight);
    return true;
  }

  const [claimed] = await db.update(messages).set({ leaseUntil: sql`now() + interval '60 seconds'` })
    .where(and(inFlight, sql`${messages.leaseUntil} > now()`)).returning({ id: messages.id });
  if (!claimed) return true;
  const submittedAt = new Date();
  let transactionId: string;
  try {
    ({ transactionId } = await HostPinnacleService.send(job.phone, job.message));
  } catch {
    await db.update(messages).set({
      state: 'UNCONFIRMED', leaseUntil: null, issue: 'HostPinnacle did not confirm submission. Check the provider before resending.',
    }).where(inFlight);
    return true;
  }
  await db.update(messages).set({ state: 'SUBMITTED', leaseUntil: null, transactionId, submittedAt }).where(inFlight);
  return true;
}

export const wakeSchoolEventSmsWorker = createNotificationWorker(
  processSchoolEventSms,
  async () => {
    if (!eventSmsConfigured()) return null;
    const [lease] = await db.execute<{ due: number | null }>(sql`SELECT (extract(epoch FROM min(lease_until)) * 1000)::double precision AS due FROM school_event_messages WHERE state='SENDING'`);
    return lease?.due == null ? null : new Date(lease.due);
  },
  'School event SMS worker failed',
);

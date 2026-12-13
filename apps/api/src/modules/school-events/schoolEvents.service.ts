import { createHash } from 'node:crypto';
import { and, desc, eq, isNull, or, schoolEventExternalContacts, schoolEventMessages as messages, schoolEventNotices as notices, schoolEvents, sql } from '@school/shared';
import { measureSms, personalizeEventSms, schoolEventRecipientKinds, type SchoolEvent, type SchoolEventContact } from '@school/shared/types';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { formatKenyanSmsNumber, HostPinnacleService } from '../../services/hostpinnacle.service.js';
import { eventContacts } from './schoolEventContacts.js';

export class SchoolEventError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export const eventSmsConfigured = () => Boolean(env.HOSTPINNACLE_API_KEY && env.HOSTPINNACLE_SENDER_ID);
const eventFields = {
  id: schoolEvents.id, title: schoolEvents.title, eventType: schoolEvents.eventType, eventDate: schoolEvents.eventDate,
  startTime: schoolEvents.startTime, endTime: schoolEvents.endTime, location: schoolEvents.location, description: schoolEvents.description,
};

export class SchoolEventsService {
  static list() {
    return db.select(eventFields).from(schoolEvents).where(isNull(schoolEvents.deletedAt))
      .orderBy(desc(schoolEvents.eventDate), desc(schoolEvents.createdAt), schoolEvents.id);
  }

  static async create(event: SchoolEvent, actorId: string) {
    const [created] = await db.insert(schoolEvents).values({ ...event, createdById: actorId }).onConflictDoNothing().returning(eventFields);
    if (created) return created;
    const [existing] = await db.select({ ...eventFields, createdById: schoolEvents.createdById }).from(schoolEvents)
      .where(and(eq(schoolEvents.id, event.id), isNull(schoolEvents.deletedAt)));
    if (existing?.createdById === actorId && Object.keys(event).every((key) => event[key as keyof SchoolEvent] === existing[key as keyof SchoolEvent])) {
      const { createdById: _, ...saved } = existing;
      return saved;
    }
    throw new SchoolEventError('This event request has already been used. Refresh the event list.', 409);
  }

  static async addExternalStaff(name: string, phone: string, actorId: string) {
    const normalized = formatKenyanSmsNumber(phone);
    if (!normalized) throw new SchoolEventError('Enter a valid Kenyan mobile number.', 400);
    const contacts = schoolEventExternalContacts;
    const [created] = await db.insert(contacts).values({ name, phone: normalized, createdBy: actorId })
      .onConflictDoNothing().returning({ id: contacts.id, name: contacts.name, phone: contacts.phone });
    if (created) return { ...created, kind: 'EXTERNAL_STAFF' as const };
    const [existing] = await db.select({ id: contacts.id, name: contacts.name, phone: contacts.phone })
      .from(contacts).where(eq(contacts.phone, normalized));
    if (existing?.name === name) return { ...existing, kind: 'EXTERNAL_STAFF' as const };
    throw new SchoolEventError('This number already belongs to a saved external staff contact. Select that contact from the directory.', 409);
  }

  static async queueNotice(eventId: string, requestId: string, template: string, selected: SchoolEventContact[], actorId: string) {
    const [event] = await db.select({ id: schoolEvents.id }).from(schoolEvents)
      .where(and(eq(schoolEvents.id, eventId), isNull(schoolEvents.deletedAt)));
    if (!event) throw new SchoolEventError('Event not found.', 404);
    const requestHash = createHash('sha256').update(JSON.stringify([
      eventId, template, selected.map(({ kind, id, name, phone }) => [kind, id, name, phone].join('\u0001')).sort(),
    ])).digest('hex');
    const sameRequest = (notice: Pick<typeof notices.$inferSelect, 'createdBy' | 'requestHash'>) =>
      notice.createdBy === actorId && notice.requestHash === requestHash;
    const [existing] = await db.select().from(notices).where(eq(notices.id, requestId));
    if (existing) {
      if (sameRequest(existing)) return { id: requestId };
      throw new SchoolEventError('This send request was already used. Check the event’s announcements.', 409);
    }
    if (!eventSmsConfigured()) throw new SchoolEventError('Configure the HostPinnacle API key and approved Sender ID before sending.', 409);

    const resolved = (await Promise.all(schoolEventRecipientKinds.map((kind) =>
      eventContacts(kind, { ids: selected.filter((contact) => contact.kind === kind).map((contact) => contact.id) }),
    ))).flat();
    const currentContacts = new Map(resolved.map((contact) => [`${contact.kind}:${contact.id}`, contact]));
    const phones = new Set<string>();
    const queue = selected.map((contact) => {
      const current = currentContacts.get(`${contact.kind}:${contact.id}`);
      if (!current?.phone || current.phone !== contact.phone || current.name !== contact.name) {
        throw new SchoolEventError('A selected contact changed or is unavailable. Remove them and select them again.', 409);
      }
      if (phones.has(current.phone)) throw new SchoolEventError('Two selected contacts share a mobile number. Keep one recipient per number.', 400);
      phones.add(current.phone);
      const message = personalizeEventSms(template, current.name);
      if (measureSms(message).segments !== 1) {
        throw new SchoolEventError(`The personalized message for ${current.name} must fit within one SMS segment.`, 400);
      }
      return { noticeId: requestId, contactId: current.id, kind: current.kind, name: current.name, phone: current.phone, message };
    });
    await db.transaction(async (tx) => {
      const [created] = await tx.insert(notices).values({ id: requestId, eventId, createdBy: actorId, requestHash }).onConflictDoNothing().returning();
      if (!created) {
        const [previous] = await tx.select().from(notices).where(eq(notices.id, requestId));
        if (!previous || !sameRequest(previous)) throw new SchoolEventError('This send request was already used. Check the event’s announcements.', 409);
        return;
      }
      await tx.insert(messages).values(queue);
    });
    return { id: requestId };
  }

  static recentNotices(eventId: string) {
    return db.select({
      id: notices.id, createdAt: notices.createdAt,
      total: sql<number>`count(*)::int`,
      pending: sql<number>`count(*) FILTER (WHERE ${messages.state} IN ('PENDING', 'SENDING'))::int`,
      submitted: sql<number>`count(*) FILTER (WHERE ${messages.state} = 'SUBMITTED')::int`,
      issues: sql<number>`count(*) FILTER (WHERE ${messages.state} IN ('SKIPPED', 'UNCONFIRMED') OR ${messages.deliveryStatus} = 'FAILED')::int`,
    }).from(notices).innerJoin(messages, eq(notices.id, messages.noticeId)).where(eq(notices.eventId, eventId))
      .groupBy(notices.id, notices.createdAt).orderBy(desc(notices.createdAt), notices.id).limit(20);
  }

  static messageHistory(noticeId: string) {
    return db.select({
      id: messages.id, kind: messages.kind, name: messages.name, phone: messages.phone, state: messages.state,
      deliveryStatus: messages.deliveryStatus, issue: messages.issue, message: messages.message,
    }).from(messages).where(eq(messages.noticeId, noticeId)).orderBy(messages.name, messages.id);
  }

  static async checkDelivery(id: string) {
    const [row] = await db.select().from(messages).where(eq(messages.id, id));
    if (!row) throw new SchoolEventError('Message not found.', 404);
    if (!row.transactionId || !row.submittedAt || ['DELIVERED', 'FAILED'].includes(row.deliveryStatus || '')) return;
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(row.submittedAt);
    const [status] = await HostPinnacleService.getDeliveryStatuses(row.transactionId, day);
    if (status) await db.update(messages).set({ deliveryStatus: status.toUpperCase() }).where(and(
      eq(messages.id, id), or(isNull(messages.deliveryStatus), eq(messages.deliveryStatus, row.deliveryStatus ?? '')),
    ));
  }
}

import { createHash } from 'node:crypto';
import { and, desc, eq, isNull, or, schoolEventExternalContacts, schoolEventMessages as messages, schoolEventNotices as notices, schoolEvents, sql } from '@school/shared';
import { measureSms, personalizeEventSms, schoolEventHistoryPageSize, schoolEventRecipientKinds, type SchoolEvent, type SchoolEventCombinedAudience, type SchoolEventContact, type SchoolEventParentAudience } from '@school/shared/types';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { formatKenyanSmsNumber, HostPinnacleService } from '../../services/hostpinnacle.service.js';
import { eventContacts } from './schoolEventContacts.js';
import { wakeSchoolEventSmsWorker } from './schoolEventSms.worker.js';

export class SchoolEventError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export const eventSmsConfigured = () => Boolean(env.HOSTPINNACLE_API_KEY && env.HOSTPINNACLE_SENDER_ID);
const eventFields = {
  id: schoolEvents.id, title: schoolEvents.title, eventType: schoolEvents.eventType, eventDate: schoolEvents.eventDate,
  startTime: schoolEvents.startTime, endTime: schoolEvents.endTime, location: schoolEvents.location, description: schoolEvents.description,
};

type NoticeDraft =
  | { message: string; contacts: SchoolEventContact[] }
  | { message: string; allParents: string; contacts?: SchoolEventContact[] }
  | { template: string; contacts: SchoolEventContact[] };

function contactSnapshot({ kind, id, name, phone }: SchoolEventContact) {
  return [kind, id, name, phone];
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

async function resolveParentAudience() {
  const contacts = await eventContacts('PARENT', { all: true });
  const recipients = new Map<string, SchoolEventContact>();
  let missingMobile = 0;
  let sharedMobile = 0;
  for (const contact of contacts) {
    if (!contact.phone) missingMobile++;
    else if (recipients.has(contact.phone)) sharedMobile++;
    else recipients.set(contact.phone, contact);
  }
  const summary: SchoolEventParentAudience = {
    fingerprint: digest(contacts.map(contactSnapshot)),
    guardianCount: contacts.length,
    total: recipients.size,
    missingMobile,
    sharedMobile,
  };
  return { recipients: [...recipients.values()], summary };
}

async function resolveSelectedContacts(contacts: SchoolEventContact[]) {
  const resolved = (await Promise.all(schoolEventRecipientKinds.map((kind) =>
    eventContacts(kind, { ids: contacts.filter((contact) => contact.kind === kind).map((contact) => contact.id) }),
  ))).flat();
  const currentContacts = new Map(resolved.map((contact) => [`${contact.kind}:${contact.id}`, contact]));
  const phones = new Set<string>();
  return contacts.map((contact) => {
    const current = currentContacts.get(`${contact.kind}:${contact.id}`);
    if (!current?.phone || current.phone !== contact.phone || current.name !== contact.name) {
      throw new SchoolEventError('A selected contact changed or is unavailable. Remove them and select them again.', 409);
    }
    if (phones.has(current.phone)) throw new SchoolEventError('Two selected contacts share a mobile number. Keep one recipient per number.', 400);
    phones.add(current.phone);
    return current;
  });
}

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

  static async parentAudience() {
    return (await resolveParentAudience()).summary;
  }

  static async previewCombinedAudience(contacts: SchoolEventContact[]): Promise<SchoolEventCombinedAudience> {
    const [staff, { recipients, summary }] = await Promise.all([
      resolveSelectedContacts(contacts), resolveParentAudience(),
    ]);
    const staffPhones = new Set(staff.map(({ phone }) => phone));
    const sharedWithStaff = recipients.filter(({ phone }) => staffPhones.has(phone)).length;
    return { parents: summary, sharedWithStaff, total: staff.length + summary.total - sharedWithStaff };
  }

  static async queueNotice(eventId: string, requestId: string, draft: NoticeDraft, actorId: string) {
    const [event] = await db.select({ id: schoolEvents.id }).from(schoolEvents)
      .where(and(eq(schoolEvents.id, eventId), isNull(schoolEvents.deletedAt)));
    if (!event) throw new SchoolEventError('Event not found.', 404);
    // Preserve the hash for existing selected-recipient requests so a network
    // retry across a deployment still resolves to the original announcement.
    const selectedKey = draft.contacts?.map((contact) => contactSnapshot(contact).join('\u0001')).sort() ?? [];
    const audienceKey = 'allParents' in draft
      ? { allParents: draft.allParents, ...(selectedKey.length ? { contacts: selectedKey } : {}) }
      : selectedKey;
    const contentKey = 'message' in draft ? { message: draft.message } : draft.template;
    const requestHash = digest([eventId, contentKey, audienceKey]);
    const sameRequest = (notice: Pick<typeof notices.$inferSelect, 'createdBy' | 'requestHash'>) =>
      notice.createdBy === actorId && notice.requestHash === requestHash;
    const [existing] = await db.select().from(notices).where(eq(notices.id, requestId));
    if (existing) {
      if (sameRequest(existing)) return { id: requestId };
      throw new SchoolEventError('This send request was already used. Check the event’s announcements.', 409);
    }
    if (!eventSmsConfigured()) throw new SchoolEventError('Configure the HostPinnacle API key and approved Sender ID before sending.', 409);

    if ('message' in draft && measureSms(draft.message).segments !== 1) {
      throw new SchoolEventError('Shorten the message to fit within one SMS segment.', 400);
    }

    const selected = await resolveSelectedContacts(draft.contacts ?? []);
    if ('allParents' in draft) {
      const { recipients, summary } = await resolveParentAudience();
      if (summary.fingerprint !== draft.allParents) {
        throw new SchoolEventError('The parent audience changed. Refresh the count and review the announcement again.', 409);
      }
      const staffPhones = new Set(selected.map(({ phone }) => phone));
      for (const parent of recipients) {
        if (!staffPhones.has(parent.phone)) selected.push(parent);
      }
    }
    if (!selected.length) throw new SchoolEventError('No recipients have a valid mobile number.', 400);
    const queue = selected.map((contact) => {
      const message = 'message' in draft ? draft.message : personalizeEventSms(draft.template, contact.name);
      if ('template' in draft && measureSms(message).segments !== 1) {
        throw new SchoolEventError(`The personalized message for ${contact.name} must fit within one SMS segment.`, 400);
      }
      return { noticeId: requestId, contactId: contact.id, kind: contact.kind, name: contact.name, phone: contact.phone, message };
    });
    await db.transaction(async (tx) => {
      const [created] = await tx.insert(notices).values({ id: requestId, eventId, createdBy: actorId, requestHash }).onConflictDoNothing().returning();
      if (!created) {
        const [previous] = await tx.select().from(notices).where(eq(notices.id, requestId));
        if (!previous || !sameRequest(previous)) throw new SchoolEventError('This send request was already used. Check the event’s announcements.', 409);
        return;
      }
      for (let offset = 0; offset < queue.length; offset += 500) {
        await tx.insert(messages).values(queue.slice(offset, offset + 500));
      }
    });
    wakeSchoolEventSmsWorker();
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

  static messageHistory(noticeId: string, offset?: number) {
    const query = db.select({
      id: messages.id, kind: messages.kind, name: messages.name, phone: messages.phone, state: messages.state,
      deliveryStatus: messages.deliveryStatus, issue: messages.issue, message: messages.message,
    }).from(messages).where(eq(messages.noticeId, noticeId)).orderBy(messages.name, messages.id);
    return offset === undefined ? query : query.limit(schoolEventHistoryPageSize).offset(offset);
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

import { createHash } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { and, desc, eq, inArray, isNull, or, roles, sql, staffChatConsumedRequests, staffChatMessages as messages, staffNotifications, users } from '@school/shared';
import { canMessageTeachingStaff, notificationMessageRoles, staffChatOffice, staffChatRoles } from '@school/shared/types';
import { db } from '../../config/db.js';
import { authenticate } from '../../middleware/auth.js';
import { logServerError } from '../../utils/publicError.js';
import { z } from 'zod';

const router = Router();
router.use(authenticate);
const pageSize = 40;
const uuid = z.uuid().transform((value) => value.toLowerCase());
const messageBody = z.string().trim().min(1).max(2000);
const cursorPattern = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)~([a-f0-9-]{36})$/i;
const fields = {
  id: messages.id, senderId: messages.senderId, body: messages.body,
  createdAt: messages.createdAt, readAt: messages.readAt, editedAt: messages.editedAt,
};
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

class ChatError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const eligibleStaff = and(eq(users.isActive, true), isNull(users.deletedAt), isNull(roles.deletedAt), inArray(roles.name, [...staffChatRoles, ...notificationMessageRoles]));

async function participants(tx: Transaction, actorId: string, peerId?: string) {
  const staff = await tx.select({
    id: users.id, role: roles.name, name: sql<string>`concat_ws(' ', ${users.firstName}, ${users.lastName})`,
  }).from(users).innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eligibleStaff, peerId ? inArray(users.id, [actorId, peerId]) : undefined))
    .orderBy(users.id).for('share', { of: [users, roles] });
  const actor = staff.find((row) => row.id === actorId);
  if (!actor || !staffChatRoles.some((role) => role === actor.role)) throw new ChatError(403, 'Staff Messages is available to the four school offices.');
  const contacts = staff
    .filter((row) => staffChatOffice(row.role) !== staffChatOffice(actor.role))
    .map((row) => ({ ...row, notificationOnly: notificationMessageRoles.some((role) => role === row.role) }))
    .filter((row) => !row.notificationOnly || canMessageTeachingStaff(actor.role));
  if (peerId) return { actor, contacts, contact: contacts.find((row) => row.id === peerId) ?? unavailable() };
  return { actor, contacts, contact: undefined };
}

function unavailable(): never {
  throw new ChatError(404, 'This contact is unavailable.');
}

function respond(action: (req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      res.json({ success: true, data: await action(req) });
    } catch (error) {
      if (error instanceof ChatError) {
        res.status(error.status).json({ success: false, message: error.message });
      } else if (error instanceof z.ZodError) {
        res.status(400).json({ success: false, message: 'Check your message or conversation details.' });
      } else {
        logServerError('Staff chat request failed', error);
        res.status(500).json({ success: false, message: 'Staff Messages is temporarily unavailable.' });
      }
    }
  };
}

function thread(actor: string, peer: string) {
  return or(
    and(eq(messages.senderId, actor), eq(messages.recipientId, peer)),
    and(eq(messages.senderId, peer), eq(messages.recipientId, actor)),
  );
}

function ownMessage(actor: string, peer: string, id: string) {
  return and(eq(messages.id, id), eq(messages.senderId, actor), eq(messages.recipientId, peer));
}

function teacherNotice(peer: string, id: string) {
  return and(eq(staffNotifications.recipientId, peer), eq(staffNotifications.category, 'staff-message'),
    eq(staffNotifications.eventKey, 'staff-chat:' + id));
}

async function lockSendRequest(tx: Transaction, actor: string, requestId: string) {
  const digest = createHash('sha256').update(actor.toLowerCase() + ':' + requestId.toLowerCase()).digest('hex');
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${digest}, 0))`);
  return digest;
}

async function notifyChange(tx: Transaction, actor: string, peer: string, messageId: string, deleted: boolean, refreshInbox: boolean) {
  const payload = (recipientId: string, peerId: string) => JSON.stringify({
    kind: 'staff-chat', recipientId, resourceId: peerId, change: { peerId, messageId, deleted },
  });
  await tx.execute(sql`SELECT pg_notify('staff_notification_events', ${payload(actor, peer)}),
    pg_notify('staff_notification_events', ${payload(peer, actor)})`);
  if (refreshInbox) {
    await tx.execute(sql`SELECT pg_notify('staff_notification_events', ${JSON.stringify({ kind: 'inbox', recipientId: peer })})`);
  }
}

router.get('/contacts', respond(async (req) => {
  const actor = req.user!.id;
  return db.transaction(async (tx) => {
    const { contacts } = await participants(tx, actor);
    if (!contacts.length) return [];
    const ids = sql.join(contacts.map(({ id }) => sql`${id}::uuid`), sql`,`);
    const rows = await tx.execute<{ id: string; unread: number; lastMessage: string | null }>(sql`
      SELECT peer.id, (
        SELECT count(*)::int FROM staff_chat_messages m
        WHERE m.sender_id=peer.id AND m.recipient_id=${actor}::uuid AND m.read_at IS NULL
      ) AS unread, (
        SELECT m.body FROM staff_chat_messages m WHERE
          (m.sender_id=peer.id AND m.recipient_id=${actor}::uuid)
          OR (m.recipient_id=peer.id AND m.sender_id=${actor}::uuid)
        ORDER BY m.created_at DESC, m.id DESC LIMIT 1
      ) AS "lastMessage" FROM unnest(ARRAY[${ids}]) peer(id)
    `);
    const byId = new Map(rows.map((row) => [row.id, row]));
    return contacts.map((row) => ({ ...row, ...byId.get(row.id) }));
  });
}));

router.get('/threads/:peer', respond(async (req) => {
  const peer = uuid.parse(req.params.peer);
  const before = z.string().max(65).optional().parse(req.query.before);
  const decoded = before?.match(cursorPattern);
  const legacy = before && !decoded ? uuid.parse(before) : undefined;
  const actor = req.user!.id;
  return db.transaction(async (tx) => {
    await participants(tx, actor, peer);
    const boundary = decoded
      ? sql`(${z.iso.datetime().parse(decoded[1])}::timestamptz, ${uuid.parse(decoded[2])}::uuid)`
      : legacy ? sql`(SELECT c.created_at, c.id FROM staff_chat_messages c WHERE c.id=${legacy}::uuid AND
          ((c.sender_id=${actor}::uuid AND c.recipient_id=${peer}::uuid)
            OR (c.sender_id=${peer}::uuid AND c.recipient_id=${actor}::uuid)))` : undefined;
    const rows = await tx.select({
      ...fields,
      cursorTime: sql<string>`to_char(${messages.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    }).from(messages).where(and(
      thread(actor, peer),
      boundary ? sql`(${messages.createdAt}, ${messages.id}) < ${boundary}` : undefined,
    )).orderBy(desc(messages.createdAt), desc(messages.id)).limit(pageSize + 1);
    const cursor = rows[pageSize - 1];
    return {
      items: rows.slice(0, pageSize).map(({ cursorTime: _, ...row }) => row),
      nextBefore: rows.length > pageSize ? cursor.cursorTime + '~' + cursor.id : null,
    };
  });
}));

router.get('/threads/:peer/messages/:id', respond(async (req) => {
  const peer = uuid.parse(req.params.peer);
  const id = uuid.parse(req.params.id);
  const actor = req.user!.id;
  return db.transaction(async (tx) => {
    await participants(tx, actor, peer);
    const [entry] = await tx.select(fields).from(messages).where(and(eq(messages.id, id), thread(actor, peer)));
    if (!entry) throw new ChatError(404, 'This message is unavailable.');
    return entry;
  });
}));

router.post('/threads/:peer', respond(async (req) => {
  const peer = z.uuid().parse(req.params.peer);
  const { requestId, body } = z.object({ requestId: uuid, body: messageBody }).parse(req.body);
  const actor = req.user!.id;
  return db.transaction(async (tx) => {
    const { actor: sender, contact } = await participants(tx, actor, peer);
    const digest = await lockSendRequest(tx, actor, requestId);
    const [consumed] = await tx.select().from(staffChatConsumedRequests).where(eq(staffChatConsumedRequests.digest, digest));
    if (consumed) throw new ChatError(409, 'This send request has already been used.');
    const [entry] = await tx.insert(messages).values({ requestId, senderId: actor, recipientId: peer, body })
      .onConflictDoNothing({ target: [messages.senderId, messages.requestId] }).returning(fields);
    if (entry) {
      if (contact?.notificationOnly) {
        await tx.insert(staffNotifications).values({
          recipientId: peer,
          eventKey: 'staff-chat:' + entry.id,
          category: 'staff-message',
          title: 'Message from ' + sender.name,
          message: entry.body,
        });
      }
      return entry;
    }
    const [previous] = await tx.select({ ...fields, recipientId: messages.recipientId }).from(messages)
      .where(and(eq(messages.senderId, actor), eq(messages.requestId, requestId)));
    if (!previous || previous.recipientId !== peer || previous.body !== body) {
      throw new ChatError(409, 'This send request was already used for a different message.');
    }
    const { recipientId: _, ...result } = previous;
    return result;
  });
}));

router.patch('/threads/:peer/read', respond(async (req) => {
  const peer = z.uuid().parse(req.params.peer);
  const { ids } = z.object({ ids: z.array(z.uuid()).min(1).max(pageSize) }).parse(req.body);
  const actor = req.user!.id;
  return db.transaction(async (tx) => {
    const { contact } = await participants(tx, actor, peer);
    if (contact?.notificationOnly) return { read: 0 };
    const updated = await tx.update(messages).set({ readAt: new Date() }).where(and(
      eq(messages.recipientId, actor), eq(messages.senderId, peer), isNull(messages.readAt), inArray(messages.id, ids),
    )).returning({ id: messages.id });
    return { read: updated.length };
  });
}));

router.patch('/threads/:peer/messages/:id', respond(async (req) => {
  const actor = req.user!.id;
  const peer = uuid.parse(req.params.peer);
  const id = uuid.parse(req.params.id);
  const { body } = z.object({ body: messageBody }).parse(req.body);
  return db.transaction(async (tx) => {
    await participants(tx, actor, peer);
    const owned = ownMessage(actor, peer, id);
    const whereNotice = teacherNotice(peer, id);
    // Notification read receipts also lock the inbox row before the chat row.
    const [notice] = await tx.select({ id: staffNotifications.id }).from(staffNotifications).where(whereNotice).for('update');
    const [entry] = await tx.select(fields).from(messages).where(owned).for('update');
    if (!entry) throw new ChatError(404, 'This message is unavailable.');
    if (entry.body === body) return entry;
    const [edited] = await tx.update(messages).set({ body, editedAt: sql`now()` }).where(owned).returning(fields);
    if (notice) await tx.update(staffNotifications).set({ message: body }).where(whereNotice);
    await notifyChange(tx, actor, peer, id, false, Boolean(notice));
    return edited;
  });
}));

router.delete('/threads/:peer/messages/:id', respond(async (req) => {
  const actor = req.user!.id;
  const peer = uuid.parse(req.params.peer);
  const id = uuid.parse(req.params.id);
  return db.transaction(async (tx) => {
    await participants(tx, actor, peer);
    const owned = ownMessage(actor, peer, id);
    const [entry] = await tx.select({ requestId: messages.requestId }).from(messages).where(owned);
    if (!entry) throw new ChatError(404, 'This message is unavailable.');
    const digest = await lockSendRequest(tx, actor, entry.requestId);
    const notice = await tx.delete(staffNotifications).where(teacherNotice(peer, id)).returning({ id: staffNotifications.id });
    const [deleted] = await tx.delete(messages).where(owned).returning({ id: messages.id });
    if (deleted) {
      await tx.insert(staffChatConsumedRequests).values({ digest }).onConflictDoNothing();
      await notifyChange(tx, actor, peer, id, true, Boolean(notice.length));
    }
    return null;
  });
}));

export default router;

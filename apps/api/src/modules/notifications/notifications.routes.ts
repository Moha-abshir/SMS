import { Router } from 'express';
import { and, desc, eq, isNull, ne, sql, staffNotifications as inbox } from '@school/shared';
import { z } from 'zod';
import { db } from '../../config/db.js';
import { authenticate } from '../../middleware/auth.js';
import { logServerError } from '../../utils/publicError.js';
import { streamNotifications } from './notifications.stream.js';

const router = Router();
router.use(authenticate);

router.get('/stream', (req, res) => streamNotifications(req.user!.id, res));
router.get('/', async (req, res) => {
  const cursor = z.uuid().optional().safeParse(req.query.before);
  if (!cursor.success) {
    res.status(400).json({ success: false, message: 'Invalid notification page.' });
    return;
  }
  const owner = and(eq(inbox.recipientId, req.user!.id),
    req.user!.roleName === 'SECRETARY' ? ne(inbox.category, 'exams') : undefined);
  try {
    const [rows, [count]] = await Promise.all([
      db.select({
        id: inbox.id, category: inbox.category, title: inbox.title, message: inbox.message,
        href: inbox.href, actionLabel: inbox.actionLabel, createdAt: inbox.createdAt, readAt: inbox.readAt,
      }).from(inbox).where(and(owner, cursor.data ? sql`
        (${inbox.createdAt}, ${inbox.id}) < (
          SELECT n.created_at, n.id FROM staff_notifications n
          WHERE n.id=${cursor.data}::uuid AND n.recipient_id=${req.user!.id}::uuid
        )` : undefined)).orderBy(desc(inbox.createdAt), desc(inbox.id)).limit(26),
      db.select({ unread: sql<number>`count(*)::int` }).from(inbox).where(and(owner, isNull(inbox.readAt))),
    ]);
    res.json({ success: true, data: { items: rows.slice(0, 25), unread: count.unread, nextBefore: rows[25] ? rows[24].id : null } });
  } catch (error) {
    logServerError('Could not load notifications', error);
    res.status(500).json({ success: false, message: 'Could not load notifications.' });
  }
});

router.patch('/:id/read', async (req, res) => {
  const id = z.union([z.literal('all'), z.uuid()]).safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ success: false, message: 'Invalid notification.' });
    return;
  }
  try {
    const recipient = req.user!.id;
    await db.execute(sql`
      WITH marked AS (
        UPDATE staff_notifications
        SET read_at = now()
        WHERE recipient_id = ${recipient}::uuid AND read_at IS NULL
        ${id.data === 'all' ? sql`` : sql`AND id = ${id.data}::uuid`}
        RETURNING event_key, category, read_at
      )
      UPDATE staff_chat_messages AS message
      SET read_at = marked.read_at
      FROM marked
      WHERE message.recipient_id = ${recipient}::uuid
        AND message.read_at IS NULL
        AND marked.category = 'staff-message'
        AND marked.event_key = 'staff-chat:' || message.id::text
    `);
    res.status(204).end();
  } catch (error) {
    logServerError('Could not mark notifications read', error);
    res.status(500).json({ success: false, message: 'Could not mark notifications read.' });
  }
});

export default router;

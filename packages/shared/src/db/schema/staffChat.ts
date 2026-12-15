import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';

export const staffChatMessages = pgTable('staff_chat_messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  requestId: uuid('request_id').notNull(),
  senderId: uuid('sender_id').notNull().references(() => users.id),
  recipientId: uuid('recipient_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  readAt: timestamp('read_at', { withTimezone: true }),
  editedAt: timestamp('edited_at', { withTimezone: true }),
}, (table) => [
  check('staff_chat_participants_differ', sql`${table.senderId} <> ${table.recipientId}`),
  check('staff_chat_body_length', sql`char_length(${table.body}) BETWEEN 1 AND 2000`),
  uniqueIndex('staff_chat_sender_request_uq').on(table.senderId, table.requestId),
  index('staff_chat_thread_idx').on(table.senderId, table.recipientId, table.createdAt, table.id),
]);

// Unsend retains only a one-way request key to prevent a delayed send retry.
export const staffChatConsumedRequests = pgTable('staff_chat_consumed_requests', {
  digest: text('digest').primaryKey(),
});

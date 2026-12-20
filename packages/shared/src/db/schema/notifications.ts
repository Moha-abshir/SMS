import { sql } from 'drizzle-orm';
import { date, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { inventoryCheckouts } from './operations.js';
import { users } from './users.js';

export const staffNotifications = pgTable('staff_notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  recipientId: uuid('recipient_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  eventKey: text('event_key').notNull(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  href: text('href'),
  actionLabel: text('action_label'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  readAt: timestamp('read_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('staff_notifications_recipient_event_uq').on(table.recipientId, table.eventKey),
  index('staff_notifications_inbox_idx').on(table.recipientId, table.createdAt, table.id),
]);

export const staffNotificationDeadlines = pgTable('staff_notification_deadlines', {
  key: text('key').primaryKey(),
  kind: text('kind').notNull(),
  dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
  schoolDate: date('school_date'),
  checkoutId: uuid('checkout_id').references(() => inventoryCheckouts.id, { onDelete: 'cascade' }),
  processedAt: timestamp('processed_at', { withTimezone: true }),
}, (table) => [
  index('staff_notification_deadlines_due_idx').on(table.dueAt).where(sql`${table.processedAt} IS NULL`),
]);

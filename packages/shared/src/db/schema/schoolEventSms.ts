import { sql } from 'drizzle-orm';
import { guardians } from './admissions.js';
import { index, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import type { SchoolEventRecipientKind, SchoolEventMessage } from '../../types/schoolEvents.js';
import { schoolEvents } from './operations.js';
import { users } from './users.js';

export const schoolEventExternalContacts = pgTable('school_event_external_contacts', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 150 }).notNull(),
  phone: varchar('phone', { length: 20 }).notNull().unique(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
});

export const schoolEventNotices = pgTable('school_event_notices', {
  id: uuid('id').primaryKey(),
  eventId: uuid('event_id').notNull().references(() => schoolEvents.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  requestHash: text('request_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [index('school_event_notices_event_idx').on(table.eventId, table.createdAt)]);

export const schoolEventMessages = pgTable('school_event_messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  noticeId: uuid('notice_id').notNull().references(() => schoolEventNotices.id),
  contactId: uuid('contact_id').notNull(),
  kind: text('kind').$type<SchoolEventRecipientKind>().notNull(),
  name: text('name').notNull(),
  phone: varchar('phone', { length: 20 }).notNull(),
  message: text('message').notNull(),
  state: text('state').$type<SchoolEventMessage['state']>().default('PENDING').notNull(),
  leaseUntil: timestamp('lease_until', { withTimezone: true, mode: 'date' }),
  submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'date' }),
  transactionId: text('transaction_id'),
  deliveryStatus: text('delivery_status'),
  issue: text('issue'),
}, (table) => [
  unique('school_event_notice_phone_uq').on(table.noticeId, table.phone),
  index('school_event_messages_queue_idx').on(table.state, table.noticeId),
]);


export const schoolEventParentGroups = pgTable('school_event_parent_groups', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
}, (table) => [uniqueIndex('school_event_parent_group_name_uq').on(sql`lower(${table.name})`)]);

export const schoolEventParentGroupMembers = pgTable('school_event_parent_group_members', {
  groupId: uuid('group_id').notNull().references(() => schoolEventParentGroups.id, { onDelete: 'cascade' }),
  guardianId: uuid('guardian_id').notNull().references(() => guardians.id, { onDelete: 'cascade' }),
}, (table) => [primaryKey({ columns: [table.groupId, table.guardianId] })]);

import { index, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import type { ParentSmsReason } from '../../types/parentCommunication.js';
import { guardians, students } from './admissions.js';
import { smsStatusEnum } from './attendance.js';
import { users } from './users.js';

export const parentSmsMessages = pgTable('parent_sms_messages', {
  id: uuid('id').primaryKey(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  guardianId: uuid('guardian_id').notNull().references(() => guardians.id),
  guardianName: varchar('guardian_name', { length: 150 }).notNull(),
  phoneNumber: varchar('phone_number', { length: 20 }).notNull(),
  sentBy: uuid('sent_by').notNull().references(() => users.id),
  reason: text('reason').$type<ParentSmsReason>().notNull(),
  message: text('message').notNull(),
  status: smsStatusEnum('status').default('PENDING').notNull(),
  transactionId: text('transaction_id'),
  deliveryStatus: text('delivery_status'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [index('parent_sms_student_created_at_idx').on(table.studentId, table.createdAt)]);

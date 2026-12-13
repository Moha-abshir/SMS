import { index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { examinations } from './academics.js';
import { classes, guardians, students } from './admissions.js';
import { users } from './users.js';

export const examResultSmsJobs = pgTable('exam_result_sms_jobs', {
  examId: uuid('exam_id').primaryKey().references(() => examinations.id),
  requestedBy: uuid('requested_by').notNull().references(() => users.id),
  state: text('state').$type<'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED'>().default('QUEUED').notNull(),
  leaseToken: uuid('lease_token'),
  leaseUntil: timestamp('lease_until', { withTimezone: true, mode: 'date' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
});

export const examResultSmsItems = pgTable('exam_result_sms_items', {
  examId: uuid('exam_id').notNull().references(() => examResultSmsJobs.examId, { onDelete: 'cascade' }),
  studentId: uuid('student_id').notNull().references(() => students.id),
  studentName: text('student_name').notNull(),
  classId: uuid('class_id').notNull().references(() => classes.id),
  className: text('class_name').notNull(),
  gradeOrder: integer('grade_order').notNull(),
  sequence: integer('sequence').notNull(),
  guardianId: uuid('guardian_id').references(() => guardians.id),
  phone: text('phone'),
  message: text('message'),
  state: text('state').$type<'PENDING' | 'SENDING' | 'SUBMITTED' | 'SKIPPED' | 'UNCONFIRMED'>().notNull(),
  issue: text('issue'),
  transactionId: text('transaction_id'),
}, (table) => [
  primaryKey({ columns: [table.examId, table.studentId] }),
  index('exam_result_sms_queue_idx').on(table.examId, table.state, table.sequence),
]);

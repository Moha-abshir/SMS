import { sql } from 'drizzle-orm';
import { date, index, numeric, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import type { FeeIntakeStatus, IntakePaymentMethod } from '../../types/feePaymentIntake.js';
import { academicTerms } from './academics.js';
import { guardians, students } from './admissions.js';
import { feePayments } from './finance.js';
import { users } from './users.js';

export const feePaymentIntakes = pgTable('fee_payment_intakes', {
  id: uuid('id').primaryKey(),
  studentId: uuid('student_id').notNull().references(() => students.id),
  guardianId: uuid('guardian_id').notNull().references(() => guardians.id),
  termId: uuid('term_id').notNull().references(() => academicTerms.id),
  submittedBy: uuid('submitted_by').notNull().references(() => users.id),
  amount: numeric('amount', { precision: 10, scale: 2 }).notNull(),
  paymentDate: date('payment_date').notNull(),
  paymentMethod: text('payment_method').$type<IntakePaymentMethod>().notNull(),
  reference: varchar('reference', { length: 50 }),
  proofDetails: text('proof_details'),
  fingerprint: varchar('fingerprint', { length: 64 }).notNull(),
  status: text('status').$type<FeeIntakeStatus>().default('PENDING').notNull(),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
  decisionReason: text('decision_reason'),
  receiptId: uuid('receipt_id').references(() => feePayments.id),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
  index('fee_intakes_creator_idx').on(table.submittedBy, table.createdAt),
  index('fee_intakes_status_idx').on(table.status, table.createdAt),
  uniqueIndex('fee_intakes_mpesa_reference_uq').on(table.reference)
    .where(sql`${table.paymentMethod} = 'MANUAL_MPESA' AND ${table.status} <> 'DECLINED'`),
]);

import { sql } from '@school/shared';
import { db } from './db.js';

export async function initializeFeePaymentIntakeSchema() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('fee-payment-intake-schema', 0))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS fee_payment_intakes (
      id uuid PRIMARY KEY,
      student_id uuid NOT NULL REFERENCES students(id),
      guardian_id uuid NOT NULL REFERENCES guardians(id),
      term_id uuid NOT NULL REFERENCES academic_terms(id),
      submitted_by uuid NOT NULL REFERENCES users(id),
      amount numeric(10, 2) NOT NULL,
      payment_date date NOT NULL,
      payment_method text NOT NULL,
      reference varchar(50),
      proof_details text,
      fingerprint varchar(64) NOT NULL,
      status text NOT NULL DEFAULT 'PENDING',
      decided_by uuid REFERENCES users(id),
      decided_at timestamptz,
      decision_reason text,
      receipt_id uuid REFERENCES fee_payments(id),
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS fee_intakes_creator_idx ON fee_payment_intakes (submitted_by, created_at)`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS fee_intakes_status_idx ON fee_payment_intakes (status, created_at)`);
    await tx.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS fee_intakes_mpesa_reference_uq ON fee_payment_intakes (reference)
      WHERE payment_method = 'MANUAL_MPESA' AND status <> 'DECLINED'`);
  });
}

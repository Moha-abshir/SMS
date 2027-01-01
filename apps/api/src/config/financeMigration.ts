import { db } from './db.js';
import { sql } from '@school/shared';
/** Finance integrity migration 2026-11-22. Additive, rerunnable; never merges old financial records. */
export async function initializeFinanceSchema() {
  await db.execute(
    sql`ALTER TABLE fee_structures ADD COLUMN IF NOT EXISTS approved_by_id uuid REFERENCES users(id), ADD COLUMN IF NOT EXISTS approved_at timestamptz`,
  );
  await db.execute(
    sql`ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS request_key uuid, ADD COLUMN IF NOT EXISTS request_fingerprint varchar(64), ADD COLUMN IF NOT EXISTS balance_after_payment numeric(16,2)`,
  );
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS fee_payments_request_key_uq ON fee_payments(request_key)`,
  );
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS payment_request_keys (request_key uuid PRIMARY KEY, payment_id uuid NOT NULL REFERENCES fee_payments(id), actor_id uuid NOT NULL REFERENCES users(id), fingerprint varchar(64) NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
  );
  await db.execute(sql`ALTER TABLE fee_payments ALTER COLUMN paid_by TYPE varchar(200)`);
  // Parent payments and allocation rows are additive; historical receipts are never rewritten.
  await db.execute(sql`CREATE TABLE IF NOT EXISTS parent_fee_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),parent_id uuid NOT NULL REFERENCES guardians(id),term_id uuid NOT NULL REFERENCES academic_terms(id),amount numeric(10,2) NOT NULL,payment_method payment_method NOT NULL,mpesa_ref_code varchar(50),actor_id uuid NOT NULL REFERENCES users(id),fingerprint varchar(64) NOT NULL,payment_date timestamptz NOT NULL,notes text,created_at timestamptz NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS parent_fee_payments_mpesa_uq ON parent_fee_payments(mpesa_ref_code) WHERE mpesa_ref_code IS NOT NULL`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS parent_fee_payment_keys(request_key uuid PRIMARY KEY,group_id uuid NOT NULL REFERENCES parent_fee_payments(id),actor_id uuid NOT NULL REFERENCES users(id),fingerprint varchar(64) NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`);
  await db.execute(sql`ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS parent_payment_id uuid REFERENCES parent_fee_payments(id),ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES guardians(id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fee_payment_allocations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),payment_id uuid NOT NULL REFERENCES fee_payments(id),bill_id uuid NOT NULL REFERENCES student_bills(id),amount numeric(10,2) NOT NULL CHECK(amount>0))`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS fee_payment_allocations_payment_bill_uq ON fee_payment_allocations(payment_id,bill_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS fee_payment_allocations_bill_idx ON fee_payment_allocations(bill_id)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fee_deferrals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),student_id uuid NOT NULL REFERENCES students(id),term_id uuid NOT NULL REFERENCES academic_terms(id),amount numeric(10,2) NOT NULL,approved_amount numeric(10,2),status varchar(20) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),reason text,requested_by_id uuid NOT NULL REFERENCES users(id),decided_by_id uuid REFERENCES users(id),decided_at timestamptz,created_at timestamptz NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS fee_deferrals_pending_uq ON fee_deferrals(student_id,term_id) WHERE status='PENDING'`);
  await db.execute(sql`ALTER TABLE fee_deferrals ADD COLUMN IF NOT EXISTS decision_reason text,ADD COLUMN IF NOT EXISTS until_year integer,ADD COLUMN IF NOT EXISTS until_term integer`);
  const duplicates = await db.execute(
    sql`SELECT 'bills' AS kind FROM student_bills WHERE deleted_at IS NULL GROUP BY student_id,term_id HAVING count(*)>1 UNION ALL SELECT 'level fees' FROM fee_structures WHERE deleted_at IS NULL AND class_id IS NULL GROUP BY term_id,level_category HAVING count(*)>1 UNION ALL SELECT 'class fees' FROM fee_structures WHERE deleted_at IS NULL AND class_id IS NOT NULL GROUP BY term_id,class_id HAVING count(*)>1 LIMIT 1`,
  );
  if (duplicates.length)
    throw Object.assign(
      new Error(
        'Finance migration stopped: duplicate active bills or fee structures require review. No records were merged or deleted.',
      ),
      { code: 'FINANCE_DUPLICATES' },
    );
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS student_bills_active_student_term_uq ON student_bills(student_id,term_id) WHERE deleted_at IS NULL`,
  );
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS fee_structures_active_level_uq ON fee_structures(term_id,level_category) WHERE deleted_at IS NULL AND class_id IS NULL`,
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS fee_payments_mpesa_ref_upper_idx ON fee_payments (upper(trim(mpesa_ref_code))) WHERE mpesa_ref_code IS NOT NULL AND deleted_at IS NULL`,
  );
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS fee_structures_active_class_uq ON fee_structures(term_id,class_id) WHERE deleted_at IS NULL AND class_id IS NOT NULL`,
  );
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS fee_waivers(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      student_id uuid NOT NULL REFERENCES students(id),
      term_id uuid NOT NULL REFERENCES academic_terms(id),
      bill_id uuid REFERENCES student_bills(id),
      category varchar(40) NOT NULL CHECK(category IN ('ORPHAN_NEEDY','STAFF_CHILD','SIBLING_DISCOUNT','SCHOLARSHIP','OTHER')),
      amount numeric(10,2) NOT NULL CHECK(amount > 0),
      approved_amount numeric(10,2),
      status varchar(20) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),
      reason text NOT NULL,
      decision_reason text,
      requested_by_id uuid NOT NULL REFERENCES users(id),
      decided_by_id uuid REFERENCES users(id),
      decided_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )`,
  );
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS fee_waivers_pending_uq ON fee_waivers(student_id,term_id) WHERE status='PENDING'`,
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS fee_waivers_student_id_idx ON fee_waivers(student_id)`,
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS fee_waivers_status_idx ON fee_waivers(status)`,
  );
  await db.execute(
    sql`ALTER TABLE system_settings
      ADD COLUMN IF NOT EXISTS expense_approval_threshold numeric(10,2),
      ADD COLUMN IF NOT EXISTS auto_fee_receipt_sms boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS lower_logo_url text`,
  );
  // Idempotent NOT VALID CHECK constraints protect future writes without rejecting legacy rows.
  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fee_payments_amount_paid_pos_chk') THEN
        ALTER TABLE fee_payments ADD CONSTRAINT fee_payments_amount_paid_pos_chk CHECK (amount_paid > 0) NOT VALID;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'parent_fee_payments_amount_pos_chk') THEN
        ALTER TABLE parent_fee_payments ADD CONSTRAINT parent_fee_payments_amount_pos_chk CHECK (amount > 0) NOT VALID;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'student_bills_billed_nonneg_chk') THEN
        ALTER TABLE student_bills ADD CONSTRAINT student_bills_billed_nonneg_chk CHECK (billed_amount >= 0) NOT VALID;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fee_structures_total_nonneg_chk') THEN
        ALTER TABLE fee_structures ADD CONSTRAINT fee_structures_total_nonneg_chk CHECK (total_amount >= 0) NOT VALID;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fee_deferrals_amount_pos_chk') THEN
        ALTER TABLE fee_deferrals ADD CONSTRAINT fee_deferrals_amount_pos_chk CHECK (amount > 0) NOT VALID;
      END IF;
    END $$
  `);
}

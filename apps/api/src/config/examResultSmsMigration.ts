import { sql } from '@school/shared';
import { db } from './db.js';

export async function initializeExamResultSmsSchema() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS exam_result_sms_jobs (
      exam_id uuid PRIMARY KEY REFERENCES examinations(id),
      requested_by uuid NOT NULL REFERENCES users(id),
      state text NOT NULL DEFAULT 'QUEUED',
      lease_token uuid,
      lease_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS exam_result_sms_items (
      exam_id uuid NOT NULL REFERENCES exam_result_sms_jobs(exam_id) ON DELETE CASCADE,
      student_id uuid NOT NULL REFERENCES students(id),
      student_name text NOT NULL,
      class_id uuid NOT NULL REFERENCES classes(id),
      class_name text NOT NULL,
      grade_order integer NOT NULL,
      sequence integer NOT NULL,
      guardian_id uuid REFERENCES guardians(id),
      phone text,
      message text,
      state text NOT NULL,
      issue text,
      transaction_id text,
      PRIMARY KEY (exam_id, student_id)
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS exam_result_sms_queue_idx ON exam_result_sms_items (exam_id, state, sequence)`);
}

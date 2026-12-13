import { sql } from '@school/shared';
import { db } from './db.js';

export async function initializeParentCommunicationSchema() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS parent_sms_messages (
      id uuid PRIMARY KEY,
      student_id uuid NOT NULL REFERENCES students(id),
      guardian_id uuid NOT NULL REFERENCES guardians(id),
      guardian_name varchar(150) NOT NULL,
      phone_number varchar(20) NOT NULL,
      sent_by uuid NOT NULL REFERENCES users(id),
      reason text NOT NULL,
      message text NOT NULL,
      status sms_status NOT NULL DEFAULT 'PENDING',
      transaction_id text,
      delivery_status text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS parent_sms_student_created_at_idx ON parent_sms_messages (student_id, created_at)`);
}

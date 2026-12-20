import { initializeStaffChatSchema } from '../modules/staff-chat/staffChat.schema.js';
import { initializeNotificationSchema } from '../modules/notifications/notifications.schema.js';
import { CurrentFeesService } from '../modules/finance/currentFees.service.js';
import { initializeBursarSchema } from './bursarMigration.js';
import { initializeFeePaymentIntakeSchema } from './feePaymentIntakeMigration.js';
import { initializeFinanceSchema } from './financeMigration.js';
import { initializeSecretarySchema } from './secretaryMigration.js';
import { initializeParentCommunicationSchema } from './parentCommunicationMigration.js';
import { initializeSchoolEventSchema } from './schoolEventSmsMigration.js';
import { initializeExamResultSmsSchema } from './examResultSmsMigration.js';
import { db } from './db.js';
import { sql } from '@school/shared';

export async function initializeDatabaseTables() {
  // Required schema must be ready before the API accepts requests. Do not
  // silently start a new deployment that cannot read its examination records.
  await db.execute(sql`ALTER TABLE "examinations" ADD COLUMN IF NOT EXISTS "schedule_config" jsonb`);
  await db.execute(sql`ALTER TABLE "examinations" ADD COLUMN IF NOT EXISTS "excluded_class_ids" jsonb NOT NULL DEFAULT '[]'::jsonb`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS exam_candidate_rosters (
      exam_id uuid PRIMARY KEY REFERENCES examinations(id) ON DELETE CASCADE,
      candidates jsonb NOT NULL
    )
  `);
  await db.execute(sql`ALTER TABLE "students" ALTER COLUMN "assessment_number" DROP NOT NULL`);
  await db.execute(sql`ALTER TABLE "mark_submissions" ADD COLUMN IF NOT EXISTS "forwarded_to_deputy_at" timestamptz`);
  await db.execute(sql`ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "email_delivery_status" varchar(20)`);
  await initializeFinanceSchema();
  await initializeFeePaymentIntakeSchema();
  await initializeBursarSchema();
  await initializeSecretarySchema();
  await initializeParentCommunicationSchema();
  await initializeExamResultSmsSchema();
  await initializeSchoolEventSchema();
  await initializeNotificationSchema();
  await initializeStaffChatSchema();

  // Ensure leave out sheet specific fields exist
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "visitor_logs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "full_name" varchar(150) NOT NULL,
      "phone_number" varchar(30) NOT NULL,
      "purpose" text NOT NULL,
      "visit_date" date NOT NULL,
      "id_number" varchar(50),
      "organization" varchar(150),
      "person_visited" varchar(150),
      "time_in" varchar(20),
      "time_out" varchar(20),
      "notes" text,
      "recorded_by_id" uuid NOT NULL REFERENCES "users"("id"),
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      "deleted_at" timestamp with time zone
    );
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "visitor_logs_visit_date_idx" ON "visitor_logs" ("visit_date")`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "visitor_logs_created_at_idx" ON "visitor_logs" ("created_at")`);
  await db.execute(sql`
    ALTER TABLE "teacher_leave_requests"
    ADD COLUMN IF NOT EXISTS "departure_time" varchar(50),
    ADD COLUMN IF NOT EXISTS "duration" varchar(100),
    ADD COLUMN IF NOT EXISTS "standing_in_teacher_id" uuid,
    ADD COLUMN IF NOT EXISTS "deputy_reason" text,
    ADD COLUMN IF NOT EXISTS "head_teacher_reason" text,
    ADD COLUMN IF NOT EXISTS "reasons_json" text;
  `);

  await CurrentFeesService.synchronize();
  const [subjects] = await db.execute<{ count: string }>(sql`
    SELECT count(*) AS count FROM subjects WHERE deleted_at IS NULL
  `);
  if (Number(subjects.count) === 0) {
    const { seedSubjects } = await import('../scripts/seed-subjects.js');
    await seedSubjects();
  }
}

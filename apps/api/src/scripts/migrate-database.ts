import { sql } from '@school/shared';
import { closeDatabase, db } from '../config/db.js';
import { initializeDatabaseTables } from '../config/initDb.js';
import { initializeFinanceSchema } from '../config/financeMigration.js';
import { initializeBursarSchema } from '../config/bursarMigration.js';
import { initializeStaffChatMutations } from '../modules/staff-chat/staffChat.schema.js';
import { initializeSchoolEventParentGroups } from '../config/schoolEventSmsMigration.js';
import { initializeNotificationSchema } from '../modules/notifications/notifications.schema.js';
import { logServerError } from '../utils/publicError.js';

// Keep applied versions stable. Append new migrations when the deployed
// schema changes. The baseline upgrades an existing Drizzle schema.
const migrations = [
  { version: '001-runtime-schema', run: initializeDatabaseTables },
  { version: '002-staff-chat-mutations', run: initializeStaffChatMutations },
  { version: '003-school-event-parent-groups', run: initializeSchoolEventParentGroups },
  {
    version: '004-receipt-class-snapshots',
    run: () => db.execute(sql`
      ALTER TABLE fee_payments
        ADD COLUMN IF NOT EXISTS receipt_class_name varchar(50),
        ADD COLUMN IF NOT EXISTS receipt_level_category level_category
    `),
  },
  {
    version: '005-year-end-promotions',
    run: () => db.execute(sql`
      CREATE TABLE IF NOT EXISTS year_end_promotions (
        from_year integer PRIMARY KEY,
        to_year integer NOT NULL,
        approved_by_id uuid NOT NULL REFERENCES users(id),
        completed_at timestamptz NOT NULL DEFAULT now(),
        placements jsonb NOT NULL,
        class_teachers jsonb NOT NULL
      )
    `),
  },
  {
    version: '006-single-current-term',
    run: async () => {
      await db.execute(sql`
        WITH keeper AS (
          SELECT t.id
          FROM academic_terms t
          LEFT JOIN system_settings s ON s.deleted_at IS NULL
          WHERE t.is_current = true AND t.deleted_at IS NULL
          ORDER BY (t.year = s.current_academic_year) DESC NULLS LAST, t.year DESC, t.term_number DESC
          LIMIT 1
        )
        UPDATE academic_terms
        SET is_current = false, updated_at = now()
        WHERE is_current = true AND deleted_at IS NULL
          AND id NOT IN (SELECT id FROM keeper)
      `);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS academic_terms_single_current_uq
          ON academic_terms (is_current)
          WHERE is_current = true AND deleted_at IS NULL
      `);
    },
  },
  {
    version: '007-pending-graduation-status',
    run: () => db.execute(sql`
      ALTER TYPE student_status ADD VALUE IF NOT EXISTS 'PENDING_GRADUATION'
    `),
  },
  {
    version: '008-exam-excluded-classes',
    run: () => db.execute(sql`
      ALTER TABLE examinations
        ADD COLUMN IF NOT EXISTS excluded_class_ids jsonb NOT NULL DEFAULT '[]'::jsonb
    `),
  },
  {
    version: '009-visitor-logbook',
    run: async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS visitor_logs (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          full_name varchar(150) NOT NULL,
          phone_number varchar(30) NOT NULL,
          purpose text NOT NULL,
          visit_date date NOT NULL,
          id_number varchar(50),
          organization varchar(150),
          person_visited varchar(150),
          time_in varchar(20),
          time_out varchar(20),
          notes text,
          recorded_by_id uuid NOT NULL REFERENCES users(id),
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS visitor_logs_visit_date_idx ON visitor_logs(visit_date)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS visitor_logs_created_at_idx ON visitor_logs(created_at)`);
    },
  },
  {
    version: '010-student-transfer-requests',
    run: async () => {
      await db.execute(sql`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transfer_request_status') THEN
            CREATE TYPE transfer_request_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
          END IF;
        END $$
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS student_transfer_requests (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
          requested_by_id uuid NOT NULL REFERENCES users(id),
          reason text NOT NULL,
          destination_school varchar(150),
          status transfer_request_status NOT NULL DEFAULT 'PENDING',
          reviewed_by_id uuid REFERENCES users(id),
          reviewed_at timestamptz,
          decision_reason text,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS student_transfer_requests_status_idx ON student_transfer_requests(status)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS student_transfer_requests_student_id_idx ON student_transfer_requests(student_id)`);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS student_transfer_requests_single_pending_uq
          ON student_transfer_requests(student_id)
          WHERE status = 'PENDING' AND deleted_at IS NULL
      `);
    },
  },
  {
    version: '011-notification-action-labels',
    run: initializeNotificationSchema,
  },
  {
    version: '012-user-delegated-permissions',
    run: async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS user_delegated_permissions (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          permission_code varchar(100) NOT NULL,
          granted_by_id uuid NOT NULL REFERENCES users(id),
          created_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS user_delegated_permissions_user_code_uq
          ON user_delegated_permissions(user_id, permission_code)
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS user_delegated_permissions_user_id_idx
          ON user_delegated_permissions(user_id)
      `);
    },
  },
  {
    version: '013-attendance-2pm-headteacher-notifications',
    run: initializeNotificationSchema,
  },
  {
    version: '014-timetable-level-schedules',
    run: () => db.execute(sql`
      ALTER TABLE timetable_settings
        ADD COLUMN IF NOT EXISTS level_schedules jsonb
    `),
  },
  {
    version: '015-unique-active-class-teacher',
    run: async () => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('school.class_teacher_allocation', 'on', true)`);
        await tx.execute(sql`
          WITH ranked AS (
            SELECT id,
                   ROW_NUMBER() OVER (
                     PARTITION BY class_teacher_id
                     ORDER BY numeric_order ASC, created_at ASC, id ASC
                   ) AS rn
            FROM classes
            WHERE class_teacher_id IS NOT NULL AND deleted_at IS NULL
          )
          UPDATE classes
          SET class_teacher_id = NULL, updated_at = now()
          WHERE id IN (SELECT id FROM ranked WHERE rn > 1)
        `);
        await tx.execute(sql`
          CREATE UNIQUE INDEX IF NOT EXISTS classes_unique_active_class_teacher_uq
            ON classes (class_teacher_id)
            WHERE class_teacher_id IS NOT NULL AND deleted_at IS NULL
        `);
      });
    },
  },
  {
    version: '016-leave-invigilation-conflict-notifications',
    run: initializeNotificationSchema,
  },
  {
    version: '017-exam-scores-is-absent',
    run: async () => {
      await db.execute(sql`
        ALTER TABLE exam_scores
          ADD COLUMN IF NOT EXISTS is_absent boolean NOT NULL DEFAULT false
      `);
      await db.execute(sql`
        ALTER TABLE exam_scores
          ALTER COLUMN marks_obtained DROP NOT NULL
      `);
    },
  },
  {
    version: '018-exam-assignment-subject-notifications',
    run: initializeNotificationSchema,
  },
  {
    version: '019-exam-deploy-notifications',
    run: initializeNotificationSchema,
  },
  {
    version: '020-pending-next-exam-targets',
    run: async () => {
      await db.execute(sql`
        ALTER TABLE class_exam_targets
          ALTER COLUMN exam_id DROP NOT NULL
      `);
      await db.execute(sql`
        ALTER TABLE subject_exam_targets
          ALTER COLUMN exam_id DROP NOT NULL
      `);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS class_exam_targets_pending_class_uq
          ON class_exam_targets (class_id)
          WHERE exam_id IS NULL AND deleted_at IS NULL
      `);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS subject_exam_targets_pending_class_subject_uq
          ON subject_exam_targets (class_id, subject_id)
          WHERE exam_id IS NULL AND deleted_at IS NULL
      `);
    },
  },
  {
    version: '021-cat-scores-is-absent',
    run: async () => {
      await db.execute(sql`
        ALTER TABLE cat_scores
          ADD COLUMN IF NOT EXISTS is_absent boolean NOT NULL DEFAULT false
      `);
      await db.execute(sql`
        ALTER TABLE cat_scores
          ALTER COLUMN marks_obtained DROP NOT NULL
      `);
    },
  },
  {
    version: '022-finance-waivers-approvals-and-triggers',
    run: async () => {
      await initializeFinanceSchema();
      await initializeBursarSchema();
      await initializeNotificationSchema();
    },
  },
  {
    version: '023-lower-primary-school-logo',
    run: async () => {
      await db.execute(sql`
        ALTER TABLE system_settings
          ADD COLUMN IF NOT EXISTS lower_logo_url text
      `);
    },
  },
];

async function migrate() {
  // The lock spans the existing initializers, some of which own their own
  // transactions. Record each version only after all its steps succeed.
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('school-schema-migrations', 0))`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS school_schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const applied = await tx.execute<{ version: string }>(sql`SELECT version FROM school_schema_migrations`);
    const versions = new Set(applied.map((row) => row.version));
    for (const migration of migrations) {
      if (versions.has(migration.version)) continue;
      await migration.run();
      await tx.execute(sql`INSERT INTO school_schema_migrations (version) VALUES (${migration.version})`);
      console.log('Applied database migration ' + migration.version);
    }
  });
}

try {
  await migrate();
} catch (error) {
  logServerError('Database migration failed', error);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}

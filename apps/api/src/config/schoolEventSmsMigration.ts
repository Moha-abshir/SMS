import { sql } from '@school/shared';
import { db } from './db.js';

export async function initializeSchoolEventSchema() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('school-event-sms-schema', 0))`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS school_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        title varchar(200) NOT NULL,
        description text,
        event_type varchar(50) NOT NULL,
        event_date date NOT NULL,
        start_time varchar(20),
        end_time varchar(20),
        location varchar(150),
        created_by_id uuid NOT NULL REFERENCES users(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz
      )`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS school_events_event_date_idx ON school_events (event_date)`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS school_event_external_contacts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(150) NOT NULL,
        phone varchar(20) NOT NULL UNIQUE,
        created_by uuid NOT NULL REFERENCES users(id)
      )`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS school_event_notices (
        id uuid PRIMARY KEY,
        event_id uuid NOT NULL REFERENCES school_events(id),
        created_by uuid NOT NULL REFERENCES users(id),
        request_hash text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS school_event_notices_event_idx ON school_event_notices (event_id, created_at)`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS school_event_messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        notice_id uuid NOT NULL REFERENCES school_event_notices(id),
        contact_id uuid NOT NULL,
        kind text NOT NULL,
        name text NOT NULL,
        phone varchar(20) NOT NULL,
        message text NOT NULL,
        state text NOT NULL DEFAULT 'PENDING',
        lease_until timestamptz,
        submitted_at timestamptz,
        transaction_id text,
        delivery_status text,
        issue text,
        CONSTRAINT school_event_notice_phone_uq UNIQUE (notice_id, phone)
      )`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS school_event_messages_queue_idx ON school_event_messages (state, notice_id)`);
  });
}

export async function initializeSchoolEventParentGroups() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS school_event_parent_groups (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(100) NOT NULL,
        created_by uuid NOT NULL REFERENCES users(id)
      )
    `);
    await tx.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS school_event_parent_group_name_uq ON school_event_parent_groups (lower(name))`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS school_event_parent_group_members (
        group_id uuid NOT NULL REFERENCES school_event_parent_groups(id) ON DELETE CASCADE,
        guardian_id uuid NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
        PRIMARY KEY (group_id, guardian_id)
      )
    `);
  });
}

import { sql } from '@school/shared';
import { db } from '../../config/db.js';

export async function initializeStaffChatSchema() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('staff-chat-schema', 0))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS staff_chat_messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      request_id uuid NOT NULL,
      sender_id uuid NOT NULL REFERENCES users(id),
      recipient_id uuid NOT NULL REFERENCES users(id),
      body text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      read_at timestamptz,
      CONSTRAINT staff_chat_participants_differ CHECK (sender_id <> recipient_id),
      CONSTRAINT staff_chat_body_length CHECK (char_length(body) BETWEEN 1 AND 2000)
    )`);
    await tx.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS staff_chat_sender_request_uq ON staff_chat_messages(sender_id, request_id)`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS staff_chat_thread_idx ON staff_chat_messages(sender_id, recipient_id, created_at, id)`);
    await tx.execute(sql`
      CREATE OR REPLACE FUNCTION broadcast_staff_chat() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        PERFORM pg_notify('staff_notification_events', json_build_object(
          'kind', 'staff-chat', 'recipientId', NEW.recipient_id, 'resourceId', NEW.sender_id
        )::text);
        IF TG_OP = 'INSERT' OR OLD.read_at IS DISTINCT FROM NEW.read_at THEN
          PERFORM pg_notify('staff_notification_events', json_build_object(
            'kind', 'staff-chat', 'recipientId', NEW.sender_id, 'resourceId', NEW.recipient_id
          )::text);
        END IF;
        RETURN NEW;
      END
      $fn$
    `);
    await tx.execute(sql`DROP TRIGGER IF EXISTS broadcast_staff_chat ON staff_chat_messages`);
    await tx.execute(sql`CREATE TRIGGER broadcast_staff_chat AFTER INSERT OR UPDATE OF read_at ON staff_chat_messages
      FOR EACH ROW EXECUTE FUNCTION broadcast_staff_chat()`);
  });
}

export async function initializeStaffChatMutations() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`ALTER TABLE staff_chat_messages ADD COLUMN IF NOT EXISTS edited_at timestamptz`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS staff_chat_consumed_requests (
      digest text PRIMARY KEY
    )`);
  });
}

import { installNotificationDeadlines } from './deadlines.triggers.js';
import { installCommunicationNotifications } from './communications.triggers.js';
import { installExamNotifications } from './exams.triggers.js';
import { installTeachingNotifications } from './teaching.triggers.js';
import { installOfficeNotifications } from './office.triggers.js';
import { sql } from '@school/shared';
import { db } from '../../config/db.js';

export async function initializeNotificationSchema() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('staff-notifications-schema', 0))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS staff_notifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_key text NOT NULL,
      category text NOT NULL,
      title text NOT NULL,
      message text NOT NULL,
      href text,
      action_label text,
      created_at timestamptz NOT NULL DEFAULT now(),
      read_at timestamptz
    )`);
    await tx.execute(sql`ALTER TABLE staff_notifications ADD COLUMN IF NOT EXISTS action_label text`);
    await tx.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS staff_notifications_recipient_event_uq ON staff_notifications (recipient_id, event_key)`);
    await tx.execute(sql`CREATE INDEX IF NOT EXISTS staff_notifications_inbox_idx ON staff_notifications (recipient_id, created_at, id)`);
    await tx.execute(sql`DROP FUNCTION IF EXISTS notify_staff(uuid[], text, text, text, text, text)`);
    await tx.execute(sql`
      CREATE OR REPLACE FUNCTION notify_staff(
        recipients uuid[], event_key text, category text, title text, message text, href text, action_label text DEFAULT NULL
      ) RETURNS void LANGUAGE sql AS $fn$
        INSERT INTO staff_notifications(recipient_id, event_key, category, title, message, href, action_label)
        SELECT u.id, $2, $3, $4, left($5, 450), $6, $7 FROM users u
        WHERE u.id = ANY($1) AND u.is_active AND u.deleted_at IS NULL
        ON CONFLICT DO NOTHING
      $fn$
    `);
    await tx.execute(sql`
      CREATE OR REPLACE FUNCTION notification_role_users(VARIADIC role_names text[])
      RETURNS uuid[] LANGUAGE sql STABLE AS $fn$
        SELECT coalesce(array_agg(u.id), ARRAY[]::uuid[])
        FROM users u JOIN roles r ON r.id = u.role_id
        WHERE r.name = ANY(role_names) AND r.deleted_at IS NULL AND u.is_active AND u.deleted_at IS NULL
      $fn$
    `);
    await tx.execute(sql`
      CREATE OR REPLACE FUNCTION broadcast_staff_notification() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        PERFORM pg_notify('staff_notification_events', json_build_object(
          'recipientId', NEW.recipient_id, 'kind', CASE WHEN TG_OP = 'INSERT' THEN 'new' ELSE 'read' END
        )::text);
        RETURN NEW;
      END
      $fn$
    `);
    await tx.execute(sql`DROP TRIGGER IF EXISTS broadcast_staff_notification ON staff_notifications`);
    await tx.execute(sql`CREATE TRIGGER broadcast_staff_notification AFTER INSERT OR UPDATE OF read_at ON staff_notifications
      FOR EACH ROW EXECUTE FUNCTION broadcast_staff_notification()`);
    await installTeachingNotifications(tx);
    await installOfficeNotifications(tx);
    await installExamNotifications(tx);
    await installCommunicationNotifications(tx);
    await installNotificationDeadlines(tx);
  });
}

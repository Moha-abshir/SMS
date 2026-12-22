import { sql } from '@school/shared';
import type { FinanceTransaction } from '../finance/financeRules.js';
import { installNotificationTrigger } from './notifications.triggers.js';

export async function installNotificationDeadlines(tx: FinanceTransaction) {
  await tx.execute(sql`ALTER TABLE inventory_checkouts ADD COLUMN IF NOT EXISTS recipient_id uuid REFERENCES users(id) ON DELETE SET NULL`);
  await tx.execute(sql`CREATE TABLE IF NOT EXISTS staff_notification_deadlines (
    key text PRIMARY KEY,
    kind text NOT NULL,
    due_at timestamptz NOT NULL,
    school_date date,
    checkout_id uuid REFERENCES inventory_checkouts(id) ON DELETE CASCADE,
    processed_at timestamptz
  )`);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS staff_notification_deadlines_due_idx ON staff_notification_deadlines(due_at) WHERE processed_at IS NULL`);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION plan_attendance_notifications() RETURNS void LANGUAGE plpgsql AS $fn$
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended('staff-notification-deadlines',0));
      DELETE FROM staff_notification_deadlines WHERE kind IN ('attendance-teacher','attendance-deputy','attendance-headteacher-2pm') AND processed_at IS NULL
        AND school_date >= (now() AT TIME ZONE 'Africa/Nairobi')::date;
      INSERT INTO staff_notification_deadlines(key, kind, due_at, school_date)
      SELECT stage.kind || ':' || dates.school_date, stage.kind,
        (dates.school_date + calendar.dismissal + stage.delay) AT TIME ZONE 'Africa/Nairobi', dates.school_date
      FROM academic_terms t JOIN system_settings school ON school.current_academic_year=t.year
      LEFT JOIN timetable_settings cfg ON cfg.academic_year=t.year AND cfg.term=t.term_number AND cfg.is_active AND cfg.deleted_at IS NULL
      CROSS JOIN LATERAL generate_series(
        greatest(t.start_date,(now() AT TIME ZONE 'Africa/Nairobi')::date), t.end_date, interval '1 day'
      ) day
      CROSS JOIN LATERAL (SELECT day::date AS school_date) dates
      CROSS JOIN LATERAL (SELECT CASE
        WHEN extract(isodow FROM day)=5 AND cfg.friday_schedule->>'isSpecial' = 'true'
          AND coalesce(cfg.friday_schedule->>'afternoonDismissalTime', cfg.friday_schedule->>'fridayDismissalTime') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          THEN coalesce(cfg.friday_schedule->>'afternoonDismissalTime', cfg.friday_schedule->>'fridayDismissalTime')::time
        WHEN cfg.end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN cfg.end_time::time
        ELSE time '15:40' END AS dismissal) calendar
      CROSS JOIN (VALUES ('attendance-teacher',interval '0'),('attendance-deputy',interval '90 minutes')) stage(kind,delay)
      WHERE t.is_current AND t.deleted_at IS NULL AND school.deleted_at IS NULL
        AND coalesce(cfg.school_days,'["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY"]'::jsonb)
          ? (ARRAY['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY'])[extract(isodow FROM day)::int]
      ON CONFLICT (key) DO NOTHING;
      INSERT INTO staff_notification_deadlines(key, kind, due_at, school_date)
      SELECT 'attendance-headteacher-2pm:' || dates.school_date, 'attendance-headteacher-2pm',
        (dates.school_date + time '14:00') AT TIME ZONE 'Africa/Nairobi', dates.school_date
      FROM academic_terms t JOIN system_settings school ON school.current_academic_year=t.year
      LEFT JOIN timetable_settings cfg ON cfg.academic_year=t.year AND cfg.term=t.term_number AND cfg.is_active AND cfg.deleted_at IS NULL
      CROSS JOIN LATERAL generate_series(
        greatest(t.start_date,(now() AT TIME ZONE 'Africa/Nairobi')::date), t.end_date, interval '1 day'
      ) day
      CROSS JOIN LATERAL (SELECT day::date AS school_date) dates
      WHERE t.is_current AND t.deleted_at IS NULL AND school.deleted_at IS NULL
        AND coalesce(cfg.school_days,'["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY"]'::jsonb)
          ? (ARRAY['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY'])[extract(isodow FROM day)::int]
      ON CONFLICT (key) DO NOTHING;
      PERFORM wake_notification_work('deadline');
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION replan_attendance_notifications() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      PERFORM plan_attendance_notifications();
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_register_recovered() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE alert text := 'attendance-deputy:' || NEW.class_id || ':' || NEW.date;
    DECLARE recipients uuid[]; cohort text;
    BEGIN
      IF NOT NEW.is_submitted OR NEW.deleted_at IS NOT NULL OR (TG_OP='UPDATE' AND OLD.is_submitted) THEN RETURN NEW; END IF;
      SELECT array_agg(recipient_id) INTO recipients FROM staff_notifications WHERE event_key=alert;
      IF recipients IS NULL THEN RETURN NEW; END IF;
      SELECT name INTO cohort FROM classes WHERE id=NEW.class_id;
      PERFORM notify_staff(recipients, alert || ':submitted', 'attendance', 'Overdue register submitted',
        format('The %s register for %s has been submitted.', cohort, to_char(NEW.date,'DD Mon YYYY')), '/attendance?date=' || NEW.date, 'View attendance');
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_inventory_checkout() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE item_name text;
    DECLARE job_key text := 'equipment:' || NEW.id;
    BEGIN
      SELECT name INTO item_name FROM inventory_items WHERE id=NEW.item_id;
      IF TG_OP='INSERT' AND NEW.status='CHECKED_OUT' THEN
        PERFORM notify_staff(ARRAY[NEW.recipient_id], job_key || ':issued', 'inventory', 'Equipment issued',
          format('%s × %s was checked out to you%s.', NEW.quantity, item_name,
            coalesce(' and is due ' || to_char(NEW.expected_return_date, 'DD Mon YYYY'), '')), NULL);
      ELSIF TG_OP='UPDATE' AND NEW.status='RETURNED' AND OLD.status <> 'RETURNED' THEN
        PERFORM notify_staff(ARRAY[NEW.recipient_id], job_key || ':returned', 'inventory', 'Equipment return recorded',
          format('The return of %s × %s was recorded.', NEW.quantity, item_name), NULL);
      END IF;
      IF NEW.status IN ('CHECKED_OUT','OVERDUE') AND NEW.expected_return_date IS NOT NULL AND NEW.deleted_at IS NULL THEN
        INSERT INTO staff_notification_deadlines(key, kind, due_at, checkout_id) VALUES (
          job_key, 'equipment', (NEW.expected_return_date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi', NEW.id
        ) ON CONFLICT (key) DO UPDATE SET due_at=excluded.due_at
          WHERE staff_notification_deadlines.processed_at IS NULL;
      ELSE
        DELETE FROM staff_notification_deadlines WHERE key=job_key AND processed_at IS NULL;
      END IF;
      PERFORM wake_notification_work('deadline');
      RETURN NEW;
    END
    $fn$
  `);
  // Replan after the full settings/term statement, never halfway through switching a term.
  for (const [table, events] of [
    ['academic_terms', 'INSERT OR UPDATE OF start_date, end_date, is_current, deleted_at'],
    ['timetable_settings', 'INSERT OR UPDATE OF school_days, end_time, friday_schedule, is_active, deleted_at'],
  ]) {
    await tx.execute(sql.raw(`DROP TRIGGER IF EXISTS staff_attendance_calendar ON ${table}`));
    await tx.execute(sql.raw(`CREATE TRIGGER staff_attendance_calendar AFTER ${events} ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION replan_attendance_notifications()`));
  }
  await tx.execute(sql`DROP TRIGGER IF EXISTS staff_attendance_calendar ON system_settings`);
  await tx.execute(sql`CREATE TRIGGER staff_attendance_calendar AFTER UPDATE OF current_academic_year ON system_settings
    FOR EACH STATEMENT EXECUTE FUNCTION replan_attendance_notifications()`);
  await installNotificationTrigger(tx, 'attendance_registers', 'INSERT OR UPDATE OF is_submitted', 'notify_register_recovered');
  await installNotificationTrigger(tx, 'inventory_checkouts', 'INSERT OR UPDATE OF status, expected_return_date, deleted_at', 'notify_inventory_checkout');
  await tx.execute(sql`
    INSERT INTO staff_notification_deadlines(key, kind, due_at, checkout_id)
    SELECT 'equipment:' || i.id,'equipment',(i.expected_return_date+1)::timestamp AT TIME ZONE 'Africa/Nairobi',i.id
    FROM inventory_checkouts i WHERE i.status IN ('CHECKED_OUT','OVERDUE') AND i.deleted_at IS NULL AND i.expected_return_date IS NOT NULL
    ON CONFLICT DO NOTHING
  `);
  await tx.execute(sql`SELECT plan_attendance_notifications()`);
}

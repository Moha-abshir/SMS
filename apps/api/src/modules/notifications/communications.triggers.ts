import { sql } from '@school/shared';
import type { FinanceTransaction } from '../finance/financeRules.js';
import { installNotificationTrigger } from './notifications.triggers.js';

export async function installCommunicationNotifications(tx: FinanceTransaction) {
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION wake_notification_work(value text) RETURNS void LANGUAGE sql AS $fn$
      SELECT pg_notify('staff_notification_events', json_build_object('kind', $1)::text)
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_school_event_message() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE event_record record;
    BEGIN
      SELECT e.id, e.title, e.event_date, e.start_time, e.location, n.created_by INTO event_record
        FROM school_event_notices n JOIN school_events e ON e.id=n.event_id WHERE n.id=NEW.notice_id;
      IF TG_OP='INSERT' THEN
        IF NEW.kind='STAFF' THEN
          PERFORM notify_staff(ARRAY[NEW.contact_id], 'school-event:' || NEW.notice_id, 'communication', event_record.title,
            concat_ws(' · ', to_char(event_record.event_date,'DD Mon YYYY'), nullif(event_record.start_time,''), nullif(event_record.location,''), NEW.message),
            NULL);
        END IF;
        IF NEW.state='PENDING' THEN PERFORM wake_notification_work('event-sms'); END IF;
      ELSIF (NEW.state IN ('SKIPPED','UNCONFIRMED') AND NEW.state IS DISTINCT FROM OLD.state)
        OR (NEW.delivery_status='FAILED' AND NEW.delivery_status IS DISTINCT FROM OLD.delivery_status) THEN
        PERFORM notify_staff(ARRAY[event_record.created_by], 'school-event-issue:' || NEW.notice_id, 'communication',
          'Event announcement needs attention', format('Check the delivery history for %s.', event_record.title), '/school-events?eventId=' || event_record.id, 'Check delivery');
      END IF;
      IF TG_OP='UPDATE' AND (NEW.state IS DISTINCT FROM OLD.state OR NEW.delivery_status IS DISTINCT FROM OLD.delivery_status) THEN
        PERFORM pg_notify('staff_notification_events',json_build_object('kind','sms-progress',
          'recipientId',event_record.created_by,'resourceId',event_record.id)::text);
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_parent_sms_issue() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF (NEW.status='FAILED' AND NEW.status IS DISTINCT FROM OLD.status)
        OR (NEW.delivery_status='FAILED' AND NEW.delivery_status IS DISTINCT FROM OLD.delivery_status) THEN
        PERFORM notify_staff(ARRAY[NEW.sent_by], 'parent-sms-issue:' || NEW.id, 'communication',
          'Parent message needs attention', 'Check the delivery history for a parent SMS.', '/parent-communication', 'Check delivery');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_exam_sms_job() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE needs_review boolean; exam_title text;
    BEGIN
      IF TG_OP='INSERT' THEN
        PERFORM wake_notification_work('exam-sms');
      ELSIF NEW.state IN ('COMPLETED','FAILED') AND NEW.state IS DISTINCT FROM OLD.state THEN
        SELECT EXISTS (SELECT 1 FROM exam_result_sms_items i
          WHERE i.exam_id=NEW.exam_id AND i.state IN ('SKIPPED','UNCONFIRMED')) INTO needs_review;
        SELECT title INTO exam_title FROM examinations WHERE id=NEW.exam_id;
        PERFORM notify_staff(ARRAY[NEW.requested_by], 'exam-sms-finished:' || NEW.exam_id, 'communication',
          CASE WHEN NEW.state='FAILED' OR needs_review THEN 'Exam result SMS needs attention' ELSE 'Exam result SMS dispatch complete' END,
          format('Open Schoolwide Results to review dispatch for %s.', exam_title), '/school-results?examId=' || NEW.exam_id, 'Review dispatch');
      END IF;
      IF TG_OP='UPDATE' AND NEW.state IS DISTINCT FROM OLD.state THEN
        PERFORM pg_notify('staff_notification_events',json_build_object('kind','sms-progress',
          'recipientId',NEW.requested_by,'resourceId',NEW.exam_id)::text);
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_exam_sms_progress() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE actor uuid;
    BEGIN
      IF NEW.state IN ('SUBMITTED','UNCONFIRMED','SKIPPED') AND NEW.state IS DISTINCT FROM OLD.state THEN
        SELECT requested_by INTO actor FROM exam_result_sms_jobs WHERE exam_id=NEW.exam_id;
        PERFORM pg_notify('staff_notification_events',json_build_object('kind','sms-progress',
          'recipientId',actor,'resourceId',NEW.exam_id)::text);
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await installNotificationTrigger(tx, 'exam_result_sms_items', 'UPDATE OF state', 'notify_exam_sms_progress');
  await installNotificationTrigger(tx, 'school_event_messages', 'INSERT OR UPDATE OF state, delivery_status', 'notify_school_event_message');
  await installNotificationTrigger(tx, 'parent_sms_messages', 'UPDATE OF status, delivery_status', 'notify_parent_sms_issue');
  await installNotificationTrigger(tx, 'exam_result_sms_jobs', 'INSERT OR UPDATE OF state', 'notify_exam_sms_job');
}

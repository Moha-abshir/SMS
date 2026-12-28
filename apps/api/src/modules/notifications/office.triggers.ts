import { sql } from '@school/shared';
import type { FinanceTransaction } from '../finance/financeRules.js';
import { installNotificationTrigger } from './notifications.triggers.js';

export async function installOfficeNotifications(tx: FinanceTransaction) {
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_admission_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE
      cohort text;
      changed_key text := 'student:' || NEW.id || ':' || txid_current();
    BEGIN
      IF NEW.deleted_at IS NOT NULL OR (TG_OP = 'UPDATE' AND NEW.status = OLD.status) THEN RETURN NEW; END IF;
      SELECT c.name INTO cohort FROM classes c WHERE c.id = NEW.class_id;
      IF NEW.status = 'PENDING' AND TG_OP = 'INSERT' AND NEW.created_by IS NOT NULL THEN
        PERFORM notify_staff(notification_role_users('HEAD_TEACHER'), changed_key || ':pending',
          'admissions', 'Admission awaiting approval', format('An application for %s is ready for review.', cohort), '/admissions?tab=pending', 'Review & approve');
      ELSIF NEW.status = 'ACTIVE' THEN
        IF TG_OP = 'UPDATE' AND OLD.status = 'PENDING' THEN
          PERFORM notify_staff(ARRAY[NEW.created_by], changed_key || ':approved', 'admissions',
            'Admission approved', format('The Head Teacher approved your application for %s.', cohort), '/admissions?tab=submissions', 'View submissions');
        END IF;
        PERFORM notify_staff(notification_class_teachers(NEW.class_id, (now() AT TIME ZONE 'Africa/Nairobi')::date), 'admission-arrival:' || NEW.class_id || ':' || txid_current(),
          'admissions', 'Learner added to your class', format('Admissions updated the %s roster.', cohort), '/my-learners', 'View class roster');
      ELSIF TG_OP = 'UPDATE' AND OLD.status = 'PENDING' AND NEW.status = 'EXPELLED' THEN
        PERFORM notify_staff(ARRAY[NEW.created_by], changed_key || ':declined', 'admissions',
          'Admission declined', format('The application for %s was declined. Open My Submissions for details.', cohort), '/admissions?tab=submissions', 'View submissions');
      ELSIF TG_OP = 'UPDATE' AND OLD.status = 'ACTIVE' AND NEW.status IN ('EXPELLED','TRANSFERRED') THEN
        PERFORM notify_staff(notification_class_teachers(NEW.class_id, (now() AT TIME ZONE 'Africa/Nairobi')::date), changed_key || ':departure',
          'admissions', 'Class roster updated', format('A learner has left the %s roster.', cohort), '/my-learners', 'View class roster');
        PERFORM notify_staff(notification_role_users('SECRETARY'), changed_key || ':office-departure',
          'admissions', 'Class roster updated', format('A learner has left the %s roster.', cohort), '/admissions', 'Open admissions');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_fee_intake_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE
      receipt text;
      learner_name text;
      method_label text;
      amount_label text;
    BEGIN
      SELECT btrim(concat_ws(' ', s.first_name, s.last_name)) INTO learner_name FROM students s WHERE s.id = NEW.student_id;
      method_label := CASE WHEN NEW.payment_method::text = 'MANUAL_MPESA' THEN 'M-Pesa' ELSE 'Cash' END;
      amount_label := 'KES ' || to_char(NEW.amount, 'FM999,999,990.00');
      IF TG_OP = 'INSERT' AND NEW.status = 'PENDING' THEN
        PERFORM notify_staff(notification_role_users('BURSAR'), 'fee-intake:' || NEW.id || ':pending',
          'finance', 'Payment intake awaiting review',
          format('The secretary submitted %s (%s) for %s.', amount_label, method_label, coalesce(learner_name, 'a learner')),
          '/fee-intake-review', 'Verify payment');
      ELSIF TG_OP = 'UPDATE' AND OLD.status = 'PENDING' AND NEW.status IN ('POSTED','DECLINED') THEN
        SELECT p.receipt_number INTO receipt FROM fee_payments p WHERE p.id = NEW.receipt_id;
        PERFORM notify_staff(ARRAY[NEW.submitted_by], 'fee-intake:' || NEW.id || ':' || NEW.status, 'finance',
          CASE WHEN NEW.status = 'POSTED' THEN 'Payment posted' ELSE 'Payment intake declined' END,
          CASE WHEN NEW.status = 'POSTED' THEN format('The bursar posted %s for %s%s.', amount_label, coalesce(learner_name, 'the learner'), coalesce(' as receipt ' || receipt, ''))
            ELSE format('The bursar declined %s for %s. Open My Submissions to see the reason.', amount_label, coalesce(learner_name, 'the learner')) END,
          '/fee-intake?tab=submissions', 'View submissions');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_carry_forward_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE
      learner_name text;
    BEGIN
      SELECT btrim(concat_ws(' ', s.first_name, s.last_name)) INTO learner_name FROM students s WHERE s.id = NEW.student_id;
      IF TG_OP = 'INSERT' AND NEW.status = 'PENDING' THEN
        PERFORM notify_staff(notification_role_users('HEAD_TEACHER'), 'carry-forward:' || NEW.id || ':pending',
          'finance', 'Fee carry-forward awaiting approval',
          format('A fee carry-forward request for %s is ready for review.', coalesce(learner_name, 'a learner')),
          '/learner-balances?tab=carry', 'Review & approve');
      ELSIF TG_OP = 'INSERT' AND NEW.status = 'APPROVED' THEN
        PERFORM notify_staff(notification_role_users('BURSAR'), 'carry-forward:' || NEW.id || ':approved-direct',
          'finance', 'Fee carry-forward approved',
          format('The Head Teacher approved a carry-forward for %s.', coalesce(learner_name, 'a learner')),
          '/learner-balances?tab=carry', 'View status');
      ELSIF TG_OP = 'UPDATE' AND OLD.status = 'PENDING' AND NEW.status IN ('APPROVED','REJECTED') THEN
        PERFORM notify_staff(ARRAY[NEW.requested_by_id], 'carry-forward:' || NEW.id || ':' || NEW.status, 'finance',
          CASE WHEN NEW.status = 'APPROVED' THEN 'Fee carry-forward approved' ELSE 'Fee carry-forward declined' END,
          format('The Head Teacher reviewed the carry-forward request for %s.', coalesce(learner_name, 'the learner')),
          '/learner-balances?tab=carry', 'View status');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_academic_period_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE detail text;
    BEGIN
      IF TG_TABLE_NAME = 'academic_terms' THEN
        IF NOT NEW.is_current OR NEW.deleted_at IS NOT NULL OR
          (OLD.is_current AND OLD.start_date = NEW.start_date AND OLD.end_date = NEW.end_date) THEN RETURN NEW; END IF;
        IF NOT EXISTS (SELECT 1 FROM system_settings s WHERE s.current_academic_year = NEW.year AND s.deleted_at IS NULL) THEN RETURN NEW; END IF;
        detail := format('The current academic period is Term %s, %s.', NEW.term_number, NEW.year);
      ELSE
        IF OLD.current_academic_year IS NOT DISTINCT FROM NEW.current_academic_year THEN RETURN NEW; END IF;
        detail := format('The current academic year changed to %s.', NEW.current_academic_year);
      END IF;
      PERFORM notify_staff(notification_role_users('BURSAR'), 'period:' || txid_current(), 'finance',
        'Academic period updated', detail, '/finance', 'Open finance');
      PERFORM notify_staff(notification_role_users('SECRETARY'), 'period:' || txid_current(), 'finance',
        'Academic period updated', detail, '/fee-intake', 'View fees');
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_fee_structure_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN RETURN NEW; END IF;
      IF NOT EXISTS (SELECT 1 FROM academic_terms t JOIN system_settings s ON s.current_academic_year = t.year
        WHERE t.id = NEW.term_id AND t.is_current AND t.deleted_at IS NULL AND s.deleted_at IS NULL) THEN RETURN NEW; END IF;
      PERFORM notify_staff(notification_role_users('BURSAR'), 'fee-structure:' || txid_current(), 'finance',
        'Fee structures updated', 'The Head Teacher changed fees for the current academic term.', '/fee-structures', 'View fees');
      PERFORM notify_staff(notification_role_users('SECRETARY'), 'fee-structure:' || txid_current(), 'finance',
        'Fee structures updated', 'Current learner balances reflect the latest fee structures.', '/fee-intake', 'View fees');
      RETURN NEW;
    END
    $fn$
  `);

  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_fee_waiver_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE
      learner_name text;
      amount_label text;
    BEGIN
      SELECT btrim(concat_ws(' ', s.first_name, s.last_name)) INTO learner_name FROM students s WHERE s.id = NEW.student_id;
      amount_label := 'KES ' || to_char(coalesce(NEW.approved_amount, NEW.amount), 'FM999,999,990.00');
      IF TG_OP = 'INSERT' AND NEW.status = 'PENDING' THEN
        PERFORM notify_staff(notification_role_users('HEAD_TEACHER'), 'fee-waiver:' || NEW.id || ':pending',
          'finance', 'Fee waiver awaiting approval',
          format('A %s fee waiver request for %s is ready for review.', amount_label, coalesce(learner_name, 'a learner')),
          '/learner-balances?tab=waivers', 'Review & approve');
      ELSIF TG_OP = 'UPDATE' AND OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
        PERFORM notify_staff(ARRAY[NEW.requested_by_id], 'fee-waiver:' || NEW.id || ':' || NEW.status, 'finance',
          CASE WHEN NEW.status = 'APPROVED' THEN 'Fee waiver approved' ELSE 'Fee waiver declined' END,
          format('The Head Teacher %s the %s fee waiver for %s.',
            CASE WHEN NEW.status = 'APPROVED' THEN 'approved' ELSE 'declined' END,
            amount_label, coalesce(learner_name, 'the learner')),
          '/learner-balances?tab=waivers', 'View status');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);

  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_transfer_request_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE learner_name text; cohort text;
    BEGIN
      SELECT btrim(concat_ws(' ', s.first_name, s.last_name)), c.name
        INTO learner_name, cohort
        FROM students s JOIN classes c ON c.id = s.class_id
        WHERE s.id = NEW.student_id;
      IF TG_OP = 'INSERT' AND NEW.status = 'PENDING' THEN
        PERFORM notify_staff(notification_role_users('HEAD_TEACHER'), 'transfer-request:' || NEW.id || ':pending',
          'admissions', 'Transfer request awaiting approval',
          format('The Secretary requested a transfer for %s (%s).', coalesce(learner_name, 'a learner'), coalesce(cohort, '')),
          '/admissions?tab=transfers', 'Approve transfer');
      ELSIF TG_OP = 'UPDATE' AND OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
        PERFORM notify_staff(ARRAY[NEW.requested_by_id], 'transfer-request:' || NEW.id || ':' || NEW.status,
          'admissions',
          CASE WHEN NEW.status = 'APPROVED' THEN 'Transfer request approved' ELSE 'Transfer request declined' END,
          format('The Head Teacher %s your transfer request for %s.',
            CASE WHEN NEW.status = 'APPROVED' THEN 'approved' ELSE 'declined' END,
            coalesce(learner_name, 'a learner')),
          '/admissions?tab=submissions', 'View submissions');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);

  await installNotificationTrigger(tx, 'students', 'INSERT OR UPDATE OF status', 'notify_admission_change');
  await installNotificationTrigger(tx, 'student_transfer_requests', 'INSERT OR UPDATE OF status', 'notify_transfer_request_change');
  await installNotificationTrigger(tx, 'fee_payment_intakes', 'INSERT OR UPDATE OF status', 'notify_fee_intake_change');
  await installNotificationTrigger(tx, 'fee_deferrals', 'INSERT OR UPDATE OF status', 'notify_carry_forward_change');
  await installNotificationTrigger(tx, 'fee_waivers', 'INSERT OR UPDATE OF status', 'notify_fee_waiver_change');
  await installNotificationTrigger(tx, 'academic_terms', 'UPDATE OF is_current, start_date, end_date', 'notify_academic_period_change');
  await installNotificationTrigger(tx, 'system_settings', 'UPDATE OF current_academic_year', 'notify_academic_period_change');
  await installNotificationTrigger(tx, 'fee_structures', 'INSERT OR UPDATE', 'notify_fee_structure_change');
}

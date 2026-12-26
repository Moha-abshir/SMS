import { sql } from '@school/shared';
import type { FinanceTransaction } from '../finance/financeRules.js';
import { installNotificationTrigger } from './notifications.triggers.js';

export async function installExamNotifications(tx: FinanceTransaction) {
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notification_exam_teachers(exam_id uuid, class_teachers_only boolean)
    RETURNS uuid[] LANGUAGE sql STABLE AS $fn$
      WITH papers AS (
        SELECT e.id, e.class_id, e.subject_id, t.year FROM exam_sessions e
        JOIN examinations x ON x.id=e.exam_id JOIN academic_terms t ON t.id=x.term_id
        WHERE e.exam_id=$1 AND e.deleted_at IS NULL
      )
      SELECT coalesce(array_agg(DISTINCT teacher), ARRAY[]::uuid[]) FROM (
        SELECT unnest(notification_class_teachers(p.class_id, (now() AT TIME ZONE 'Africa/Nairobi')::date)) AS teacher FROM papers p
        UNION ALL SELECT a.teacher_id FROM papers p JOIN teacher_subject_allocations a
          ON a.class_id=p.class_id AND a.subject_id=p.subject_id AND a.academic_year=p.year AND a.deleted_at IS NULL
          WHERE NOT $2
        UNION ALL SELECT a.teacher_id FROM papers p JOIN invigilator_allocations a
          ON a.exam_session_id=p.id AND a.deleted_at IS NULL WHERE NOT $2
        UNION ALL SELECT a.teacher_id FROM marking_allocations a
          WHERE a.exam_id=$1 AND a.deleted_at IS NULL AND NOT $2
      ) recipients WHERE teacher IS NOT NULL
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_exam_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE event text := 'examination:' || NEW.id || ':' || txid_current();
    BEGIN
      IF (NEW.status='APPROVED' OR OLD.status='APPROVED') AND
        (OLD.status, OLD.title, OLD.deleted_at) IS DISTINCT FROM (NEW.status, NEW.title, NEW.deleted_at) THEN
        PERFORM pg_notify('staff_notification_events', '{"kind":"exam-invigilation"}');
      END IF;
      IF OLD.status = NEW.status THEN RETURN NEW; END IF;
      IF NEW.status='APPROVED' THEN
        PERFORM notify_staff(notification_exam_teachers(NEW.id, false), event, 'exams', 'Exam timetable published',
          format('%s is available under Published Exam Timetables.', NEW.title), '/exam-timetables?examId=' || NEW.id, 'View timetable');
      ELSIF OLD.status='APPROVED' AND NEW.status='DRAFT' THEN
        PERFORM notify_staff(notification_exam_teachers(NEW.id, false), event, 'exams', 'Exam timetable is being revised',
          format('%s was withdrawn for scheduling changes. Check Published Exam Timetables after it is republished.', NEW.title),
          '/exam-timetables?examId=' || NEW.id, 'View timetable');
      ELSIF NEW.status='LOCKED' THEN
        PERFORM notify_staff(notification_role_users('HEAD_TEACHER','DOS','DEPUTY_HEAD','DEPUTY_HEAD_TEACHER'),
          event, 'exams', 'Examination results deployed', format('Results for %s have been deployed and are now ready to view.', NEW.title), '/school-results?examId=' || NEW.id, 'View results');
        PERFORM notify_staff(notification_exam_teachers(NEW.id, true),
          event, 'exams', 'Examination results deployed', format('Results for %s have been deployed and are now ready to view.', NEW.title), '/class-performance?examId=' || NEW.id, 'View class results');
        PERFORM notify_staff(notification_exam_teachers(NEW.id, false),
          event, 'exams', 'Examination results deployed', format('Results for %s have been deployed and are now ready to view.', NEW.title), '/subject-performance?examId=' || NEW.id, 'View subject results');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_exam_assignment() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE exam uuid; subj_id uuid; subject_name text; label text; published boolean; cohort text; duty text; removed boolean := NEW.deleted_at IS NOT NULL;
    BEGIN
      IF TG_OP='UPDATE' AND (NEW.deleted_at IS NULL) = (OLD.deleted_at IS NULL) THEN RETURN NEW; END IF;
      IF TG_TABLE_NAME='marking_allocations' THEN
        exam := NEW.exam_id;
        subj_id := NEW.subject_id;
        duty := 'Marking';
      ELSE
        SELECT s.exam_id, s.subject_id INTO exam, subj_id FROM exam_sessions s WHERE s.id=NEW.exam_session_id;
        duty := 'Invigilation';
      END IF;
      SELECT x.title, x.status='APPROVED' INTO label, published FROM examinations x WHERE x.id=exam AND x.deleted_at IS NULL;
      IF label IS NULL THEN RETURN NEW; END IF;
      IF duty = 'Invigilation' AND published THEN
        PERFORM pg_notify('staff_notification_events', json_build_object('kind','exam-invigilation','recipientId',NEW.teacher_id)::text);
      END IF;
      SELECT c.name INTO cohort FROM classes c WHERE c.id=NEW.class_id;
      IF subj_id IS NOT NULL THEN
        SELECT sub.name INTO subject_name FROM subjects sub WHERE sub.id=subj_id;
      END IF;
      PERFORM notify_staff(ARRAY[NEW.teacher_id], TG_TABLE_NAME || ':' || NEW.id || ':' || txid_current(), 'exams',
        duty || CASE WHEN removed THEN ' assignment ended' ELSE ' assigned' END,
        CASE WHEN subject_name IS NOT NULL
          THEN format('%s for %s (%s — %s) %s.', duty, label, cohort, subject_name, CASE WHEN removed THEN 'was removed' ELSE 'was assigned to you' END)
          ELSE format('%s for %s (%s) %s.', duty, label, cohort, CASE WHEN removed THEN 'was removed' ELSE 'was assigned to you' END)
        END,
        CASE WHEN duty = 'Marking' AND NOT removed
          THEN '/marks-entry?examId=' || exam || '&classId=' || NEW.class_id || COALESCE('&subjectId=' || subj_id::text, '')
          ELSE '/exam-timetables?examId=' || exam
        END,
        CASE WHEN duty = 'Marking' AND NOT removed THEN 'Enter marks' ELSE 'View timetable' END);
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_marksheet_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE exam_title text; class_name text; subject_name text;
    DECLARE target text := '?examId=' || NEW.exam_id || '&classId=' || NEW.class_id;
    DECLARE source text := target || '&subjectId=' || NEW.subject_id;
    DECLARE class_event text := 'marks:' || NEW.exam_id || ':' || NEW.class_id || ':' || txid_current();
    DECLARE sheet_event text := 'marks:' || NEW.id || ':' || txid_current();
    DECLARE class_teachers uuid[] := notification_class_teachers(NEW.class_id, (now() AT TIME ZONE 'Africa/Nairobi')::date);
    DECLARE forwarded boolean := NEW.forwarded_to_deputy_at IS NOT NULL AND (TG_OP='INSERT' OR OLD.forwarded_to_deputy_at IS NULL);
    BEGIN
      IF NEW.deleted_at IS NOT NULL OR (NEW.status='DRAFT' AND (TG_OP='INSERT' OR OLD.status='DRAFT')) THEN RETURN NEW; END IF;
      IF TG_OP='UPDATE' AND OLD.status=NEW.status AND OLD.forwarded_to_deputy_at IS NOT DISTINCT FROM NEW.forwarded_to_deputy_at THEN RETURN NEW; END IF;
      SELECT x.title,c.name,s.name INTO exam_title,class_name,subject_name FROM examinations x, classes c, subjects s
        WHERE x.id=NEW.exam_id AND x.status='APPROVED' AND x.deleted_at IS NULL AND c.id=NEW.class_id AND s.id=NEW.subject_id;
      IF exam_title IS NULL THEN RETURN NEW; END IF;
      IF forwarded THEN
        PERFORM notify_staff(notification_role_users('DEPUTY_HEAD','DEPUTY_HEAD_TEACHER'), class_event || ':forwarded',
          'exams', 'Class marks ready for deputy review', format('%s forwarded its marks for %s.', class_name, exam_title), '/mark-review' || target, 'Review marks');
        IF NOT EXISTS (SELECT 1 FROM exam_sessions p JOIN examinations x ON x.id=p.exam_id LEFT JOIN mark_submissions m
          ON m.exam_id=p.exam_id AND m.class_id=p.class_id AND m.subject_id=p.subject_id AND m.deleted_at IS NULL
          WHERE p.exam_id=NEW.exam_id AND p.deleted_at IS NULL AND p.class_id IS NOT NULL
          AND NOT (COALESCE(x.excluded_class_ids, '[]'::jsonb) @> to_jsonb(p.class_id::text))
          AND (m.forwarded_to_deputy_at IS NULL OR m.status NOT IN ('LOCKED','APPROVED'))) THEN
          PERFORM notify_staff(notification_role_users('DEPUTY_HEAD','DEPUTY_HEAD_TEACHER'), 'exam-ready:' || NEW.exam_id || ':' || txid_current(),
            'exams', 'All marksheets received — ready to deploy', format('Every class has forwarded its marks for %s. You can now deploy the results.', exam_title), '/mark-review?examId=' || NEW.exam_id, 'Deploy results');
        END IF;
      ELSIF NEW.status='SUBMITTED' THEN
        IF NOT EXISTS (SELECT 1 FROM exam_sessions p LEFT JOIN mark_submissions m
          ON m.exam_id=p.exam_id AND m.class_id=p.class_id AND m.subject_id=p.subject_id AND m.deleted_at IS NULL
          WHERE p.exam_id=NEW.exam_id AND p.class_id=NEW.class_id AND p.deleted_at IS NULL
          AND (m.id IS NULL OR m.status IN ('DRAFT','CORRECTION_REQUESTED'))) THEN
          PERFORM notify_staff(class_teachers, class_event || ':complete', 'exams', 'Class marks ready to forward',
            format('All papers are ready for %s in %s.', class_name, exam_title), '/class-exam-progress' || target, 'Forward marks');
        ELSE
          PERFORM notify_staff(array_remove(class_teachers, NEW.teacher_id), sheet_event || ':submitted',
            'exams', 'Subject marks submitted', format('%s marks are ready to review for %s.', subject_name, class_name), '/class-exam-progress' || source, 'Review marks');
        END IF;
      ELSIF NEW.status='CORRECTION_REQUESTED' THEN
        IF current_setting('school.teacher_requested_correction', true)='on' THEN
          IF cardinality(array_remove(array_remove(class_teachers, NULL), NEW.teacher_id)) > 0 THEN
            PERFORM notify_staff(array_remove(class_teachers, NEW.teacher_id), sheet_event || ':teacher-correction', 'exams',
              'Marksheet correction requested', format('A teacher requested a correction to %s marks for %s.', subject_name, class_name), '/class-exam-progress' || source, 'Review marks');
          ELSE
            PERFORM notify_staff(notification_role_users('DOS'), sheet_event || ':teacher-correction', 'exams',
              'Marksheet correction requested', format('A teacher requested a correction to %s marks for %s.', subject_name, class_name), '/mark-review' || source, 'Review marks');
          END IF;
        ELSE
          PERFORM notify_staff(ARRAY[NEW.teacher_id], sheet_event || ':returned', 'exams', 'Marksheet returned for correction',
            format('Review the requested corrections to %s for %s.', subject_name, class_name), '/marks-entry' || source, 'Enter marks');
        END IF;
      ELSIF TG_OP='UPDATE' AND OLD.status IN ('LOCKED','APPROVED','SUBMITTED','CORRECTION_REQUESTED') AND NEW.status='DRAFT' THEN
        PERFORM notify_staff(ARRAY[NEW.teacher_id], sheet_event || ':unlocked', 'exams', 'Marksheet reopened',
          format('%s for %s is available to edit.', subject_name, class_name), '/marks-entry' || source, 'Enter marks');
        IF OLD.forwarded_to_deputy_at IS NOT NULL THEN
          PERFORM notify_staff(class_teachers, class_event || ':reforward', 'exams', 'Class marks need to be forwarded again',
            format('A marksheet for %s was reopened.', class_name), '/class-exam-progress' || target, 'Forward marks');
        END IF;
      ELSIF NEW.status='APPROVED' THEN
        PERFORM notify_staff(CASE WHEN NEW.teacher_id = ANY(class_teachers) THEN ARRAY[]::uuid[] ELSE ARRAY[NEW.teacher_id] END, sheet_event || ':approved', 'exams',
          'Marksheet approved', format('%s marks for %s have been approved.', subject_name, class_name), '/marks-entry' || source, 'View marks');
        PERFORM notify_staff(class_teachers, class_event || ':approved', 'exams',
          'Class marks approved', format('Marks for %s in %s have been approved.', class_name, exam_title), '/class-exam-progress' || target, 'View progress');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_invigilation_schedule_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      IF EXISTS (SELECT 1 FROM examinations WHERE id=NEW.exam_id AND status='APPROVED' AND deleted_at IS NULL) THEN
        PERFORM pg_notify('staff_notification_events', json_build_object('kind','exam-invigilation','recipientId',teacher_id)::text)
          FROM invigilator_allocations WHERE exam_session_id=NEW.id AND deleted_at IS NULL;
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await installNotificationTrigger(tx, 'examinations', 'UPDATE OF status, title, deleted_at', 'notify_exam_lifecycle');
  await installNotificationTrigger(tx, 'exam_sessions', 'UPDATE OF session_date, session_time, subject_id, deleted_at', 'notify_invigilation_schedule_change');
  await installNotificationTrigger(tx, 'invigilator_allocations', 'INSERT OR UPDATE OF deleted_at', 'notify_exam_assignment');
  await installNotificationTrigger(tx, 'marking_allocations', 'INSERT OR UPDATE OF deleted_at', 'notify_exam_assignment');
  await installNotificationTrigger(tx, 'mark_submissions', 'INSERT OR UPDATE OF status, forwarded_to_deputy_at', 'notify_marksheet_change');
  await tx.execute(sql`
    DO $$ BEGIN
      IF to_regclass('public.report_card_locks') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS staff_notification_workflow ON report_card_locks;
      END IF;
    END $$
  `);
  await tx.execute(sql`DROP FUNCTION IF EXISTS notify_report_lock_change()`);
}

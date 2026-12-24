import { sql } from '@school/shared';
import type { FinanceTransaction } from '../finance/financeRules.js';
import { installNotificationTrigger } from './notifications.triggers.js';

export async function installTeachingNotifications(tx: FinanceTransaction) {
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notification_leave_notes(notes text) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE AS $fn$
    BEGIN
      RETURN coalesce(notes::jsonb, '{}'::jsonb);
    EXCEPTION WHEN invalid_text_representation THEN RETURN '{}'::jsonb;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notification_class_teachers(class_id uuid, on_date date) RETURNS uuid[]
    LANGUAGE sql STABLE AS $fn$
      SELECT ARRAY[c.class_teacher_id, cover.id]
      FROM classes c
      LEFT JOIN LATERAL (
        SELECT u.id
        FROM teacher_leave_requests l JOIN users u ON u.id::text = notification_leave_notes(l.notes)->>'standingInTeacherId'
        WHERE l.teacher_id=c.class_teacher_id AND l.status='APPROVED' AND l.deleted_at IS NULL
          AND l.start_date <= $2 AND coalesce(notification_leave_notes(l.notes)->>'isReturned','false') <> 'true'
          AND u.is_active AND u.deleted_at IS NULL
        ORDER BY l.created_at DESC, l.id DESC LIMIT 1
      ) cover ON true
      WHERE c.id=$1 AND c.deleted_at IS NULL
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_class_teacher_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE event text := 'class-teacher:' || NEW.id || ':' || txid_current();
    BEGIN
      IF NEW.deleted_at IS NOT NULL OR (TG_OP = 'UPDATE' AND NEW.class_teacher_id IS NOT DISTINCT FROM OLD.class_teacher_id) THEN RETURN NEW; END IF;
      PERFORM notify_staff(ARRAY[NEW.class_teacher_id], event || ':assigned', 'teaching', 'Class teacher assigned',
        format('You have been assigned as the %s class teacher.', NEW.name), '/my-learners', 'View class');
      IF TG_OP = 'UPDATE' THEN
        PERFORM notify_staff(ARRAY[OLD.class_teacher_id], event || ':removed', 'teaching', 'Class teacher assignment ended',
          format('Your class teacher assignment for %s has ended.', NEW.name), '/overview', 'View overview');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_subject_teacher_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE label text; removed boolean := NEW.deleted_at IS NOT NULL;
    BEGIN
      IF current_setting('school.class_teacher_allocation', true) = 'on' THEN RETURN NEW; END IF;
      IF TG_OP = 'UPDATE' AND (NEW.deleted_at IS NULL) = (OLD.deleted_at IS NULL) THEN RETURN NEW; END IF;
      IF TG_OP = 'INSERT' AND removed THEN RETURN NEW; END IF;
      SELECT format('%s in %s', s.name, c.name) INTO label FROM subjects s, classes c
        WHERE s.id=NEW.subject_id AND c.id=NEW.class_id;
      PERFORM notify_staff(ARRAY[NEW.teacher_id], 'subject-teacher:' || NEW.id || ':' || txid_current() || ':' || removed,
        'teaching', CASE WHEN removed THEN 'Subject allocation ended' ELSE 'Subject allocated' END,
        CASE WHEN removed THEN format('Your allocation for %s has ended.', label) ELSE format('You have been allocated %s.', label) END,
        CASE WHEN removed THEN '/overview' ELSE '/my-timetable' END,
        CASE WHEN removed THEN 'View overview' ELSE 'View timetable' END);
      RETURN NEW;
    END
    $fn$
  `);
  await tx.execute(sql`
    CREATE OR REPLACE FUNCTION notify_leave_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE notes jsonb := notification_leave_notes(NEW.notes); before_notes jsonb := '{}'; cover uuid; previous_cover uuid;
    DECLARE event text := 'leave:' || NEW.id || ':' || txid_current();
    DECLARE covered_class_id uuid; covered_class_name text;
    DECLARE teacher_name text;
    DECLARE conflict_count integer := 0; first_exam_id uuid; conflict_summary text;
    BEGIN
      IF TG_OP = 'UPDATE' THEN before_notes := notification_leave_notes(OLD.notes); END IF;
      SELECT id INTO cover FROM users WHERE id::text=notes->>'standingInTeacherId';
      SELECT id INTO previous_cover FROM users WHERE id::text=before_notes->>'standingInTeacherId';
      IF (TG_OP = 'INSERT' OR NEW.status <> OLD.status) AND NEW.status IN ('APPROVED','REJECTED') THEN
        PERFORM notify_staff(ARRAY[NEW.teacher_id], event || ':decision', 'teaching',
          CASE WHEN NEW.status='APPROVED' THEN 'Leave approved' ELSE 'Leave declined' END,
          format('Your leave for %s to %s was %s.', NEW.start_date, NEW.end_date, CASE WHEN NEW.status='APPROVED' THEN 'approved' ELSE 'declined' END), '/overview', 'View overview');
      END IF;
      IF NEW.status='APPROVED' AND coalesce(notes->>'isReturned','false') <> 'true'
        AND (TG_OP='INSERT' OR OLD.status <> 'APPROVED' OR cover IS DISTINCT FROM previous_cover) THEN
        SELECT c.id, c.name INTO covered_class_id, covered_class_name
          FROM classes c WHERE c.class_teacher_id = NEW.teacher_id AND c.deleted_at IS NULL
          ORDER BY c.numeric_order ASC LIMIT 1;
        PERFORM notify_staff(ARRAY[cover], event || ':cover', 'teaching', 'Class cover assigned',
          CASE WHEN covered_class_name IS NOT NULL THEN
            format('You have been assigned to cover %s from %s to %s.', covered_class_name, NEW.start_date, NEW.end_date)
          ELSE
            format('You have been assigned class cover from %s to %s.', NEW.start_date, NEW.end_date)
          END,
          CASE WHEN covered_class_id IS NOT NULL THEN '/class-register?classId=' || covered_class_id ELSE '/overview' END,
          CASE WHEN covered_class_id IS NOT NULL THEN 'Open register' ELSE 'View overview' END);
      END IF;
      IF NEW.status='APPROVED' AND coalesce(notes->>'isReturned','false') <> 'true'
        AND (TG_OP='INSERT' OR OLD.status <> 'APPROVED'
          OR NEW.start_date IS DISTINCT FROM OLD.start_date
          OR NEW.end_date IS DISTINCT FROM OLD.end_date) THEN
        SELECT count(*)::int,
               (array_agg(x.id ORDER BY es.session_date, es.session_time))[1],
               string_agg(format('%s (%s on %s, %s)', s.name, c.name, to_char(es.session_date, 'DD Mon'), es.session_time), '; ' ORDER BY es.session_date, es.session_time)
          INTO conflict_count, first_exam_id, conflict_summary
        FROM invigilator_allocations ia
        JOIN exam_sessions es ON es.id = ia.exam_session_id AND es.deleted_at IS NULL
        JOIN examinations x ON x.id = es.exam_id AND x.deleted_at IS NULL AND x.status <> 'LOCKED'
        JOIN subjects s ON s.id = es.subject_id
        JOIN classes c ON c.id = ia.class_id
        WHERE ia.teacher_id = NEW.teacher_id
          AND ia.deleted_at IS NULL
          AND es.session_date BETWEEN NEW.start_date AND NEW.end_date;
        IF conflict_count > 0 AND first_exam_id IS NOT NULL THEN
          SELECT coalesce(nullif(trim(coalesce(u.first_name,'') || ' ' || coalesce(u.last_name,'')), ''), 'A teacher')
            INTO teacher_name FROM users u WHERE u.id = NEW.teacher_id;
          PERFORM notify_staff(
            notification_role_users('DOS'),
            event || ':invigilation-conflict',
            'exams',
            'Exam invigilation conflict',
            format('%s is on approved leave (%s to %s) and has %s scheduled invigilation %s: %s. Reassign invigilation before the exam.',
              teacher_name, NEW.start_date, NEW.end_date, conflict_count,
              CASE WHEN conflict_count = 1 THEN 'session' ELSE 'sessions' END,
              conflict_summary),
            '/exams?examId=' || first_exam_id,
            'Reassign invigilator'
          );
        END IF;
      END IF;
      IF notes->>'isReturned' = 'true' AND before_notes->>'isReturned' IS DISTINCT FROM 'true' THEN
        PERFORM notify_staff(ARRAY[NEW.teacher_id, cover], event || ':return', 'teaching',
          'Class cover ended', 'The Deputy Head recorded the return from leave.', '/overview', 'View overview');
      ELSIF TG_OP='UPDATE' AND OLD.status='APPROVED' AND (cover IS DISTINCT FROM previous_cover OR NEW.status <> 'APPROVED') THEN
        PERFORM notify_staff(ARRAY[previous_cover], event || ':cover-ended', 'teaching', 'Class cover ended',
          'Your temporary class cover assignment has ended.', '/overview', 'View overview');
      END IF;
      RETURN NEW;
    END
    $fn$
  `);
  await installNotificationTrigger(tx, 'classes', 'INSERT OR UPDATE OF class_teacher_id', 'notify_class_teacher_change');
  await installNotificationTrigger(tx, 'teacher_subject_allocations', 'INSERT OR UPDATE OF deleted_at', 'notify_subject_teacher_change');
  await installNotificationTrigger(tx, 'teacher_leave_requests', 'INSERT OR UPDATE OF status, notes, start_date, end_date', 'notify_leave_change');
}

import { sql } from '@school/shared';
import { db } from '../../config/db.js';
import { logServerError } from '../../utils/publicError.js';

interface Deadline {
  key: string;
  kind: 'attendance-teacher' | 'attendance-deputy' | 'attendance-headteacher-2pm' | 'equipment';
  school_date: string | null;
  checkout_id: string | null;
}

export async function processNotificationDeadlines() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('staff-notification-deadlines',0))`);
    const due = await tx.execute<Pick<Deadline, keyof Deadline>>(sql`SELECT key,kind,school_date,checkout_id
      FROM staff_notification_deadlines WHERE processed_at IS NULL AND due_at <= now() ORDER BY due_at, key LIMIT 50`);

    for (const job of due) {
      if (job.kind === 'equipment') {
        await tx.execute(sql`SELECT id FROM inventory_checkouts WHERE id=${job.checkout_id}::uuid FOR SHARE`);
        await tx.execute(sql`
          SELECT notify_staff(ARRAY[i.recipient_id], ${job.key + ':overdue'}, 'inventory', 'Equipment overdue',
            format('%s × %s was due back on %s.', i.quantity, item.name, to_char(i.expected_return_date,'DD Mon YYYY')), NULL, NULL),
          notify_staff(notification_role_users('DEPUTY_HEAD','DEPUTY_HEAD_TEACHER'), ${job.key + ':oversight'}, 'inventory',
            'Equipment return overdue', format('%s checked out to %s is overdue.', item.name, i.checked_out_to), '/inventory', 'View inventory')
          FROM inventory_checkouts i JOIN inventory_items item ON item.id=i.item_id
          WHERE i.id=${job.checkout_id}::uuid AND i.status IN ('CHECKED_OUT','OVERDUE') AND i.deleted_at IS NULL
            AND i.expected_return_date < (now() AT TIME ZONE 'Africa/Nairobi')::date
        `);
      } else if (job.kind === 'attendance-headteacher-2pm') {
        await tx.execute(sql`SELECT c.id FROM classes c WHERE c.deleted_at IS NULL ORDER BY c.id FOR SHARE`);
        await tx.execute(sql`
          WITH unnotified AS (
            SELECT count(DISTINCT s.id)::int AS cnt
            FROM attendance_registers r
            JOIN attendance_records ar ON ar.register_id = r.id AND ar.deleted_at IS NULL AND ar.status = 'ABSENT'
            JOIN students s ON s.id = ar.student_id AND s.status = 'ACTIVE' AND s.deleted_at IS NULL
            WHERE r.date = ${job.school_date}::date AND r.is_submitted AND r.deleted_at IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM absence_sms_logs l
                WHERE l.student_id = s.id AND l.deleted_at IS NULL
                  AND l.status = 'SENT'
                  AND (l.sent_at AT TIME ZONE 'Africa/Nairobi')::date = ${job.school_date}::date
              )
          )
          SELECT notify_staff(
            notification_role_users('HEAD_TEACHER'),
            'attendance-headteacher-absent-sms:' || ${job.school_date}::text,
            'attendance',
            'Absent learners awaiting parent SMS',
            format('%s absent %s today awaiting parent SMS notification. Open Attendance Oversight to review reasons and send alerts.',
              cnt, CASE WHEN cnt = 1 THEN 'learner is' ELSE 'learners are' END),
            '/attendance?date=' || ${job.school_date}::text || '&tab=absentees',
            'Send parent SMS'
          )
          FROM unnotified
          WHERE cnt > 0
        `);
        await tx.execute(sql`
          SELECT notify_staff(
            notification_role_users('HEAD_TEACHER'),
            'attendance-headteacher-missing:' || c.id || ':' || ${job.school_date}::text,
            'attendance',
            'Class register not completed',
            CASE
              WHEN nullif(trim(coalesce(cover_u.first_name, '') || ' ' || coalesce(cover_u.last_name, '')), '') IS NOT NULL
                AND nullif(trim(coalesce(orig_u.first_name, '') || ' ' || coalesce(orig_u.last_name, '')), '') IS NOT NULL THEN
                format('The stand-in class teacher of %s, %s (covering for %s on leave), did not complete the register for today. Contact them to do so before the day ends.',
                  c.name,
                  trim(coalesce(cover_u.first_name, '') || ' ' || coalesce(cover_u.last_name, '')),
                  trim(coalesce(orig_u.first_name, '') || ' ' || coalesce(orig_u.last_name, '')))
              WHEN nullif(trim(coalesce(cover_u.first_name, '') || ' ' || coalesce(cover_u.last_name, '')), '') IS NOT NULL THEN
                format('The stand-in class teacher of %s, %s, did not complete the register for today. Contact them to do so before the day ends.',
                  c.name, trim(coalesce(cover_u.first_name, '') || ' ' || coalesce(cover_u.last_name, '')))
              WHEN nullif(trim(coalesce(orig_u.first_name, '') || ' ' || coalesce(orig_u.last_name, '')), '') IS NOT NULL THEN
                format('The class teacher of %s, %s, did not complete the register for today. Contact them to do so before the day ends.',
                  c.name, trim(coalesce(orig_u.first_name, '') || ' ' || coalesce(orig_u.last_name, '')))
              ELSE
                format('The register for %s was not completed today (no class teacher assigned). Follow up before the day ends.', c.name)
            END,
            '/attendance?date=' || ${job.school_date}::text,
            'View attendance'
          )
          FROM classes c
          CROSS JOIN LATERAL (SELECT notification_class_teachers(c.id, ${job.school_date}::date) AS responsible) teachers
          LEFT JOIN users cover_u ON cover_u.id = teachers.responsible[2] AND cover_u.deleted_at IS NULL
          LEFT JOIN users orig_u ON orig_u.id = coalesce(teachers.responsible[1], c.class_teacher_id) AND orig_u.deleted_at IS NULL
          WHERE c.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM students s
              WHERE s.class_id = c.id AND s.status = 'ACTIVE' AND s.deleted_at IS NULL AND s.admission_date <= ${job.school_date}::date
            )
            AND NOT EXISTS (
              SELECT 1 FROM attendance_registers r
              WHERE r.class_id = c.id AND r.date = ${job.school_date}::date AND r.is_submitted AND r.deleted_at IS NULL
            )
        `);
      } else {
        // Serialize with the existing register submit path so a committed register suppresses its alert.
        await tx.execute(sql`SELECT c.id FROM classes c WHERE c.deleted_at IS NULL AND c.class_teacher_id IS NOT NULL ORDER BY c.id FOR SHARE`);
        const deputy = job.kind === 'attendance-deputy';
        await tx.execute(sql`
          SELECT notify_staff(
            ${deputy ? sql`notification_role_users('DEPUTY_HEAD','DEPUTY_HEAD_TEACHER')` : sql`ARRAY[coalesce(teachers.responsible[2],teachers.responsible[1])]`},
            ${job.kind} || ':' || c.id || ':' || ${job.school_date}::text, 'attendance', 'Class register overdue',
            format('The %s register for %s has not been submitted.', c.name, to_char(${job.school_date}::date,'DD Mon YYYY')),
            ${deputy ? sql`'/attendance?date=' || ${job.school_date}::text` : sql`'/class-register?date=' || ${job.school_date}::text || '&classId=' || c.id`},
            ${deputy ? 'View attendance' : 'Submit register'}
          )
          FROM classes c
          CROSS JOIN LATERAL (SELECT notification_class_teachers(c.id, ${job.school_date}::date) AS responsible) teachers
          WHERE c.deleted_at IS NULL
          AND (c.class_teacher_id IS NOT NULL OR ${deputy})
          AND EXISTS (SELECT 1 FROM students s WHERE s.class_id=c.id AND s.status='ACTIVE' AND s.deleted_at IS NULL AND s.admission_date<=${job.school_date}::date)
          AND NOT EXISTS (SELECT 1 FROM attendance_registers r WHERE r.class_id=c.id AND r.date=${job.school_date}::date AND r.is_submitted AND r.deleted_at IS NULL)
        `);
      }
      await tx.execute(sql`UPDATE staff_notification_deadlines SET processed_at=now() WHERE key=${job.key}`);
    }
    const [next] = await tx.execute<{ due: number | null }>(sql`SELECT (extract(epoch FROM min(due_at)) * 1000)::double precision AS due FROM staff_notification_deadlines WHERE processed_at IS NULL`);
    return next?.due == null ? null : new Date(next.due);
  });
}

let timer: NodeJS.Timeout | undefined;
let busy = false;
let reschedule = false;
let consecutiveErrors = 0;
const MAX_ERROR_RETRIES = 3;

export function wakeNotificationDeadlines() {
  if (timer) clearTimeout(timer);
  if (busy) { reschedule = true; return; }
  busy = true;
  void processNotificationDeadlines().then((next) => {
    consecutiveErrors = 0;
    if (next) {
      const delay = Math.min(2_147_483_647, Math.max(50, next.getTime() - Date.now()));
      if (delay === 2_147_483_647) {
        timer = setTimeout(() => scheduleKnownDeadline(next), delay);
      } else {
        timer = setTimeout(wakeNotificationDeadlines, delay);
      }
      timer.unref();
    }
  }).catch((error) => {
    logServerError('Could not process notification deadlines', error);
    // Cap retries with exponential backoff so transient DB errors never keep Neon awake forever.
    if (consecutiveErrors < MAX_ERROR_RETRIES) {
      const backoff = 15_000 * 2 ** consecutiveErrors;
      consecutiveErrors++;
      timer = setTimeout(wakeNotificationDeadlines, backoff);
      timer.unref();
    }
  }).finally(() => {
    busy = false;
    if (reschedule) {
      reschedule = false;
      wakeNotificationDeadlines();
    }
  });
}

function scheduleKnownDeadline(due: Date) {
  const delay = due.getTime() - Date.now();
  if (delay <= 0) wakeNotificationDeadlines();
  else {
    timer = setTimeout(() => scheduleKnownDeadline(due), Math.min(2_147_483_647, delay));
    timer.unref();
  }
}

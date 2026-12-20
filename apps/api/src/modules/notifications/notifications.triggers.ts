import { sql } from '@school/shared';
import type { FinanceTransaction } from '../finance/financeRules.js';

export async function installNotificationTrigger(
  tx: FinanceTransaction, table: string, events: string, fn: string,
) {
  await tx.execute(sql.raw(`DROP TRIGGER IF EXISTS staff_notification_workflow ON ${table}`));
  await tx.execute(sql.raw(`CREATE TRIGGER staff_notification_workflow AFTER ${events} ON ${table}
    FOR EACH ROW EXECUTE FUNCTION ${fn}()`));
}

export async function enqueueStaffNotification(
  tx: FinanceTransaction,
  recipients: string[],
  notice: { key: string; category: string; title: string; message: string; href: string; actionLabel?: string },
) {
  if (!recipients.length) return;
  const ids = sql.join(recipients.map((id) => sql`${id}::uuid`), sql`, `);
  await tx.execute(sql`SELECT notify_staff(ARRAY[${ids}], ${notice.key} || ':' || txid_current()::text,
    ${notice.category}, ${notice.title}, ${notice.message}, ${notice.href}, ${notice.actionLabel ?? null})`);
}

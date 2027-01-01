import { db } from "../../config/db.js";
import { academicTerms, auditLogs, sql, eq, and, isNull } from "@school/shared";
export class FinanceValidationError extends Error {
  name = "FinanceValidationError";
  status = 400;
}
export type FinanceTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];
export function cents(value: unknown, allowZero = false): number {
  const text = String(value ?? "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text))
    throw new FinanceValidationError(
      "Amount must have at most two decimal places.",
    );
  const [whole, fraction = ""] = text.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (
    !Number.isSafeInteger(result) ||
    result > 9999999999 ||
    result < (allowZero ? 0 : 1)
  )
    throw new FinanceValidationError(
      "Amount must be positive and within the supported range.",
    );
  return result;
}
export function signedCents(value: unknown): number {
  const text = String(value ?? "0").trim();
  if (text.startsWith("-")) return -cents(text.slice(1), true);
  return cents(text, true);
}
export function outstandingCents(value: unknown): number {
  const text = String(value ?? "0").trim();
  if (!text || text.startsWith("-")) return 0;
  return cents(text, true);
}
export const money = (minor: number) => {
  if (!Number.isSafeInteger(minor))
    throw new FinanceValidationError("Invalid monetary total.");
  return `${minor < 0 ? "-" : ""}${Math.floor(Math.abs(minor) / 100)}.${String(Math.abs(minor) % 100).padStart(2, "0")}`;
};
export async function termForFinance(
  year?: number,
  termNumber?: number,
  reader: Pick<typeof db, "select"> = db,
) {
  if (
    !Number.isInteger(year) ||
    year! < 2000 ||
    year! > 2200 ||
    ![1, 2, 3].includes(termNumber!)
  )
    throw new FinanceValidationError(
      "Choose an explicit academic year and term (1–3).",
    );
  const [term] = await reader
    .select()
    .from(academicTerms)
    .where(
      and(
        eq(academicTerms.year, year!),
        eq(academicTerms.termNumber, termNumber!),
        isNull(academicTerms.deletedAt),
      ),
    );
  if (!term)
    throw new FinanceValidationError(
      "The selected academic term has not been configured.",
    );
  return term;
}
/** Financial audit events commit or roll back with the business transaction. */
export async function financeAudit(
  tx: FinanceTransaction,
  actorId: string,
  action: string,
  entityName: string,
  entityId: string,
  oldValues: unknown,
  newValues: unknown,
) {
  await tx.insert(auditLogs).values({
    actorId,
    userIdentifier: actorId,
    action,
    entityName,
    entityId,
    oldValues,
    newValues,
  });
}

/** The Head Teacher's configured period is authoritative; never infer a term from dates. */
export async function currentFinanceTerm(
  reader: Pick<typeof db, "execute"> = db,
  lock = false,
) {
  const rows = await reader.execute(
    sql`SELECT t.id,t.year,t.term_number AS "termNumber",s.school_name AS "schoolName",s.address,s.po_box AS "poBox",s.contact_phone AS "contactPhone",s.logo_url AS "logoUrl",s.lower_logo_url AS "lowerLogoUrl",t.start_date AS "startDate",t.end_date AS "endDate" FROM academic_terms t JOIN system_settings s ON s.current_academic_year=t.year WHERE s.deleted_at IS NULL AND t.deleted_at IS NULL AND t.is_current ${lock ? sql`FOR SHARE OF t,s` : sql``}`,
  );
  if (rows.length !== 1)
    throw new FinanceValidationError(
      "The Head Teacher must configure exactly one current academic term.",
    );
  return rows[0] as any;
}
/** Per-bill cash, including split receipts and the original links of legacy receipts. */
export function receivedForBill(billId: unknown) {
  return sql`(SELECT coalesce(sum(amount),0) FROM (
 SELECT a.amount FROM fee_payment_allocations a JOIN fee_payments p ON p.id=a.payment_id WHERE a.bill_id=${billId} AND NOT p.is_reversed AND p.deleted_at IS NULL
 UNION ALL SELECT p.amount_paid FROM fee_payments p WHERE p.bill_id=${billId} AND NOT p.is_reversed AND p.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id)
 ) received)`;
}
/** True iff at least one active Bursar exists AND every active Bursar is currently on approved unreturned leave. */
export async function isBursarUnavailableOnLeave(
  reader: Pick<typeof db, "execute"> = db,
): Promise<boolean> {
  try {
    const bursars = await reader.execute<{ id: string }>(sql`
      SELECT u.id
      FROM users u
      JOIN roles r ON r.id = u.role_id
      WHERE r.name = 'BURSAR' AND u.is_active = true AND u.deleted_at IS NULL
    `);
    if (!bursars.length) return false;

    const bursarIds = bursars.map((row) => String(row.id));
    const leaves = await reader.execute<{ teacher_id: string; notes: string | null }>(sql`
      SELECT teacher_id, notes
      FROM teacher_leave_requests
      WHERE teacher_id IN (${sql.join(bursarIds.map((id) => sql`${id}::uuid`), sql`,`)})
        AND status = 'APPROVED'
        AND start_date <= (now() AT TIME ZONE 'Africa/Nairobi')::date
        AND deleted_at IS NULL
    `);
    const onLeave = new Set<string>();
    for (const row of leaves) {
      let parsedNotes: any = {};
      try {
        if (row.notes && row.notes.startsWith("{")) parsedNotes = JSON.parse(row.notes);
      } catch {
        parsedNotes = {};
      }
      if (!parsedNotes || parsedNotes.isReturned !== true) {
        onLeave.add(String(row.teacher_id));
      }
    }
    return bursarIds.every((id) => onLeave.has(id));
  } catch (err: any) {
    const pgCode = err?.code || err?.cause?.code;
    if (pgCode === "42P01") return false;
    throw err;
  }
}

/** Preserve historical credits without manufacturing a new receipt or rewriting old invoices.
 * Existing credit covers the oldest positive bill portions before new cash is allocated.
 */
export function billDebts<
  T extends {
    id: unknown;
    balance: unknown;
    year: unknown;
    termNumber: unknown;
  },
>(rows: T[]) {
  const signed = (value: unknown) => {
    const text = String(value);
    return text.startsWith("-")
      ? -cents(text.slice(1), true)
      : cents(text, true);
  };
  let credit = rows.reduce(
    (sum, b) => sum + Math.max(0, -signed(b.balance)),
    0,
  );
  return [...rows]
    .sort(
      (a, b) =>
        Number(a.year) - Number(b.year) ||
        Number(a.termNumber) - Number(b.termNumber) ||
        String(a.id).localeCompare(String(b.id)),
    )
    .map((b) => {
      const positive = Math.max(0, signed(b.balance)),
        covered = Math.min(positive, credit);
      credit -= covered;
      return { ...b, dueMinor: positive - covered };
    });
}

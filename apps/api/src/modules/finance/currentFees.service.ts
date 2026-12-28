import { activeFeeLearner } from "./learnerEligibility.js";
import { db } from "../../config/db.js";
import { sql, studentBills, auditLogs } from "@school/shared";
import {
  cents,
  money,
  receivedForBill,
  FinanceValidationError,
  type FinanceTransaction,
} from "./financeRules.js";

/** Rates become collectible automatically. Persist charges at configuration/admission
 * boundaries so switching terms retains unpaid debt, even without any payments.
 * Reads remain read-only; payment recording also ensures missing current charges.
 */
export class CurrentFeesService {
  static async lock(tx: FinanceTransaction) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended('fee-configuration',0))`,
    );
  }
  static async synchronize(actorId?: string) {
    return db.transaction((tx) => this.apply(tx, actorId));
  }
  static async apply(
    tx: FinanceTransaction,
    actorId?: string,
    refreshRates = false,
    studentIds?: string[],
  ) {
    await this.lock(tx);
    const terms = await tx.execute(
      sql`SELECT t.id,t.year,t.term_number AS "termNumber",t.end_date AS "endDate" FROM academic_terms t JOIN system_settings s ON s.current_academic_year=t.year WHERE s.deleted_at IS NULL AND t.deleted_at IS NULL AND t.is_current FOR SHARE OF t,s`,
    );
    if (!terms.length)
      return { created: 0, updated: 0, missing: [] as string[] };
    if (terms.length !== 1)
      throw new FinanceValidationError(
        "The Head Teacher must configure exactly one current academic term.",
      );
    const term = terms[0];
    const scope = studentIds
      ? sql`AND student_id IN (${sql.join(
          studentIds.map((id) => sql`${id}::uuid`),
          sql`,`,
        )})`
      : sql``;
    const rosterScope = studentIds
      ? sql`AND s.id IN (${sql.join(
          studentIds.map((id) => sql`${id}::uuid`),
          sql`,`,
        )})`
      : sql``;
    // Use the same bill lock order as payment recording. Re-read amounts after locks.
    await tx.execute(
      sql`SELECT id FROM student_bills WHERE term_id=${term.id}::uuid AND deleted_at IS NULL ${scope} ORDER BY id FOR UPDATE`,
    );
    const rows =
      await tx.execute(sql`SELECT s.id AS "studentId",c.name AS "className",coalesce(cf.total_amount,lf.total_amount)::text amount,b.id,b.billed_amount::text AS billed,b.waiver_amount::text AS waiver,b.paid_amount::text AS paid,b.net_amount::text AS net,b.balance::text,
      (b.id IS NULL OR (b.paid_amount=${receivedForBill(sql`b.id`)} AND b.balance=b.net_amount-b.paid_amount AND b.net_amount=b.billed_amount-b.waiver_amount)) consistent
      FROM students s JOIN classes c ON c.id=s.class_id
      LEFT JOIN fee_structures cf ON cf.term_id=${term.id}::uuid AND cf.class_id=c.id AND cf.deleted_at IS NULL
      LEFT JOIN fee_structures lf ON lf.term_id=${term.id}::uuid AND lf.class_id IS NULL AND lf.level_category=c.level_category AND lf.deleted_at IS NULL
      LEFT JOIN student_bills b ON b.student_id=s.id AND b.term_id=${term.id}::uuid AND b.deleted_at IS NULL
      WHERE ${activeFeeLearner()}
        AND (s.admission_date IS NULL OR (s.admission_date <= make_date(GREATEST(${term.year}::int, extract(year FROM ${term.endDate}::date)::int), 12, 31) AND NOT (${term.termNumber === 3} AND s.admission_date > ${term.endDate}::date)))
        ${rosterScope} ORDER BY s.id FOR SHARE OF s,c`);
    const missing = new Set<string>();
    const creates: (typeof studentBills.$inferInsert)[] = [];
    const changes: {
      id: string;
      amount: string;
      net: string;
      balance: string;
      before: any;
    }[] = [];
    for (const row of rows) {
      if (row.amount === null) {
        missing.add(String(row.className));
        continue;
      }
      const amount = money(cents(row.amount, true));
      if (!row.id) {
        creates.push({
          studentId: String(row.studentId),
          termId: String(term.id),
          title: `Term ${term.termNumber} ${term.year} School Fees`,
          billedAmount: amount,
          netAmount: amount,
          balance: amount,
        });
        continue;
      }
      if (!refreshRates || amount === row.billed) continue;
      if (!row.consistent)
        throw new FinanceValidationError(
          "An affected learner account needs reconciliation before changing current fees.",
        );
      const net = cents(amount, true) - cents(row.waiver, true);
      if (net < 0)
        throw new FinanceValidationError(
          "A current fee cannot be lower than an existing waiver. Review that account first.",
        );
      changes.push({
        id: String(row.id),
        amount,
        net: money(net),
        balance: money(net - cents(row.paid, true)),
        before: row,
      });
    }
    const audits: (typeof auditLogs.$inferInsert)[] = [];
    for (let offset = 0; offset < creates.length; offset += 500) {
      const saved = await tx
        .insert(studentBills)
        .values(creates.slice(offset, offset + 500))
        .returning();
      audits.push(
        ...saved.map((row) => ({
          actorId: actorId || null,
          userIdentifier: actorId || "SYSTEM_AUTO_FEES",
          action: "TERM_FEE_APPLIED",
          entityName: "student_bills",
          entityId: row.id,
          newValues: row,
        })),
      );
    }
    for (let offset = 0; offset < changes.length; offset += 500) {
      const batch = changes.slice(offset, offset + 500);
      await tx.execute(
        sql`UPDATE student_bills b SET billed_amount=v.amount,net_amount=v.net,balance=v.balance,updated_at=now() FROM(VALUES ${sql.join(
          batch.map(
            (row) =>
              sql`(${row.id}::uuid,${row.amount}::numeric,${row.net}::numeric,${row.balance}::numeric)`,
          ),
          sql`,`,
        )}) v(id,amount,net,balance) WHERE b.id=v.id`,
      );
    }
    if (changes.length) {
      audits.push(
        ...changes.map((row) => ({
          actorId: actorId || null,
          userIdentifier: actorId || "SYSTEM_AUTO_FEES",
          action: "CURRENT_TERM_FEE_CHANGED",
          entityName: "student_bills",
          entityId: row.id,
          oldValues: row.before,
          newValues: {
            billedAmount: row.amount,
            netAmount: row.net,
            balance: row.balance,
          },
        })),
      );
    }
    for (let offset = 0; offset < audits.length; offset += 500)
      await tx.insert(auditLogs).values(audits.slice(offset, offset + 500));
    return {
      created: creates.length,
      updated: changes.length,
      missing: [...missing].sort(),
    };
  }
}

import { CurrentFeesService } from "./currentFees.service.js";
import { db } from "../../config/db.js";
import { sql } from "@school/shared";
import {
  currentFinanceTerm,
  billDebts,
  type FinanceTransaction,
  cents,
  money,
  financeAudit,
  FinanceValidationError,
} from "./financeRules.js";

function nextFinancePeriod(current: { year: number; termNumber: number }) {
  return {
    untilYear: current.year + (current.termNumber === 3 ? 1 : 0),
    untilTerm: (current.termNumber % 3) + 1,
  };
}

export class FeeDeferralsService {
  static async options(studentId: string) {
    const term = await currentFinanceTerm();
    const { untilYear, untilTerm } = nextFinancePeriod(term);
    const rows = await db.execute(
      sql`SELECT b.id,b.term_id AS "termId",t.year,t.term_number AS "termNumber",b.balance::text,
        (SELECT d.status FROM fee_deferrals d WHERE d.student_id=b.student_id AND d.term_id=b.term_id ORDER BY d.created_at DESC,d.id DESC LIMIT 1) status,
        (SELECT max(d.approved_amount)::text FROM fee_deferrals d
         WHERE d.student_id=b.student_id AND d.term_id=b.term_id AND d.status='APPROVED'
           AND d.until_year*3+d.until_term>=${untilYear * 3 + untilTerm}) AS "carriedAmount"
        FROM student_bills b JOIN academic_terms t ON t.id=b.term_id
        WHERE b.student_id=${studentId}::uuid AND b.deleted_at IS NULL AND t.year*3+t.term_number<=${term.year * 3 + term.termNumber} ORDER BY b.id`,
    );
    const carriedByTerm = new Map(
      rows.map((row) => [row.termId, row.carriedAmount]),
    );
    return billDebts(rows as any[])
      .filter((b) => b.dueMinor > 0)
      .map((b) => ({
        ...b,
        amount: money(b.dueMinor),
        alreadyCarried:
          cents(carriedByTerm.get(b.termId) ?? "0", true) >= b.dueMinor,
      }));
  }
  private static async debts(
    tx: FinanceTransaction,
    studentId: string,
    current: { year: number; termNumber: number },
  ) {
    const rows = await tx.execute(
      sql`SELECT b.id,b.term_id AS "termId",t.year,t.term_number AS "termNumber",b.balance::text FROM student_bills b JOIN academic_terms t ON t.id=b.term_id WHERE b.student_id=${studentId}::uuid AND b.deleted_at IS NULL AND t.year*3+t.term_number<=${current.year * 3 + current.termNumber} ORDER BY b.id FOR UPDATE OF b`,
    );
    return billDebts(rows as any[]);
  }
  static async list(offset = 0) {
    const term = await currentFinanceTerm();
    const items = await db.execute(
      sql`WITH raw AS(SELECT b.student_id,b.term_id,greatest(b.balance,0) positive,coalesce(sum(greatest(b.balance,0)) OVER(PARTITION BY b.student_id ORDER BY t.year,t.term_number,b.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) earlier,sum(greatest(-b.balance,0)) OVER(PARTITION BY b.student_id) credit FROM student_bills b JOIN academic_terms t ON t.id=b.term_id WHERE b.deleted_at IS NULL AND t.year*3+t.term_number<=${term.year * 3 + term.termNumber}),debt AS(SELECT *,greatest(positive-greatest(credit-earlier,0),0) due FROM raw) SELECT d.id,d.student_id AS "studentId",concat_ws(' ',s.first_name,s.middle_name,s.last_name) AS "learnerName",g.full_name AS "parentName",t.year,t.term_number AS "termNumber",d.amount::text AS "requestedAmount",d.approved_amount::text AS "approvedAmount",debt.due::text AS amount,d.status,d.reason,d.until_year AS "untilYear",d.until_term AS "untilTerm",d.decision_reason AS "decisionReason",count(*) OVER()::int total FROM fee_deferrals d JOIN students s ON s.id=d.student_id JOIN guardians g ON g.id=s.primary_guardian_id JOIN academic_terms t ON t.id=d.term_id JOIN debt ON debt.student_id=d.student_id AND debt.term_id=d.term_id ORDER BY (d.status='PENDING') DESC,d.created_at DESC,d.id LIMIT 25 OFFSET ${offset}`,
    );
    return { items, total: items[0]?.total || 0, currentTerm: term };
  }
  static async request(
    studentId: string,
    termId: string,
    reason: string | undefined,
    actorId: string,
    role: string,
    expectedPeriod?: string,
    expectedAmount?: string,
  ) {
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const current = await currentFinanceTerm(tx, true);
      if (expectedPeriod && expectedPeriod !== current.id)
        throw new FinanceValidationError(
          "The school term changed. Refresh and review the balance.",
        );
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`deferral:${studentId}:${termId}`},0))`,
      );
      const bill = (await this.debts(tx, studentId, current)).find(
        (b) => b.termId === termId && b.dueMinor > 0,
      );
      if (!bill)
        throw new FinanceValidationError(
          "No unpaid posted fee is available for this term.",
        );
      const [pending] = await tx.execute(
        sql`SELECT * FROM fee_deferrals WHERE student_id=${studentId}::uuid AND term_id=${termId}::uuid AND status='PENDING'`,
      );
      const amount = money(bill.dueMinor);
      const note = reason?.trim() || null;
      const { untilYear, untilTerm } = nextFinancePeriod(current);
      const direct = role === "HEAD_TEACHER";
      if (pending && !direct) return pending;
      if (!pending) {
        const [approved] = await tx.execute(
          sql`SELECT * FROM fee_deferrals
            WHERE student_id=${studentId}::uuid AND term_id=${termId}::uuid AND status='APPROVED'
              AND until_year*3+until_term>=${untilYear * 3 + untilTerm} AND approved_amount>=${amount}::numeric
            ORDER BY decided_at DESC LIMIT 1`,
        );
        if (approved) return approved;
      }
      if (
        direct &&
        expectedAmount !== undefined &&
        cents(expectedAmount) !== bill.dueMinor
      )
        throw new FinanceValidationError(
          "The balance changed. Refresh and review the remaining amount.",
        );
      if (pending)
        return this.recordDecision(tx, pending, actorId, note, {
          amount,
          untilYear,
          untilTerm,
        });
      const [row] = await tx.execute(
        sql`INSERT INTO fee_deferrals
          (student_id,term_id,amount,reason,requested_by_id,status,approved_amount,until_year,until_term,decided_by_id,decided_at)
          VALUES(${studentId}::uuid,${termId}::uuid,${amount},${note},${actorId}::uuid,${direct ? "APPROVED" : "PENDING"},
            ${direct ? amount : null},${direct ? untilYear : null},${direct ? untilTerm : null},
            ${direct ? actorId : null}::uuid,CASE WHEN ${direct} THEN now() END) RETURNING *`,
      );
      await financeAudit(
        tx,
        actorId,
        direct ? "FEE_CARRY_RECORDED" : "FEE_CARRY_REQUESTED",
        "fee_deferrals",
        String(row.id),
        null,
        row,
      );
      return row;
    });
  }
  private static async recordDecision(
    tx: FinanceTransaction,
    row: Record<string, unknown>,
    actorId: string,
    note: string | null,
    approval?: { amount: string; untilYear: number; untilTerm: number },
  ) {
    const id = String(row.id);
    const [saved] = await tx.execute(
      sql`UPDATE fee_deferrals SET until_year=${approval?.untilYear ?? null},until_term=${approval?.untilTerm ?? null},
        status=${approval ? "APPROVED" : "REJECTED"},approved_amount=${approval?.amount ?? null},
        decided_by_id=${actorId}::uuid,decided_at=now(),decision_reason=${note} WHERE id=${id}::uuid RETURNING *`,
    );
    await financeAudit(
      tx,
      actorId,
      approval ? "FEE_CARRY_APPROVED" : "FEE_CARRY_REJECTED",
      "fee_deferrals",
      id,
      row,
      saved,
    );
    return saved;
  }
  static async decide(
    id: string,
    approve: boolean,
    expectedAmount: string,
    reason: string | undefined,
    actorId: string,
    role: string,
    expectedPeriod?: string,
  ) {
    if (role !== "HEAD_TEACHER")
      throw Object.assign(
        new Error("Only the Head Teacher can approve carry-forward."),
        { status: 403 },
      );
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const current = await currentFinanceTerm(tx, true);
      if (expectedPeriod && expectedPeriod !== current.id)
        throw new FinanceValidationError(
          "The school term changed. Refresh and review the request.",
        );
      const [row] = await tx.execute(
        sql`SELECT * FROM fee_deferrals WHERE id=${id}::uuid FOR UPDATE`,
      );
      if (!row || row.status !== "PENDING")
        throw new FinanceValidationError(
          "This request has already been decided or is unavailable.",
        );
      const bill = (await this.debts(tx, String(row.student_id), current)).find(
        (b) => b.termId === row.term_id,
      );
      if (approve && (!bill || bill.dueMinor <= 0))
        throw new FinanceValidationError(
          "These fees have already been cleared. Refresh the requests.",
        );
      if (approve && bill!.dueMinor !== cents(expectedAmount))
        throw new FinanceValidationError(
          "The balance changed. Refresh and review the remaining amount.",
        );
      return this.recordDecision(
        tx,
        row,
        actorId,
        reason?.trim() || null,
        approve
          ? { ...nextFinancePeriod(current), amount: money(bill!.dueMinor) }
          : undefined,
      );
    });
  }
}

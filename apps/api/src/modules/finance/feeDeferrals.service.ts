import { CurrentFeesService } from "./currentFees.service.js";
import { db } from "../../config/db.js";
import { auditLogs, feeDeferrals, sql } from "@school/shared";
import { activeFeeLearner } from "./learnerEligibility.js";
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

type FinancePeriod = { id: string; year: number; termNumber: number };
function billDebtCtes(period: FinancePeriod, scope = sql``) {
  return sql`raw AS (
    SELECT b.student_id, b.term_id, greatest(b.balance,0) AS positive,
      coalesce(sum(greatest(b.balance,0)) OVER (
        PARTITION BY b.student_id ORDER BY t.year,t.term_number,b.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),0) AS earlier,
      sum(greatest(-b.balance,0)) OVER (PARTITION BY b.student_id) AS credit
    FROM student_bills b JOIN academic_terms t ON t.id=b.term_id
    WHERE b.deleted_at IS NULL AND t.year*3+t.term_number<=${period.year * 3 + period.termNumber}
      ${scope}
  ), debt AS (
    SELECT *, greatest(positive-greatest(credit-earlier,0),0) AS due FROM raw
  )`;
}

type CarrySelection = {
  studentId: string;
  termId: string;
  expectedAmount: string;
};

function optionKey(row: { studentId: string; termId: string }) {
  return `${row.studentId}:${row.termId}`;
}

export class FeeDeferralsService {
  static async options(studentId: string) {
    const term = await currentFinanceTerm();
    return this.optionsForLearners(db, term, [studentId]);
  }

  static async optionsForLearners(
    reader: Pick<FinanceTransaction, "execute">,
    term: FinancePeriod,
    studentIds: string[],
  ) {
    if (!studentIds.length) return [];
    const { untilYear, untilTerm } = nextFinancePeriod(term);
    const rows = await reader.execute<{
      id: string;
      studentId: string;
      termId: string;
      year: number;
      termNumber: number;
      balance: string;
      status: string | null;
      carriedAmount: string | null;
    }>(
      sql`SELECT b.id,b.student_id AS "studentId",b.term_id AS "termId",t.year,t.term_number AS "termNumber",b.balance::text,
        (SELECT d.status FROM fee_deferrals d WHERE d.student_id=b.student_id AND d.term_id=b.term_id
          ORDER BY (d.status='PENDING') DESC,d.created_at DESC,d.id DESC LIMIT 1) status,
        (SELECT max(d.approved_amount)::text FROM fee_deferrals d
         WHERE d.student_id=b.student_id AND d.term_id=b.term_id AND d.status='APPROVED'
           AND d.until_year*3+d.until_term>=${untilYear * 3 + untilTerm}) AS "carriedAmount"
        FROM student_bills b JOIN academic_terms t ON t.id=b.term_id
        WHERE b.student_id IN (${sql.join(
          studentIds.map((id) => sql`${id}::uuid`),
          sql`,`,
        )})
          AND b.deleted_at IS NULL AND t.year*3+t.term_number<=${term.year * 3 + term.termNumber}
          AND EXISTS (
            SELECT 1 FROM academic_terms active JOIN system_settings settings ON settings.current_academic_year=active.year
            WHERE active.id=${term.id}::uuid AND active.is_current AND active.deleted_at IS NULL AND settings.deleted_at IS NULL
          )
        ORDER BY b.student_id,b.id`,
    );
    const byLearner = new Map<string, (typeof rows)[number][]>();
    for (const row of rows) {
      const bills = byLearner.get(row.studentId) ?? [];
      bills.push(row);
      byLearner.set(row.studentId, bills);
    }
    return [...byLearner.values()].flatMap((bills) =>
      billDebts(bills)
        .filter((bill) => bill.dueMinor > 0)
        .map((bill) => ({
          ...bill,
          amount: money(bill.dueMinor),
          alreadyCarried:
            cents(bill.carriedAmount ?? "0", true) >= bill.dueMinor,
        })),
    );
  }

  private static async paidLearners(
    reader: Pick<FinanceTransaction, "execute">,
    paymentId: string,
    actorId: string,
    termId: string,
  ) {
    const receipts = await reader.execute<{ studentId: string }>(sql`
      SELECT p.student_id AS "studentId"
      FROM fee_payments p JOIN parent_fee_payments family ON family.id=p.parent_payment_id
      WHERE family.id=${paymentId}::uuid AND family.actor_id=${actorId}::uuid
        AND family.term_id=${termId}::uuid AND p.deleted_at IS NULL AND NOT p.is_reversed
    `);
    if (!receipts.length)
      throw new FinanceValidationError(
        "This payment is unavailable for carry-forward in the current term.",
      );
    return receipts.map((receipt) => receipt.studentId);
  }

  static async paymentOptions(paymentId: string, actorId: string) {
    const term = await currentFinanceTerm();
    const learners = await this.paidLearners(db, paymentId, actorId, term.id);
    return (await this.optionsForLearners(db, term, learners)).filter(
      (row) => !row.alreadyCarried && row.status !== "PENDING",
    );
  }

  static async requestAfterPayment(
    paymentId: string,
    actorId: string,
    selections: CarrySelection[],
    reason?: string,
  ) {
    const keys = selections.map(optionKey);
    if (new Set(keys).size !== keys.length)
      throw new FinanceValidationError("Select each balance once.");

    return db.transaction(async (tx) => {
      // Shared with payments, term changes and individual carry-forward decisions.
      await CurrentFeesService.lock(tx);
      const term = await currentFinanceTerm(tx, true);
      const learners = new Set(
        await this.paidLearners(tx, paymentId, actorId, term.id),
      );
      if (selections.some((row) => !learners.has(row.studentId))) {
        throw new FinanceValidationError(
          "Only learners included in this payment can be requested here.",
        );
      }

      const options = await this.optionsForLearners(tx, term, [...learners]);
      const byKey = new Map(options.map((row) => [optionKey(row), row]));
      const requests: (typeof feeDeferrals.$inferInsert)[] = [];
      for (const selection of selections) {
        const row = byKey.get(optionKey(selection));
        if (row?.status === "PENDING" || row?.alreadyCarried) continue;
        if (!row || cents(selection.expectedAmount) !== cents(row.amount)) {
          throw new FinanceValidationError(
            "A balance changed. Refresh the remaining fees and review your selection.",
          );
        }
        requests.push({
          studentId: row.studentId,
          termId: row.termId,
          amount: row.amount,
          reason: reason?.trim() || null,
          requestedById: actorId,
        });
      }

      if (requests.length) {
        const saved = await tx
          .insert(feeDeferrals)
          .values(requests)
          .returning();
        await tx.insert(auditLogs).values(
          saved.map((row) => ({
            actorId,
            userIdentifier: actorId,
            action: "FEE_CARRY_REQUESTED",
            entityName: "fee_deferrals",
            entityId: row.id,
            newValues: row,
          })),
        );
      }
      return { requested: requests.length };
    });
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
      sql`WITH ${billDebtCtes(term)} SELECT d.id,d.student_id AS "studentId",concat_ws(' ',s.first_name,s.middle_name,s.last_name) AS "learnerName",g.full_name AS "parentName",t.year,t.term_number AS "termNumber",d.amount::text AS "requestedAmount",d.approved_amount::text AS "approvedAmount",debt.due::text AS amount,d.status,d.reason,d.until_year AS "untilYear",d.until_term AS "untilTerm",d.decision_reason AS "decisionReason" FROM fee_deferrals d JOIN students s ON s.id=d.student_id JOIN guardians g ON g.id=s.primary_guardian_id JOIN academic_terms t ON t.id=d.term_id JOIN debt ON debt.student_id=d.student_id AND debt.term_id=d.term_id ORDER BY (d.status='PENDING') DESC,d.created_at DESC,d.id LIMIT 25 OFFSET ${offset}`,
    );
    const [{ total }] = await db.execute<{ total: number }>(
      sql`SELECT count(*)::int AS total FROM fee_deferrals`,
    );
    return { items, total: total ?? 0, currentTerm: term };
  }

  static async incoming(
    term: FinancePeriod,
    limit: number,
    offset: number,
    reader: Pick<typeof db, "execute"> = db,
  ) {
    const termOrder = term.year * 3 + term.termNumber;
    const [result] = await reader.execute(sql`WITH approvals AS (
      SELECT d.student_id, d.term_id, max(d.approved_amount) AS approved,
        min(source.year) AS "sourceYear", min(source.term_number) AS "sourceTerm"
      FROM fee_deferrals d JOIN academic_terms source ON source.id=d.term_id
      JOIN students s ON s.id=d.student_id JOIN classes c ON c.id=s.class_id
      WHERE d.status='APPROVED' AND d.approved_amount>0 AND ${activeFeeLearner()}
        AND d.until_year=${term.year} AND d.until_term=${term.termNumber}
        AND source.year*3+source.term_number<${termOrder}
        AND source.deleted_at IS NULL
      GROUP BY d.student_id, d.term_id
    ), ${billDebtCtes(term, sql`AND b.student_id IN (SELECT student_id FROM approvals)`)},
    remaining AS (
      SELECT s.id, c.name AS "className", c.numeric_order AS "classOrder",
        concat_ws(' ',s.first_name,nullif(trim(s.middle_name),''),s.last_name) AS "learnerName",
        a."sourceYear", a."sourceTerm",
        a.approved AS "approvedAmount", least(a.approved,debt.due) AS "remainingAmount"
      FROM approvals a JOIN debt USING (student_id, term_id)
      JOIN students s ON s.id=a.student_id JOIN classes c ON c.id=s.class_id
      WHERE debt.due>0
    )
    SELECT (SELECT count(*)::int FROM remaining) AS total,
      coalesce(jsonb_agg(to_jsonb(page) - 'classOrder' ORDER BY page."classOrder",page."learnerName",page.id),'[]'::jsonb) AS items
    FROM (
      SELECT id, "className", "classOrder", "learnerName", "sourceYear", "sourceTerm",
        "approvedAmount"::text, "remainingAmount"::text
      FROM remaining ORDER BY "classOrder","learnerName",id LIMIT ${limit} OFFSET ${offset}
    ) page`);
    return result;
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
      if (approve) {
        const [activeLearner] = await tx.execute(
          sql`SELECT s.id FROM students s JOIN classes c ON c.id=s.class_id WHERE s.id=${row.student_id}::uuid AND s.deleted_at IS NULL AND c.deleted_at IS NULL AND s.status IN ('ACTIVE', 'PENDING')`,
        );
        if (!activeLearner) {
          throw new FinanceValidationError(
            "Cannot approve carry-forward for an exited or inactive learner.",
          );
        }
      }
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

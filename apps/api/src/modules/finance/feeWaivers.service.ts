import { db } from '../../config/db.js';
import { feeWaivers, sql } from '@school/shared';
import { CurrentFeesService } from './currentFees.service.js';
import {
  cents,
  currentFinanceTerm,
  financeAudit,
  FinanceValidationError,
  money,
  receivedForBill,
  signedCents,
} from './financeRules.js';

export const WAIVER_CATEGORIES = [
  'ORPHAN_NEEDY',
  'STAFF_CHILD',
  'SIBLING_DISCOUNT',
  'SCHOLARSHIP',
  'OTHER',
] as const;

export type WaiverCategory = (typeof WAIVER_CATEGORIES)[number];
export type WaiverStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export class FeeWaiversService {
  static async options(studentId: string) {
    const term = await currentFinanceTerm();
    const rows = await db.execute<{
      billId: string;
      termId: string;
      year: number;
      termNumber: number;
      billedAmount: string;
      waiverAmount: string;
      paidAmount: string;
      netAmount: string;
      balance: string;
      maxWaiver: string;
      pendingWaiverId: string | null;
      latestStatus: string | null;
    }>(sql`
      SELECT b.id AS "billId", b.term_id AS "termId", t.year, t.term_number AS "termNumber",
        b.billed_amount::text AS "billedAmount", b.waiver_amount::text AS "waiverAmount",
        b.paid_amount::text AS "paidAmount", b.net_amount::text AS "netAmount",
        b.balance::text AS "balance",
        greatest(b.balance, 0)::text AS "maxWaiver",
        (SELECT w.id FROM fee_waivers w WHERE w.student_id = b.student_id AND w.term_id = b.term_id AND w.status = 'PENDING' LIMIT 1) AS "pendingWaiverId",
        (SELECT w.status FROM fee_waivers w WHERE w.student_id = b.student_id AND w.term_id = b.term_id ORDER BY (w.status = 'PENDING') DESC, w.created_at DESC, w.id DESC LIMIT 1) AS "latestStatus"
      FROM student_bills b
      JOIN academic_terms t ON t.id = b.term_id
      WHERE b.student_id = ${studentId}::uuid
        AND b.deleted_at IS NULL
        AND t.year * 3 + t.term_number <= ${term.year * 3 + term.termNumber}
        AND b.balance > 0
      ORDER BY t.year DESC, t.term_number DESC, b.id
    `);
    return rows;
  }

  static async request(
    input: {
      studentId: string;
      termId: string;
      category: WaiverCategory;
      amount: string | number;
      reason: string;
    },
    actorId: string,
  ) {
    const amountMinor = cents(input.amount);
    const amount = money(amountMinor);
    const reason = input.reason.trim();
    if (reason.length < 5) {
      throw new FinanceValidationError('Enter a clear reason (at least 5 characters) for this waiver request.');
    }

    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const current = await currentFinanceTerm(tx, true);
      const [learner] = await tx.execute<{ id: string }>(sql`
        SELECT id FROM students WHERE id = ${input.studentId}::uuid AND status = 'ACTIVE' AND deleted_at IS NULL FOR SHARE
      `);
      if (!learner) {
        throw new FinanceValidationError('Active learner not found.');
      }

      if (input.termId === current.id) {
        await CurrentFeesService.apply(tx, actorId, false, [input.studentId]);
      }

      const [bill] = await tx.execute<{
        id: string;
        billedAmount: string;
        waiverAmount: string;
        paidAmount: string;
        netAmount: string;
        balance: string;
      }>(sql`
        SELECT id, billed_amount::text AS "billedAmount", waiver_amount::text AS "waiverAmount",
          paid_amount::text AS "paidAmount", net_amount::text AS "netAmount", balance::text AS "balance"
        FROM student_bills
        WHERE student_id = ${input.studentId}::uuid AND term_id = ${input.termId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `);
      if (!bill) {
        throw new FinanceValidationError('No posted fee bill exists for this learner in the selected term.');
      }

      const maxAllowed = Math.max(0, signedCents(bill.balance));
      if (maxAllowed <= 0) {
        throw new FinanceValidationError('This bill has no remaining unpaid balance to waive.');
      }
      if (amountMinor > maxAllowed) {
        throw new FinanceValidationError(
          `Waiver exceeds the remaining unpaid balance (KES ${money(maxAllowed)}).`,
        );
      }

      let created: { id: string; status: string };
      try {
        [created] = await tx
          .insert(feeWaivers)
          .values({
            studentId: input.studentId,
            termId: input.termId,
            billId: bill.id,
            category: input.category,
            amount,
            status: 'PENDING',
            reason,
            requestedById: actorId,
          })
          .returning({ id: feeWaivers.id, status: feeWaivers.status });
      } catch (error: any) {
        const pgCode = error?.code || error?.cause?.code;
        if (pgCode === '23505') {
          throw new FinanceValidationError(
            'A waiver request for this learner and term is already awaiting Head Teacher approval.',
          );
        }
        throw error;
      }

      await financeAudit(tx, actorId, 'FEE_WAIVER_REQUESTED', 'fee_waivers', created.id, null, {
        studentId: input.studentId,
        termId: input.termId,
        billId: bill.id,
        category: input.category,
        amount,
        reason,
      });

      return created;
    });
  }

  static async decide(
    id: string,
    input: { approve: boolean; approvedAmount?: string | number; reason?: string },
    actorId: string,
    actorRole: string,
  ) {
    if (actorRole !== 'HEAD_TEACHER') {
      throw Object.assign(new Error('Only the Head Teacher can approve or decline fee waivers.'), { status: 403 });
    }
    const reason = input.reason?.trim() || '';
    if (!input.approve && reason.length < 3) {
      throw new FinanceValidationError('Enter a reason when declining a fee waiver request.');
    }

    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const [row] = await tx.execute<{
        id: string;
        studentId: string;
        termId: string;
        billId: string | null;
        category: string;
        amount: string;
        status: string;
      }>(sql`
        SELECT id, student_id AS "studentId", term_id AS "termId", bill_id AS "billId",
          category, amount::text, status
        FROM fee_waivers
        WHERE id = ${id}::uuid
        FOR UPDATE
      `);
      if (!row) throw new FinanceValidationError('Fee waiver request not found.');
      if (row.status !== 'PENDING') {
        throw new FinanceValidationError('This fee waiver request has already been reviewed.');
      }

      if (!input.approve) {
        await tx.execute(sql`
          UPDATE fee_waivers
          SET status = 'REJECTED', decided_by_id = ${actorId}::uuid, decided_at = now(), decision_reason = ${reason}
          WHERE id = ${id}::uuid
        `);
        await financeAudit(tx, actorId, 'FEE_WAIVER_REJECTED', 'fee_waivers', id, row, {
          status: 'REJECTED',
          reason,
        });
        return { id, status: 'REJECTED' as const };
      }

      const [learner] = await tx.execute<{ id: string }>(sql`
        SELECT id FROM students WHERE id = ${row.studentId}::uuid AND status = 'ACTIVE' AND deleted_at IS NULL FOR SHARE
      `);
      if (!learner) {
        throw new FinanceValidationError('This learner is no longer active. Decline this waiver request.');
      }

      const [bill] = await tx.execute<{
        id: string;
        billedAmount: string;
        waiverAmount: string;
        paidAmount: string;
        netAmount: string;
        balance: string;
        consistent: boolean;
      }>(sql`
        SELECT b.id, b.billed_amount::text AS "billedAmount", b.waiver_amount::text AS "waiverAmount",
          b.paid_amount::text AS "paidAmount", b.net_amount::text AS "netAmount", b.balance::text AS "balance",
          (b.paid_amount = ${receivedForBill(sql`b.id`)} AND b.balance = b.net_amount - b.paid_amount AND b.net_amount = b.billed_amount - b.waiver_amount) AS consistent
        FROM student_bills b
        WHERE b.student_id = ${row.studentId}::uuid AND b.term_id = ${row.termId}::uuid AND b.deleted_at IS NULL
        FOR UPDATE OF b
      `);
      if (!bill) {
        throw new FinanceValidationError('The target fee bill is no longer available.');
      }
      if (!bill.consistent) {
        throw new FinanceValidationError('Bill totals do not match the payment ledger. Reconcile before approving a waiver.');
      }

      const deltaMinor = cents(input.approvedAmount ?? row.amount);
      const billedMinor = cents(bill.billedAmount, true);
      const priorWaiverMinor = cents(bill.waiverAmount, true);
      const paidMinor = cents(bill.paidAmount, true);
      const remainingUnpaidMinor = Math.max(0, billedMinor - priorWaiverMinor - paidMinor);
      if (remainingUnpaidMinor <= 0) {
        throw new FinanceValidationError(
          'This bill has already been paid in full and has no remaining balance to waive.',
        );
      }
      if (deltaMinor > remainingUnpaidMinor) {
        throw new FinanceValidationError(
          `Approved waiver exceeds the remaining unpaid balance (KES ${money(remainingUnpaidMinor)}).`,
        );
      }
      const newWaiverMinor = priorWaiverMinor + deltaMinor;

      const newNetMinor = billedMinor - newWaiverMinor;
      const newBalanceMinor = newNetMinor - paidMinor;

      await tx.execute(sql`
        UPDATE student_bills
        SET waiver_amount = ${money(newWaiverMinor)}::numeric,
            net_amount = ${money(newNetMinor)}::numeric,
            balance = ${money(newBalanceMinor)}::numeric,
            updated_at = now()
        WHERE id = ${bill.id}::uuid
      `);
      await tx.execute(sql`
        UPDATE fee_waivers
        SET bill_id = ${bill.id}::uuid,
            status = 'APPROVED',
            approved_amount = ${money(deltaMinor)}::numeric,
            decided_by_id = ${actorId}::uuid,
            decided_at = now(),
            decision_reason = ${reason || null}
        WHERE id = ${id}::uuid
      `);
      await financeAudit(tx, actorId, 'FEE_WAIVER_APPROVED', 'fee_waivers', id, bill, {
        category: row.category,
        approvedAmount: money(deltaMinor),
        newWaiver: money(newWaiverMinor),
        newNet: money(newNetMinor),
        newBalance: money(newBalanceMinor),
        reason: reason || null,
      });

      return {
        id,
        status: 'APPROVED' as const,
        approvedAmount: money(deltaMinor),
        newBalance: money(newBalanceMinor),
      };
    });
  }

  static async list(offset = 0, status?: WaiverStatus) {
    const where = status ? sql`WHERE w.status = ${status}` : sql``;
    const [items, countRows] = await Promise.all([
      db.execute(sql`
        SELECT w.id, w.student_id AS "studentId",
          concat_ws(' ', s.first_name, nullif(trim(s.middle_name), ''), s.last_name) AS "learnerName",
          c.name AS "className", w.term_id AS "termId", t.year, t.term_number AS "termNumber",
          w.category, w.amount::text, w.approved_amount::text AS "approvedAmount",
          w.status, w.reason, w.decision_reason AS "decisionReason",
          concat_ws(' ', req_u.first_name, req_u.last_name) AS "requestedByName",
          concat_ws(' ', dec_u.first_name, dec_u.last_name) AS "decidedByName",
          w.decided_at AS "decidedAt", w.created_at AS "createdAt"
        FROM fee_waivers w
        JOIN students s ON s.id = w.student_id
        JOIN classes c ON c.id = s.class_id
        JOIN academic_terms t ON t.id = w.term_id
        JOIN users req_u ON req_u.id = w.requested_by_id
        LEFT JOIN users dec_u ON dec_u.id = w.decided_by_id
        ${where}
        ORDER BY (w.status = 'PENDING') DESC, w.created_at DESC, w.id DESC
        LIMIT 25 OFFSET ${offset}
      `),
      db.execute<{ total: number }>(sql`SELECT count(*)::int AS total FROM fee_waivers w ${where}`),
    ]);
    return { items, total: Number(countRows[0]?.total ?? 0), limit: 25, offset };
  }
}

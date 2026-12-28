import { FeeDeferralsService } from "./feeDeferrals.service.js";
import { FeeSmsService } from "./feeSms.service.js";
import { financeLearnerEligibility } from "./learnerEligibility.js";
import { CurrentFeesService } from "./currentFees.service.js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "../../config/db.js";
import {
  sql,
  feePayments,
  feePaymentAllocations,
  paymentRequestKeys,
  auditLogs,
} from "@school/shared";
import {
  cents,
  signedCents,
  money,
  currentFinanceTerm,
  receivedForBill,
  billDebts,
  financeAudit,
  FinanceValidationError,
  type FinanceTransaction,
} from "./financeRules.js";
import { feeAccountProjection } from "./feeAccounts.js";
export const parentPaymentInput = z
  .object({
    requestKey: z.uuid(),
    parentId: z.uuid(),
    currentTermId: z.uuid(),
    paymentMethod: z.enum(["CASH", "MANUAL_MPESA"]),
    mpesaRefCode: z.string().trim().max(50).optional(),
    paymentDate: z.string().datetime({ offset: true }),
    notes: z.string().trim().max(2000).optional(),
    entries: z
      .array(
        z.object({
          studentId: z.uuid(),
          amountPaid: z.union([z.string(), z.number()]),
        }),
      )
      .min(1)
      .max(50),
  })
  .superRefine((v, c) => {
    if (v.paymentMethod === "MANUAL_MPESA" && !v.mpesaRefCode?.trim())
      c.addIssue({
        code: "custom",
        message: "An M-Pesa reference is required.",
      });
    if (v.paymentMethod === "CASH" && v.mpesaRefCode)
      c.addIssue({
        code: "custom",
        message: "The reference must match the payment method.",
      });
  });
export class ParentPaymentsService {
  static async search(search: string) {
    const term = await currentFinanceTerm();
    const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    return db.execute(
      sql`SELECT g.id,g.full_name AS "fullName",g.phone_number AS phone,count(s.id)::int AS "childCount" FROM guardians g JOIN students s ON s.primary_guardian_id=g.id JOIN classes c ON c.id=s.class_id WHERE g.deleted_at IS NULL AND (g.full_name ILIKE ${pattern} OR g.phone_number ILIKE ${pattern}) AND ${financeLearnerEligibility(term.year * 3 + term.termNumber)} GROUP BY g.id ORDER BY g.full_name,g.id LIMIT 25`,
    );
  }
  static async searchLearners(search: string) {
    const term = await currentFinanceTerm();
    const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    return db.execute(sql`SELECT json_build_object('id',s.id,'firstName',s.first_name,'middleName',s.middle_name,'lastName',s.last_name,'admissionNumber',s.admission_number,'assessmentNumber',s.assessment_number,'status',s.status) student,
      json_build_object('id',g.id,'fullName',g.full_name,'phone',g.phone_number) guardian,json_build_object('name',c.name) class
      FROM students s JOIN guardians g ON g.id=s.primary_guardian_id JOIN classes c ON c.id=s.class_id
      WHERE g.deleted_at IS NULL AND ${financeLearnerEligibility(term.year * 3 + term.termNumber)}
      AND (concat_ws(' ',s.first_name,s.middle_name,s.last_name) ILIKE ${pattern} OR s.assessment_number ILIKE ${pattern} OR s.admission_number ILIKE ${pattern})
      ORDER BY s.first_name,s.last_name,s.id LIMIT 25`);
  }
  static async context(parentId: string) {
    const term = await currentFinanceTerm();
    const [parent] = await db.execute(
      sql`SELECT id,full_name AS "fullName",phone_number AS phone FROM guardians WHERE id=${parentId}::uuid AND deleted_at IS NULL`,
    );
    if (!parent) throw new FinanceValidationError("Parent not found.");
    const { base } = await feeAccountProjection({
      academicYear: term.year,
      termNumber: term.termNumber,
    });
    const children = await db.execute(
      sql`${base} SELECT accounts.* FROM accounts JOIN students s ON s.id=accounts.id WHERE s.primary_guardian_id=${parentId}::uuid ORDER BY "learnerName",accounts.id`,
    );
    const bills = await db.execute(
      sql`SELECT b.id,b.student_id AS "studentId",t.id AS "termId",t.year,t.term_number AS "termNumber",b.balance::text,b.net_amount::text AS fees,coalesce((SELECT max(d.approved_amount) FROM fee_deferrals d WHERE d.student_id=b.student_id AND d.term_id=b.term_id AND d.status='APPROVED' AND d.until_year*3+d.until_term>=${term.year * 3 + term.termNumber}),0)::text AS "approvedCarry" FROM student_bills b JOIN academic_terms t ON t.id=b.term_id JOIN students s ON s.id=b.student_id WHERE s.primary_guardian_id=${parentId}::uuid AND b.deleted_at IS NULL AND t.year*3+t.term_number<=${term.year * 3 + term.termNumber} ORDER BY t.year,t.term_number,b.id`,
    );
    const futureRates = await db.execute<{
      classId: string | null;
      levelCategory: string;
      termNumber: number;
      amount: string;
    }>(sql`
      SELECT f.class_id AS "classId", f.level_category::text AS "levelCategory", t.term_number AS "termNumber", f.total_amount::text AS amount
      FROM fee_structures f
      JOIN academic_terms t ON t.id = f.term_id
      WHERE f.deleted_at IS NULL AND t.deleted_at IS NULL
        AND t.year = ${term.year} AND t.term_number > ${term.termNumber}
      ORDER BY t.term_number
    `);
    const futureTermsByNumber = [...new Set(futureRates.map((r) => Number(r.termNumber)))];
    const byStudent = new Map<string, any[]>();
    for (const b of bills) {
      const rows = byStudent.get(String(b.studentId)) || [];
      rows.push(b);
      byStudent.set(String(b.studentId), rows);
    }
    return {
      parent,
      term,
      children: children.map((child: any) => {
        const own = byStudent.get(child.id) || [];
        const openingMinor = signedCents(child.openingBalance);
        const paidMinor = cents(child.paidAmount, true);
        const outstandingMinor = cents(child.outstanding, true);
        const closingMinor = signedCents(child.closingBalance);
        const previousMinor = Math.max(
          0,
          openingMinor - Math.min(Math.max(openingMinor, 0), paidMinor),
        );
        let remainingYearMinor = 0;
        let remainingYearTermsCount = 0;
        for (const tn of futureTermsByNumber) {
          const classRate = futureRates.find(
            (r) => Number(r.termNumber) === tn && r.classId === child.classId,
          );
          const levelRate = futureRates.find(
            (r) => Number(r.termNumber) === tn && !r.classId && r.levelCategory === child.levelCategory,
          );
          const chosen = classRate || levelRate;
          if (chosen) {
            remainingYearMinor += cents(chosen.amount, true);
            remainingYearTermsCount++;
          }
        }
        const remainingYearEstimate = remainingYearTermsCount > 0 ? money(remainingYearMinor) : null;
        const fullYearPayable = remainingYearTermsCount > 0
          ? money(Math.max(0, closingMinor + remainingYearMinor))
          : null;
        return {
          ...child,
          bills: own,
          previousBalance: money(previousMinor),
          currentBalance: money(Math.max(0, outstandingMinor - previousMinor)),
          maxPayable: money(Math.max(0, outstandingMinor)),
          remainingYearEstimate,
          remainingYearTermsCount,
          fullYearPayable,
        };
      }),
    };
  }
  private static async result(
    tx: FinanceTransaction,
    id: string,
    alreadyRecorded: boolean,
  ) {
    const [group] = await tx.execute(
      sql`SELECT p.id,p.parent_id AS "parentId",g.full_name AS "parentName",p.amount::text,p.payment_method AS "paymentMethod",p.mpesa_ref_code AS "mpesaRefCode",json_build_object('id',t.id,'year',t.year,'termNumber',t.term_number) term FROM parent_fee_payments p JOIN guardians g ON g.id=p.parent_id JOIN academic_terms t ON t.id=p.term_id WHERE p.id=${id}::uuid`,
    );
    const receipts = await tx.execute(
      sql`SELECT p.id,p.bill_id AS "billId",p.request_key AS "requestKey",p.receipt_number AS "receiptNumber",p.student_id AS "studentId",p.parent_id AS "parentId",p.parent_payment_id AS "parentPaymentId",p.amount_paid::text AS "amountPaid",p.balance_after_payment::text AS "balanceAfterPayment",p.academic_year AS "academicYear",p.term_number AS "termNumber",p.payment_method AS "paymentMethod",p.mpesa_ref_code AS "mpesaRefCode",p.paid_by AS "paidBy",p.payment_date AS "paymentDate",p.is_reversed AS "isReversed",p.deleted_at AS "deletedAt",concat_ws(' ',s.first_name,s.middle_name,s.last_name) AS "studentName",s.assessment_number AS "assessmentNumber",coalesce(p.receipt_class_name,c.name) AS "className",coalesce(p.receipt_level_category,c.level_category) AS "levelCategory",concat_ws(' ',u.first_name,u.last_name) AS "recordedByName",coalesce((SELECT json_agg(json_build_object('billId',a.bill_id,'amount',a.amount::text,'year',t.year,'termNumber',t.term_number) ORDER BY t.year,t.term_number) FROM fee_payment_allocations a JOIN student_bills b ON b.id=a.bill_id JOIN academic_terms t ON t.id=b.term_id WHERE a.payment_id=p.id),'[]') allocations FROM fee_payments p JOIN students s ON s.id=p.student_id JOIN classes c ON c.id=s.class_id JOIN users u ON u.id=p.recorded_by_id WHERE p.parent_payment_id=${id}::uuid ORDER BY s.first_name,s.last_name,p.id`,
    );
    if (
      group &&
      receipts.length &&
      receipts.reduce((sum, p) => sum + cents(p.amountPaid), 0) !==
        cents(group.amount)
    )
      throw new FinanceValidationError(
        "Original receipt totals need reconciliation.",
      );
    if (!group || !receipts.length)
      throw new FinanceValidationError(
        "Original receipts are unavailable. Ask the Head Teacher to review payment history.",
      );
    if (alreadyRecorded && receipts.some((p) => p.isReversed || p.deletedAt))
      throw new FinanceValidationError(
        "An original receipt was reversed or archived. This request key cannot be reused.",
      );
    const carryForwardOptions = (
      await FeeDeferralsService.optionsForLearners(
        tx,
        group.term as { id: string; year: number; termNumber: number },
        receipts.map((receipt) => String(receipt.studentId)),
      )
    )
      .filter((row) => !row.alreadyCarried && row.status !== "PENDING")
      .map(({ studentId, termId, year, termNumber, amount }) => ({
        studentId,
        termId,
        year,
        termNumber,
        amount,
      }));
    return { ...group, receipts, alreadyRecorded, carryForwardOptions };
  }
  static async record(
    raw: unknown,
    actorId: string,
    intakeTransaction?: FinanceTransaction,
    options?: { allowNonActive?: boolean },
  ) {
    const input = parentPaymentInput.parse(raw);
    const entries = input.entries
      .map((e) => ({ ...e, minor: cents(e.amountPaid) }))
      .sort((a, b) => a.studentId.localeCompare(b.studentId));
    if (new Set(entries.map((e) => e.studentId)).size !== entries.length)
      throw new FinanceValidationError(
        "Each learner may appear only once in a payment.",
      );
    const total = entries.reduce((sum, e) => sum + e.minor, 0);
    cents(money(total));
    const nairobiDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Nairobi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const paidAt = new Date(input.paymentDate);
    if (nairobiDate.format(paidAt) > nairobiDate.format(new Date())) {
      throw new FinanceValidationError(
        "A completed fee payment cannot be dated in the future.",
      );
    }
    const reference =
      input.paymentMethod === "MANUAL_MPESA"
        ? input.mpesaRefCode!.trim().toUpperCase()
        : null;
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          input.parentId,
          input.currentTermId,
          entries.map((e) => [e.studentId, e.minor]),
          input.paymentMethod,
          reference,
          new Date(input.paymentDate).toISOString(),
          input.notes || null,
        ]),
      )
      .digest("hex");
    const postPayment = async (tx: FinanceTransaction) => {
      // Lock fee-configuration before payment-key to match exit/graduation flows (no AB-BA deadlock).
      await CurrentFeesService.lock(tx);
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-key:${input.requestKey}`},0))`,
      );
      const [retry] = await tx.execute(
        sql`SELECT group_id AS id,actor_id AS actor,fingerprint FROM parent_fee_payment_keys WHERE request_key=${input.requestKey}::uuid`,
      );
      if (retry) {
        if (retry.actor !== actorId || retry.fingerprint !== fingerprint)
          throw new FinanceValidationError(
            "This payment request key was already used with different details.",
          );
        return this.result(tx, String(retry.id), true);
      }
      const [legacy] = await tx.execute(
        sql`SELECT request_key FROM payment_request_keys WHERE request_key=${input.requestKey}::uuid`,
      );
      if (legacy)
        throw new FinanceValidationError(
          "This earlier payment request requires review in payment history; its key cannot be reused.",
        );
      const term = await currentFinanceTerm(tx, true);
      if (term.id !== input.currentTermId)
        throw new FinanceValidationError(
          "The current school term changed. Refresh the parent balances before recording payment.",
        );
      if (reference) {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-ref:mpesa:${reference}`},0))`,
        );
        const [original] = await tx.execute(
          sql`SELECT id,actor_id AS actor,fingerprint FROM parent_fee_payments WHERE mpesa_ref_code=${reference}`,
        );
        if (original) {
          if (
            original.actor !== actorId ||
            original.fingerprint !== fingerprint
          )
            throw new FinanceValidationError(
              "Payment reference has already been recorded with different details.",
            );
          await tx.execute(
            sql`INSERT INTO parent_fee_payment_keys(request_key,group_id,actor_id,fingerprint) VALUES(${input.requestKey}::uuid,${original.id}::uuid,${actorId}::uuid,${fingerprint})`,
          );
          return this.result(tx, String(original.id), true);
        }
        const [old] = await tx.execute(
          sql`SELECT id FROM fee_payments WHERE upper(trim(mpesa_ref_code))=${reference} AND deleted_at IS NULL AND NOT is_reversed LIMIT 1`,
        );
        if (old)
          throw new FinanceValidationError(
            "Payment reference has already been recorded. Check payment history.",
          );
      }
      // Lock students/classes/guardians together in one guarded read to avoid AB-BA deadlocks with guardian edits.
      const ids = entries.map((e) => e.studentId);
      const children = await tx.execute<{
        id: string;
        className: string;
        levelCategory: NonNullable<typeof feePayments.$inferInsert.receiptLevelCategory>;
      }>(
        sql`SELECT s.id, c.name AS "className", c.level_category AS "levelCategory"
        FROM students s JOIN classes c ON c.id=s.class_id JOIN guardians g ON g.id=s.primary_guardian_id
        WHERE s.id IN (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`,`,
        )}) AND s.primary_guardian_id=${input.parentId}::uuid AND g.deleted_at IS NULL
        ${intakeTransaction && !options?.allowNonActive ? sql`AND s.status='ACTIVE' AND s.deleted_at IS NULL` : sql``}
        ORDER BY s.id FOR SHARE OF s,c,g`,
      );
      if (children.length !== entries.length)
        throw new FinanceValidationError(
          intakeTransaction
            ? "The learner is no longer active or linked to the same parent. Review this payment separately."
            : "A selected learner is not linked to this parent or the parent record is unavailable. Refresh the parent record.",
        );
      const [parent] = await tx.execute(
        sql`SELECT id,full_name FROM guardians WHERE id=${input.parentId}::uuid AND deleted_at IS NULL`,
      );
      if (!parent) throw new FinanceValidationError("Parent not found.");
      const placementByStudent = new Map(children.map((child) => [child.id, child]));
      await CurrentFeesService.apply(tx, actorId, false, ids);
      const bills = await tx.execute(
        sql`SELECT b.id,b.term_id AS "termId",t.year,t.term_number AS "termNumber",b.student_id AS "studentId",b.paid_amount::text AS paid,b.balance::text,b.net_amount::text AS net FROM student_bills b JOIN academic_terms t ON t.id=b.term_id WHERE b.student_id IN (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`,`,
        )}) AND b.deleted_at IS NULL AND t.year*3+t.term_number<=${term.year * 3 + term.termNumber} ORDER BY b.id FOR UPDATE OF b`,
      );
      const bad = await tx.execute(
        sql`SELECT b.id FROM student_bills b WHERE b.id IN (${
          bills.length
            ? sql.join(
                bills.map((b) => sql`${b.id}::uuid`),
                sql`,`,
              )
            : sql`NULL`
        }) AND (b.paid_amount<>${receivedForBill(sql`b.id`)} OR b.balance<>b.net_amount-b.paid_amount OR b.net_amount<>b.billed_amount-b.waiver_amount) LIMIT 1`,
      );
      if (bad.length)
        throw new FinanceValidationError(
          "Bill totals do not match the payment ledger. Ask the Head Teacher to reconcile before payment.",
        );
      const invalidReceipts =
        await tx.execute(sql`SELECT p.id FROM fee_payments p WHERE p.student_id IN (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`,`,
        )}) AND p.deleted_at IS NULL AND NOT p.is_reversed AND (
       (p.parent_payment_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id)) OR
       (EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id) AND ((SELECT sum(a.amount) FROM fee_payment_allocations a WHERE a.payment_id=p.id)<>p.amount_paid OR EXISTS(SELECT 1 FROM fee_payment_allocations a JOIN student_bills b ON b.id=a.bill_id WHERE a.payment_id=p.id AND (a.amount<=0 OR b.student_id<>p.student_id OR b.deleted_at IS NOT NULL)))) OR
       (NOT EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id) AND NOT EXISTS(SELECT 1 FROM student_bills b WHERE b.id=p.bill_id AND b.student_id=p.student_id AND b.deleted_at IS NULL))
      ) LIMIT 1`);
      if (invalidReceipts.length)
        throw new FinanceValidationError(
          "Receipt allocations need reconciliation before accepting another payment.",
        );
      const byChild = new Map<string, any[]>();
      for (const bill of bills) {
        const list = byChild.get(String(bill.studentId)) || [];
        list.push(bill);
        byChild.set(String(bill.studentId), list);
      }
      const plan = entries.map((e) => {
        const studentBillsList = byChild.get(e.studentId) || [];
        const own = billDebts(studentBillsList);
        const outstanding = own.reduce((sum, b) => sum + b.dueMinor, 0);
        const netBalanceBefore = studentBillsList.reduce(
          (sum, b) => sum + signedCents(b.balance),
          0,
        );
        let remaining = e.minor;
        const allocations = [] as { billId: string; amount: string }[];
        for (const b of own) {
          const take = Math.min(remaining, b.dueMinor);
          if (take) {
            allocations.push({ billId: String(b.id), amount: money(take) });
            remaining -= take;
          }
          if (!remaining) break;
        }
        // Overpayment policy (X + 10): any extra paid carries forward as credit on the current-term bill.
        if (remaining > 0) {
          const creditTarget =
            studentBillsList.find((b) => String(b.termId) === term.id) ??
            [...studentBillsList].sort(
              (a, b) =>
                Number(b.year) * 3 +
                Number(b.termNumber) -
                (Number(a.year) * 3 + Number(a.termNumber)),
            )[0];
          if (!creditTarget) {
            throw new FinanceValidationError(
              "No posted fee bill is available for this learner yet. Configure current term fees first.",
            );
          }
          const existingAlloc = allocations.find(
            (a) => a.billId === String(creditTarget.id),
          );
          if (existingAlloc) {
            existingAlloc.amount = money(cents(existingAlloc.amount) + remaining);
          } else {
            allocations.push({
              billId: String(creditTarget.id),
              amount: money(remaining),
            });
          }
          remaining = 0;
        }
        if (!allocations.length)
          throw new FinanceValidationError(
            "No fee bill is available for this learner.",
          );
        const netAfter = Math.min(netBalanceBefore, outstanding) - e.minor;
        return {
          ...e,
          allocations,
          balanceAfterPayment: money(netBalanceBefore - e.minor),
          creditCarried: netAfter < 0 ? money(-netAfter) : "0.00",
        };
      });
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`receipts:${term.year}`},0))`,
      );
      const receiptPrefix = `REC-${term.year}-%`;
      const [{ sequence }] = await tx.execute(
        sql`SELECT coalesce(max((substring(receipt_number from '^REC-[0-9]+-([0-9]+)'))::bigint),0)::int+1 AS sequence FROM fee_payments WHERE receipt_number LIKE ${receiptPrefix}`,
      );
      const [group] = await tx.execute(
        sql`INSERT INTO parent_fee_payments(parent_id,term_id,amount,payment_method,mpesa_ref_code,actor_id,fingerprint,payment_date,notes) VALUES(${input.parentId}::uuid,${term.id}::uuid,${money(total)},${input.paymentMethod},${reference},${actorId}::uuid,${fingerprint},${paidAt.toISOString()}::timestamptz,${input.notes || null}) RETURNING id`,
      );
      const payments = await tx
        .insert(feePayments)
        .values(
          plan.map((e, i) => ({
            receiptNumber: `REC-${term.year}-${String(Number(sequence) + i).padStart(4, "0")}`,
            receiptClassName: placementByStudent.get(e.studentId)!.className,
            receiptLevelCategory: placementByStudent.get(e.studentId)!.levelCategory,
            studentId: e.studentId,
            billId: e.allocations[0].billId,
            parentId: input.parentId,
            parentPaymentId: String(group.id),
            requestKey: i === 0 ? input.requestKey : randomUUID(),
            requestFingerprint: fingerprint,
            amountPaid: money(e.minor),
            balanceAfterPayment: e.balanceAfterPayment,
            paymentMethod: input.paymentMethod,
            mpesaRefCode: reference,
            paidBy: String(parent.full_name),
            academicYear: term.year,
            termNumber: term.termNumber,
            notes: input.notes || null,
            recordedById: actorId,
            paymentDate: paidAt,
          })),
        )
        .returning();
      const planLookup = new Map(plan.map((e) => [e.studentId, e]));
      const lookup = new Map(payments.map((p) => [p.studentId, p]));
      await tx.insert(feePaymentAllocations).values(
        plan.flatMap((e) =>
          e.allocations.map((a) => ({
            ...a,
            paymentId: lookup.get(e.studentId)!.id,
          })),
        ),
      );
      await tx.execute(
        sql`UPDATE student_bills b SET paid_amount=b.paid_amount+a.amount,balance=b.balance-a.amount,updated_at=now() FROM(SELECT bill_id,sum(amount) amount FROM fee_payment_allocations WHERE payment_id IN (${sql.join(
          payments.map((p) => sql`${p.id}::uuid`),
          sql`,`,
        )}) GROUP BY bill_id) a WHERE a.bill_id=b.id`,
      );
      await tx.insert(paymentRequestKeys).values(
        payments.map((p) => ({
          requestKey: p.requestKey!,
          paymentId: p.id,
          actorId,
          fingerprint,
        })),
      );
      await tx.execute(
        sql`INSERT INTO parent_fee_payment_keys(request_key,group_id,actor_id,fingerprint) VALUES(${input.requestKey}::uuid,${group.id}::uuid,${actorId}::uuid,${fingerprint})`,
      );
      await tx.insert(auditLogs).values(
        payments.map((p) => ({
          actorId,
          userIdentifier: actorId,
          action: "PAYMENT_RECORDED",
          entityName: "fee_payments",
          entityId: p.id,
          oldValues: null,
          newValues: {
            ...p,
            allocations: planLookup.get(p.studentId)!.allocations,
          },
        })),
      );
      await financeAudit(
        tx,
        actorId,
        "PARENT_PAYMENT_RECORDED",
        "parent_fee_payments",
        String(group.id),
        null,
        {
          parentId: input.parentId,
          total: money(total),
          receipts: payments.map((p) => p.id),
        },
      );
      return this.result(tx, String(group.id), false);
    };
    if (intakeTransaction) return postPayment(intakeTransaction);
    const saved = await db.transaction(postPayment);
    if (!saved.alreadyRecorded) {
      void FeeSmsService.sendPaymentReceiptsAsync({ parentId: input.parentId, receipts: saved.receipts }, actorId).catch(() => {});
    }
    return saved;
  }
}

export interface ExitSettlementInput {
  studentId: string;
  guardianId: string;
  amountPaid: string | number;
  paymentMethod: 'CASH' | 'MANUAL_MPESA';
  mpesaRefCode?: string;
  notes?: string;
  requestKey?: string;
}

/**
 * Records an exact-balance single-learner payment inside an existing transaction
 * by reusing ParentPaymentsService.record so receipts, allocations, and audit logs
 * stay identical to regular Bursar payments.
 */
export async function recordSingleLearnerSettlementInTx(
  tx: FinanceTransaction,
  input: ExitSettlementInput,
  actorId: string,
  options?: { allowNonActive?: boolean },
) {
  const term = await currentFinanceTerm(tx, true);
  const posted = await ParentPaymentsService.record(
    {
      requestKey: input.requestKey || randomUUID(),
      parentId: input.guardianId,
      currentTermId: term.id,
      paymentMethod: input.paymentMethod,
      mpesaRefCode: input.paymentMethod === 'MANUAL_MPESA' ? input.mpesaRefCode?.trim() : undefined,
      paymentDate: new Date().toISOString(),
      notes: input.notes?.trim() || 'Exact fee balance settlement',
      entries: [
        {
          studentId: input.studentId,
          amountPaid: input.amountPaid,
        },
      ],
    },
    actorId,
    tx,
    options,
  );
  const receipt = posted.receipts[0] as { id: string; receiptNumber: string; amountPaid: string };
  return {
    paymentId: String(receipt.id),
    receiptNumber: String(receipt.receiptNumber),
    amountPaid: String(receipt.amountPaid),
  };
}

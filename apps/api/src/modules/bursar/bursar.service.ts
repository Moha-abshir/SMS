import {feeAccountProjection,postedAccountTotals} from '../finance/feeAccounts.js';
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql, expenses, otherIncome } from "@school/shared";
import { db } from "../../config/db.js";
import { R2Service } from "../../services/r2.service.js";
import { logServerError } from "../../utils/publicError.js";
import { financeAuditFeed } from "./financeAuditFeed.js";
import { CurrentFeesService } from "../finance/currentFees.service.js";
import {
  cents,
  currentFinanceTerm,
  money,
  financeAudit,
  FinanceValidationError,
  isBursarUnavailableOnLeave,
} from "../finance/financeRules.js";
import { miscellaneousCategoryName } from "./bursar.rules.js";
import type { ClassPaymentStatus, Entry, Period, validateAttachment } from "./bursar.rules.js";

// All report periods use Nairobi calendar days, including UTC-stored fee payments.
const day = sql`(p.payment_date AT TIME ZONE 'Africa/Nairobi')::date`;
function range(date: any, f: Period) {
  return sql`${f.from ? sql`AND ${date} >= ${f.from}::date` : sql``} ${f.to ? sql`AND ${date} <= ${f.to}::date` : sql``}`;
}
function scope(year: any, term: any, f: Period) {
  return sql`${year} = ${f.academicYear} ${f.termNumber ? sql`AND ${term} = ${f.termNumber}` : sql``}`;
}
function reportPayments(f: Period) {
  return sql`p.deleted_at IS NULL AND NOT p.is_reversed AND ${scope(sql`p.academic_year`, sql`p.term_number`, f)} ${range(day, f)}`;
}
function reportExpenses(f: Period) {
  return sql`e.deleted_at IS NULL AND e.voided_at IS NULL AND e.approval_status = 'APPROVED'
    AND (e.academic_year=${f.academicYear} OR (e.academic_year IS NULL AND extract(year FROM e.expense_date)=${f.academicYear}))
    ${f.termNumber ? sql`AND e.term_number=${f.termNumber}` : sql``} ${range(sql`e.expense_date`, f)}`;
}

// Debt status includes arrears. A zero balance can also come from credit or a waiver.
const needsBalanceReview = sql`NOT "balanceComplete" OR NOT "recordsConsistent"`;
const paymentStatus = sql`CASE
  WHEN ${needsBalanceReview} THEN 'review'
  WHEN outstanding::numeric = 0 THEN 'full'
  WHEN paid > 0 THEN 'partial'
  ELSE 'unpaid' END`;

function activeLearnerStatus(status: ClassPaymentStatus) {
  return status === "all"
    ? sql`"activeLearner"`
    : sql`"activeLearner" AND (${paymentStatus}) = ${status}`;
}

export class BursarService {
  static async options(includeExpenseCategories = true) {
    const [classes, categories, terms, settings, bursarOnLeave] = await Promise.all([
      db.execute(
        sql`SELECT id,name,level_category AS "levelCategory" FROM classes WHERE deleted_at IS NULL ORDER BY numeric_order,name`,
      ),
      includeExpenseCategories
        ? db.execute(
            sql`SELECT id,name,description FROM expense_categories WHERE deleted_at IS NULL ORDER BY name`,
          )
        : [],
      db.execute(
        sql`SELECT id,year,term_number AS "termNumber",start_date AS "startDate",end_date AS "endDate",is_current AS "isCurrent" FROM academic_terms WHERE deleted_at IS NULL ORDER BY year DESC,term_number`,
      ),
      db.execute(
        sql`SELECT school_name AS "schoolName",logo_url AS "logoUrl",lower_logo_url AS "lowerLogoUrl",address,contact_phone AS "contactPhone",contact_email AS "contactEmail",current_academic_year AS "currentAcademicYear",expense_approval_threshold::text AS "expenseApprovalThreshold",auto_fee_receipt_sms AS "autoFeeReceiptSms" FROM system_settings LIMIT 1`,
      ),
      isBursarUnavailableOnLeave(),
    ]);
    return { classes, categories, terms, school: settings[0] || null, bursarOnLeave };
  }
  static async outstandingClasses(f: Period, reader: Pick<typeof db, "select" | "execute"> = db) {
    const { base } = await feeAccountProjection(f, reader);
    const classes = await reader.execute(sql`${base}, classified AS (
      SELECT "classId", paid, expected, outstanding::numeric AS outstanding,
        greatest("openingBalance"::numeric, 0) AS arrears,
        coalesce(nullif("appliedToTerm", ''), '0')::numeric AS applied,
        ${paymentStatus} AS status
      FROM accounts WHERE "activeLearner"
    ), class_totals AS (
      SELECT "classId", count(*)::int AS learners,
        count(*) FILTER (WHERE status = 'full')::int AS full,
        count(*) FILTER (WHERE status = 'partial')::int AS partial,
        count(*) FILTER (WHERE status = 'unpaid')::int AS unpaid,
        count(*) FILTER (WHERE status = 'review')::int AS review,
        count(*) FILTER (WHERE paid > 0)::int AS "withPayment",
        sum(paid) AS collected,
        sum(expected) AS expected,
        sum(outstanding) AS outstanding,
        sum(arrears) AS arrears,
        sum(applied) AS applied,
        count(*) FILTER (WHERE expected IS NULL)::int AS "missingRates"
      FROM classified GROUP BY "classId"
    )
    SELECT c.id, c.name, coalesce(t.learners,0) AS learners,
      coalesce(t.full,0) AS full, coalesce(t.partial,0) AS partial,
      coalesce(t.unpaid,0) AS unpaid, coalesce(t.review,0) AS review,
      coalesce(t."withPayment",0) AS "withPayment",
      coalesce(t.collected,0)::text AS collected,
      coalesce(t.outstanding,0)::text AS outstanding,
      coalesce(t.arrears,0)::text AS arrears,
      coalesce(t.applied,0)::text AS "appliedToTerm",
      coalesce(sum(t.collected) OVER (),0)::text AS "schoolCollected",
      coalesce(sum(t.expected) OVER (),0)::text AS "schoolExpected",
      coalesce(sum(t.outstanding) OVER (),0)::text AS "schoolOutstanding",
      coalesce(sum(t.arrears) OVER (),0)::text AS "schoolArrears",
      coalesce(sum(t."missingRates") OVER (),0)::int AS "schoolMissingRates"
    FROM classes c LEFT JOIN class_totals t ON t."classId" = c.id
    WHERE c.deleted_at IS NULL ORDER BY c.numeric_order,c.name,c.id`);
    return {
      collected: classes[0]?.schoolCollected ?? "0",
      expected: classes[0]?.schoolExpected ?? "0",
      outstanding: classes[0]?.schoolOutstanding ?? "0",
      arrears: classes[0]?.schoolArrears ?? "0",
      missingRates: classes[0]?.schoolMissingRates ?? 0,
      classes: classes.map(({ schoolCollected, schoolExpected, schoolOutstanding, schoolArrears, schoolMissingRates, ...row }) => row),
    };
  }

  static async outstandingLearnerPrintList(
    period: Period,
    classId: string,
    status: ClassPaymentStatus,
    reader: Pick<typeof db, "select" | "execute">,
  ) {
    const { base } = await feeAccountProjection(period, reader);
    return reader.execute<{ id: string; learnerName: string; outstanding: string; needsReview: boolean }>(sql`${base}
      SELECT id, "learnerName", outstanding, (${needsBalanceReview}) AS "needsReview" FROM accounts
      WHERE "classId" = ${classId}::uuid AND ${activeLearnerStatus(status)}
      ORDER BY "learnerName", id`);
  }

  static async balances(
    f: Period & {
      search: string;
      limit: number;
      offset: number;
      classId?: string;
      level?: string;
      minBalance?: string;
      maxBalance?: string;
      outstanding?: string;
      paymentStatus?: ClassPaymentStatus;
    },
    reader: Pick<typeof db, "select" | "execute"> = db,
  ) {
    const pattern = `%${f.search.replace(/[\\%_]/g, "\\$&")}%`;
    const {base} = await feeAccountProjection(f, reader);
    const where = sql`WHERE true
      ${f.classId ? sql`AND "classId"=${f.classId}::uuid` : sql``}
      ${f.paymentStatus ? sql`AND ${activeLearnerStatus(f.paymentStatus)}` : sql``}
      ${f.level ? sql`AND "levelCategory"::text=${f.level}` : sql``}
      ${f.search ? sql`AND ("learnerName" ILIKE ${pattern} OR "assessmentNumber" ILIKE ${pattern} OR "admissionNumber" ILIKE ${pattern} OR "guardianName" ILIKE ${pattern} OR "guardianPhone" ILIKE ${pattern})` : sql``}
      ${f.outstanding==='true' ? sql`AND outstanding::numeric>0` : sql``}
      ${f.minBalance !== undefined ? sql`AND outstanding::numeric>=${money(cents(f.minBalance,true))}::numeric` : sql``}
      ${f.maxBalance !== undefined ? sql`AND outstanding::numeric<=${money(cents(f.maxBalance,true))}::numeric` : sql``}`;
    const periodOrdinal = f.academicYear * 3 + (f.termNumber || 3);
    const [items, total] = await Promise.all([
      reader.execute(
        sql`${base} SELECT *, (accounts.outstanding::numeric > 0 AND EXISTS(SELECT 1 FROM student_bills cb JOIN academic_terms ct ON ct.id=cb.term_id WHERE cb.student_id=accounts.id AND cb.deleted_at IS NULL AND cb.balance>0 AND ct.year*3+ct.term_number<=${periodOrdinal}) AND NOT EXISTS(SELECT 1 FROM(SELECT cb.term_id,greatest(cb.balance,0) balance,coalesce(sum(greatest(cb.balance,0)) OVER(ORDER BY ct.year,ct.term_number,cb.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) earlier,sum(greatest(-cb.balance,0)) OVER() credit FROM student_bills cb JOIN academic_terms ct ON ct.id=cb.term_id WHERE cb.student_id=accounts.id AND cb.deleted_at IS NULL AND ct.year*3+ct.term_number<=${periodOrdinal}) due WHERE greatest(due.balance-greatest(due.credit-due.earlier,0),0)>coalesce((SELECT max(d.approved_amount) FROM fee_deferrals d WHERE d.student_id=accounts.id AND d.term_id=due.term_id AND d.status='APPROVED' AND d.until_year*3+d.until_term>${periodOrdinal}),0))) AS "carryApproved","expectedAmount" AS expected,"paidAmount" AS paid,"advanceForNextTerm" AS credit ${f.paymentStatus ? sql`,${paymentStatus} AS "paymentStatus"` : sql``} FROM accounts ${where} ORDER BY outstanding::numeric DESC,"learnerName",id LIMIT ${f.limit} OFFSET ${f.offset}`,
      ),
      reader.execute(sql`${base} SELECT count(*)::int total FROM accounts ${where}`),
    ]);
    return { items, total: total[0].total, limit: f.limit, offset: f.offset };
  }
  static async exportBalances(f: Parameters<typeof BursarService.balances>[0]) {
    const result = await this.balances({ ...f, limit: 10001, offset: 0 });
    if (Number(result.total) > 10000)
      throw new FinanceValidationError(
        "Narrow the class or level filters to export at most 10,000 learners.",
      );
    return result;
  }
  static async entries(
    kind: "expense" | "income",
    f: Period & {
      search: string;
      limit: number;
      offset: number;
      approvalStatus?: "PENDING_APPROVAL" | "APPROVED" | "DECLINED";
    },
    reader: Pick<typeof db, "execute"> = db,
  ) {
    const table = kind === "expense" ? sql`expenses e` : sql`other_income e`;
    const date = kind === "expense" ? sql`e.expense_date` : sql`e.entry_date`;
    const code =
      kind === "expense" ? sql`e.voucher_number` : sql`e.receipt_number`;
    const party = kind === "expense" ? sql`e.vendor_name` : sql`e.party`;
    const pattern = `%${f.search.replace(/[\\%_]/g, "\\$&")}%`;
    // Historical expense rows without term metadata remain visible by calendar date;
    // do not guess an accounting term for them.
    const where = sql`WHERE ${kind === "expense" ? sql`e.deleted_at IS NULL AND (e.academic_year=${f.academicYear} OR (e.academic_year IS NULL AND extract(year FROM e.expense_date)=${f.academicYear})) ${f.termNumber ? sql`AND e.term_number=${f.termNumber}` : sql``} ${f.approvalStatus ? sql`AND e.approval_status=${f.approvalStatus}` : sql``}` : scope(sql`e.academic_year`, sql`e.term_number`, f)} ${range(date, f)}
      ${f.search ? sql`AND (e.title ILIKE ${pattern} OR ${party} ILIKE ${pattern} OR ${code} ILIKE ${pattern} OR e.reference ILIKE ${pattern})` : sql``}`;
    const [items, total] = await Promise.all([
      reader.execute(sql`SELECT e.id,${code} AS number,e.title,e.amount::text,${party} AS party,${date}::text AS date,
        e.payment_method AS "paymentMethod",e.reference,e.academic_year AS "academicYear",e.term_number AS "termNumber",
        e.voided_at AS "voidedAt",e.void_reason AS "voidReason",concat_ws(' ',u.first_name,u.last_name) AS "recordedBy",
        ${kind === "expense" ? sql`e.description AS notes,c.name AS category,e.category_id AS "categoryId",e.approval_status AS "approvalStatus",e.approved_at AS "approvedAt",e.declined_at AS "declinedAt",e.decline_reason AS "declineReason",concat_ws(' ',au.first_name,au.last_name) AS "approvedBy"` : sql`e.notes,NULL::text AS category`},
        (e.attachment_object_key IS NOT NULL ${kind === "expense" ? sql`OR e.attachment_data IS NOT NULL` : sql``}) AS "hasAttachment"
        FROM ${table} JOIN users u ON u.id=e.recorded_by_id ${kind === "expense" ? sql`JOIN expense_categories c ON c.id=e.category_id LEFT JOIN users au ON au.id=e.approved_by_id` : sql``}
        ${where} ORDER BY ${date} DESC,e.created_at DESC,e.id LIMIT ${f.limit} OFFSET ${f.offset}`),
      reader.execute(sql`SELECT count(*)::int total FROM ${table} ${where}`),
    ]);
    return { items, total: total[0].total, limit: f.limit, offset: f.offset };
  }
  static async record(
    kind: "expense" | "income",
    input: Entry,
    actor: string,
    attachment: ReturnType<typeof validateAttachment>,
    actorRole?: string,
  ) {
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ kind, input, attachment, actor }))
      .digest("hex");
    const requestLock = sql`SELECT pg_advisory_xact_lock(hashtext(${`bursar:${kind}:${input.requestKey}`}))`;
    const table = kind === "expense" ? expenses : otherIncome;
    let attemptedObjectKey: string | undefined;
    const recording = db.transaction(async (tx) => {
      await tx.execute(requestLock);
      const existing = await tx.execute(
        kind === "expense"
          ? sql`SELECT id,voucher_number AS number,request_fingerprint AS fingerprint,voided_at FROM expenses WHERE request_key=${input.requestKey}`
          : sql`SELECT id,receipt_number AS number,request_fingerprint AS fingerprint,voided_at FROM other_income WHERE request_key=${input.requestKey}`,
      );
      if (existing[0]) {
        if (existing[0].fingerprint !== fingerprint || existing[0].voided_at)
          throw new FinanceValidationError(
            "This request was already used. Check its original transaction.",
          );
        return {
          id: existing[0].id,
          number: existing[0].number,
          alreadyRecorded: true,
        };
      }
      if (input.paymentMethod !== "CASH" && input.paymentMethod !== "MANUAL_MPESA")
        throw new FinanceValidationError("Choose Cash or M-Pesa.");
      const normalizedReference =
        input.paymentMethod === "MANUAL_MPESA"
          ? input.reference.trim().toUpperCase()
          : "";
      if (input.paymentMethod === "CASH" && input.reference.trim())
        throw new FinanceValidationError("A payment reference applies only to M-Pesa.");
      if (input.paymentMethod === "MANUAL_MPESA" && !normalizedReference)
        throw new FinanceValidationError("Enter the M-Pesa reference.");
      const schoolToday = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Nairobi",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      if (input.entryDate > schoolToday)
        throw new FinanceValidationError(
          "A completed transaction cannot be dated in the future.",
        );
      // Pre-validate current academic term & reference BEFORE uploading attachment to R2.
      await currentFinanceTerm(tx);
      if (normalizedReference) {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`bursar-mpesa:${kind}:${normalizedReference}`},0))`,
        );
        const dup = await tx.execute(
          kind === "expense"
            ? sql`SELECT id FROM expenses WHERE upper(trim(reference))=${normalizedReference} AND payment_method='MANUAL_MPESA' AND voided_at IS NULL AND deleted_at IS NULL LIMIT 1`
            : sql`SELECT id FROM other_income WHERE upper(trim(reference))=${normalizedReference} AND payment_method='MANUAL_MPESA' AND voided_at IS NULL LIMIT 1`,
        );
        if (dup.length)
          throw new FinanceValidationError(
            `This M-Pesa reference (${normalizedReference}) has already been recorded in ${kind === "expense" ? "Expenses" : "Non-Fee Income"}.`,
          );
      }
      const id = randomUUID();
      const categoryId = input.categoryId;
      if (kind === "expense" && !categoryId)
        throw new FinanceValidationError("Choose an expense category.");
      if (kind === "expense") {
        const categories = await tx.execute(
          sql`SELECT id FROM expense_categories WHERE id=${categoryId} AND deleted_at IS NULL FOR SHARE`,
        );
        if (!categories.length)
          throw new FinanceValidationError("Expense category is unavailable.");
      }

      // Coordinate with the Head Teacher's term update before uploading or inserting.
      await CurrentFeesService.lock(tx);
      const period = await currentFinanceTerm(tx, true);
      if (
        (input.currentTermId !== undefined && input.currentTermId !== period.id) ||
        (input.academicYear !== undefined && input.academicYear !== period.year) ||
        (input.termNumber !== undefined && input.termNumber !== period.termNumber)
      ) {
        const page = kind === "expense" ? "Expenses" : "Non-Fee Income";
        throw new FinanceValidationError(`The school term changed. Close this form and refresh ${page} before recording.`);
      }

      const encryptedAttachment = attachment
        ? { key: `${kind}-attachments/${id}`, encryptionKey: randomBytes(32).toString("base64") }
        : null;
      if (encryptedAttachment && attachment) {
        attemptedObjectKey = encryptedAttachment.key;
        await R2Service.putEncryptedDocument(
          encryptedAttachment.key,
          encryptedAttachment.encryptionKey,
          Buffer.from(attachment.data, "base64"),
        );
      }
      const prefix = kind === "expense" ? "VCH" : "INC";
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${kind}-numbers:${period.year}`}, 0))`,
      );
      const seqPattern = `^${prefix}-${period.year}-[0-9]+$`;
      const [seqRow] = await tx.execute<{ next: string | number }>(
        kind === "expense"
          ? sql`SELECT coalesce(max((substring(voucher_number FROM '([0-9]+)$'))::bigint), 0) + 1 AS next FROM expenses WHERE voucher_number ~ ${seqPattern}`
          : sql`SELECT coalesce(max((substring(receipt_number FROM '([0-9]+)$'))::bigint), 0) + 1 AS next FROM other_income WHERE receipt_number ~ ${seqPattern}`,
      );
      const number = `${prefix}-${period.year}-${String(seqRow?.next ?? 1).padStart(4, "0")}`;
      const attachmentFields = {
        attachmentObjectKey: encryptedAttachment?.key,
        attachmentEncryptionKey: encryptedAttachment?.encryptionKey,
        attachmentType: attachment?.type,
        attachmentName: attachment?.name,
      };
      let approvalStatus: "PENDING_APPROVAL" | "APPROVED" = "APPROVED";
      if (kind === "expense") {
        const [settings] = await tx.execute<{ threshold: string | null }>(
          sql`SELECT expense_approval_threshold::text AS threshold FROM system_settings WHERE deleted_at IS NULL LIMIT 1`,
        );
        const thresholdMinor = settings?.threshold ? cents(settings.threshold, true) : 0;
        const amountMinor = cents(input.amount);
        const needsApproval =
          actorRole !== "HEAD_TEACHER" && thresholdMinor > 0 && amountMinor > thresholdMinor;
        approvalStatus = needsApproval ? "PENDING_APPROVAL" : "APPROVED";
        await tx.insert(expenses).values({
          id,
          voucherNumber: number,
          categoryId: categoryId!,
          title: input.title,
          amount: money(amountMinor),
          paymentMethod: input.paymentMethod,
          reference: normalizedReference || null,
          vendorName: input.party || null,
          description: input.notes,
          expenseDate: input.entryDate,
          academicYear: period.year,
          termNumber: period.termNumber,
          recordedById: actor,
          approvalStatus,
          approvedById: !needsApproval && actorRole === "HEAD_TEACHER" ? actor : null,
          approvedAt: !needsApproval && actorRole === "HEAD_TEACHER" ? new Date() : null,
          requestKey: input.requestKey,
          requestFingerprint: fingerprint,
          ...attachmentFields,
        });
        if (needsApproval) {
          const [hasNotify] = await tx.execute(
            sql`SELECT 1 FROM pg_proc WHERE proname = 'notify_staff' LIMIT 1`,
          );
          if (hasNotify) {
            const amountLabel = Number(money(amountMinor)).toLocaleString("en-KE", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            });
            await tx.execute(sql`
              SELECT notify_staff(
                notification_role_users('HEAD_TEACHER'),
                ${`expense-approval:${id}`},
                'finance',
                'Expense voucher awaiting approval',
                ${`${number} (${input.title}, KES ${amountLabel}) exceeds the approval threshold and awaits review.`},
                '/expenses?status=PENDING_APPROVAL',
                'Review expense'
              )
            `);
          }
        }
      } else
        await tx.insert(otherIncome).values({
          id,
          receiptNumber: number,
          requestKey: input.requestKey,
          requestFingerprint: fingerprint,
          title: input.title,
          amount: money(cents(input.amount)),
          paymentMethod: input.paymentMethod,
          reference: normalizedReference || null,
          party: input.party,
          entryDate: input.entryDate,
          academicYear: period.year,
          termNumber: period.termNumber,
          notes: input.notes,
          recordedById: actor,
          ...attachmentFields,
        });
      await financeAudit(
        tx,
        actor,
        kind === "expense"
          ? approvalStatus === "PENDING_APPROVAL"
            ? "EXPENSE_SUBMITTED_FOR_APPROVAL"
            : "EXPENSE_RECORDED"
          : "OTHER_INCOME_RECORDED",
        kind === "expense" ? "expenses" : "other_income",
        id,
        null,
        {
          ...input,
          reference: normalizedReference || undefined,
          academicYear: period.year,
          termNumber: period.termNumber,
          amount: money(cents(input.amount)),
          number,
          approvalStatus: kind === "expense" ? approvalStatus : undefined,
          attachment: attachment?.name,
        },
      );
      return { id, number, alreadyRecorded: false, approvalStatus };
    });
    return recording.catch(async (error) => {
      const key = attemptedObjectKey;
      if (key) {
        try {
          const committed = await db.transaction(async (tx) => {
            await tx.execute(requestLock);
            const [row] = await tx.execute(
              sql`SELECT 1 FROM ${table} WHERE request_key=${input.requestKey} AND attachment_object_key=${key}`,
            );
            return Boolean(row);
          });
          // A failed response can follow a successful commit. Preserve any referenced object.
          if (!committed) await R2Service.deleteDocument(key);
        } catch (cleanupError) {
          logServerError("Finance attachment cleanup could not be confirmed", cleanupError);
        }
      }
      throw error;
    });
  }
  static async decideExpense(
    id: string,
    decision: "APPROVE" | "DECLINE",
    reason: string | undefined,
    actorId: string,
  ) {
    const trimmedReason = reason?.trim() || "";
    if (decision === "DECLINE" && trimmedReason.length < 5) {
      throw new FinanceValidationError("Enter a reason (at least 5 characters) when declining an expense voucher.");
    }
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const period = await currentFinanceTerm(tx, true);
      const [row] = await tx.execute<{
        id: string;
        number: string;
        title: string;
        amount: string;
        recordedById: string;
        academicYear: number;
        termNumber: number;
        approvalStatus: string;
        voidedAt: string | null;
      }>(sql`
        SELECT id, voucher_number AS number, title, amount::text, recorded_by_id AS "recordedById",
          academic_year AS "academicYear", term_number AS "termNumber",
          approval_status AS "approvalStatus", voided_at AS "voidedAt"
        FROM expenses
        WHERE id = ${id}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `);
      if (!row || row.voidedAt) {
        throw new FinanceValidationError("Expense voucher is missing or voided.");
      }
      if (row.approvalStatus !== "PENDING_APPROVAL") {
        throw new FinanceValidationError("This expense voucher has already been reviewed.");
      }
      if (decision === "APPROVE") {
        if (Number(row.academicYear) !== period.year || Number(row.termNumber) !== period.termNumber) {
          throw new FinanceValidationError("Only current-term expense vouchers can be approved.");
        }
        await tx.execute(sql`
          UPDATE expenses
          SET approval_status = 'APPROVED', approved_by_id = ${actorId}::uuid, approved_at = now(), updated_at = now()
          WHERE id = ${id}::uuid
        `);
        await financeAudit(tx, actorId, "EXPENSE_APPROVED", "expenses", id, row, {
          approvalStatus: "APPROVED",
          number: row.number,
          amount: row.amount,
        });
      } else {
        await tx.execute(sql`
          UPDATE expenses
          SET approval_status = 'DECLINED', declined_by_id = ${actorId}::uuid, declined_at = now(),
              decline_reason = ${trimmedReason}, updated_at = now()
          WHERE id = ${id}::uuid
        `);
        await financeAudit(tx, actorId, "EXPENSE_DECLINED", "expenses", id, row, {
          approvalStatus: "DECLINED",
          number: row.number,
          amount: row.amount,
          reason: trimmedReason,
        });
      }

      const [hasNotify] = await tx.execute(
        sql`SELECT 1 FROM pg_proc WHERE proname = 'notify_staff' LIMIT 1`,
      );
      if (hasNotify) {
        const amountLabel = Number(row.amount || 0).toLocaleString("en-KE", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        await tx.execute(sql`
          SELECT notify_staff(
            ARRAY[${row.recordedById}::uuid],
            ${`expense-decision:${id}:${decision}`},
            'finance',
            ${decision === "APPROVE" ? "Expense voucher approved" : "Expense voucher declined"},
            ${decision === "APPROVE"
              ? `${row.number} (KES ${amountLabel}) was approved by the Head Teacher.`
              : `${row.number} (KES ${amountLabel}) was declined: ${trimmedReason}`},
            '/expenses',
            'View expenses'
          )
        `);
      }

      return { id, approvalStatus: decision === "APPROVE" ? "APPROVED" : "DECLINED" };
    });
  }
  static async voidEntry(
    kind: "expense" | "income",
    id: string,
    reason: string,
    actor: string,
  ) {
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const period = await currentFinanceTerm(tx, true);
      const table = kind === "expense" ? sql`expenses` : sql`other_income`;
      const activeClause = kind === "expense" ? sql`AND deleted_at IS NULL` : sql``;
      const codeCol = kind === "expense" ? sql`voucher_number` : sql`receipt_number`;
      const rows = await tx.execute(
        sql`SELECT id,${codeCol} AS number,title,amount,voided_at,academic_year AS "academicYear",term_number AS "termNumber" FROM ${table} WHERE id=${id} ${activeClause} FOR UPDATE`,
      );
      if (!rows.length || rows[0].voided_at)
        throw new FinanceValidationError(
          "Transaction is missing or already voided.",
        );
      if (
        Number(rows[0].academicYear) !== period.year ||
        Number(rows[0].termNumber) !== period.termNumber
      ) {
        throw new FinanceValidationError(
          "Transactions from closed terms cannot be voided.",
        );
      }
      await tx.execute(
        sql`UPDATE ${table} SET voided_at=now(),voided_by_id=${actor},void_reason=${reason} WHERE id=${id}`,
      );
      await financeAudit(
        tx,
        actor,
        "FINANCIAL_ENTRY_VOIDED",
        kind === "expense" ? "expenses" : "other_income",
        id,
        rows[0],
        { reason, academicYear: rows[0].academicYear, termNumber: rows[0].termNumber },
      );
      const [hasNotify] = await tx.execute(
        sql`SELECT 1 FROM pg_proc WHERE proname = 'notify_staff' LIMIT 1`,
      );
      if (hasNotify) {
        const amountLabel = Number(rows[0].amount || 0).toLocaleString("en-KE", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        await tx.execute(sql`
          SELECT notify_staff(
            notification_role_users('HEAD_TEACHER'),
            ${`finance-void:${kind}:${id}`},
            'finance',
            ${kind === "expense" ? "Expense voucher voided" : "Non-fee income receipt voided"},
            ${`${rows[0].number} (KES ${amountLabel}) was voided. Reason: ${reason}`},
            '/finance-audit',
            'Review finance audit'
          )
        `);
      }
      return { id };
    });
  }
  static async category(name: string, description: string, actor: string) {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('expense-category'))`,
      );
      const duplicates = await tx.execute(
        sql`SELECT id,deleted_at FROM expense_categories WHERE lower(name)=lower(${name}) ORDER BY deleted_at NULLS FIRST LIMIT 1`,
      );
      if (duplicates.length) {
        if (!duplicates[0].deleted_at) {
          throw new FinanceValidationError(
            "A category with this name already exists.",
          );
        }
        const restored = await tx.execute(
          sql`UPDATE expense_categories SET deleted_at=NULL,description=${description},updated_at=now() WHERE id=${duplicates[0].id} RETURNING id,name,description`,
        );
        await financeAudit(
          tx,
          actor,
          "EXPENSE_CATEGORY_RESTORED",
          "expense_categories",
          String(restored[0].id),
          { id: duplicates[0].id, deleted_at: duplicates[0].deleted_at },
          restored[0],
        );
        return restored[0];
      }
      const rows = await tx.execute(
        sql`INSERT INTO expense_categories(name,description) VALUES (${name},${description}) RETURNING id,name,description`,
      );
      await financeAudit(
        tx,
        actor,
        "EXPENSE_CATEGORY_CREATED",
        "expense_categories",
        String(rows[0].id),
        null,
        rows[0],
      );
      return rows[0];
    });
  }
  static async updateCategory(
    id: string,
    input: { name?: string; archived?: boolean },
    actor: string,
  ) {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('expense-category'))`,
      );
      const rows = await tx.execute(
        sql`SELECT id,name,deleted_at FROM expense_categories WHERE id=${id} FOR UPDATE`,
      );
      if (!rows[0] || rows[0].deleted_at)
        throw new FinanceValidationError("Category is unavailable.");
      if (String(rows[0].name).toLowerCase() === miscellaneousCategoryName.toLowerCase())
        throw new FinanceValidationError("Miscellaneous is always available for recording expenses.");
      if (input.name) {
        const conflict = await tx.execute(
          sql`SELECT id FROM expense_categories WHERE lower(name)=lower(${input.name}) AND id<>${id}`,
        );
        if (conflict.length)
          throw new FinanceValidationError(
            "A category with this name already exists.",
          );
      }
      await tx.execute(
        sql`UPDATE expense_categories SET name=${input.name || String(rows[0].name)},deleted_at=${input.archived ? sql`now()` : sql`NULL`},updated_at=now() WHERE id=${id}`,
      );
      await financeAudit(
        tx,
        actor,
        input.archived
          ? "EXPENSE_CATEGORY_ARCHIVED"
          : "EXPENSE_CATEGORY_UPDATED",
        "expense_categories",
        id,
        rows[0],
        input,
      );
      return { id };
    });
  }
  static async attachment(kind: "expense" | "income", id: string) {
    const table = kind === "expense" ? expenses : otherIncome;
    const legacyColumn = kind === "expense" ? sql`attachment_data` : sql`NULL::text`;
    const [file] = await db.execute<{
      key: string | null;
      encryptionKey: string | null;
      legacyData: string | null;
      type: string;
      name: string;
    }>(sql`SELECT attachment_object_key AS key, attachment_encryption_key AS "encryptionKey",
      ${legacyColumn} AS "legacyData", attachment_type AS type, attachment_name AS name
      FROM ${table} WHERE id=${id} ${kind === "expense" ? sql`AND deleted_at IS NULL` : sql``}`);
    if (!file?.key && !file?.legacyData) {
      throw new FinanceValidationError("Attachment not found.");
    }
    const { key, encryptionKey, legacyData, type, name } = file;
    if (key) {
      if (!encryptionKey) throw new Error("Finance attachment encryption key is missing.");
      return { data: await R2Service.getEncryptedDocument(key, encryptionKey), type, name };
    }
    return { data: Buffer.from(legacyData ?? "", "base64"), type, name };
  }
  private static async reportWithReader(
    f: Period,
    reader: Pick<typeof db, "execute">,
  ) {
    const [daily, expenseTotals, incomeTotals, methods, outstanding] =
      await Promise.all([
        reader.execute(sql`SELECT ${day}::text date,sum(p.amount_paid)::text amount,count(*)::int count FROM fee_payments p
        WHERE ${reportPayments(f)} GROUP BY ${day} ORDER BY ${day}`),
        reader.execute(sql`SELECT c.name category,coalesce(sum(e.amount),0)::text amount,count(*)::int count FROM expenses e JOIN expense_categories c ON c.id=e.category_id
        WHERE ${reportExpenses(f)} GROUP BY c.name ORDER BY c.name`),
        reader.execute(
          sql`SELECT coalesce(sum(e.amount),0)::text amount,count(*)::int count FROM other_income e WHERE e.voided_at IS NULL AND ${scope(sql`e.academic_year`, sql`e.term_number`, f)} ${range(sql`e.entry_date`, f)}`,
        ),
        reader.execute(
          sql`SELECT p.payment_method method,sum(p.amount_paid)::text amount,count(*)::int count FROM fee_payments p WHERE ${reportPayments(f)} GROUP BY p.payment_method`,
        ),
        postedAccountTotals(f, reader),
      ]);
    const total = (rows: any[]): bigint =>
      rows.reduce<bigint>((sum, row) => {
        const [whole, fraction = ""] = String(row.amount).split(".");
        return sum + BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
      }, 0n);
    const totalMoney = (value: bigint) =>
      `${value < 0n ? "-" : ""}${(value < 0n ? -value : value) / 100n}.${String((value < 0n ? -value : value) % 100n).padStart(2, "0")}`;
    const collections = total(daily),
      expense = total(expenseTotals),
      income = total(incomeTotals);
    return {
      period: f,
      collections: totalMoney(collections),
      otherIncome: totalMoney(income),
      totalIncome: totalMoney(collections + income),
      totalExpenses: totalMoney(expense),
      netPosition: totalMoney(collections + income - expense),
      cashCollections:
        methods.find((r) => r.method === "CASH")?.amount || "0.00",
      daily,
      expenseCategories: expenseTotals,
      methods,
      outstanding,
      basis:
        "Recorded receipts; not a bank reconciliation. Outstanding balances include earlier posted arrears and advances through the selected academic period. Unbilled fee previews are excluded; this is not an as-of-date cash balance.",
    };
  }
  static async report(f: Period) {
    return db.transaction(
      (reader) => this.reportWithReader(f, reader),
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }
  static async reportTransactions(kind: "collections" | "expenses" | "income", f: Period) {
    const limit = 10000;
    const items = await db.execute(
      kind === "collections"
        ? sql`SELECT ${day}::text AS date, nullif(btrim(p.paid_by), '') AS payer,
            concat_ws(' ', s.first_name, s.middle_name, s.last_name) AS learner,
            p.payment_method AS method, p.amount_paid::text AS amount
          FROM fee_payments p JOIN students s ON s.id=p.student_id
          WHERE ${reportPayments(f)} ORDER BY p.payment_date, p.id LIMIT ${limit + 1}`
        : kind === "expenses"
          ? sql`SELECT e.expense_date::text AS date, c.name AS category,
              e.title AS description, e.amount::text AS amount
            FROM expenses e JOIN expense_categories c ON c.id=e.category_id
            WHERE ${reportExpenses(f)} ORDER BY e.expense_date, e.id LIMIT ${limit + 1}`
          : sql`SELECT e.entry_date::text AS date, e.party, e.title AS description,
              e.payment_method AS method, e.reference, e.amount::text AS amount,
              e.receipt_number AS number
            FROM other_income e
            WHERE e.voided_at IS NULL AND ${scope(sql`e.academic_year`, sql`e.term_number`, f)} ${range(sql`e.entry_date`, f)}
            ORDER BY e.entry_date, e.id LIMIT ${limit + 1}`,
    );
    if (items.length > limit)
      throw new FinanceValidationError("Choose a narrower date range to export up to 10,000 transactions.");
    return { items };
  }
  static async dashboard(f: Period) {
    return db.transaction(async (reader) => {
      const [report, collections, payments, expensesPage, hasIntakeTable] = await Promise.all([
        this.reportWithReader(f, reader),
        reader.execute(sql`SELECT coalesce(sum(p.amount_paid) FILTER(WHERE ${day}=(now() AT TIME ZONE 'Africa/Nairobi')::date),0)::text today,
          coalesce(sum(p.amount_paid) FILTER(WHERE ${day} >= date_trunc('week',now() AT TIME ZONE 'Africa/Nairobi')::date AND ${day} <= (now() AT TIME ZONE 'Africa/Nairobi')::date),0)::text AS "week",
          coalesce(sum(p.amount_paid) FILTER(WHERE ${day} >= date_trunc('month',now() AT TIME ZONE 'Africa/Nairobi')::date AND ${day} <= (now() AT TIME ZONE 'Africa/Nairobi')::date),0)::text AS "month",
          count(*) FILTER(WHERE ${day}=(now() AT TIME ZONE 'Africa/Nairobi')::date)::int "paymentsToday"
          FROM fee_payments p WHERE p.deleted_at IS NULL AND NOT p.is_reversed AND ${scope(sql`p.academic_year`, sql`p.term_number`, f)}`),
        reader.execute(
          sql`SELECT p.id,p.receipt_number AS number,p.amount_paid::text amount,p.payment_date AS date,concat_ws(' ',s.first_name,s.last_name) AS title FROM fee_payments p JOIN students s ON s.id=p.student_id WHERE p.deleted_at IS NULL AND NOT p.is_reversed AND ${scope(sql`p.academic_year`, sql`p.term_number`, f)} ORDER BY p.payment_date DESC,p.id LIMIT 5`,
        ),
        this.entries("expense", { ...f, search: "", limit: 5, offset: 0 }, reader),
        reader.execute(sql`SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='fee_payment_intakes' LIMIT 1`),
      ]);
      const pendingIntakes = hasIntakeTable.length
        ? Number((await reader.execute<{ count: number }>(
            sql`SELECT count(*)::int AS count FROM fee_payment_intakes WHERE status='PENDING'`,
          ))[0]?.count ?? 0)
        : 0;
      const [pendingExpenseRow] = await reader.execute<{ count: number }>(
        sql`SELECT count(*)::int AS count FROM expenses WHERE approval_status='PENDING_APPROVAL' AND voided_at IS NULL AND deleted_at IS NULL`,
      );
      return {
        ...report,
        ...collections[0],
        pendingIntakes,
        pendingExpenses: Number(pendingExpenseRow?.count ?? 0),
        recentPayments: payments,
        recentExpenses: expensesPage.items,
      };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }
  static audit = financeAuditFeed;
}

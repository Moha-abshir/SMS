import {feeAccountProjection,postedAccountTotals} from '../finance/feeAccounts.js';
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql, expenses, otherIncome } from "@school/shared";
import { db } from "../../config/db.js";
import { R2Service } from "../../services/r2.service.js";
import { logServerError } from "../../utils/publicError.js";
import { CurrentFeesService } from "../finance/currentFees.service.js";
import {
  cents,
  currentFinanceTerm,
  money,
  financeAudit,
  FinanceValidationError,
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
  return sql`e.deleted_at IS NULL AND e.voided_at IS NULL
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
  static async options() {
    const [classes, categories, terms, settings] = await Promise.all([
      db.execute(
        sql`SELECT id,name,level_category AS "levelCategory" FROM classes WHERE deleted_at IS NULL ORDER BY numeric_order,name`,
      ),
      db.execute(
        sql`SELECT id,name,description FROM expense_categories WHERE deleted_at IS NULL ORDER BY name`,
      ),
      db.execute(
        sql`SELECT id,year,term_number AS "termNumber",start_date AS "startDate",end_date AS "endDate",is_current AS "isCurrent" FROM academic_terms WHERE deleted_at IS NULL ORDER BY year DESC,term_number`,
      ),
      db.execute(
        sql`SELECT school_name AS "schoolName",logo_url AS "logoUrl",address,contact_phone AS "contactPhone",contact_email AS "contactEmail",current_academic_year AS "currentAcademicYear" FROM system_settings LIMIT 1`,
      ),
    ]);
    return { classes, categories, terms, school: settings[0] || null };
  }
  static async outstandingClasses(f: Period, reader: Pick<typeof db, "select" | "execute"> = db) {
    const { base } = await feeAccountProjection(f, reader);
    const classes = await reader.execute(sql`${base}, classified AS (
      SELECT "classId", paid, expected, ${paymentStatus} AS status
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
        count(*) FILTER (WHERE expected IS NULL)::int AS "missingRates"
      FROM classified GROUP BY "classId"
    )
    SELECT c.id, c.name, coalesce(t.learners,0) AS learners,
      coalesce(t.full,0) AS full, coalesce(t.partial,0) AS partial,
      coalesce(t.unpaid,0) AS unpaid, coalesce(t.review,0) AS review,
      coalesce(t."withPayment",0) AS "withPayment",
      coalesce(t.collected,0)::text AS collected,
      coalesce(sum(t.collected) OVER (),0)::text AS "schoolCollected",
      coalesce(sum(t.expected) OVER (),0)::text AS "schoolExpected",
      coalesce(sum(t."missingRates") OVER (),0)::int AS "schoolMissingRates"
    FROM classes c LEFT JOIN class_totals t ON t."classId" = c.id
    WHERE c.deleted_at IS NULL ORDER BY c.numeric_order,c.name,c.id`);
    return {
      collected: classes[0]?.schoolCollected ?? "0",
      expected: classes[0]?.schoolExpected ?? "0",
      missingRates: classes[0]?.schoolMissingRates ?? 0,
      classes: classes.map(({ schoolCollected, schoolExpected, schoolMissingRates, ...row }) => row),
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
      ${f.search ? sql`AND ("learnerName" ILIKE ${pattern} OR "assessmentNumber" ILIKE ${pattern} OR "guardianName" ILIKE ${pattern} OR "guardianPhone" ILIKE ${pattern})` : sql``}
      ${f.outstanding==='true' ? sql`AND outstanding::numeric>0` : sql``}
      ${f.minBalance !== undefined ? sql`AND outstanding::numeric>=${money(cents(f.minBalance,true))}::numeric` : sql``}
      ${f.maxBalance !== undefined ? sql`AND outstanding::numeric<=${money(cents(f.maxBalance,true))}::numeric` : sql``}`;
    const [items, total] = await Promise.all([
      reader.execute(
        sql`${base} SELECT *,NOT EXISTS(SELECT 1 FROM(SELECT cb.term_id,greatest(cb.balance,0) balance,coalesce(sum(greatest(cb.balance,0)) OVER(ORDER BY ct.year,ct.term_number,cb.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) earlier,sum(greatest(-cb.balance,0)) OVER() credit FROM student_bills cb JOIN academic_terms ct ON ct.id=cb.term_id WHERE cb.student_id=accounts.id AND cb.deleted_at IS NULL AND ct.year*3+ct.term_number<=${f.academicYear*3+(f.termNumber||3)}) due WHERE greatest(due.balance-greatest(due.credit-due.earlier,0),0)>coalesce((SELECT max(d.approved_amount) FROM fee_deferrals d WHERE d.student_id=accounts.id AND d.term_id=due.term_id AND d.status='APPROVED' AND d.until_year*3+d.until_term>=${f.academicYear*3+(f.termNumber||3)}),0)) AS "carryApproved","expectedAmount" AS expected,"paidAmount" AS paid,"advanceForNextTerm" AS credit ${f.paymentStatus ? sql`,${paymentStatus} AS "paymentStatus"` : sql``} FROM accounts ${where} ORDER BY outstanding::numeric DESC,"learnerName",id LIMIT ${f.limit} OFFSET ${f.offset}`,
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
    f: Period & { search: string; limit: number; offset: number },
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
    const where = sql`WHERE ${kind === "expense" ? sql`e.deleted_at IS NULL AND (e.academic_year=${f.academicYear} OR (e.academic_year IS NULL AND extract(year FROM e.expense_date)=${f.academicYear})) ${f.termNumber ? sql`AND e.term_number=${f.termNumber}` : sql``}` : scope(sql`e.academic_year`, sql`e.term_number`, f)} ${range(date, f)}
      ${f.search ? sql`AND (e.title ILIKE ${pattern} OR ${party} ILIKE ${pattern} OR ${code} ILIKE ${pattern} OR e.reference ILIKE ${pattern})` : sql``}`;
    const [items, total] = await Promise.all([
      reader.execute(sql`SELECT e.id,${code} AS number,e.title,e.amount::text,${party} AS party,${date}::text AS date,
        e.payment_method AS "paymentMethod",e.reference,e.academic_year AS "academicYear",e.term_number AS "termNumber",
        e.voided_at AS "voidedAt",e.void_reason AS "voidReason",concat_ws(' ',u.first_name,u.last_name) AS "recordedBy",
        ${kind === "expense" ? sql`e.description AS notes,c.name AS category,e.category_id AS "categoryId"` : sql`e.notes,NULL::text AS category`},
        (e.attachment_object_key IS NOT NULL ${kind === "expense" ? sql`OR e.attachment_data IS NOT NULL` : sql``}) AS "hasAttachment"
        FROM ${table} JOIN users u ON u.id=e.recorded_by_id ${kind === "expense" ? sql`JOIN expense_categories c ON c.id=e.category_id` : sql``}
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
      if (input.paymentMethod === "CASH" && input.reference)
        throw new FinanceValidationError("A payment reference applies only to M-Pesa.");
      if (
        input.entryDate >
        new Intl.DateTimeFormat("en-CA", {
          timeZone: "Africa/Nairobi",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date())
      )
        throw new FinanceValidationError(
          "A completed transaction cannot be dated in the future.",
        );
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

      const encryptedAttachment = attachment
        ? { key: `${kind}-attachments/${id}`, encryptionKey: randomBytes(32).toString("base64") }
        : null;
      if (encryptedAttachment && attachment) {
        attemptedObjectKey = encryptedAttachment.key;
        // Keep the storage request outside the fee-configuration lock.
        await R2Service.putEncryptedDocument(
          encryptedAttachment.key,
          encryptedAttachment.encryptionKey,
          Buffer.from(attachment.data, "base64"),
        );
      }

      // Coordinate with the Head Teacher's term update before resolving the period.
      await CurrentFeesService.lock(tx);
      const period = await currentFinanceTerm(tx, true);
      if (
        (input.currentTermId !== undefined && input.currentTermId !== period.id) ||
        (input.academicYear !== undefined && input.academicYear !== period.year) ||
        (input.termNumber !== undefined && input.termNumber !== period.termNumber)
      ) {
        const page = kind === "expense" ? "Expenses" : "Other Income";
        throw new FinanceValidationError(`The school term changed. Close this form and refresh ${page} before recording.`);
      }
      const number = `${kind === "expense" ? "VCH" : "INC"}-${input.entryDate.slice(0, 4)}-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
      const attachmentFields = {
        attachmentObjectKey: encryptedAttachment?.key,
        attachmentEncryptionKey: encryptedAttachment?.encryptionKey,
        attachmentType: attachment?.type,
        attachmentName: attachment?.name,
      };
      if (kind === "expense") {
        await tx.insert(expenses).values({
          id,
          voucherNumber: number,
          categoryId: categoryId!,
          title: input.title,
          amount: money(cents(input.amount)),
          paymentMethod: input.paymentMethod,
          reference: input.reference,
          vendorName: input.party || null,
          description: input.notes,
          expenseDate: input.entryDate,
          academicYear: period.year,
          termNumber: period.termNumber,
          recordedById: actor,
          requestKey: input.requestKey,
          requestFingerprint: fingerprint,
          ...attachmentFields,
        });
      } else
        await tx.insert(otherIncome).values({
          id,
          receiptNumber: number,
          requestKey: input.requestKey,
          requestFingerprint: fingerprint,
          title: input.title,
          amount: money(cents(input.amount)),
          paymentMethod: input.paymentMethod,
          reference: input.reference,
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
        kind === "expense" ? "EXPENSE_RECORDED" : "OTHER_INCOME_RECORDED",
        kind === "expense" ? "expenses" : "other_income",
        id,
        null,
        {
          ...input,
          academicYear: period.year,
          termNumber: period.termNumber,
          amount: money(cents(input.amount)),
          number,
          attachment: attachment?.name,
        },
      );
      return { id, number, alreadyRecorded: false };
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
  static async voidEntry(
    kind: "expense" | "income",
    id: string,
    reason: string,
    actor: string,
  ) {
    return db.transaction(async (tx) => {
      const table = kind === "expense" ? sql`expenses` : sql`other_income`;
      const rows = await tx.execute(
        sql`SELECT id,title,amount,voided_at FROM ${table} WHERE id=${id} FOR UPDATE`,
      );
      if (!rows.length || rows[0].voided_at)
        throw new FinanceValidationError(
          "Transaction is missing or already voided.",
        );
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
        { reason },
      );
      return { id };
    });
  }
  static async category(name: string, description: string, actor: string) {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('expense-category'))`,
      );
      const duplicates = await tx.execute(
        sql`SELECT id FROM expense_categories WHERE lower(name)=lower(${name})`,
      );
      if (duplicates.length)
        throw new FinanceValidationError(
          "A category with this name already exists.",
        );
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
  static async report(f: Period) {
    const [daily, expenseTotals, incomeTotals, methods, outstanding] =
      await Promise.all([
        db.execute(sql`SELECT ${day}::text date,sum(p.amount_paid)::text amount,count(*)::int count FROM fee_payments p
        WHERE ${reportPayments(f)} GROUP BY ${day} ORDER BY ${day}`),
        db.execute(sql`SELECT c.name category,coalesce(sum(e.amount),0)::text amount,count(*)::int count FROM expenses e JOIN expense_categories c ON c.id=e.category_id
        WHERE ${reportExpenses(f)} GROUP BY c.name ORDER BY c.name`),
        db.execute(
          sql`SELECT coalesce(sum(e.amount),0)::text amount,count(*)::int count FROM other_income e WHERE e.voided_at IS NULL AND ${scope(sql`e.academic_year`, sql`e.term_number`, f)} ${range(sql`e.entry_date`, f)}`,
        ),
        db.execute(
          sql`SELECT p.payment_method method,sum(p.amount_paid)::text amount,count(*)::int count FROM fee_payments p WHERE ${reportPayments(f)} GROUP BY p.payment_method`,
        ),
        postedAccountTotals(f),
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
        "Recorded receipts less voided/reversed transactions; not a bank reconciliation. Outstanding balances include earlier posted arrears and advances through the selected academic period. Unbilled fee previews are excluded; this is not an as-of-date cash balance.",
    };
  }
  static async reportTransactions(kind: "collections" | "expenses", f: Period) {
    const limit = 10000;
    const items = await db.execute(
      kind === "collections"
        ? sql`SELECT ${day}::text AS date, nullif(btrim(p.paid_by), '') AS payer,
            concat_ws(' ', s.first_name, s.middle_name, s.last_name) AS learner,
            p.payment_method AS method, p.amount_paid::text AS amount
          FROM fee_payments p JOIN students s ON s.id=p.student_id
          WHERE ${reportPayments(f)} ORDER BY p.payment_date, p.id LIMIT ${limit + 1}`
        : sql`SELECT e.expense_date::text AS date, c.name AS category,
            e.title AS description, e.amount::text AS amount
          FROM expenses e JOIN expense_categories c ON c.id=e.category_id
          WHERE ${reportExpenses(f)} ORDER BY e.expense_date, e.id LIMIT ${limit + 1}`,
    );
    if (items.length > limit)
      throw new FinanceValidationError("Choose a narrower date range to export up to 10,000 transactions.");
    return { items };
  }
  static async dashboard(f: Period) {
    const [report, collections, payments, expenses] = await Promise.all([
      this.report(f),
      db.execute(sql`SELECT coalesce(sum(p.amount_paid) FILTER(WHERE ${day}= (now() AT TIME ZONE 'Africa/Nairobi')::date),0)::text today,
        coalesce(sum(p.amount_paid) FILTER(WHERE ${day} >= date_trunc('week',now() AT TIME ZONE 'Africa/Nairobi')::date),0)::text AS "week",
        coalesce(sum(p.amount_paid) FILTER(WHERE ${day} >= date_trunc('month',now() AT TIME ZONE 'Africa/Nairobi')::date),0)::text AS "month",
        count(*) FILTER(WHERE ${day}=(now() AT TIME ZONE 'Africa/Nairobi')::date)::int "paymentsToday"
        FROM fee_payments p WHERE p.deleted_at IS NULL AND NOT p.is_reversed AND ${scope(sql`p.academic_year`, sql`p.term_number`, f)}`),
      db.execute(
        sql`SELECT p.id,p.receipt_number AS number,p.amount_paid::text amount,p.payment_date AS date,concat_ws(' ',s.first_name,s.last_name) AS title FROM fee_payments p JOIN students s ON s.id=p.student_id WHERE p.deleted_at IS NULL AND NOT p.is_reversed AND ${scope(sql`p.academic_year`, sql`p.term_number`, f)} ORDER BY p.payment_date DESC,p.id LIMIT 5`,
      ),
      this.entries("expense", { ...f, search: "", limit: 5, offset: 0 }),
    ]);
    return {
      ...report,
      ...collections[0],
      recentPayments: payments,
      recentExpenses: expenses.items,
    };
  }
  static async audit(
    f: Period & { limit: number; offset: number; search: string },
  ) {
    const pattern = `%${f.search.replace(/[\\%_]/g, "\\$&")}%`;
    const where = sql`WHERE a.entity_name IN ('fee_payments','student_bills','payment_reversals','fee_structures','expenses','other_income','expense_categories','parent_fee_payments','fee_deferrals')
      AND extract(year FROM a.created_at AT TIME ZONE 'Africa/Nairobi')=${f.academicYear} ${range(sql`(a.created_at AT TIME ZONE 'Africa/Nairobi')::date`, f)}
      ${f.search ? sql`AND (a.action ILIKE ${pattern} OR concat_ws(' ',u.first_name,u.last_name) ILIKE ${pattern} OR a.entity_id::text ILIKE ${pattern})` : sql``}`;
    const [items, total] = await Promise.all([
      db.execute(
        sql`SELECT a.id,a.action,a.entity_name AS entity,a.entity_id AS "entityId",a.created_at AS date,a.old_values AS "oldValues",a.new_values AS "newValues",concat_ws(' ',u.first_name,u.last_name) AS actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ${where} ORDER BY a.created_at DESC,a.id LIMIT ${f.limit} OFFSET ${f.offset}`,
      ),
      db.execute(
        sql`SELECT count(*)::int total FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ${where}`,
      ),
    ]);
    return { items, total: total[0].total, limit: f.limit, offset: f.offset };
  }
}

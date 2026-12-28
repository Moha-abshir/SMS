import { sql } from "@school/shared";
import { db } from "../../config/db.js";
import type { z } from "zod";
import type { auditFilters } from "./bursar.rules.js";

const area = sql`CASE
  WHEN a.entity_name IN ('fee_payments', 'parent_fee_payments', 'fee_payment_intakes') THEN 'payments'
  WHEN a.entity_name IN ('student_bills', 'fee_structures', 'fee_deferrals', 'fee_waivers') THEN 'fees'
  WHEN a.entity_name IN ('expenses', 'expense_categories') THEN 'expenses'
  WHEN a.entity_name = 'other_income' THEN 'income'
  ELSE 'periods' END`;
const uuidPattern =
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const legacyUuid = new RegExp(uuidPattern, "i");
const actorJoin = sql`LEFT JOIN users u ON u.id = coalesce(a.actor_id,
  CASE WHEN a.user_identifier ~* ${uuidPattern} THEN a.user_identifier::uuid END)
  OR (a.actor_id IS NULL AND u.email = a.user_identifier)`;
const actorName = sql`nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), '')`;

type AuditRow = {
  id: string;
  action: string;
  area: string;
  entity: string;
  entityId: string | null;
  date: Date;
  actor: string | null;
  actorId: string | null;
  actorIdentifier: string;
  before: unknown;
  after: unknown;
  learner: string | null;
  payer: string | null;
  reference: string | null;
  year: number | null;
  term: number | null;
  className: string | null;
  category: string | null;
  groupedMethod: string | null;
};
type FieldType = "text" | "money" | "method" | "date" | "status" | "boolean";
type Field = { label: string; aliases: string[]; type?: FieldType };

const voidedIncomeLabel = "Voided non-fee income";
const actionLabels: Record<string, string> = {
  PAYMENT_RECORDED: "Recorded a fee payment",
  PARENT_PAYMENT_RECORDED: "Recorded a parent payment",
  TERM_FEE_APPLIED: "Applied term fees",
  CURRENT_TERM_FEE_CHANGED: "Updated a learner’s term fees",
  FEE_STRUCTURE_SAVED: "Saved a fee rate",
  FEE_CARRY_REQUESTED: "Requested a fee carry-forward",
  FEE_CARRY_RECORDED: "Recorded a fee carry-forward",
  FEE_CARRY_APPROVED: "Approved a fee carry-forward",
  FEE_CARRY_REJECTED: "Rejected a fee carry-forward",
  FEE_WAIVER_REQUESTED: "Requested a fee waiver",
  FEE_WAIVER_APPROVED: "Approved a fee waiver",
  FEE_WAIVER_REJECTED: "Declined a fee waiver",
  EXPENSE_RECORDED: "Recorded an expense",
  EXPENSE_SUBMITTED_FOR_APPROVAL: "Submitted an expense for approval",
  EXPENSE_APPROVED: "Approved an expense voucher",
  EXPENSE_DECLINED: "Declined an expense voucher",
  OTHER_INCOME_RECORDED: "Recorded non-fee income",
  EXPENSE_CATEGORY_CREATED: "Added an expense category",
  EXPENSE_CATEGORY_UPDATED: "Updated an expense category",
  EXPENSE_CATEGORY_ARCHIVED: "Archived an expense category",
  EXPENSE_CATEGORY_RESTORED: "Restored an expense category",
  FEE_INTAKE_SUBMITTED: "Submitted a payment intake",
  FEE_INTAKE_POSTED: "Approved & posted a payment intake",
  FEE_INTAKE_DECLINED: "Declined a payment intake",
  FEE_INTAKE_CANCELLED: "Cancelled a payment intake",
  ACADEMIC_TERM_CHANGED: "Updated an academic term",
  FINANCE_YEAR_CHANGED: "Changed the school’s academic year",
  FINANCE_SETTINGS_CHANGED: "Updated finance settings",
  FEE_REMINDER_CAMPAIGN_SENT: "Sent fee reminder SMS campaign",
};
const entityLabels: Record<string, string> = {
  fee_payments: "Fee payment",
  parent_fee_payments: "Parent payment",
  fee_payment_intakes: "Payment intake",
  student_bills: "Learner bill",
  fee_structures: "Fee structure",
  fee_deferrals: "Fee carry-forward",
  fee_waivers: "Fee waiver",
  expenses: "Expense",
  other_income: "Non-fee income",
  expense_categories: "Expense category",
  academic_terms: "Academic term",
  system_settings: "Academic year",
  parent_sms_messages: "Fee reminder SMS",
};
const methodLabels: Record<string, string> = {
  CASH: "Cash",
  MANUAL_MPESA: "M-Pesa",
  BANK_DEPOSIT: "Bank deposit",
  CHEQUE: "Cheque",
  OTHER: "Other",
};
const numberFormat = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});
const fields: Field[] = [
  { label: "Description", aliases: ["title", "description"] },
  { label: "Category name", aliases: ["name"] },
  {
    label: "Amount",
    aliases: ["amount", "amountPaid", "amount_paid", "total"],
    type: "money",
  },
  {
    label: "Fee rate",
    aliases: ["totalAmount", "total_amount"],
    type: "money",
  },
  {
    label: "Amount billed",
    aliases: ["billedAmount", "billed_amount", "billed"],
    type: "money",
  },
  {
    label: "Net amount due",
    aliases: ["netAmount", "net_amount", "net"],
    type: "money",
  },
  {
    label: "Waiver",
    aliases: ["waiverAmount", "waiver_amount", "waiver"],
    type: "money",
  },
  {
    label: "Outstanding balance",
    aliases: ["balance", "balanceAfterPayment", "balance_after_payment"],
    type: "money",
  },
  {
    label: "Approved amount",
    aliases: ["approvedAmount", "approved_amount"],
    type: "money",
  },
  {
    label: "Payment method",
    aliases: ["paymentMethod", "payment_method"],
    type: "method",
  },
  {
    label: "Payment reference",
    aliases: [
      "mpesaRefCode",
      "mpesa_ref_code",
      "bankRefNumber",
      "bank_ref_number",
      "reference",
    ],
  },
  {
    label: "Transaction date",
    aliases: [
      "entryDate",
      "entry_date",
      "paymentDate",
      "payment_date",
      "expenseDate",
      "expense_date",
    ],
    type: "date",
  },
  {
    label: "Supplier / recipient",
    aliases: ["party", "vendorName", "vendor_name"],
  },
  {
    label: "Education level",
    aliases: ["levelCategory", "level_category"],
    type: "status",
  },
  { label: "Status", aliases: ["status"], type: "status" },
  { label: "Reason", aliases: ["reason", "voidReason", "void_reason"] },
  { label: "Decision reason", aliases: ["decisionReason", "decision_reason"] },
  { label: "Notes", aliases: ["notes"] },
  {
    label: "Supporting document",
    aliases: ["attachment", "attachmentName", "attachment_name"],
  },
  { label: "Receipts issued", aliases: ["receipts"] },
  {
    label: "Current academic year",
    aliases: ["currentAcademicYear", "current_academic_year"],
  },
  { label: "Term start", aliases: ["startDate", "start_date"], type: "date" },
  { label: "Term end", aliases: ["endDate", "end_date"], type: "date" },
  {
    label: "Current term",
    aliases: ["isCurrent", "is_current"],
    type: "boolean",
  },
];

function snapshot(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pick(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) if (Object.hasOwn(record, key)) return record[key];
  return undefined;
}

function words(value: string) {
  const readable = value.replace(/_/g, " ").toLowerCase();
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

function format(value: unknown, type?: FieldType): string | null {
  if (value == null || value === "") return null;
  if (type === "boolean" && typeof value === "boolean")
    return value ? "Yes" : "No";
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (type === "money" && Number.isFinite(Number(value)))
    return `KES ${numberFormat.format(Number(value))}`;
  if (type === "method")
    return methodLabels[String(value)] ?? words(String(value));
  if (type === "status")
    return value === "PPE" ? "Pre-primary" : words(String(value));
  if (type === "date") {
    const parsed = new Date(String(value));
    if (Number.isFinite(parsed.getTime())) return dateFormat.format(parsed);
  }
  return String(value);
}

function termLabel(year: unknown, term: unknown) {
  return year && term ? `Term ${term} · ${year}` : null;
}

function presentEvent(row: AuditRow) {
  const before = snapshot(row.before);
  const after = snapshot(row.after);
  const eventValue = (...keys: string[]) =>
    pick(after, keys) ?? pick(before, keys);
  const subject = entityLabels[row.entity] ?? words(row.entity);
  const action =
    row.action === "FINANCIAL_ENTRY_VOIDED"
      ? row.entity === "expenses"
        ? "Voided an expense"
        : voidedIncomeLabel
      : (actionLabels[row.action] ?? words(row.action));
  const reference =
    format(
      eventValue(
        "receiptNumber",
        "receipt_number",
        "voucherNumber",
        "voucher_number",
        "number",
      ),
    ) ?? row.reference;
  const period = termLabel(
    eventValue("academicYear", "academic_year", "year") ?? row.year,
    eventValue("termNumber", "term_number") ?? row.term,
  );
  const carryTo = termLabel(
    eventValue("untilYear", "until_year"),
    eventValue("untilTerm", "until_term"),
  );
  const payer = format(eventValue("paidBy", "paid_by")) ?? row.payer;
  const title = format(eventValue("title", "name"));
  const system =
    !row.actorId && /^(SYSTEM_|SYSTEM$)/i.test(row.actorIdentifier);
  const legacyId = legacyUuid.test(row.actorIdentifier);
  const actor =
    row.actor ??
    (system
      ? "System"
      : !legacyId && row.actorIdentifier
        ? row.actorIdentifier
        : "Staff name unavailable");
  const details: { label: string; value: string }[] = [];
  const changes: {
    label: string;
    before: string | null;
    after: string | null;
  }[] = [];

  const context: [string, string | null][] = [
    ["Learner", row.learner],
    ["Paid by", payer],
    ["Academic period", period],
    ["Class", row.className],
    ["Category", row.category],
    ["Carried to", carryTo],
    ["Payment method", format(row.groupedMethod, "method")],
  ];
  for (const [label, value] of context)
    if (value) details.push({ label, value });

  for (const field of fields) {
    const old = pick(before, field.aliases);
    const next = pick(after, field.aliases);
    if (
      row.entity === "other_income" &&
      field.label === "Supplier / recipient"
    ) {
      const receivedFrom = format(next ?? old);
      if (receivedFrom)
        details.push({ label: "Received from", value: receivedFrom });
      continue;
    }
    const label =
      row.entity === "fee_deferrals" && field.label === "Amount"
        ? "Requested amount"
        : field.label;
    const previous = format(old, field.type);
    const value =
      field.label === "Receipts issued" && Array.isArray(next)
        ? String(next.length)
        : format(next, field.type);
    if (old !== undefined && next !== undefined && previous !== value)
      changes.push({ label, before: previous, after: value });
    else {
      const recorded = value ?? previous;
      if (recorded !== null) details.push({ label, value: recorded });
    }
  }
  if (row.action === "EXPENSE_CATEGORY_ARCHIVED")
    changes.push({
      label: "Category status",
      before: "Active",
      after: "Archived",
    });

  return {
    id: row.id,
    date: row.date,
    actor,
    actorId: row.actorId ?? (legacyId ? row.actorIdentifier : null),
    area: row.area,
    action,
    subject,
    entityId: row.entityId,
    reference,
    target:
      row.learner ??
      title ??
      payer ??
      row.className ??
      format(eventValue("levelCategory", "level_category"), "status") ??
      period,
    amount: format(
      eventValue(
        "amount",
        "amountPaid",
        "amount_paid",
        "total",
        "totalAmount",
        "total_amount",
        "billedAmount",
        "billed_amount",
      ),
      "money",
    ),
    details,
    changes,
  };
}

export async function financeAuditFeed(f: z.infer<typeof auditFilters>) {
  const pattern = `%${(f.search ?? "").replace(/[\\%_]/g, "\\$&")}%`;
  const eventDate = sql`(a.created_at AT TIME ZONE 'Africa/Nairobi')::date`;
  const where = sql`WHERE a.deleted_at IS NULL AND (
      a.entity_name IN ('fee_payments','student_bills','fee_structures','expenses','other_income','expense_categories','parent_fee_payments','fee_deferrals','fee_payment_intakes')
      OR (a.entity_name = 'academic_terms' AND a.action = 'ACADEMIC_TERM_CHANGED')
      OR (a.entity_name = 'system_settings' AND a.action = 'FINANCE_YEAR_CHANGED')
    )
    AND a.created_at >= (make_date(${f.academicYear},1,1)::timestamp AT TIME ZONE 'Africa/Nairobi')
    AND a.created_at < (make_date(${f.academicYear + 1},1,1)::timestamp AT TIME ZONE 'Africa/Nairobi')
    ${f.termNumber ? sql`AND (
      EXISTS (SELECT 1 FROM fee_payments p WHERE a.entity_name = 'fee_payments' AND p.id = a.entity_id AND p.term_number = ${f.termNumber})
      OR EXISTS (SELECT 1 FROM expenses e WHERE a.entity_name = 'expenses' AND e.id = a.entity_id AND e.term_number = ${f.termNumber})
      OR EXISTS (SELECT 1 FROM other_income i WHERE a.entity_name = 'other_income' AND i.id = a.entity_id AND i.term_number = ${f.termNumber})
      OR EXISTS (SELECT 1 FROM student_bills b JOIN academic_terms t ON t.id = b.term_id WHERE a.entity_name = 'student_bills' AND b.id = a.entity_id AND t.term_number = ${f.termNumber})
      OR EXISTS (SELECT 1 FROM fee_deferrals d JOIN academic_terms t ON t.id = d.term_id WHERE a.entity_name = 'fee_deferrals' AND d.id = a.entity_id AND t.term_number = ${f.termNumber})
      OR EXISTS (SELECT 1 FROM fee_structures fs JOIN academic_terms t ON t.id = fs.term_id WHERE a.entity_name = 'fee_structures' AND fs.id = a.entity_id AND t.term_number = ${f.termNumber})
      OR EXISTS (SELECT 1 FROM parent_fee_payments pp JOIN academic_terms t ON t.id = pp.term_id WHERE a.entity_name = 'parent_fee_payments' AND pp.id = a.entity_id AND t.term_number = ${f.termNumber})
      OR EXISTS (SELECT 1 FROM fee_payment_intakes fi JOIN academic_terms t ON t.id = fi.term_id WHERE a.entity_name = 'fee_payment_intakes' AND fi.id = a.entity_id AND t.term_number = ${f.termNumber})
      OR EXISTS (SELECT 1 FROM academic_terms t WHERE a.entity_name = 'academic_terms' AND t.id = a.entity_id AND t.term_number = ${f.termNumber})
      OR coalesce((a.new_values->>'termNumber')::int, (a.old_values->>'termNumber')::int) = ${f.termNumber}
    )` : sql``}
    ${f.from ? sql`AND ${eventDate} >= ${f.from}::date` : sql``}
    ${f.to ? sql`AND ${eventDate} <= ${f.to}::date` : sql``}
    ${f.area ? sql`AND ${area} = ${f.area}` : sql``}
    ${
      f.search
        ? sql`AND (
      a.action ILIKE ${pattern} OR replace(a.action,'_',' ') ILIKE ${pattern}
      OR (a.entity_name = 'other_income' AND (CASE WHEN a.action = 'FINANCIAL_ENTRY_VOIDED'
        THEN ${voidedIncomeLabel} ELSE ${actionLabels.OTHER_INCOME_RECORDED} END) ILIKE ${pattern})
      OR ${actorName} ILIKE ${pattern} OR a.user_identifier ILIKE ${pattern} OR a.entity_id::text ILIKE ${pattern}
      OR concat_ws(' ', a.new_values->>'number', a.new_values->>'receiptNumber', a.new_values->>'receipt_number',
        a.new_values->>'title', a.new_values->>'name', a.new_values->>'paidBy', a.new_values->>'paid_by',
        a.new_values->>'reference', a.new_values->>'mpesaRefCode', a.new_values->>'reason', a.new_values->>'party',
        a.old_values->>'title', a.old_values->>'name', a.old_values->>'reference') ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM expenses e WHERE a.entity_name = 'expenses' AND e.id = a.entity_id AND (e.voucher_number ILIKE ${pattern} OR e.reference ILIKE ${pattern} OR e.vendor_name ILIKE ${pattern} OR e.void_reason ILIKE ${pattern}))
      OR EXISTS (SELECT 1 FROM other_income i WHERE a.entity_name = 'other_income' AND i.id = a.entity_id AND (i.receipt_number ILIKE ${pattern} OR i.reference ILIKE ${pattern} OR i.party ILIKE ${pattern} OR i.void_reason ILIKE ${pattern}))
      OR EXISTS (SELECT 1 FROM fee_payments p LEFT JOIN students ps ON ps.id = p.student_id WHERE a.entity_name = 'fee_payments' AND p.id = a.entity_id AND (p.receipt_number ILIKE ${pattern} OR p.mpesa_ref_code ILIKE ${pattern} OR p.bank_ref_number ILIKE ${pattern} OR concat_ws(' ', ps.first_name, ps.middle_name, ps.last_name) ILIKE ${pattern}))
      OR EXISTS (SELECT 1 FROM fee_payment_intakes fi LEFT JOIN students fs ON fs.id = fi.student_id WHERE a.entity_name = 'fee_payment_intakes' AND fi.id = a.entity_id AND (fi.reference ILIKE ${pattern} OR fi.decision_reason ILIKE ${pattern} OR concat_ws(' ', fs.first_name, fs.middle_name, fs.last_name) ILIKE ${pattern}))
      OR EXISTS (SELECT 1 FROM student_bills sb LEFT JOIN students ss ON ss.id = sb.student_id WHERE a.entity_name = 'student_bills' AND sb.id = a.entity_id AND concat_ws(' ', ss.first_name, ss.middle_name, ss.last_name) ILIKE ${pattern})
      OR EXISTS (SELECT 1 FROM fee_deferrals fd LEFT JOIN students ds ON ds.id = fd.student_id WHERE a.entity_name = 'fee_deferrals' AND fd.id = a.entity_id AND concat_ws(' ', ds.first_name, ds.middle_name, ds.last_name) ILIKE ${pattern})
    )`
        : sql``
    }`;
  const [events, total] = await Promise.all([
    db.execute<AuditRow>(sql`WITH page AS (
      SELECT a.id, a.action, a.entity_name, a.entity_id, a.created_at, ${area} AS area,
        u.id AS actor_id, a.user_identifier, ${actorName} AS actor,
        a.old_values, a.new_values
      FROM audit_logs a ${actorJoin} ${where}
      ORDER BY a.created_at DESC, a.id DESC LIMIT ${f.limit} OFFSET ${f.offset}
    )
    SELECT a.id, a.action, a.entity_name AS entity, a.entity_id AS "entityId", a.created_at AS date,
      a.area, a.actor, a.actor_id AS "actorId", a.user_identifier AS "actorIdentifier",
      a.old_values AS before, a.new_values AS after,
      nullif(btrim(concat_ws(' ', s.first_name, nullif(s.middle_name, ''), s.last_name)), '') AS learner,
      coalesce(nullif(p.paid_by, ''), g.full_name) AS payer,
      coalesce(p.receipt_number, e.voucher_number, i.receipt_number, fi.reference) AS reference,
      coalesce(p.academic_year, e.academic_year, i.academic_year, t.year) AS year,
      coalesce(p.term_number, e.term_number, i.term_number, t.term_number) AS term,
      c.name AS "className", ec.name AS category, coalesce(pp.payment_method::text, fi.payment_method) AS "groupedMethod"
    FROM page a
    LEFT JOIN fee_payments p ON a.entity_name = 'fee_payments' AND p.id = a.entity_id
    LEFT JOIN parent_fee_payments pp ON a.entity_name = 'parent_fee_payments' AND pp.id = a.entity_id
    LEFT JOIN fee_payment_intakes fi ON a.entity_name = 'fee_payment_intakes' AND fi.id = a.entity_id
    LEFT JOIN student_bills b ON a.entity_name = 'student_bills' AND b.id = a.entity_id
    LEFT JOIN fee_deferrals d ON a.entity_name = 'fee_deferrals' AND d.id = a.entity_id
    LEFT JOIN fee_structures f ON a.entity_name = 'fee_structures' AND f.id = a.entity_id
    LEFT JOIN expenses e ON a.entity_name = 'expenses' AND e.id = a.entity_id
    LEFT JOIN other_income i ON a.entity_name = 'other_income' AND i.id = a.entity_id
    LEFT JOIN expense_categories ec ON ec.id = e.category_id
    LEFT JOIN students s ON s.id = coalesce(p.student_id, b.student_id, d.student_id, fi.student_id)
    LEFT JOIN guardians g ON g.id = pp.parent_id
    LEFT JOIN classes c ON c.id = f.class_id
    LEFT JOIN academic_terms t ON t.id = coalesce(b.term_id, d.term_id, f.term_id, pp.term_id, fi.term_id,
      CASE WHEN a.entity_name = 'academic_terms' THEN a.entity_id END)
    ORDER BY a.created_at DESC, a.id DESC`),
    db.execute<{ total: number }>(
      sql`SELECT count(*)::int AS total FROM audit_logs a ${f.search ? actorJoin : sql``} ${where}`,
    ),
  ]);
  return {
    items: events.map(presentEvent),
    total: total[0].total,
    limit: f.limit,
    offset: f.offset,
  };
}

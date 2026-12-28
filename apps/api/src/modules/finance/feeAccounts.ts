import { activeFeeLearner, financeLearnerEligibility } from "./learnerEligibility.js";
import { sql } from "@school/shared";
import { db } from "../../config/db.js";
import { FinanceValidationError, termForFinance } from "./financeRules.js";

export type AccountPeriod = { academicYear: number; termNumber?: number };
/** Read model: carrying a balance never creates a payment, transfer or another charge.
 * Previous-term amounts are retained. Configured current fees are payable
 * immediately, including active learners admitted after its stored end date.
 */
export async function feeAccountProjection(
  f: AccountPeriod,
  reader: Pick<typeof db, "select"> = db,
) {
  if (
    !Number.isInteger(f.academicYear) ||
    f.academicYear < 2000 ||
    f.academicYear > 2200
  )
    throw new FinanceValidationError("Choose a valid academic year.");
  if (f.termNumber !== undefined && ![1, 2, 3].includes(f.termNumber))
    throw new FinanceValidationError("Choose term 1, 2 or 3.");
  const term = f.termNumber
    ? await termForFinance(f.academicYear, f.termNumber, reader)
    : null;
  const first = f.academicYear * 3 + (f.termNumber || 1),
    last = f.academicYear * 3 + (f.termNumber || 3);
  const selectedIsCurrent=sql`${term?.id || null}::uuid=(SELECT t.id FROM academic_terms t JOIN system_settings st ON st.current_academic_year=t.year WHERE st.deleted_at IS NULL AND t.deleted_at IS NULL AND t.is_current LIMIT 1)`;
  const base = sql`WITH bill_receipts AS (
    SELECT bill_id,sum(amount) paid FROM (
      SELECT a.bill_id,a.amount FROM fee_payment_allocations a JOIN fee_payments p ON p.id=a.payment_id WHERE p.deleted_at IS NULL AND NOT p.is_reversed
      UNION ALL SELECT p.bill_id,p.amount_paid FROM fee_payments p WHERE p.deleted_at IS NULL AND NOT p.is_reversed AND NOT EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id)
    ) received GROUP BY bill_id
  ), charge_totals AS (
    SELECT b.student_id,
      coalesce(sum(b.net_amount) FILTER(WHERE t.year*3+t.term_number < ${first}),0) prior_charges,
      coalesce(sum(b.net_amount) FILTER(WHERE t.year*3+t.term_number BETWEEN ${first} AND ${last}),0) term_charges,
      count(*) FILTER(WHERE t.year*3+t.term_number BETWEEN ${first} AND ${last}) bill_count,
      sum(b.balance) stored_balance,
      bool_and(b.paid_amount=coalesce(br.paid,0) AND b.balance=b.net_amount-b.paid_amount AND b.net_amount=b.billed_amount-b.waiver_amount) stored_consistent,
      count(*) history_count
    FROM student_bills b JOIN academic_terms t ON t.id=b.term_id LEFT JOIN bill_receipts br ON br.bill_id=b.id
    WHERE b.deleted_at IS NULL AND t.year*3+t.term_number <= ${last} GROUP BY b.student_id
  ), receipt_totals AS (
    SELECT p.student_id,
      coalesce(sum(p.amount_paid) FILTER(WHERE p.academic_year*3+p.term_number < ${first}),0) prior_paid,
      coalesce(sum(p.amount_paid) FILTER(WHERE p.academic_year*3+p.term_number BETWEEN ${first} AND ${last}),0) term_paid,
      count(*) history_count
    FROM fee_payments p WHERE p.deleted_at IS NULL AND NOT p.is_reversed
    AND p.academic_year*3+p.term_number <= ${last} GROUP BY p.student_id
  ), source_accounts AS (
    SELECT s.id,concat_ws(' ',s.first_name,nullif(trim(s.middle_name),''),s.last_name) AS "learnerName",
      s.admission_number AS "admissionNumber",s.assessment_number AS "assessmentNumber",s.status,(${activeFeeLearner()}) AS "activeLearner",c.id AS "classId",c.name AS "className",c.level_category AS "levelCategory",
      g.full_name AS "guardianName",g.phone_number AS "guardianPhone",
      coalesce(ch.prior_charges,0)-coalesce(r.prior_paid,0) opening,
      coalesce(ch.stored_balance,0) stored_balance,coalesce(ch.stored_consistent,true) stored_consistent,
      coalesce(ch.term_charges,0) posted_expected,coalesce(r.term_paid,0) paid,
      coalesce(ch.bill_count,0)::int AS "billCount",
      CASE WHEN coalesce(ch.bill_count,0)>0 THEN ch.term_charges
        ${
          term
            ? sql`WHEN ${activeFeeLearner()} AND ${selectedIsCurrent}
          AND (s.admission_date IS NULL OR (s.admission_date <= make_date(GREATEST(${term.year}::int, extract(year FROM ${term.endDate}::date)::int), 12, 31) AND NOT (${term.termNumber === 3} AND s.admission_date > ${term.endDate}::date)))
          THEN CASE WHEN cf.id IS NOT NULL THEN cf.total_amount ELSE lf.total_amount END`
            : sql``
        }
        ELSE 0 END expected
    FROM students s JOIN classes c ON c.id=s.class_id JOIN guardians g ON g.id=s.primary_guardian_id
    LEFT JOIN charge_totals ch ON ch.student_id=s.id LEFT JOIN receipt_totals r ON r.student_id=s.id
    LEFT JOIN fee_structures cf ON cf.term_id=${term?.id || null}::uuid AND cf.class_id=c.id AND cf.deleted_at IS NULL
    LEFT JOIN fee_structures lf ON lf.term_id=${term?.id || null}::uuid AND lf.class_id IS NULL AND lf.level_category=c.level_category AND lf.deleted_at IS NULL
    WHERE ${financeLearnerEligibility(last,term ? sql`(${selectedIsCurrent} OR s.admission_date<=${term.endDate}::date)` : sql`true`,sql`ch.history_count>0 OR r.history_count>0`)}
      AND (${!term} OR ch.history_count > 0 OR r.history_count > 0 OR s.admission_date IS NULL OR (s.admission_date <= make_date(GREATEST(${term?.year ?? f.academicYear}::int, extract(year FROM ${(term?.endDate ?? `${f.academicYear}-12-31`)}::date)::int), 12, 31) AND NOT (${term?.termNumber === 3} AND s.admission_date > ${(term?.endDate ?? `${f.academicYear}-12-31`)}::date)))
  ), accounts AS (
    SELECT *,greatest(opening-least(greatest(opening,0),paid),0)::text AS "previousBalance",greatest(opening+coalesce(expected,0)-paid-greatest(opening-least(greatest(opening,0),paid),0),0)::text AS "currentBalance",expected::text AS "expectedAmount",paid::text AS "paidAmount",opening::text AS "openingBalance",
      greatest(opening,0)::text AS "arrearsBroughtForward",greatest(-opening,0)::text AS "advanceBroughtForward",
      greatest(opening+coalesce(expected,0)-paid,0)::text AS outstanding,
      CASE WHEN expected IS NOT NULL THEN greatest(paid-opening-expected,0)::text END AS "advanceForNextTerm",
      (opening+posted_expected-paid)::text AS "postedClosingBalance",
      stored_consistent AS "recordsConsistent",
      (opening+coalesce(expected,0)-paid)::text AS "closingBalance",
      least(greatest(opening,0),paid)::text AS "paidToArrears",
      CASE WHEN expected IS NOT NULL THEN least(expected,greatest(paid-opening,0))::text END AS "appliedToTerm",
      (expected IS NOT NULL) AS "balanceComplete",("billCount"=0 AND expected IS NOT NULL AND ${Boolean(term)} AND ${term?.id || null}::uuid=(SELECT t.id FROM academic_terms t JOIN system_settings st ON st.current_academic_year=t.year WHERE st.deleted_at IS NULL AND t.deleted_at IS NULL AND t.is_current LIMIT 1)) AS "feeFromStructure"
    FROM source_accounts
  )`;
  return { base, term, first, last };
}

/** Posted account totals net each learner's advance against their own arrears.
 * Current charges are applied by configuration/admission/startup/payment events.
 */
export async function postedAccountTotals(
  f: AccountPeriod,
  reader: Pick<typeof db, "execute"> = db,
) {
  const cutoff = f.academicYear * 3 + (f.termNumber || 3);
  const rows = await reader.execute(sql`WITH movements AS (
    SELECT b.student_id,b.net_amount amount
      FROM student_bills b
      JOIN academic_terms t ON t.id=b.term_id
      JOIN students s ON s.id=b.student_id
      WHERE b.deleted_at IS NULL AND t.deleted_at IS NULL AND s.deleted_at IS NULL
        AND t.year*3+t.term_number<=${cutoff}
    UNION ALL SELECT p.student_id,-p.amount_paid
      FROM fee_payments p
      JOIN students s ON s.id=p.student_id
      WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL AND NOT p.is_reversed
        AND p.academic_year*3+p.term_number<=${cutoff}
    ), net AS (SELECT student_id,sum(amount) balance FROM movements GROUP BY student_id)
    SELECT coalesce(sum(greatest(balance,0)),0)::text outstanding,
      coalesce(sum(greatest(-balance,0)),0)::text credits,
      count(*) FILTER(WHERE balance>0)::int learners FROM net`);
  return rows[0];
}

export async function learnerFeeAccount(studentId: string, f: AccountPeriod) {
  const { base, term, first } = await feeAccountProjection(f);
  const [account] = await db.execute(
    sql`${base} SELECT * FROM accounts WHERE id=${studentId}::uuid`,
  );
  if (!account)
    throw new FinanceValidationError(
      "No fee account is available for this learner and period.",
    );
  const sources = await db.execute(sql`WITH movements AS (
    SELECT t.year,t.term_number,b.net_amount charge,0::numeric paid FROM student_bills b JOIN academic_terms t ON t.id=b.term_id
      WHERE b.student_id=${studentId} AND b.deleted_at IS NULL AND t.year*3+t.term_number<${first}
    UNION ALL SELECT p.academic_year,p.term_number,0::numeric,p.amount_paid FROM fee_payments p
      WHERE p.student_id=${studentId} AND p.deleted_at IS NULL AND NOT p.is_reversed AND p.academic_year*3+p.term_number<${first}
    ), totals AS (SELECT year,term_number,sum(charge) charges,sum(paid) paid FROM movements GROUP BY year,term_number)
    SELECT year,term_number AS "termNumber",charges::text,paid::text,
      sum(charges-paid) OVER(ORDER BY year,term_number ROWS UNBOUNDED PRECEDING)::text AS "closingBalance"
    FROM totals ORDER BY year,term_number`);
  return { account, openingSources: sources, term };
}

import { sql } from "@school/shared";

/** The Head Teacher's selected current term covers every active enrolled learner,
 * even when admission was after its stored end date. Calendar cutoffs apply only
 * to historical views. Former learners remain visible for recorded account history.
 * All callers use the same s (student) / c (class) aliases.
 */
export const activeFeeLearner = () =>
  sql`s.status='ACTIVE' AND s.deleted_at IS NULL AND c.deleted_at IS NULL`;

export function postedFeeHistory(studentId = sql`s.id`, cutoff?: number) {
  const billPeriod = cutoff === undefined ? sql`` : sql`AND et.year * 3 + et.term_number <= ${cutoff}`;
  const paymentPeriod = cutoff === undefined ? sql`` : sql`AND ep.academic_year * 3 + ep.term_number <= ${cutoff}`;
  return sql`(
    EXISTS (
      SELECT 1 FROM student_bills eb JOIN academic_terms et ON et.id = eb.term_id
      WHERE eb.student_id = ${studentId} AND eb.deleted_at IS NULL ${billPeriod}
    ) OR EXISTS (
      SELECT 1 FROM fee_payments ep
      WHERE ep.student_id = ${studentId} AND ep.deleted_at IS NULL AND NOT ep.is_reversed ${paymentPeriod}
    )
  )`;
}

export function financeLearnerEligibility(
  cutoff: number,
  activePeriod = sql`true`,
  history = postedFeeHistory(sql`s.id`, cutoff),
) {
  return sql`((${activeFeeLearner()} AND ${activePeriod}) OR (${history}))`;
}

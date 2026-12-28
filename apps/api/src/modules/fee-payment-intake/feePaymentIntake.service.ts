import { createHash } from 'node:crypto';
import { and, desc, eq, feePaymentIntakes as intakes, feePayments, students, academicTerms, users, sql } from '@school/shared';
import type { FeeIntakeBalance, FeeIntakeLearner, FeeIntakeStatus, IntakePaymentMethod } from '@school/shared/types';
import { db } from '../../config/db.js';
import { feeAccountProjection } from '../finance/feeAccounts.js';
import { cents, currentFinanceTerm, financeAudit, money } from '../finance/financeRules.js';
import { activeFeeLearner } from '../finance/learnerEligibility.js';
import { ParentPaymentsService } from '../finance/parentPayments.service.js';
import { FeeSmsService } from '../finance/feeSms.service.js';

export class FeeIntakeError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const learnerName = sql<string>`concat_ws(' ',s.first_name,nullif(trim(s.middle_name),''),s.last_name)`;
const currentSchoolDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' });
type LearnerRow = Pick<FeeIntakeLearner, keyof FeeIntakeLearner>;

interface IntakeInput {
  requestId: string;
  studentId: string;
  termId: string;
  amount: string;
  paymentDate: string;
  paymentMethod: IntakePaymentMethod;
  reference?: string;
  proofDetails?: string;
}

export class FeePaymentIntakeService {
  static async search(query: string): Promise<FeeIntakeLearner[]> {
    const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
    return db.execute<LearnerRow>(sql`
      SELECT s.id,${learnerName} AS "learnerName", c.name AS "className",s.assessment_number AS "assessmentNumber"
      FROM students s JOIN classes c ON c.id=s.class_id
      WHERE ${activeFeeLearner()} AND (${learnerName} ILIKE ${pattern} OR s.assessment_number ILIKE ${pattern} OR s.admission_number ILIKE ${pattern})
      ORDER BY s.first_name,s.last_name,s.id LIMIT 25
    `);
  }

  static async balance(studentId: string): Promise<FeeIntakeBalance> {
    const term = await currentFinanceTerm();
    const termOrder = term.year * 3 + term.termNumber;
    const { base } = await feeAccountProjection({ academicYear: term.year, termNumber: term.termNumber });
    const [row] = await db.execute<LearnerRow & Omit<FeeIntakeBalance, 'learner' | 'term'>>(sql`
      ${base} SELECT account.id,"learnerName","className","assessmentNumber",outstanding,"previousBalance","currentBalance",
        "balanceComplete","recordsConsistent","openingBalance","expectedAmount","paidAmount","advanceForNextTerm",
        coalesce((
          SELECT json_agg(json_build_object(
            'id', d.id, 'amount', d.approved_amount::text, 'sourceYear', source.year, 'sourceTerm', source.term_number,
            'destinationYear', d.until_year, 'destinationTerm', d.until_term
          ) ORDER BY source.year, source.term_number, d.id)
          FROM fee_deferrals d
          JOIN academic_terms source ON source.id = d.term_id
          WHERE d.student_id = account.id AND d.status = 'APPROVED' AND d.approved_amount IS NOT NULL
            AND source.year * 3 + source.term_number <= ${termOrder}
            AND (d.term_id = ${term.id}::uuid OR d.until_year * 3 + d.until_term >= ${termOrder})
        ), '[]'::json) AS "carryForwards"
      FROM accounts account WHERE account.id=${studentId}::uuid AND "activeLearner"
    `);
    if (!row) throw new FeeIntakeError('Active learner not found.', 404);
    const { id, learnerName, className, assessmentNumber, ...balances } = row;
    return { learner: { id, learnerName, className, assessmentNumber }, term: { id: term.id, year: term.year, termNumber: term.termNumber }, ...balances };
  }

  static paymentHistory(studentId: string, offset: number) {
    return db.execute(sql`
      SELECT p.id, p.receipt_number AS "receiptNumber", p.amount_paid::text AS "amountPaid",
        p.payment_method AS "paymentMethod", p.payment_date AS "paymentDate",
        p.academic_year AS "academicYear", p.term_number AS "termNumber",
        coalesce((
          SELECT json_agg(json_build_object('year', totals.year, 'termNumber', totals.term_number, 'amount', totals.amount::text)
            ORDER BY totals.year, totals.term_number)
          FROM (
            SELECT t.year, t.term_number, sum(applied.amount) AS amount
            FROM (
              SELECT a.bill_id, a.amount FROM fee_payment_allocations a WHERE a.payment_id = p.id
              UNION ALL
              SELECT p.bill_id, p.amount_paid
              WHERE NOT EXISTS (SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id = p.id)
            ) applied
            JOIN student_bills b ON b.id = applied.bill_id AND b.student_id = p.student_id
            JOIN academic_terms t ON t.id = b.term_id
            GROUP BY t.year, t.term_number
          ) totals
        ), '[]'::json) AS allocations
      FROM fee_payments p
      JOIN students s ON s.id = p.student_id
      JOIN classes c ON c.id = s.class_id
      WHERE s.id = ${studentId}::uuid AND ${activeFeeLearner()} AND p.deleted_at IS NULL AND NOT p.is_reversed
      ORDER BY p.payment_date DESC, p.id DESC
      LIMIT 26 OFFSET ${offset}
    `);
  }

  static async submit(input: IntakeInput, actorId: string) {
    const amount = money(cents(input.amount));
    const reference = input.reference?.trim().toUpperCase() || null;
    const proofDetails = input.proofDetails?.trim() || null;
    if (input.paymentDate > currentSchoolDate.format(new Date())) throw new FeeIntakeError('Enter a payment date of today or earlier.');
    if (input.paymentMethod === 'MANUAL_MPESA' && !reference) throw new FeeIntakeError('Enter the M-Pesa reference.');
    if (input.paymentMethod === 'CASH' && !reference && !proofDetails) throw new FeeIntakeError('Enter a cash handover reference or proof details.');
    const fingerprint = createHash('sha256').update(JSON.stringify([
      input.studentId, input.termId, amount, input.paymentDate, input.paymentMethod, reference, proofDetails,
    ])).digest('hex');

    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`fee-intake:${input.requestId}`},0))`);
      const [previous] = await tx.select().from(intakes).where(eq(intakes.id, input.requestId));
      if (previous) {
        if (previous.submittedBy !== actorId || previous.fingerprint !== fingerprint) {
          throw new FeeIntakeError('This intake request was already used. Check your submissions.', 409);
        }
        return { id: previous.id, status: previous.status };
      }

      const term = await currentFinanceTerm(tx, true);
      if (term.id !== input.termId) throw new FeeIntakeError('The current term changed. Reload the learner’s balance and try again.', 409);
      const [learner] = await tx.execute<{ guardianId: string }>(sql`
        SELECT g.id AS "guardianId" FROM students s JOIN classes c ON c.id=s.class_id
        JOIN guardians g ON g.id=s.primary_guardian_id
        WHERE s.id=${input.studentId}::uuid AND ${activeFeeLearner()} AND g.deleted_at IS NULL FOR SHARE OF s,g
      `);
      if (!learner) throw new FeeIntakeError('Active learner or guardian not found.', 404);

      if (input.paymentMethod === 'MANUAL_MPESA') {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-ref:mpesa:${reference}`},0))`);
        const [posted] = await tx.execute(sql`SELECT id FROM fee_payments WHERE upper(trim(mpesa_ref_code))=${reference} AND deleted_at IS NULL AND NOT is_reversed LIMIT 1`);
        if (posted) throw new FeeIntakeError('This M-Pesa reference is already in payment history.', 409);
      }
      const { base } = await feeAccountProjection({ academicYear: term.year, termNumber: term.termNumber }, tx as unknown as typeof db);
      const [acct] = await tx.execute<{ balanceComplete: boolean; recordsConsistent: boolean }>(sql`
        ${base} SELECT "balanceComplete", "recordsConsistent" FROM accounts WHERE id=${input.studentId}::uuid
      `);
      if (acct && !acct.recordsConsistent) {
        throw new FeeIntakeError('This learner’s account needs reconciliation before submitting a payment.', 409);
      }
      if (acct && !acct.balanceComplete) {
        throw new FeeIntakeError('Current term fees have not been configured for this learner yet.', 409);
      }
      const [row] = await tx.insert(intakes).values({
        id: input.requestId, studentId: input.studentId, guardianId: learner.guardianId, termId: term.id, submittedBy: actorId,
        amount, paymentDate: input.paymentDate, paymentMethod: input.paymentMethod, reference, proofDetails, fingerprint,
      }).onConflictDoNothing().returning({ id: intakes.id, status: intakes.status });
      if (!row) throw new FeeIntakeError('This payment reference is already in the intake queue.', 409);
      await financeAudit(tx, actorId, 'FEE_INTAKE_SUBMITTED', 'fee_payment_intakes', row.id, null, {
        studentId: input.studentId, amount, paymentMethod: input.paymentMethod, reference,
        paymentDate: input.paymentDate, termId: term.id, proofDetails,
      });
      return row;
    });
  }

  static list(owner: string | undefined, status: FeeIntakeStatus | undefined, offset: number) {
    return db.select({
      id: intakes.id, studentId: intakes.studentId, learnerName: sql<string>`concat_ws(' ',${students.firstName},nullif(trim(${students.middleName}),''),${students.lastName})`,
      className: sql<string>`(SELECT name FROM classes WHERE id=${students.classId})`,
      termYear: academicTerms.year, termNumber: academicTerms.termNumber, amount: intakes.amount,
      paymentMethod: intakes.paymentMethod, paymentDate: intakes.paymentDate, reference: intakes.reference, proofDetails: intakes.proofDetails,
      status: intakes.status, submittedByName: sql<string>`concat_ws(' ',${users.firstName},${users.lastName})`, createdAt: intakes.createdAt,
      decidedAt: intakes.decidedAt, decisionReason: intakes.decisionReason, receiptId: intakes.receiptId, receiptNumber: feePayments.receiptNumber,
    }).from(intakes).innerJoin(students, eq(students.id, intakes.studentId)).innerJoin(users, eq(users.id, intakes.submittedBy))
      .innerJoin(academicTerms, eq(academicTerms.id, intakes.termId)).leftJoin(feePayments, eq(feePayments.id, intakes.receiptId))
      .where(and(owner ? eq(intakes.submittedBy, owner) : undefined, status ? eq(intakes.status, status) : undefined))
      .orderBy(desc(intakes.createdAt), desc(intakes.id)).limit(26).offset(offset);
  }

  static async cancel(id: string, actorId: string) {
    return db.transaction(async (tx) => {
      const [row] = await tx.select().from(intakes).where(eq(intakes.id, id)).for('update');
      if (!row) throw new FeeIntakeError('Intake submission not found.', 404);
      if (row.submittedBy !== actorId) throw new FeeIntakeError('You can only cancel your own submissions.', 403);
      if (row.status !== 'PENDING') throw new FeeIntakeError('Only pending submissions can be cancelled.', 409);
      await tx.update(intakes).set({
        status: 'DECLINED', decidedBy: actorId, decidedAt: new Date(), decisionReason: 'Cancelled by submitter',
      }).where(eq(intakes.id, id));
      await financeAudit(tx, actorId, 'FEE_INTAKE_CANCELLED', 'fee_payment_intakes', id,
        { status: row.status, studentId: row.studentId, amount: row.amount, reference: row.reference },
        { status: 'DECLINED', reason: 'Cancelled by submitter' });
      return { id, status: 'DECLINED' as const };
    });
  }

  static async decide(id: string, actorId: string, decision: 'POST' | 'DECLINE', reason?: string) {
    let newlyPostedReceiptId: string | null = null;
    const result = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(intakes).where(eq(intakes.id, id)).for('update');
      if (!row) throw new FeeIntakeError('Intake submission not found.', 404);
      const status = decision === 'POST' ? 'POSTED' : 'DECLINED';
      if (row.status === status) {
        if (row.decidedBy === actorId && (row.decisionReason ?? null) === (reason || null)) {
          return { id, status, receiptId: row.receiptId };
        }
        throw new FeeIntakeError('This submission has already been reviewed.', 409);
      }
      if (row.status !== 'PENDING') throw new FeeIntakeError('This submission has already been reviewed.', 409);
      let receiptId: string | null = null;
      if (decision === 'POST') {
        const [active] = await tx.execute<{ id: string; guardianId: string }>(sql`SELECT s.id, g.id AS "guardianId"
          FROM students s JOIN classes c ON c.id=s.class_id JOIN guardians g ON g.id=s.primary_guardian_id
          WHERE s.id=${row.studentId}::uuid AND ${activeFeeLearner()} AND g.deleted_at IS NULL`);
        if (!active) throw new FeeIntakeError('This learner is no longer active. Review the payment separately.', 409);
        const nowIso = new Date().toISOString();
        const paymentTimestamp = row.paymentDate === currentSchoolDate.format(new Date())
          ? nowIso
          : `${row.paymentDate}T12:00:00+03:00`;
        const noteParts = [`Verified office payment intake ${row.id}`];
        if (row.paymentMethod === 'CASH' && row.reference) noteParts.push(`Handover ref: ${row.reference}`);
        if (row.proofDetails) noteParts.push(`Proof: ${row.proofDetails}`);
        const payment = await ParentPaymentsService.record({
          requestKey: row.id, parentId: active.guardianId, currentTermId: row.termId, paymentMethod: row.paymentMethod,
          mpesaRefCode: row.paymentMethod === 'MANUAL_MPESA' ? row.reference : undefined,
          paymentDate: paymentTimestamp, notes: noteParts.join(' · '),
          entries: [{ studentId: row.studentId, amountPaid: row.amount }],
        }, actorId, tx);
        receiptId = String(payment.receipts[0].id);
      }
      await tx.update(intakes).set({
        status, decidedBy: actorId, decidedAt: new Date(), decisionReason: reason || null, receiptId,
      }).where(eq(intakes.id, id));
      await financeAudit(tx, actorId, `FEE_INTAKE_${status}`, 'fee_payment_intakes', id,
        { status: row.status }, { status, receiptId, reason: reason || null, reference: row.reference });
      if (decision === 'POST' && receiptId) newlyPostedReceiptId = receiptId;
      return { id, status, receiptId };
    });
    if (newlyPostedReceiptId) {
      void FeeSmsService.sendPaymentReceiptByIdAsync(newlyPostedReceiptId, actorId).catch(() => {});
    }
    return result;
  }
}

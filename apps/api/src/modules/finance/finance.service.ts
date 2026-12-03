import { CurrentFeesService } from './currentFees.service.js';
import {learnerFeeAccount,postedAccountTotals} from './feeAccounts.js';
import { createHash } from 'node:crypto';
import { db } from '../../config/db.js';
import {
  feePayments,
  paymentRequestKeys,
  studentBills,
  paymentReversals,
  students,
  classes,
  users,
  academicTerms,
  feeStructures,
  systemSettings,
  eq,
  and,
  desc,
  sql,
  isNull,
  inArray,
  or,
  ilike,
} from '@school/shared';
import {
  FinanceValidationError,
  cents,
  money,
  termForFinance,
  financeAudit,
  currentFinanceTerm,receivedForBill,
  type FinanceTransaction,
} from './financeRules.js';
export interface RecordPaymentInput {
  studentId: string;
  amountPaid: number | string;
  paymentMethod:
    | 'CASH'
    | 'MANUAL_MPESA'
    | 'MPESA_STK_PUSH'
    | 'BANK_DEPOSIT'
    | 'CHEQUE'
    | 'OTHER';
  requestKey: string;
  mpesaRefCode?: string;
  bankRefNumber?: string;
  paidBy: string;
  academicYear: number;
  termNumber: number;
  notes?: string;
  paymentDate?: string | Date;
  billId?: string;
}
export interface PaymentFilters {
  studentId?: string;
  academicYear?: number;
  termNumber?: number;
  limit?: number;
  offset?: number;
  search?: string;
  from?: string;
  to?: string;
}
export class FinanceService {
  private static async assertBillConsistent(
    tx: FinanceTransaction,
    billId: string,
  ) {
    const [row] = await tx.execute(
      sql`SELECT (b.paid_amount=${receivedForBill(sql`b.id`)} AND b.balance=b.net_amount-b.paid_amount AND b.net_amount=b.billed_amount-b.waiver_amount) AS consistent FROM student_bills b WHERE b.id=${billId}`,
    );
    if (!row?.consistent)
      throw new FinanceValidationError(
        'Bill totals do not match the payment ledger. Ask the Head Teacher to reconcile this bill before changing it.',
      );
  }

  private static async billingPlan(
    year: number,
    number: number,
    reader: Pick<typeof db, 'select'> = db,
  ) {
    const term = await termForFinance(year, number, reader);
    const [settings] = await reader
      .select({ year: systemSettings.currentAcademicYear })
      .from(systemSettings)
      .where(isNull(systemSettings.deletedAt))
      .limit(1);
    if (!settings || settings.year !== year)
      throw new FinanceValidationError(
        'New bills can be generated only for the configured current academic year. Historical charges require a reviewed import.',
      );
    const [roster, structures, bills] = await Promise.all([
      reader
        .select({
          student: { id: students.id },
          class: {
            id: classes.id,
            name: classes.name,
            levelCategory: classes.levelCategory,
          },
        })
        .from(students)
        .innerJoin(classes, eq(students.classId, classes.id))
        .where(
          and(
            eq(students.status, 'ACTIVE'),
            isNull(students.deletedAt),
            isNull(classes.deletedAt),
          ),
        ),
      reader
        .select()
        .from(feeStructures)
        .where(
          and(
            eq(feeStructures.termId, term.id),
            isNull(feeStructures.deletedAt),
          ),
        ),
      reader
        .select({ studentId: studentBills.studentId })
        .from(studentBills)
        .where(
          and(eq(studentBills.termId, term.id), isNull(studentBills.deletedAt)),
        ),
    ]);
    const billed = new Set(bills.map((b) => b.studentId));
    const byClass = new Map(
      structures.filter((f) => f.classId).map((f) => [f.classId, f]),
    );
    const byLevel = new Map(
      structures.filter((f) => !f.classId).map((f) => [f.levelCategory, f]),
    );
    const missing = new Set<string>();
    const proposed = roster
      .filter((row) => !billed.has(row.student.id))
      .flatMap((row) => {
        const fee =
          byClass.get(row.class.id) || byLevel.get(row.class.levelCategory);
        if (!fee) {
          missing.add(row.class.name);
          return [];
        }
        const amount = money(cents(fee.totalAmount, true));
        return [
          {
            studentId: row.student.id,
            termId: term.id,
            title: `Term ${number} ${year} Tuition & School Fees`,
            billedAmount: amount,
            netAmount: amount,
            waiverAmount: '0.00',
            paidAmount: '0.00',
            balance: amount,
          },
        ];
      });
    return {
      term,
      eligible: roster.length,
      alreadyBilled: roster.filter((row) => billed.has(row.student.id)).length,
      missing: [...missing].sort(),
      proposed,
    };
  }
  static async previewBilling(year: number, number: number) {
    const plan = await this.billingPlan(year, number);
    return {
      academicYear: year,
      termNumber: number,
      eligible: plan.eligible,
      alreadyBilled: plan.alreadyBilled,
      newBills: plan.proposed.length,
      totalNewAmount: money(
        plan.proposed.reduce((sum, row) => sum + cents(row.netAmount, true), 0),
      ),
      missingFeeClasses: plan.missing,
      canGenerate: !plan.missing.length,
    };
  }
  static async generateBills(year: number, number: number, actorId: string) {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended('fee-configuration',0))`,
      );
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`billing:${year}:${number}`},0))`,
      );
      const current=await currentFinanceTerm(tx,true);
      if(current.year!==year||current.termNumber!==number)throw new FinanceValidationError('Fees apply only to the configured current academic year and current term.');
      const plan = await this.billingPlan(year, number, tx);
      if (plan.missing.length)
        throw new FinanceValidationError(
          `Configure fees for: ${plan.missing.join(', ')}.`,
        );
      const result=await CurrentFeesService.apply(tx,actorId);

      return {
        created: result.created,
        alreadyBilled: plan.alreadyBilled,
      };
    });
  }
  /** Compatibility entry point: the parent and current period are resolved server-side. */
  static async recordPayment(input:RecordPaymentInput,actorId:string){
    if(!['CASH','MANUAL_MPESA'].includes(input.paymentMethod))throw new FinanceValidationError('Choose Cash or M-Pesa. STK payments require verified provider confirmation.');
    cents(input.amountPaid);
    if(!/^[0-9a-f-]{36}$/i.test(input.requestKey||''))throw new FinanceValidationError('A unique payment request key is required.');
    if(!input.paymentDate)throw new FinanceValidationError("Payment date is required.");
    if(Number.isNaN(new Date(input.paymentDate).getTime()))throw new FinanceValidationError('Invalid payment date.');
    const term=await currentFinanceTerm();
    if(input.academicYear!==term.year||input.termNumber!==term.termNumber)throw new FinanceValidationError('New fee payments use the Head Teacher’s current academic term.');
    const [learner]=await db.select().from(students).where(eq(students.id,input.studentId));
    if(!learner)throw new FinanceValidationError('Learner not found.');
    if(input.billId){const [bill]=await db.select().from(studentBills).where(and(eq(studentBills.id,input.billId),eq(studentBills.studentId,input.studentId),isNull(studentBills.deletedAt)));if(!bill)throw new FinanceValidationError('The selected bill does not belong to this learner.');}
    const {ParentPaymentsService}=await import('./parentPayments.service.js');
    const result=await ParentPaymentsService.record({requestKey:input.requestKey,parentId:learner.primaryGuardianId,currentTermId:term.id,paymentMethod:input.paymentMethod,mpesaRefCode:input.mpesaRefCode,paymentDate:input.paymentDate,notes:input.notes,entries:[{studentId:input.studentId,amountPaid:input.amountPaid}]},actorId);
    return {...result.receipts[0],id:String(result.receipts[0].id),receiptNumber:String(result.receipts[0].receiptNumber),alreadyRecorded:result.alreadyRecorded};
  }
  private static async receipt(
    payment: typeof feePayments.$inferSelect,
    reader: Pick<typeof db, 'select'|'execute'>,
    alreadyRecorded = false,
  ) {
    const [info] = await reader
      .select({ student: students, class: classes, bill: studentBills, receiver: users })
      .from(students)
      .innerJoin(classes, eq(students.classId, classes.id))
      .innerJoin(users, eq(users.id,payment.recordedById))
      .leftJoin(studentBills, eq(studentBills.id, payment.billId!))
      .where(eq(students.id, payment.studentId));
    const allocations=await reader.execute(sql`SELECT a.bill_id AS "billId",a.amount::text,t.year,t.term_number AS "termNumber" FROM fee_payment_allocations a JOIN student_bills b ON b.id=a.bill_id JOIN academic_terms t ON t.id=b.term_id WHERE a.payment_id=${payment.id} ORDER BY t.year,t.term_number`);
    return {
      ...payment,
      allocations,
      alreadyRecorded,
      studentName: info
        ? [info.student.firstName,info.student.middleName,info.student.lastName].filter(Boolean).join(' ')
        : 'Learner',
      assessmentNumber: info?.student.assessmentNumber,
      className: info?.class.name,
      levelCategory: info?.class.levelCategory,
      billTitle: info?.bill?.title,
      recordedByName: info ? `${info.receiver.firstName} ${info.receiver.lastName}` : undefined,
    };
  }
  private static paymentConditions(filters: PaymentFilters) {
    if (
      filters.academicYear !== undefined &&
      (!Number.isInteger(filters.academicYear) ||
        filters.academicYear < 2000 ||
        filters.academicYear > 2200)
    )
      throw new FinanceValidationError('Invalid academic year.');
    if (
      filters.termNumber !== undefined &&
      ![1, 2, 3].includes(filters.termNumber)
    )
      throw new FinanceValidationError('Invalid academic term.');
    const search = filters.search?.trim();
    if (search && search.length > 100)
      throw new FinanceValidationError(
        'Search must be at most 100 characters.',
      );
    const pattern = search
      ? `%${search.replace(/[\\%_]/g, '\\$&')}%`
      : undefined;
    return and(
      isNull(feePayments.deletedAt),
      filters.from ? sql`(${feePayments.paymentDate} AT TIME ZONE 'Africa/Nairobi')::date >= ${filters.from}::date` : undefined,
      filters.to ? sql`(${feePayments.paymentDate} AT TIME ZONE 'Africa/Nairobi')::date <= ${filters.to}::date` : undefined,
      filters.studentId
        ? eq(feePayments.studentId, filters.studentId)
        : undefined,
      filters.academicYear
        ? eq(feePayments.academicYear, filters.academicYear)
        : undefined,
      filters.termNumber
        ? eq(feePayments.termNumber, filters.termNumber)
        : undefined,
      pattern
        ? or(
            ilike(feePayments.receiptNumber, pattern),
            ilike(feePayments.paidBy, pattern),
            sql`concat_ws(' ',${students.firstName},nullif(trim(${students.middleName}),''),${students.lastName}) ILIKE ${pattern}`,
            ilike(students.assessmentNumber, pattern),
            ilike(feePayments.mpesaRefCode, pattern),
            ilike(feePayments.bankRefNumber, pattern),
          )
        : undefined,
    );
  }
  static async getPayments(filters: PaymentFilters = {}) {
    const limit = filters.limit ?? 50,
      offset = filters.offset ?? 0;
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 1000000
    )
      throw new FinanceValidationError('Invalid payment page.');
    return db
      .select({
        id: feePayments.id,
        receiptNumber: feePayments.receiptNumber,
        amountPaid: feePayments.amountPaid,
        paymentMethod: feePayments.paymentMethod,
        mpesaRefCode: feePayments.mpesaRefCode,
        bankRefNumber: feePayments.bankRefNumber,
        paidBy: feePayments.paidBy,
        academicYear: feePayments.academicYear,
        termNumber: feePayments.termNumber,
        notes: feePayments.notes,
        isReversed: feePayments.isReversed,
        paymentDate: feePayments.paymentDate,
        createdAt: feePayments.createdAt,
        studentId: students.id,
        studentFirstName: students.firstName,
        studentLastName: students.lastName,
        assessmentNumber: students.assessmentNumber,
        className: classes.name,
        recordedByFirstName: users.firstName,
        recordedByLastName: users.lastName,
      })
      .from(feePayments)
      .innerJoin(students, eq(feePayments.studentId, students.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .innerJoin(users, eq(feePayments.recordedById, users.id))
      .where(this.paymentConditions(filters))
      .orderBy(desc(feePayments.paymentDate), desc(feePayments.id))
      .limit(limit)
      .offset(offset);
  }
  static async paymentPage(filters: PaymentFilters) {
    const [items, [{ total }]] = await Promise.all([
      this.getPayments(filters),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(feePayments)
        .innerJoin(students, eq(feePayments.studentId, students.id))
        .where(this.paymentConditions(filters)),
    ]);
    return {
      items,
      total,
      limit: filters.limit ?? 50,
      offset: filters.offset ?? 0,
    };
  }
  static async getFinancialSummary(year: number, termNumber?: number) {
    this.paymentConditions({ academicYear: year, termNumber });
    const paymentTotals = await db
      .select({
        method: feePayments.paymentMethod,
        total: sql<string>`coalesce(sum(${feePayments.amountPaid}),0)`,
        count: sql<number>`count(*)::int`,
      })
      .from(feePayments)
      .where(
        and(
          eq(feePayments.academicYear, year),
          termNumber ? eq(feePayments.termNumber, termNumber) : undefined,
          eq(feePayments.isReversed, false),
          isNull(feePayments.deletedAt),
        ),
      )
      .groupBy(feePayments.paymentMethod);
    const [totals] = await db
      .select({
        billed: sql<string>`coalesce(sum(${studentBills.billedAmount}),0)`,
        paid: sql<string>`coalesce(sum(${studentBills.paidAmount}),0)`,
        outstanding: sql<string>`coalesce(sum(greatest(${studentBills.balance},0)),0)`,
        credits: sql<string>`coalesce(sum(greatest(-${studentBills.balance},0)),0)`,
        waivers: sql<string>`coalesce(sum(${studentBills.waiverAmount}),0)`,
      })
      .from(studentBills)
      .innerJoin(academicTerms, eq(studentBills.termId, academicTerms.id))
      .where(
        and(
          isNull(studentBills.deletedAt),
          eq(academicTerms.year, year),
          termNumber ? eq(academicTerms.termNumber, termNumber) : undefined,
        ),
      );
    const [{ pendingCount }] = await db
      .select({ pendingCount: sql<number>`count(*)::int` })
      .from(paymentReversals)
      .innerJoin(
        feePayments,
        eq(paymentReversals.originalPaymentId, feePayments.id),
      )
      .where(
        and(
          isNull(paymentReversals.approvedById),
          isNull(paymentReversals.rejectedById),
          eq(feePayments.academicYear, year),
          termNumber ? eq(feePayments.termNumber, termNumber) : undefined,
        ),
      );
    const accountTotals = await postedAccountTotals({academicYear:year,termNumber});
    const methodBreakdown = Object.fromEntries(
      paymentTotals.map((row) => [
        row.method,
        { count: row.count, total: Number(row.total) },
      ]),
    );
    return {
      academicYear: year,
      termNumber: termNumber || 'All Terms',
      totalCollected:
        paymentTotals.reduce(
          (sum, row) => sum + Math.round(Number(row.total) * 100),
          0,
        ) / 100,
      totalTransactions: paymentTotals.reduce((sum, row) => sum + row.count, 0),
      totalBilled: Number(totals.billed),
      totalPaidFromBills: Number(totals.paid),
      totalOutstanding: Number(accountTotals.outstanding),
      totalCredits: Number(accountTotals.credits),
      totalWaivers: Number(totals.waivers),
      methodBreakdown,
      pendingReversalsCount: pendingCount,
      recentPayments: await this.getPayments({
        academicYear: year,
        termNumber,
        limit: 10,
      }),
    };
  }
  static async requestReversal(
    paymentId: string,
    reason: string,
    actorId: string,
  ) {
    if (!reason?.trim() || reason.trim().length > 2000)
      throw new FinanceValidationError(
        'Provide a reversal reason (up to 2000 characters).',
      );
    return db.transaction(async (tx) => {
      const [payment] = await tx
        .select()
        .from(feePayments)
        .where(
          and(eq(feePayments.id, paymentId), isNull(feePayments.deletedAt)),
        )
        .for('update');
      if (!payment)
        throw new FinanceValidationError('Original payment record not found.');
      if (payment.isReversed)
        throw new FinanceValidationError('Payment is already reversed.');
      const [pending] = await tx
        .select()
        .from(paymentReversals)
        .where(
          and(
            eq(paymentReversals.originalPaymentId, paymentId),
            isNull(paymentReversals.approvedById),
            isNull(paymentReversals.rejectedById),
          ),
        );
      if (pending)
        throw new FinanceValidationError(
          'A pending reversal request already exists for this payment.',
        );
      const [saved] = await tx
        .insert(paymentReversals)
        .values({
          originalPaymentId: paymentId,
          reason: reason.trim(),
          reversedById: actorId,
        })
        .returning();
      await financeAudit(
        tx,
        actorId,
        'REVERSAL_REQUESTED',
        'payment_reversals',
        saved.id,
        null,
        saved,
      );
      return saved;
    });
  }
  static async getPendingReversals(
    year?: number,
    termNumber?: number,
    limit = 100,
    offset = 0,
  ) {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 1000000
    )
      throw new FinanceValidationError('Invalid reversal page.');
    this.paymentConditions({ academicYear: year, termNumber });
    return db
      .select({
        reversalId: paymentReversals.id,
        reason: paymentReversals.reason,
        requestedAt: paymentReversals.createdAt,
        paymentId: feePayments.id,
        receiptNumber: feePayments.receiptNumber,
        amountPaid: feePayments.amountPaid,
        paymentMethod: feePayments.paymentMethod,
        paidBy: feePayments.paidBy,
        paymentDate: feePayments.paymentDate,
        studentId: students.id,
        studentFirstName: students.firstName,
        studentLastName: students.lastName,
        assessmentNumber: students.assessmentNumber,
        className: classes.name,
        requestedById: paymentReversals.reversedById,
        requestedByFirstName: users.firstName,
        requestedByLastName: users.lastName,
      })
      .from(paymentReversals)
      .innerJoin(
        feePayments,
        eq(paymentReversals.originalPaymentId, feePayments.id),
      )
      .innerJoin(students, eq(feePayments.studentId, students.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .innerJoin(users, eq(paymentReversals.reversedById, users.id))
      .where(
        and(
          isNull(paymentReversals.approvedById),
          isNull(paymentReversals.rejectedById),
          year ? eq(feePayments.academicYear, year) : undefined,
          termNumber ? eq(feePayments.termNumber, termNumber) : undefined,
        ),
      )
      .orderBy(desc(paymentReversals.createdAt), desc(paymentReversals.id))
      .limit(limit)
      .offset(offset);
  }
  static async reversalHistory(
    year: number,
    termNumber: number | undefined,
    offset = 0,
  ) {
    this.paymentConditions({ academicYear: year, termNumber });
    if (!Number.isInteger(offset) || offset < 0 || offset > 1000000)
      throw new FinanceValidationError('Invalid history page.');
    const rows = await db.execute(
      sql`SELECT r.id, r.reason, r.created_at AS "requestedAt", r.decision_reason AS "decisionReason", r.decided_at AS "decidedAt", p.receipt_number AS "receiptNumber", p.amount_paid AS amount, concat(requester.first_name,' ',requester.last_name) AS "requestedBy", concat(decider.first_name,' ',decider.last_name) AS "decidedBy", CASE WHEN r.approved_by_id IS NOT NULL THEN 'APPROVED' ELSE 'REJECTED' END AS status, count(*) OVER()::int AS total FROM payment_reversals r JOIN fee_payments p ON p.id=r.original_payment_id JOIN users requester ON requester.id=r.reversed_by_id LEFT JOIN users decider ON decider.id=coalesce(r.approved_by_id,r.rejected_by_id) WHERE p.academic_year=${year} AND (${termNumber || null}::int IS NULL OR p.term_number=${termNumber || null}) AND (r.approved_by_id IS NOT NULL OR r.rejected_by_id IS NOT NULL) ORDER BY r.created_at DESC,r.id DESC LIMIT 25 OFFSET ${offset}`,
    );
    return {
      items: rows,
      total: Number(rows[0]?.total || 0),
      limit: 25,
      offset,
    };
  }
  static async reconciliation(year: number, termNumber?: number) {
    this.paymentConditions({ academicYear: year, termNumber });
    const mismatches = await db.execute(
      sql`WITH received AS (SELECT bill_id,sum(amount) amount FROM(SELECT a.bill_id,a.amount FROM fee_payment_allocations a JOIN fee_payments p ON p.id=a.payment_id WHERE NOT p.is_reversed AND p.deleted_at IS NULL UNION ALL SELECT p.bill_id,p.amount_paid FROM fee_payments p WHERE NOT p.is_reversed AND p.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id)) x GROUP BY bill_id) SELECT b.id AS "billId", b.student_id AS "studentId", b.paid_amount AS "storedPaid", coalesce(p.amount,0) AS "recordedPayments", b.balance, b.net_amount AS "netAmount", count(*) OVER()::int AS total FROM student_bills b JOIN academic_terms t ON t.id=b.term_id LEFT JOIN received p ON p.bill_id=b.id WHERE b.deleted_at IS NULL AND t.year=${year} AND (${termNumber || null}::int IS NULL OR t.term_number=${termNumber || null}) AND (b.paid_amount<>coalesce(p.amount,0) OR b.balance<>b.net_amount-b.paid_amount OR b.net_amount<>b.billed_amount-b.waiver_amount) ORDER BY b.id LIMIT 50`,
    );
    const [unlinked] = await db.execute(
      sql`SELECT count(*)::int AS count FROM fee_payments p LEFT JOIN student_bills b ON b.id=p.bill_id LEFT JOIN academic_terms t ON t.id=b.term_id WHERE p.deleted_at IS NULL AND NOT p.is_reversed AND p.academic_year=${year} AND (${termNumber||null}::int IS NULL OR p.term_number=${termNumber||null}) AND (
       (p.parent_payment_id IS NULL AND NOT EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id) AND (b.id IS NULL OR b.deleted_at IS NOT NULL OR b.student_id<>p.student_id OR t.year<>p.academic_year OR t.term_number<>p.term_number)) OR
       (p.parent_payment_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id)) OR
       (EXISTS(SELECT 1 FROM fee_payment_allocations a WHERE a.payment_id=p.id) AND ((SELECT sum(a.amount) FROM fee_payment_allocations a WHERE a.payment_id=p.id)<>p.amount_paid OR EXISTS(SELECT 1 FROM fee_payment_allocations a JOIN student_bills ab ON ab.id=a.bill_id WHERE a.payment_id=p.id AND (ab.deleted_at IS NOT NULL OR ab.student_id<>p.student_id OR a.amount<=0))))
      )`,
    );
    return {
      mismatchCount: Number(mismatches[0]?.total || 0),
      unlinkedPayments: Number(unlinked.count),
      items: mismatches,
      limit: 50,
    };
  }
  static async approveReversal(id: string, actorId: string, roleName?: string) {
    return this.decideReversal(id, actorId, roleName, true, 'Approved');
  }
  static async rejectReversal(
    id: string,
    actorId: string,
    reason: string,
    roleName?: string,
  ) {
    return this.decideReversal(id, actorId, roleName, false, reason);
  }
  private static async decideReversal(
    id: string,
    actorId: string,
    roleName: string | undefined,
    approve: boolean,
    reason: string,
  ) {
    if (roleName !== 'HEAD_TEACHER')
      throw Object.assign(
        new Error('Only the Head Teacher can decide payment reversals.'),
        { status: 403 },
      );
    if (!reason?.trim() || reason.length > 2000)
      throw new FinanceValidationError(
        'Provide a decision reason (up to 2000 characters).',
      );
    return db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const [reversal] = await tx
        .select()
        .from(paymentReversals)
        .where(eq(paymentReversals.id, id))
        .for('update');
      if (!reversal)
        throw new FinanceValidationError('Reversal request not found.');
      if (reversal.approvedById || reversal.rejectedById)
        throw new FinanceValidationError(
          'Reversal request has already been processed.',
        );
      if (reversal.reversedById === actorId)
        throw new FinanceValidationError(
          'You cannot decide your own reversal request. Another Head Teacher must review it.',
        );
      const [payment] = await tx
        .select()
        .from(feePayments)
        .where(eq(feePayments.id, reversal.originalPaymentId))
        .for('update');
      if (!payment || payment.isReversed || payment.deletedAt)
        throw new FinanceValidationError(
          'Original payment is unavailable or already reversed.',
        );
      if (approve) {
        const splits=await tx.execute(sql`SELECT bill_id AS "billId",amount::text FROM fee_payment_allocations WHERE payment_id=${payment.id}`);
        const allocation=splits.length?splits:payment.billId?[{billId:payment.billId,amount:payment.amountPaid}]:[];
        if(!allocation.length)throw new FinanceValidationError('This legacy payment has no bill. Reconcile it before approving a reversal.');
        const bills=await tx.select().from(studentBills).where(inArray(studentBills.id,allocation.map(a=>String(a.billId)))).orderBy(studentBills.id).for('update');
        if(bills.length!==allocation.length||bills.some(b=>b.deletedAt||b.studentId!==payment.studentId))throw new FinanceValidationError('A linked bill is unavailable. Reconcile before reversal.');
        const inconsistent=await tx.execute(sql`SELECT b.id FROM student_bills b WHERE b.id IN (${sql.join(bills.map(b=>sql`${b.id}::uuid`),sql`,`)}) AND (b.paid_amount<>${receivedForBill(sql`b.id`)} OR b.balance<>b.net_amount-b.paid_amount OR b.net_amount<>b.billed_amount-b.waiver_amount) LIMIT 1`);
        if(inconsistent.length)throw new FinanceValidationError('Bill totals do not match the payment ledger. Reconcile this bill before reversal.');
        const splitsByBill=new Map(allocation.map(a=>[String(a.billId),cents(a.amount)]));
        const updates=bills.map(bill=>{const paid=cents(bill.paidAmount,true)-splitsByBill.get(bill.id)!;if(paid<0)throw new FinanceValidationError('Bill and payment totals disagree. Reconcile before reversal.');return{id:bill.id,paid:money(paid),balance:money(cents(bill.netAmount,true)-paid)};});
        await tx.execute(sql`UPDATE student_bills b SET paid_amount=v.paid,balance=v.balance,updated_at=now() FROM(VALUES ${sql.join(updates.map(b=>sql`(${b.id}::uuid,${b.paid}::numeric,${b.balance}::numeric)`),sql`,`)}) v(id,paid,balance) WHERE b.id=v.id`);
        await tx
          .update(feePayments)
          .set({ isReversed: true, updatedAt: new Date() })
          .where(eq(feePayments.id, payment.id));
      }
      const [saved] = await tx
        .update(paymentReversals)
        .set({
          approvedById: approve ? actorId : null,
          rejectedById: approve ? null : actorId,
          decisionReason: reason.trim(),
          decidedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(paymentReversals.id, id))
        .returning();
      await financeAudit(
        tx,
        actorId,
        approve ? 'REVERSAL_APPROVED' : 'REVERSAL_REJECTED',
        'payment_reversals',
        id,
        reversal,
        saved,
      );
      return saved;
    });
  }
  /**
   * Get student fee statement
   */
  static async getReceipt(paymentId: string) {
    const [payment] = await db.select().from(feePayments).where(and(eq(feePayments.id,paymentId),isNull(feePayments.deletedAt)));
    if (!payment) throw new FinanceValidationError('Receipt not found.');
    return this.receipt(payment,db);
  }
  static async getStudentStatement(
    studentId: string,
    filters: Pick<PaymentFilters, 'academicYear' | 'termNumber'> = {},
  ) {
    const [student] = await db
      .select({
        student: students,
        class: classes,
      })
      .from(students)
      .innerJoin(classes, eq(students.classId, classes.id))
      .where(eq(students.id, studentId));

    if (!student) {
      throw new FinanceValidationError('Student not found');
    }

    this.paymentConditions(filters);
    const selectedTerms = await db
      .select({ id: academicTerms.id })
      .from(academicTerms)
      .where(
        and(
          isNull(academicTerms.deletedAt),
          filters.academicYear
            ? eq(academicTerms.year, filters.academicYear)
            : undefined,
          filters.termNumber
            ? eq(academicTerms.termNumber, filters.termNumber)
            : undefined,
        ),
      );
    const bills = await db
      .select()
      .from(studentBills)
      .where(
        and(
          eq(studentBills.studentId, studentId),
          isNull(studentBills.deletedAt),
          inArray(
            studentBills.termId,
            selectedTerms.map((row) => row.id),
          ),
        ),
      )
      .orderBy(desc(studentBills.createdAt));

    const payments = await db
      .select()
      .from(feePayments)
      .where(
        and(
          eq(feePayments.studentId, studentId),
          isNull(feePayments.deletedAt),
          filters.academicYear
            ? eq(feePayments.academicYear, filters.academicYear)
            : undefined,
          filters.termNumber
            ? eq(feePayments.termNumber, filters.termNumber)
            : undefined,
        ),
      )
      .orderBy(desc(feePayments.paymentDate));

    const effectiveYear=filters.academicYear || new Date().getFullYear();
    const {account,openingSources,term} = await learnerFeeAccount(studentId,{academicYear:effectiveYear,termNumber:filters.termNumber});
    const minor=(value:unknown)=>{
      const text=String(value ?? '0');const negative=text.startsWith('-');
      const [whole,fraction='']=text.replace(/^-/,'').split('.');
      const result=Number(whole)*100+Number(fraction.padEnd(2,'0'));
      if(!Number.isSafeInteger(result))throw new FinanceValidationError('Account total exceeds the supported range.');
      return negative?-result:result;
    };
    const opening=minor(account.openingBalance);
    const allocationRows=payments.length?await db.execute(sql`SELECT a.payment_id AS "paymentId",a.amount::text,t.year,t.term_number AS "termNumber" FROM fee_payment_allocations a JOIN student_bills b ON b.id=a.bill_id JOIN academic_terms t ON t.id=b.term_id WHERE a.payment_id IN (${sql.join(payments.map(p=>sql`${p.id}::uuid`),sql`,`)}) ORDER BY t.year,t.term_number`):[];
    const allocationMap=new Map<string,any[]>();for(const row of allocationRows){const list=allocationMap.get(String(row.paymentId))||[];list.push(row);allocationMap.set(String(row.paymentId),list);}
    const reversalEvents = payments.length ? await db.select().from(paymentReversals).where(and(
      inArray(paymentReversals.originalPaymentId,payments.map(p=>p.id)),
      sql`${paymentReversals.approvedById} IS NOT NULL`,
    )) : [];
    const paymentById = new Map(payments.map(p=>[p.id,p]));
    const statementTerm = filters.termNumber;
    const sourceInPeriod = statementTerm
      ? sql`t.year=${effectiveYear} AND t.term_number=${statementTerm}`
      : sql`t.year=${effectiveYear}`;
    const destinationInPeriod = statementTerm
      ? sql`d.until_year=${effectiveYear} AND d.until_term=${statementTerm}`
      : sql`d.until_year=${effectiveYear}`;
    const deferrals = await db.execute<{
      id: string;
      status: string;
      reason: string | null;
      approvedAmount: string | null;
      untilYear: number | null;
      untilTerm: number | null;
      year: number;
      termNumber: number;
      date: string;
      inStatementPeriod: boolean | null;
    }>(sql`
      SELECT d.id, d.status, coalesce(nullif(d.decision_reason,''),d.reason) AS reason,
        d.approved_amount::text AS "approvedAmount", d.until_year AS "untilYear", d.until_term AS "untilTerm",
        t.year, t.term_number AS "termNumber", coalesce(d.decided_at,d.created_at) AS date,
        ((${sourceInPeriod}) OR (${destinationInPeriod})) AS "inStatementPeriod"
      FROM fee_deferrals d
      JOIN academic_terms t ON t.id=d.term_id
      WHERE d.student_id=${studentId}::uuid
        AND (
          t.year*3+t.term_number<=${effectiveYear * 3 + (statementTerm || 3)}
          OR (d.status='APPROVED' AND ${destinationInPeriod})
        )
      ORDER BY date, d.id
    `);
    // A carry-forward approval records permission to defer existing debt.
    // It never adds another charge or reduces the amount owed.
    const carryEvents = deferrals
      .filter((decision) => decision.inStatementPeriod && decision.status === 'APPROVED' && decision.approvedAmount != null)
      .map((decision) => ({
        id: `carry-forward:${decision.id}`,
        date: new Date(decision.date),
        description: decision.untilTerm && decision.untilYear
          ? `Carried forward to Term ${decision.untilTerm} / ${decision.untilYear}`
          : 'Carry-forward approved',
        carryForward: {
          amount: decision.approvedAmount!,
          sourceYear: decision.year,
          sourceTerm: decision.termNumber,
        },
        debit: 0,
        credit: 0,
        order: 3,
      }));
    const events = [
      ...(opening ? [{id:'opening',date:new Date(`${term?.startDate || `${effectiveYear}-01-01`}T00:00:00+03:00`),description:opening>0?'Arrears brought forward':'Advance brought forward',debit:Math.max(opening,0),credit:Math.max(-opening,0),order:-2}] : []),
      ...(account.feeFromStructure ? [{id:'automatic-term-fee',date:new Date(`${term!.startDate}T00:00:00+03:00`),description:`Term ${term!.termNumber} ${term!.year} fees`,debit:minor(account.expectedAmount),credit:0,order:-1}] : []),
      ...bills.map(b=>({id:`bill:${b.id}`,date:b.createdAt,description:b.title,debit:cents(b.netAmount,true),credit:0,order:0})),
      ...payments.map(p=>({id:`payment:${p.id}`,date:p.paymentDate,description:`${p.receiptNumber} · ${p.paymentMethod}`,debit:0,credit:cents(p.amountPaid),order:1})),
      ...reversalEvents.map(r=>({id:`reversal:${r.id}`,date:r.decidedAt || r.updatedAt,description:`Reversal · ${paymentById.get(r.originalPaymentId)!.receiptNumber} · ${r.reason}`,debit:cents(paymentById.get(r.originalPaymentId)!.amountPaid),credit:0,order:2})),
      ...carryEvents,
    ].sort((a,b)=>a.order===-2?-1:b.order===-2?1:a.date.getTime()-b.date.getTime() || a.order-b.order || a.id.localeCompare(b.id));
    let running = 0;
    const ledger = events.map(event=>{running+=event.debit-event.credit;return {...event,allocations:allocationMap.get(event.id.replace(/^payment:/,''))||[],debit:event.debit/100,credit:event.credit/100,balance:running/100};});
    return {
      ledger,
      deferrals,
      account,
      openingSources,
      period:{academicYear:effectiveYear,termNumber:filters.termNumber || null},
      student: {
        id: student.student.id,
        fullName:
          `${student.student.firstName} ${student.student.middleName || ''} ${student.student.lastName}`
            .replace(/\s+/g, ' ')
            .trim(),
        assessmentNumber: student.student.assessmentNumber,
        className: student.class.name,
      },
      summary: {
        totalBilled: Number(account.expectedAmount || 0),
        totalPaid: Number(account.paidAmount),
        totalBalance: Number(account.closingBalance),
        ledgerBalance: running / 100,
        ledgerReconciles: running === minor(account.closingBalance) && account.recordsConsistent === true,
      },
      bills,
      payments,
    };
  }
}

import { randomUUID } from 'node:crypto';
import { parentSmsMessages, sql } from '@school/shared';
import { measureSms } from '@school/shared/types';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { formatKenyanSmsNumber, HostPinnacleService } from '../../services/hostpinnacle.service.js';
import { logServerError } from '../../utils/publicError.js';
import { feeAccountProjection } from './feeAccounts.js';
import { cents, currentFinanceTerm, FinanceValidationError, money } from './financeRules.js';

const fmtKes = (amount: string | number) =>
  Number(amount || 0).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function cleanGsm(text: string) {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSmsGatewayConfigured() {
  return Boolean(env.HOSTPINNACLE_API_KEY && env.HOSTPINNACLE_SENDER_ID);
}

export function formatFeeReceiptSms(params: {
  schoolName: string;
  receiptNumber: string;
  learnerName: string;
  className?: string;
  amountPaid: string | number;
  balanceAfterPayment: string | number;
}) {
  const school = cleanGsm(params.schoolName || 'School').slice(0, 35);
  const learner = cleanGsm(params.learnerName || 'Learner').slice(0, 30);
  const balNum = Number(params.balanceAfterPayment || 0);
  const balText =
    balNum < 0
      ? `Credit: KES ${fmtKes(Math.abs(balNum))}`
      : `Bal: KES ${fmtKes(balNum)}`;
  const msg = cleanGsm(
    `${school}: Received KES ${fmtKes(params.amountPaid)} for ${learner}. Receipt: ${params.receiptNumber}. ${balText}. Thank you.`,
  );
  return msg.length <= 160 ? msg : msg.slice(0, 157).trimEnd() + '...';
}

export function formatFeeReminderSms(params: {
  schoolName: string;
  learnerName: string;
  className: string;
  outstanding: string | number;
  termNumber: number;
  year: number;
  customNote?: string;
}) {
  const school = cleanGsm(params.schoolName || 'School').slice(0, 32);
  const learner = cleanGsm(params.learnerName || 'Learner').slice(0, 28);
  const note = params.customNote ? ` ${cleanGsm(params.customNote).slice(0, 80)}` : '';
  return cleanGsm(
    `${school}: Fee balance reminder for ${learner} (${cleanGsm(params.className)}), Term ${params.termNumber} ${params.year}. Due: KES ${fmtKes(params.outstanding)}.${note}`,
  );
}

async function isAutoReceiptEnabled() {
  const [settings] = await db.execute<{ schoolName: string; enabled: boolean }>(sql`
    SELECT school_name AS "schoolName", auto_fee_receipt_sms AS enabled
    FROM system_settings
    WHERE deleted_at IS NULL
    LIMIT 1
  `);
  return {
    schoolName: settings?.schoolName || 'Eldoret Muslim Academy',
    enabled: Boolean(settings?.enabled),
  };
}

async function dispatchSingleSms(params: {
  studentId: string;
  guardianId: string;
  guardianName: string;
  phoneNumber: string;
  sentBy: string;
  message: string;
}): Promise<{ ok: boolean; id: string }> {
  const id = randomUUID();
  await db.insert(parentSmsMessages).values({
    id,
    studentId: params.studentId,
    guardianId: params.guardianId,
    guardianName: params.guardianName,
    phoneNumber: params.phoneNumber,
    sentBy: params.sentBy,
    reason: 'FEES',
    message: params.message,
  });
  try {
    const { transactionId } = await HostPinnacleService.send(params.phoneNumber, params.message);
    await db.execute(sql`
      UPDATE parent_sms_messages
      SET status = 'SENT', transaction_id = ${transactionId}
      WHERE id = ${id}::uuid
    `);
    return { ok: true, id };
  } catch (error) {
    await db.execute(sql`
      UPDATE parent_sms_messages SET status = 'FAILED' WHERE id = ${id}::uuid
    `);
    logServerError('Fee SMS delivery failed', error);
    return { ok: false, id };
  }
}

export interface ReminderFilterInput {
  classId?: string;
  minBalance?: string;
  excludeCarryApproved?: boolean;
  customNote?: string;
}

export class FeeSmsService {
  static formatFeeReceiptSms = formatFeeReceiptSms;
  static formatFeeReminderSms = formatFeeReminderSms;

  static async sendPaymentReceiptsAsync(
    groupResult: { parentId: unknown; parentName?: unknown; receipts: any[] },
    actorId: string,
  ) {
    try {
      if (!isSmsGatewayConfigured()) return;
      const { enabled, schoolName } = await isAutoReceiptEnabled();
      if (!enabled) return;

      const [guardian] = await db.execute<{ id: string; fullName: string; phone: string }>(sql`
        SELECT id, full_name AS "fullName", phone_number AS phone
        FROM guardians
        WHERE id = ${String(groupResult.parentId)}::uuid AND deleted_at IS NULL
      `);
      if (!guardian) return;
      const phone = formatKenyanSmsNumber(guardian.phone || '');
      if (!phone) return;

      for (const receipt of groupResult.receipts || []) {
        const message = formatFeeReceiptSms({
          schoolName,
          receiptNumber: String(receipt.receiptNumber),
          learnerName: String(receipt.studentName || 'Learner'),
          className: receipt.className ? String(receipt.className) : undefined,
          amountPaid: String(receipt.amountPaid),
          balanceAfterPayment: String(receipt.balanceAfterPayment ?? 0),
        });
        await dispatchSingleSms({
          studentId: String(receipt.studentId),
          guardianId: guardian.id,
          guardianName: guardian.fullName,
          phoneNumber: phone,
          sentBy: actorId,
          message,
        });
      }
    } catch (error) {
      logServerError('Automatic fee receipt SMS failed', error);
    }
  }

  static async sendPaymentReceiptByIdAsync(paymentId: string, actorId: string) {
    try {
      if (!isSmsGatewayConfigured()) return;
      const { enabled, schoolName } = await isAutoReceiptEnabled();
      if (!enabled) return;

      const [row] = await db.execute<{
        studentId: string;
        receiptNumber: string;
        amountPaid: string;
        balanceAfterPayment: string | null;
        learnerName: string;
        className: string;
        guardianId: string;
        guardianName: string;
        phone: string;
      }>(sql`
        SELECT p.student_id AS "studentId", p.receipt_number AS "receiptNumber",
          p.amount_paid::text AS "amountPaid", p.balance_after_payment::text AS "balanceAfterPayment",
          concat_ws(' ', s.first_name, nullif(trim(s.middle_name), ''), s.last_name) AS "learnerName",
          coalesce(p.receipt_class_name, c.name) AS "className",
          g.id AS "guardianId", g.full_name AS "guardianName", g.phone_number AS phone
        FROM fee_payments p
        JOIN students s ON s.id = p.student_id
        JOIN classes c ON c.id = s.class_id
        JOIN guardians g ON g.id = s.primary_guardian_id
        WHERE p.id = ${paymentId}::uuid AND p.deleted_at IS NULL AND NOT p.is_reversed
      `);
      if (!row) return;
      const phone = formatKenyanSmsNumber(row.phone || '');
      if (!phone) return;
      const message = formatFeeReceiptSms({
        schoolName,
        receiptNumber: row.receiptNumber,
        learnerName: row.learnerName,
        className: row.className,
        amountPaid: row.amountPaid,
        balanceAfterPayment: row.balanceAfterPayment ?? 0,
      });
      await dispatchSingleSms({
        studentId: row.studentId,
        guardianId: row.guardianId,
        guardianName: row.guardianName,
        phoneNumber: phone,
        sentBy: actorId,
        message,
      });
    } catch (error) {
      logServerError('Automatic intake receipt SMS failed', error);
    }
  }

  private static async targetRows(filters: ReminderFilterInput) {
    const term = await currentFinanceTerm();
    const { base } = await feeAccountProjection({
      academicYear: term.year,
      termNumber: term.termNumber,
    });
    const periodOrdinal = term.year * 3 + term.termNumber;
    const minMinor = filters.minBalance ? cents(filters.minBalance, true) : 0;
    const rows = await db.execute<{
      id: string;
      learnerName: string;
      className: string;
      guardianId: string;
      guardianName: string;
      guardianPhone: string;
      outstanding: string;
      carryApproved: boolean;
    }>(sql`${base}, with_carry AS (
      SELECT accounts.id, accounts."learnerName", accounts."className",
        s.primary_guardian_id AS "guardianId", accounts."guardianName", accounts."guardianPhone",
        accounts.outstanding,
        (accounts.outstanding::numeric > 0 AND EXISTS(SELECT 1 FROM student_bills cb JOIN academic_terms ct ON ct.id=cb.term_id WHERE cb.student_id=accounts.id AND cb.deleted_at IS NULL AND cb.balance>0 AND ct.year*3+ct.term_number<=${periodOrdinal}) AND NOT EXISTS(SELECT 1 FROM(SELECT cb.term_id,greatest(cb.balance,0) balance,coalesce(sum(greatest(cb.balance,0)) OVER(ORDER BY ct.year,ct.term_number,cb.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) earlier,sum(greatest(-cb.balance,0)) OVER() credit FROM student_bills cb JOIN academic_terms ct ON ct.id=cb.term_id WHERE cb.student_id=accounts.id AND cb.deleted_at IS NULL AND ct.year*3+ct.term_number<=${periodOrdinal}) due WHERE greatest(due.balance-greatest(due.credit-due.earlier,0),0)>coalesce((SELECT max(d.approved_amount) FROM fee_deferrals d WHERE d.student_id=accounts.id AND d.term_id=due.term_id AND d.status='APPROVED' AND d.until_year*3+d.until_term>${periodOrdinal}),0))) AS "carryApproved"
      FROM accounts
      JOIN students s ON s.id = accounts.id
      WHERE accounts."activeLearner"
        AND accounts.outstanding::numeric > 0
        AND accounts.outstanding::numeric >= ${money(minMinor)}::numeric
        ${filters.classId ? sql`AND accounts."classId" = ${filters.classId}::uuid` : sql``}
    )
    SELECT * FROM with_carry
    ${filters.excludeCarryApproved ? sql`WHERE NOT "carryApproved"` : sql``}
    ORDER BY "className", "learnerName", id`);
    return { term, rows };
  }

  static async previewReminders(filters: ReminderFilterInput) {
    const { term, rows } = await this.targetRows(filters);
    const schoolName = String(term.schoolName || 'Eldoret Muslim Academy');
    let eligibleCount = 0;
    let skippedNoPhoneCount = 0;
    let totalOutstandingMinor = 0;
    let totalSegments = 0;
    const sampleMessages: Array<{
      studentId: string;
      learnerName: string;
      className: string;
      phone: string;
      outstanding: string;
      message: string;
      segments: number;
    }> = [];

    for (const row of rows) {
      const phone = formatKenyanSmsNumber(row.guardianPhone || '');
      if (!phone) {
        skippedNoPhoneCount++;
        continue;
      }
      eligibleCount++;
      totalOutstandingMinor += cents(row.outstanding, true);
      const message = formatFeeReminderSms({
        schoolName,
        learnerName: row.learnerName,
        className: row.className,
        outstanding: row.outstanding,
        termNumber: term.termNumber,
        year: term.year,
        customNote: filters.customNote,
      });
      const segments = measureSms(message).segments;
      totalSegments += segments;
      if (sampleMessages.length < 5) {
        sampleMessages.push({
          studentId: row.id,
          learnerName: row.learnerName,
          className: row.className,
          phone,
          outstanding: row.outstanding,
          message,
          segments,
        });
      }
    }

    return {
      term: { id: term.id, year: term.year, termNumber: term.termNumber },
      smsConfigured: isSmsGatewayConfigured(),
      totalTargeted: rows.length,
      eligibleCount,
      skippedNoPhoneCount,
      totalOutstanding: money(totalOutstandingMinor),
      totalSegments,
      sampleMessages,
    };
  }

  static async sendReminders(
    input: ReminderFilterInput & { requestId: string },
    actorId: string,
  ) {
    if (!isSmsGatewayConfigured()) {
      throw Object.assign(
        new Error('Configure the HostPinnacle API key and approved Sender ID before sending fee reminders.'),
        { status: 409 },
      );
    }

    const [existing] = await db.execute<{ newValues: any }>(sql`
      SELECT new_values AS "newValues"
      FROM audit_logs
      WHERE action = 'FEE_REMINDER_CAMPAIGN_SENT' AND entity_id = ${input.requestId}::uuid
      LIMIT 1
    `);
    if (existing?.newValues) {
      return { ...existing.newValues, alreadySent: true };
    }

    const { term, rows } = await this.targetRows(input);
    if (!rows.length) {
      throw new FinanceValidationError('No learners match the selected fee reminder criteria.');
    }

    const schoolName = String(term.schoolName || 'Eldoret Muslim Academy');
    let sent = 0;
    let failed = 0;
    let skippedNoPhone = 0;

    for (const row of rows) {
      const phone = formatKenyanSmsNumber(row.guardianPhone || '');
      if (!phone) {
        skippedNoPhone++;
        continue;
      }
      const message = formatFeeReminderSms({
        schoolName,
        learnerName: row.learnerName,
        className: row.className,
        outstanding: row.outstanding,
        termNumber: term.termNumber,
        year: term.year,
        customNote: input.customNote,
      });
      const result = await dispatchSingleSms({
        studentId: row.id,
        guardianId: row.guardianId,
        guardianName: row.guardianName,
        phoneNumber: phone,
        sentBy: actorId,
        message,
      });
      if (result.ok) sent++;
      else failed++;
    }

    const summary = {
      sent,
      failed,
      skippedNoPhone,
      totalTargeted: rows.length,
      classId: input.classId || null,
      minBalance: input.minBalance || null,
      excludeCarryApproved: Boolean(input.excludeCarryApproved),
      termId: term.id,
      academicYear: term.year,
      termNumber: term.termNumber,
    };
    await db.execute(sql`
      INSERT INTO audit_logs(actor_id, user_identifier, action, entity_name, entity_id, new_values)
      VALUES (${actorId}::uuid, ${actorId}, 'FEE_REMINDER_CAMPAIGN_SENT', 'parent_sms_messages', ${input.requestId}::uuid, ${JSON.stringify(summary)}::jsonb)
    `);
    return summary;
  }
}

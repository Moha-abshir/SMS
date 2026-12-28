import { createHash } from 'node:crypto';
import { academicTerms, and, asc, eq, examinations, feeDeferrals, feePaymentIntakes, isNull, ne, sql, students, systemSettings } from '@school/shared';
import type { TermTransitionPeriod, TermTransitionReview } from '@school/shared/types';
import { db } from '../../config/db.js';

export class TermTransitionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' });

export async function reviewTermTransition(
  target: TermTransitionPeriod,
  reader: Pick<typeof db, 'execute' | 'select'> = db,
): Promise<TermTransitionReview> {
  const [settings] = await reader
    .select({ currentAcademicYear: systemSettings.currentAcademicYear })
    .from(systemSettings)
    .where(isNull(systemSettings.deletedAt))
    .limit(1);
  if (settings && target.year !== settings.currentAcademicYear) {
    throw new TermTransitionError('Select a term within the current academic year.');
  }
  const [from] = await reader.select({
    id: academicTerms.id,
    year: academicTerms.year,
    termNumber: academicTerms.termNumber,
    startDate: academicTerms.startDate,
    endDate: academicTerms.endDate,
  }).from(academicTerms).where(and(
    eq(academicTerms.year, target.year),
    eq(academicTerms.isCurrent, true),
    isNull(academicTerms.deletedAt),
  )).orderBy(asc(academicTerms.termNumber)).limit(1);
  if (from?.id === target.id) throw new TermTransitionError('This is already the current term.', 409);
  if (from && target.termNumber < from.termNumber) {
    throw new TermTransitionError('Cannot switch back to an earlier term once a later term is active.');
  }
  if (target.startDate > target.endDate) throw new TermTransitionError('Correct the incoming term dates before switching.');

  const fromOrder = from ? from.year * 3 + from.termNumber : 0;
  const [openExams, pendingRequests, pendingIntakes] = from ? await Promise.all([
    reader.select({ id: examinations.id, title: examinations.title, status: examinations.status })
      .from(examinations).where(and(
        eq(examinations.termId, from.id),
        ne(examinations.status, 'LOCKED'),
        isNull(examinations.deletedAt),
      )).orderBy(asc(examinations.title), asc(examinations.id)),
    reader.select({ id: feeDeferrals.id })
      .from(feeDeferrals)
      .innerJoin(academicTerms, eq(feeDeferrals.termId, academicTerms.id))
      .innerJoin(students, eq(feeDeferrals.studentId, students.id))
      .where(and(
        eq(feeDeferrals.status, 'PENDING'),
        eq(students.status, 'ACTIVE'),
        isNull(students.deletedAt),
        sql`${academicTerms.year} * 3 + ${academicTerms.termNumber} <= ${fromOrder}`,
      )).orderBy(asc(feeDeferrals.id)),
    reader.select({ id: feePaymentIntakes.id })
      .from(feePaymentIntakes)
      .where(eq(feePaymentIntakes.status, 'PENDING'))
      .orderBy(asc(feePaymentIntakes.id)),
  ] as const) : [[], [], []];

  const today = localDate.format(new Date());
  const beforeOutgoingEnds = !!from && today <= from.endDate;
  const beforeIncomingStarts = today < target.startDate;
  const to = { id: target.id, year: target.year, termNumber: target.termNumber, startDate: target.startDate, endDate: target.endDate };
  const snapshot = {
    from: from ?? null,
    to,
    beforeOutgoingEnds,
    beforeIncomingStarts,
    missedRegisters: [] as TermTransitionReview['missedRegisters'],
    openExams,
    pendingCarryForwards: pendingRequests.length,
    pendingIntakes: pendingIntakes.length,
    requiresReason: beforeOutgoingEnds || beforeIncomingStarts ||
      openExams.length > 0 || pendingRequests.length > 0 || pendingIntakes.length > 0,
  };
  const reviewToken = createHash('sha256').update(JSON.stringify({ ...snapshot, pendingRequests, pendingIntakes })).digest('hex');
  return { ...snapshot, reviewToken };
}

import { createHash } from 'node:crypto';
import { academicTerms, and, asc, eq, examinations, feeDeferrals, isNull, ne } from '@school/shared';
import type { TermTransitionPeriod, TermTransitionReview } from '@school/shared/types';
import { db } from '../../config/db.js';
import { AttendanceService } from '../attendance/attendance.service.js';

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
  if (target.startDate > target.endDate) throw new TermTransitionError('Correct the incoming term dates before switching.');

  const [missedRegisters, openExams, pendingRequests] = from ? await Promise.all([
    AttendanceService.getOverdueRegisters(from.endDate, from.id, reader),
    reader.select({ id: examinations.id, title: examinations.title, status: examinations.status })
      .from(examinations).where(and(
        eq(examinations.termId, from.id),
        ne(examinations.status, 'LOCKED'),
        isNull(examinations.deletedAt),
      )).orderBy(asc(examinations.title), asc(examinations.id)),
    reader.select({ id: feeDeferrals.id }).from(feeDeferrals).where(and(
      eq(feeDeferrals.termId, from.id),
      eq(feeDeferrals.status, 'PENDING'),
    )).orderBy(asc(feeDeferrals.id)),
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
    missedRegisters: [...missedRegisters],
    openExams,
    pendingCarryForwards: pendingRequests.length,
    requiresReason: beforeOutgoingEnds || beforeIncomingStarts ||
      missedRegisters.length > 0 || openExams.length > 0 || pendingRequests.length > 0,
  };
  const reviewToken = createHash('sha256').update(JSON.stringify({ ...snapshot, pendingRequests })).digest('hex');
  return { ...snapshot, reviewToken };
}

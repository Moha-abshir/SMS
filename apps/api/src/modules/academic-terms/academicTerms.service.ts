import { CurrentFeesService } from '../finance/currentFees.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { db } from '../../config/db.js';
import { wakeNotificationDeadlines } from '../notifications/deadlines.worker.js';
import { academicTerms, auditLogs, eq, asc, desc, isNull, and } from '@school/shared';
import { reviewTermTransition, TermTransitionError } from './termTransition.js';

export class AcademicTermsService {
  static async resolveDefaultYear(year?: number) {
    if (typeof year === 'number' && Number.isInteger(year)) return year;
    const settings = await SettingsService.getSettings();
    return settings?.currentAcademicYear || new Date().getFullYear();
  }

  static async getActiveTerm(reader: Pick<typeof db, 'select'> = db) {
    const [current] = await reader
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.isCurrent, true), isNull(academicTerms.deletedAt)))
      .orderBy(desc(academicTerms.year), desc(academicTerms.termNumber))
      .limit(1);
    return current || null;
  }

  static async ensureThreeTerms(year?: number) {
    const targetYear = await this.resolveDefaultYear(year);
    const existingTerms = await db
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.year, targetYear), isNull(academicTerms.deletedAt)))
      .orderBy(asc(academicTerms.termNumber));

    const existingTermNumbers = new Set(existingTerms.map((t) => t.termNumber));

    // Kenya 3-term system defaults for the academic year
    const defaultTerms = [
      {
        year: targetYear,
        termNumber: 1,
        startDate: `${targetYear}-01-08`,
        endDate: `${targetYear}-04-05`,
        isCurrent: true,
      },
      {
        year: targetYear,
        termNumber: 2,
        startDate: `${targetYear}-05-06`,
        endDate: `${targetYear}-08-08`,
        isCurrent: false,
      },
      {
        year: targetYear,
        termNumber: 3,
        startDate: `${targetYear}-08-26`,
        endDate: `${targetYear}-11-20`,
        isCurrent: false,
      },
    ];

    const missingTerms = defaultTerms.filter((dt) => !existingTermNumbers.has(dt.termNumber));

    if (missingTerms.length > 0) {
      const [activeAnywhere] = await db
        .select({ id: academicTerms.id })
        .from(academicTerms)
        .where(and(eq(academicTerms.isCurrent, true), isNull(academicTerms.deletedAt)))
        .limit(1);
      const hasCurrent = Boolean(activeAnywhere) || existingTerms.some((t) => t.isCurrent);
      const toInsert = missingTerms.map((t) => ({
        ...t,
        isCurrent: hasCurrent ? false : t.isCurrent,
      }));

      await db.insert(academicTerms).values(toInsert).onConflictDoNothing({ target: [academicTerms.year, academicTerms.termNumber] });
    }

    return await db
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.year, targetYear), isNull(academicTerms.deletedAt)))
      .orderBy(asc(academicTerms.termNumber));
  }

  static async getAllTerms(year?: number) {
    const settings = await SettingsService.getSettings();
    const configuredYear = settings?.currentAcademicYear || new Date().getFullYear();
    const targetYear = typeof year === 'number' && Number.isInteger(year) ? year : configuredYear;
    // Automatically ensure all 3 terms exist only for the configured current academic year.
    if (targetYear === configuredYear) {
      await this.ensureThreeTerms(targetYear);
    }

    return await db
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.year, targetYear), isNull(academicTerms.deletedAt)))
      .orderBy(asc(academicTerms.termNumber));
  }

  static async getCurrentTerm(year?: number) {
    const settings = await SettingsService.getSettings();
    const configuredYear = settings?.currentAcademicYear || new Date().getFullYear();
    const targetYear = typeof year === 'number' && Number.isInteger(year) ? year : configuredYear;
    if (targetYear === configuredYear) {
      await this.ensureThreeTerms(targetYear);
    }
    const [current] = await db
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.year, targetYear), eq(academicTerms.isCurrent, true), isNull(academicTerms.deletedAt)))
      .limit(1);
    return current || null;
  }

  static async getTransitionReview(id: string) {
    const [target] = await db.select().from(academicTerms)
      .where(and(eq(academicTerms.id, id), isNull(academicTerms.deletedAt)));
    if (!target) throw new TermTransitionError('Academic term not found.', 404);
    return reviewTermTransition(target);
  }

  static async updateTerm(
    id: string,
    data: {
      startDate?: string;
      endDate?: string;
      isCurrent?: boolean;
    },
    actorId?: string,
    transition?: { reviewToken: string; reason?: string },
  ) {
    const updated = await db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const [before] = await tx
        .select()
        .from(academicTerms)
        .where(eq(academicTerms.id, id));
      if (!before || before.deletedAt)
        throw new TermTransitionError('Academic term not found.', 404);

      let auditTransition;
      if (transition) {
        if (before.isCurrent) return before;
        const review = await reviewTermTransition(before, tx);
        if (transition.reviewToken !== review.reviewToken) {
          throw new TermTransitionError('The term review changed. Review the updated details before confirming.', 409);
        }
        const reason = transition.reason?.trim() || null;
        if (review.requiresReason && !reason) {
          throw new TermTransitionError('Enter a reason for proceeding with this term transition.');
        }
        auditTransition = { ...review, reason };
      }

      await CurrentFeesService.apply(tx, actorId);
      if (data.isCurrent) {
        await tx.update(academicTerms)
          .set({ isCurrent: false })
          .where(and(eq(academicTerms.isCurrent, true), isNull(academicTerms.deletedAt)));
      }

      const updatePayload: any = { updatedAt: new Date() };
      if (data.startDate) updatePayload.startDate = data.startDate;
      if (data.endDate) updatePayload.endDate = data.endDate;
      if (data.isCurrent !== undefined)
        updatePayload.isCurrent = data.isCurrent;

      const [updated] = await tx
        .update(academicTerms)
        .set(updatePayload)
        .where(eq(academicTerms.id, id))
        .returning();

      await CurrentFeesService.apply(tx, actorId);
      await tx
        .insert(auditLogs)
        .values({
          actorId: actorId || null,
          userIdentifier: actorId || 'SYSTEM_TERM_UPDATE',
          action: 'ACADEMIC_TERM_CHANGED',
          entityName: 'academic_terms',
          entityId: id,
          oldValues: before,
          newValues: auditTransition ? { ...updated, transition: auditTransition } : updated,
        });
      return updated;
    });
    wakeNotificationDeadlines();
    return updated;
  }
}

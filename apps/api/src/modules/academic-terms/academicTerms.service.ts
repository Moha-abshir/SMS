import { CurrentFeesService } from '../finance/currentFees.service.js';
import { db } from '../../config/db.js';
import { academicTerms, auditLogs, eq, asc, isNull, and } from '@school/shared';
import { reviewTermTransition, TermTransitionError } from './termTransition.js';

export class AcademicTermsService {
  static async ensureThreeTerms(year: number = 2026) {
    const existingTerms = await db
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.year, year), isNull(academicTerms.deletedAt)))
      .orderBy(asc(academicTerms.termNumber));

    const existingTermNumbers = new Set(existingTerms.map((t) => t.termNumber));

    // Kenya 3-term system defaults for the academic year
    const defaultTerms = [
      {
        year,
        termNumber: 1,
        startDate: `${year}-01-08`,
        endDate: `${year}-04-05`,
        isCurrent: true,
      },
      {
        year,
        termNumber: 2,
        startDate: `${year}-05-06`,
        endDate: `${year}-08-08`,
        isCurrent: false,
      },
      {
        year,
        termNumber: 3,
        startDate: `${year}-08-26`,
        endDate: `${year}-11-20`,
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
      .where(and(eq(academicTerms.year, year), isNull(academicTerms.deletedAt)))
      .orderBy(asc(academicTerms.termNumber));
  }

  static async getAllTerms(year: number = 2026) {
    // Automatically ensure all 3 terms exist for the specified academic year
    await this.ensureThreeTerms(year);

    return await db
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.year, year), isNull(academicTerms.deletedAt)))
      .orderBy(asc(academicTerms.termNumber));
  }

  static async getCurrentTerm(year: number = 2026) {
    await this.ensureThreeTerms(year);
    const [current] = await db
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.year, year), eq(academicTerms.isCurrent, true)));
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
    return db.transaction(async (tx) => {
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
  }
}

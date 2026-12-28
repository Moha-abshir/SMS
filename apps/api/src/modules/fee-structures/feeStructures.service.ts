import { CurrentFeesService } from '../finance/currentFees.service.js';
import { randomUUID } from 'node:crypto';
import { db } from '../../config/db.js';
import {
  feeStructures,
  systemSettings,
  academicTerms,
  auditLogs,
  classes,
  eq,
  and,
  inArray,
  isNull,
  asc,
  sql,
} from '@school/shared';
import { cents, money } from '../finance/financeRules.js';
const labels = {
  PPE: 'Pre-Primary',
  LOWER_PRIMARY: 'Lower Primary',
  UPPER_PRIMARY: 'Upper Primary',
  JUNIOR: 'Junior Secondary',
} as const;
type Level = keyof typeof labels;
export interface FeeUpdate {
  id?: string;
  termId?: string;
  levelCategory?: Level;
  totalAmount: number | string;
}
export class FeeStructuresService {
  static async getCurrentFeeMatrix() {
    const [settings] = await db
      .select({ year: systemSettings.currentAcademicYear })
      .from(systemSettings)
      .where(isNull(systemSettings.deletedAt))
      .limit(1);
    if (!settings)
      throw new Error('Configure the school academic year in settings before managing fees.');
    return this.getFeeMatrix(settings.year);
  }
  static async getFeeMatrix(year: number) {
    if (!Number.isInteger(year) || year < 2000 || year > 2200)
      throw new Error('Choose a valid academic year.');
    const terms = await db
      .select()
      .from(academicTerms)
      .where(and(eq(academicTerms.year, year), isNull(academicTerms.deletedAt)))
      .orderBy(asc(academicTerms.termNumber));
    const existing = terms.length
      ? await db
          .select({ structure: feeStructures, className: classes.name })
          .from(feeStructures)
          .leftJoin(classes, eq(feeStructures.classId, classes.id))
          .where(
            and(
              inArray(
                feeStructures.termId,
                terms.map((t) => t.id),
              ),
              isNull(feeStructures.deletedAt),
            ),
          )
      : [];
    const lookup = new Map(
      existing
        .filter((row) => !row.structure.classId)
        .map(({ structure: row }) => [
          `${row.levelCategory}:${row.termId}`,
          row,
        ]),
    );
    const currentTerm = terms.find((t) => t.isCurrent) ?? null;
    const paidCountsByKey: Record<string, number> = {};
    if (currentTerm) {
      const paidRows = await db.execute<{ levelCategory: string; termId: string; count: number }>(sql`
        SELECT c.level_category AS "levelCategory", b.term_id AS "termId", count(DISTINCT b.student_id)::int AS count
        FROM student_bills b
        JOIN students s ON s.id = b.student_id
        JOIN classes c ON c.id = s.class_id
        WHERE b.term_id = ${currentTerm.id}::uuid
          AND b.deleted_at IS NULL
          AND b.paid_amount > 0
          AND s.deleted_at IS NULL
        GROUP BY c.level_category, b.term_id
      `);
      for (const r of paidRows) {
        paidCountsByKey[`${r.levelCategory}:${r.termId}`] = r.count;
      }
    }
    return {
      year,
      currentTermId: currentTerm?.id ?? null,
      paidCountsByKey,
      terms,
      savedRates: existing.map(({ structure: row, className }) => ({
        id: row.id,
        termId: row.termId,
        levelCategory: row.levelCategory,
        className,
        totalAmount: row.totalAmount,
      })),
      matrix: Object.entries(labels).map(([levelCategory, title]) => ({
        levelCategory,
        title,
        targetGrades: title,
        ...Object.fromEntries(
          [1, 2, 3].map((number) => {
            const term = terms.find((t) => t.termNumber === number);
            const row = term
              ? lookup.get(`${levelCategory}:${term.id}`)
              : undefined;
            return [
              `term${number}`,
              {
                id: row?.id || null,
                termId: term?.id || null,
                amount: row ? Number(row.totalAmount) : null,
              },
            ];
          }),
        ),
      })),
    };
  }
  static async updateFeeStructure(
    id: string,
    totalAmount: number | string,
    actorId: string,
  ) {
    return (await this.batchUpdate([{ id, totalAmount }], actorId))[0];
  }
  static async batchUpdate(updates: FeeUpdate[], actorId: string) {
    if (!Array.isArray(updates) || !updates.length || updates.length > 100)
      throw new Error('Provide 1–100 fee changes.');
    const normalized = updates.map((row) => ({
      ...row,
      amount: money(cents(row.totalAmount, true)),
    }));
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended('fee-configuration',0))`,
      );
      const ids = normalized.flatMap((row) => (row.id ? [row.id] : []));
      if (new Set(ids).size !== ids.length)
        throw new Error('Duplicate fee changes are not allowed.');
      const existing = ids.length
        ? await tx
            .select()
            .from(feeStructures)
            .where(
              and(
                inArray(feeStructures.id, ids),
                isNull(feeStructures.deletedAt),
              ),
            )
        : [];
      if (existing.length !== ids.length)
        throw new Error('One or more fee structures were not found.');
      const byId = new Map(existing.map((row) => [row.id, row]));
      const termIds = [
        ...new Set(
          normalized
            .map((row) => (row.id ? byId.get(row.id)!.termId : row.termId))
            .filter(Boolean),
        ),
      ] as string[];
      const terms = termIds.length
        ? await tx
            .select()
            .from(academicTerms)
            .where(
              and(
                inArray(academicTerms.id, termIds),
                isNull(academicTerms.deletedAt),
              ),
            )
        : [];
      const validTerms = new Set(terms.map((row) => row.id));
      const termById = new Map(terms.map((row) => [row.id, row]));
      const [settingsRow] = await tx
        .select({ year: systemSettings.currentAcademicYear })
        .from(systemSettings)
        .where(isNull(systemSettings.deletedAt))
        .limit(1);
      const activeTerm = settingsRow
        ? (
            await tx
              .select()
              .from(academicTerms)
              .where(
                and(
                  eq(academicTerms.year, settingsRow.year),
                  eq(academicTerms.isCurrent, true),
                  isNull(academicTerms.deletedAt),
                ),
              )
              .limit(1)
          )[0] ?? null
        : null;
      const activeLevelRates = termIds.length
        ? await tx
            .select()
            .from(feeStructures)
            .where(
              and(
                inArray(feeStructures.termId, termIds),
                isNull(feeStructures.classId),
                isNull(feeStructures.deletedAt),
              ),
            )
        : [];
      const activeRateByKey = new Map(
        activeLevelRates.map((r) => [`${r.termId}:${r.levelCategory}`, r]),
      );
      const keys = new Set<string>();
      const unchanged: typeof existing = [];
      const values: Array<typeof feeStructures.$inferInsert> = [];
      for (const row of normalized) {
        const directBefore = row.id ? byId.get(row.id)! : null;
        const termId = directBefore?.termId || row.termId;
        const levelCategory = directBefore?.levelCategory || row.levelCategory;
        if (
          !termId ||
          !validTerms.has(termId) ||
          !levelCategory ||
          !(levelCategory in labels)
        )
          throw new Error('Choose a configured term and education level.');
        const before =
          directBefore ?? activeRateByKey.get(`${termId}:${levelCategory}`) ?? null;
        const targetTerm = termById.get(termId)!;
        if (
          activeTerm &&
          targetTerm.year * 3 + targetTerm.termNumber <
            activeTerm.year * 3 + activeTerm.termNumber
        ) {
          throw new Error(
            'Fee rates for past terms are locked and cannot be edited.',
          );
        }
        const key = `${termId}:${before?.classId || levelCategory}`;
        if (keys.has(key))
          throw new Error('Duplicate fee changes are not allowed.');
        keys.add(key);
        if (before && before.totalAmount === row.amount) {
          unchanged.push(before);
          continue;
        }
        if (before) byId.set(before.id, before);
        values.push({
          id: before?.id || randomUUID(),
          termId,
          levelCategory,
          classId: before?.classId || null,
          totalAmount: row.amount,
          approvedAt: null,
          approvedById: null,
          updatedAt: new Date(),
        });
      }
      if (!values.length) { await CurrentFeesService.apply(tx,actorId,true); return unchanged; }
      const saved = await tx
        .insert(feeStructures)
        .values(values)
        .onConflictDoUpdate({
          target: feeStructures.id,
          set: {
            totalAmount: sql`excluded.total_amount`,
            approvedAt: null,
            approvedById: null,
            updatedAt: new Date(),
          },
        })
        .returning();
      await tx
        .insert(auditLogs)
        .values(
          saved.map((row) => ({
            actorId,
            userIdentifier: actorId,
            action: 'FEE_STRUCTURE_SAVED',
            entityName: 'fee_structures',
            entityId: row.id,
            oldValues: byId.get(row.id) || null,
            newValues: row,
          })),
        );
      await CurrentFeesService.apply(tx,actorId,true);
      return [...unchanged, ...saved];
    });
  }
}

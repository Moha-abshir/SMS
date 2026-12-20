import {
  academicTerms,
  and,
  classes,
  eq,
  inArray,
  isNationalExamClass,
  isNull,
} from '@school/shared';
import type { db } from '../../config/db.js';

export type ExamClassInfo = {
  id: string;
  name?: string | null;
  numericOrder?: number | null;
  levelCategory?: string | null;
};

export function isPlaygroupClass(cls?: {
  name?: string | null;
  numericOrder?: number | null;
} | null): boolean {
  if (!cls) return false;
  const normalized = cls.name?.trim().toLowerCase() ?? '';
  if (normalized === 'playgroup') return true;
  if (cls.numericOrder === 1 && !normalized) return true;
  if (cls.numericOrder === 1 && /play\s*group|baby/i.test(normalized)) return true;
  return false;
}

export function normalizeExcludedClassIds(ids?: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const unique = new Set<string>();
  for (const item of ids) {
    if (typeof item === 'string' && item.trim()) {
      unique.add(item.trim());
    }
  }
  return [...unique];
}

export function isClassIncludedInExam(
  cls: ExamClassInfo,
  excludedClassIds?: string[] | null,
): boolean {
  if (isPlaygroupClass(cls)) return false;
  if (excludedClassIds?.length && excludedClassIds.includes(cls.id)) return false;
  return true;
}

export async function validateExcludedClassIds(
  reader: Pick<typeof db, 'select'>,
  termId: string,
  excludedClassIds?: unknown,
): Promise<string[]> {
  const normalized = normalizeExcludedClassIds(excludedClassIds);
  if (!normalized.length) return [];

  const [term] = await reader
    .select({ id: academicTerms.id, termNumber: academicTerms.termNumber })
    .from(academicTerms)
    .where(and(eq(academicTerms.id, termId), isNull(academicTerms.deletedAt)));

  if (!term) {
    throw new Error('Selected academic term was not found.');
  }
  if (term.termNumber !== 3) {
    throw new Error(
      'Excluding national examination classes (Grades 3, 6, and 9) is only available for Term 3 examinations.',
    );
  }

  const found = await reader
    .select({
      id: classes.id,
      name: classes.name,
      numericOrder: classes.numericOrder,
      levelCategory: classes.levelCategory,
    })
    .from(classes)
    .where(and(inArray(classes.id, normalized), isNull(classes.deletedAt)));

  if (found.length !== normalized.length) {
    throw new Error('One or more selected classes to exclude were not found.');
  }

  const nonNational = found.filter((cls) => !isNationalExamClass(cls));
  if (nonNational.length > 0) {
    throw new Error(
      `Only national examination cohorts (Grades 3, 6, and 9) can be excluded from Term 3 examinations. Invalid: ${nonNational.map((c) => c.name).join(', ')}.`,
    );
  }

  return found.map((c) => c.id);
}

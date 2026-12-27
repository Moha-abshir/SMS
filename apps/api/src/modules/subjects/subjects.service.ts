import { db } from '../../config/db.js';
import { subjects, eq, isNull, asc, ne, and, generateSubjectCode } from '@school/shared';

type SubjectLevelCategory = 'PRIMARY' | 'LOWER_PRIMARY' | 'UPPER_PRIMARY' | 'JUNIOR' | 'PPE';

export class SubjectsService {
  static async getAllSubjects() {
    return await db
      .select({
        id: subjects.id,
        name: subjects.name,
        code: subjects.code,
        levelCategory: subjects.levelCategory,
        createdAt: subjects.createdAt,
      })
      .from(subjects)
      .where(isNull(subjects.deletedAt))
      .orderBy(asc(subjects.levelCategory), asc(subjects.name));
  }

  static async createSubject(data: { name: string; code?: string; levelCategory: SubjectLevelCategory }) {
    const formattedName = data.name.trim();
    const rawCode = typeof data.code === 'string' ? data.code.trim() : '';

    if (rawCode) {
      const formattedCode = rawCode.toUpperCase();
      // Check if code already exists in DB
      const [existing] = await db
        .select()
        .from(subjects)
        .where(eq(subjects.code, formattedCode));

      if (existing) {
        if (existing.deletedAt) {
          // Restore soft-deleted subject
          const [restored] = await db
            .update(subjects)
            .set({
              name: formattedName,
              levelCategory: data.levelCategory as any,
              deletedAt: null,
              updatedAt: new Date(),
            })
            .where(eq(subjects.id, existing.id))
            .returning();
          return restored;
        }
        throw new Error(`A subject with code '${formattedCode}' already exists in the system.`);
      }

      const [newSubject] = await db
        .insert(subjects)
        .values({
          name: formattedName,
          code: formattedCode,
          levelCategory: data.levelCategory as any,
        })
        .returning();

      return newSubject;
    }

    // Auto-generate code when omitted/blank
    const allRows = await db
      .select({
        id: subjects.id,
        name: subjects.name,
        code: subjects.code,
        levelCategory: subjects.levelCategory,
        deletedAt: subjects.deletedAt,
      })
      .from(subjects);

    const softDeletedMatch = allRows.find(
      (r) =>
        r.deletedAt &&
        r.levelCategory === data.levelCategory &&
        r.name.trim().toLowerCase() === formattedName.toLowerCase(),
    );

    if (softDeletedMatch) {
      const [restored] = await db
        .update(subjects)
        .set({
          name: formattedName,
          levelCategory: data.levelCategory as any,
          deletedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(subjects.id, softDeletedMatch.id))
        .returning();
      return restored;
    }

    const generatedCode = generateSubjectCode(
      formattedName,
      data.levelCategory,
      allRows.map((r) => r.code),
    );

    const [newSubject] = await db
      .insert(subjects)
      .values({
        name: formattedName,
        code: generatedCode,
        levelCategory: data.levelCategory as any,
      })
      .returning();

    return newSubject;
  }

  static async createBulkSubjects(items: Array<{ name: string; code?: string; levelCategory: SubjectLevelCategory }>) {
    const results: any[] = [];
    let addedCount = 0;

    for (const item of items) {
      if (!item.name?.trim() || !item.levelCategory) continue;
      try {
        const created = await this.createSubject(item);
        results.push(created);
        addedCount++;
      } catch (err) {
        // Skip duplicate codes during bulk operation without failing entire batch
      }
    }

    return { addedCount, subjects: results };
  }

  static async updateSubject(id: string, data: { name?: string; code?: string; levelCategory?: SubjectLevelCategory }) {
    const updatePayload: any = { updatedAt: new Date() };
    if (data.name !== undefined && data.name.trim()) updatePayload.name = data.name.trim();
    if (data.levelCategory) updatePayload.levelCategory = data.levelCategory;

    if (data.code !== undefined) {
      const rawCode = data.code.trim();
      if (rawCode) {
        const formattedCode = rawCode.toUpperCase();
        const [conflict] = await db
          .select({ id: subjects.id })
          .from(subjects)
          .where(and(eq(subjects.code, formattedCode), ne(subjects.id, id)));
        if (conflict) {
          throw new Error(`A subject with code '${formattedCode}' already exists in the system.`);
        }
        updatePayload.code = formattedCode;
      } else {
        const [current] = await db
          .select({
            id: subjects.id,
            name: subjects.name,
            levelCategory: subjects.levelCategory,
          })
          .from(subjects)
          .where(eq(subjects.id, id));
        if (!current) {
          throw new Error('Subject not found');
        }
        const otherRows = await db
          .select({ code: subjects.code })
          .from(subjects)
          .where(ne(subjects.id, id));
        const effectiveName = updatePayload.name || current.name;
        const effectiveLevel = updatePayload.levelCategory || current.levelCategory;
        updatePayload.code = generateSubjectCode(
          effectiveName,
          effectiveLevel,
          otherRows.map((r) => r.code),
        );
      }
    }

    const [updated] = await db
      .update(subjects)
      .set(updatePayload)
      .where(eq(subjects.id, id))
      .returning();

    return updated;
  }

  static async deleteSubject(id: string) {
    await db
      .update(subjects)
      .set({ deletedAt: new Date() })
      .where(eq(subjects.id, id));
    return true;
  }
}

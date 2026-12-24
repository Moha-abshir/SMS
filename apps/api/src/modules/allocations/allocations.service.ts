import { db } from '../../config/db.js';
import { classes, users, roles, subjects, teacherSubjectAllocations, userSubjects, systemSettings, yearEndPromotions, leadershipSeat, eq, and, ne, inArray, isNull, sql } from '@school/shared';

const GRADE_PROGRESSION = ['playgroup', 'pp1', 'pp2', ...Array.from({ length: 9 }, (_, i) => `grade${i + 1}`)];
const gradeKey = (name: string) => name.toLowerCase().replace(/\s+/g, '');
const isSelfContainedLevel = (levelCategory?: string | null) =>
  levelCategory === 'PPE' || levelCategory === 'LOWER_PRIMARY';
const isUpperLevel = (levelCategory?: string | null) =>
  levelCategory === 'UPPER_PRIMARY' || levelCategory === 'JUNIOR';

export interface SuggestedClassTeacher {
  teacherId: string;
  teacherName: string;
  previousClassId: string;
  previousClassName: string;
  previousLevelCategory: string;
  fromYear: number;
  crossesSectionBoundary: boolean;
}

const assignableClassTeacher = and(
  eq(users.isActive, true), isNull(users.deletedAt),
  sql`(${roles.name} NOT IN ('BURSAR','SECRETARY')
    OR EXISTS (SELECT 1 FROM user_subjects WHERE user_id = ${users.id})
    OR EXISTS (SELECT 1 FROM teacher_subject_allocations WHERE teacher_id = ${users.id} AND deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM classes WHERE class_teacher_id = ${users.id} AND deleted_at IS NULL))`,
);

export class AllocationsService {
  static async getCurrentAcademicYear() {
    const [settings] = await db.select().from(systemSettings).limit(1);
    return settings?.currentAcademicYear || 2026;
  }

  static async getAllocations(academicYear?: number) {
    const year = academicYear || (await this.getCurrentAcademicYear());

    // 1. Fetch all classes with their class teacher
    const classList = await db
      .select({
        class: classes,
        classTeacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          phoneNumber: users.phoneNumber,
        },
      })
      .from(classes)
      .leftJoin(users, eq(classes.classTeacherId, users.id))
      .where(isNull(classes.deletedAt))
      .orderBy(classes.numericOrder);

    // 2. Fetch all teachers for dropdown selection (including their roleName)
    const teachersList = await db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        phoneNumber: users.phoneNumber,
        roleName: roles.name,
      })
      .from(users)
      .leftJoin(roles, eq(users.roleId, roles.id))
      .where(assignableClassTeacher);

    // 3. Fetch all subjects
    const subjectsList = await db
      .select()
      .from(subjects)
      .where(isNull(subjects.deletedAt));

    // 4. Fetch teacher-subject qualifications
    const qualifications = await db.select().from(userSubjects);

    // 5. Fetch current subject allocations for the academic year
    const subjectAllocations = await db
      .select({
        allocation: teacherSubjectAllocations,
        teacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          phoneNumber: users.phoneNumber,
        },
        subject: subjects,
        class: classes,
      })
      .from(teacherSubjectAllocations)
      .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
      .innerJoin(subjects, eq(teacherSubjectAllocations.subjectId, subjects.id))
      .innerJoin(classes, eq(teacherSubjectAllocations.classId, classes.id))
      .where(
        and(
          eq(teacherSubjectAllocations.academicYear, year),
          isNull(teacherSubjectAllocations.deletedAt)
        )
      );

    // 6. Compute suggested class teachers from the promotion record entering this academic year
    const [promotion] = await db
      .select({
        fromYear: yearEndPromotions.fromYear,
        toYear: yearEndPromotions.toYear,
        placements: yearEndPromotions.placements,
        classTeachers: yearEndPromotions.classTeachers,
      })
      .from(yearEndPromotions)
      .where(eq(yearEndPromotions.toYear, year))
      .limit(1);

    const suggestedClassTeachers: Record<string, SuggestedClassTeacher> = {};
    if (promotion) {
      const assignedTeacherIds = new Set(
        classList.map((row) => row.class.classTeacherId).filter((id): id is string => Boolean(id)),
      );
      const upperSubjectTeacherIds = new Set(
        subjectAllocations
          .filter((sa) => isUpperLevel(sa.class.levelCategory))
          .map((sa) => sa.teacher.id),
      );
      const teacherById = new Map(teachersList.map((t) => [t.id, t]));
      const classById = new Map(classList.map((row) => [row.class.id, row.class]));
      const classIdByKey = new Map(classList.map((row) => [gradeKey(row.class.name), row.class.id]));
      const prevTeacherByClassId = new Map(
        (promotion.classTeachers ?? []).map((entry) => [entry.classId, entry.teacherId]),
      );
      const sourceByDestination = new Map<string, string>();
      for (const placement of promotion.placements ?? []) {
        if (placement.destinationId && !sourceByDestination.has(placement.destinationId)) {
          sourceByDestination.set(placement.destinationId, placement.classId);
        }
      }
      for (const row of classList) {
        if (sourceByDestination.has(row.class.id)) continue;
        const pos = GRADE_PROGRESSION.indexOf(gradeKey(row.class.name));
        if (pos > 0) {
          const prevId = classIdByKey.get(GRADE_PROGRESSION[pos - 1]);
          if (prevId) sourceByDestination.set(row.class.id, prevId);
        }
      }

      for (const row of classList) {
        if (row.class.classTeacherId) continue;
        const sourceClassId = sourceByDestination.get(row.class.id);
        if (!sourceClassId) continue;
        const prevTeacherId = prevTeacherByClassId.get(sourceClassId);
        if (!prevTeacherId || assignedTeacherIds.has(prevTeacherId)) continue;
        const teacher = teacherById.get(prevTeacherId);
        if (!teacher) continue;
        if (
          isSelfContainedLevel(row.class.levelCategory) &&
          (Boolean(leadershipSeat(teacher.roleName)) || upperSubjectTeacherIds.has(teacher.id))
        ) {
          continue;
        }
        const sourceClass = classById.get(sourceClassId);
        suggestedClassTeachers[row.class.id] = {
          teacherId: teacher.id,
          teacherName: `${teacher.firstName} ${teacher.lastName}`.trim(),
          previousClassId: sourceClassId,
          previousClassName: sourceClass?.name || 'Previous grade',
          previousLevelCategory: sourceClass?.levelCategory || '',
          fromYear: promotion.fromYear,
          crossesSectionBoundary: Boolean(sourceClass && sourceClass.levelCategory !== row.class.levelCategory),
        };
      }
    }

    return {
      academicYear: year,
      classes: classList,
      teachers: teachersList,
      subjects: subjectsList,
      qualifications,
      subjectAllocations,
      suggestedClassTeachers,
    };
  }

  static async assignClassTeacher(classId: string, teacherId?: string | null, academicYear?: number) {
    const year = academicYear || (await this.getCurrentAcademicYear());
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`allocation:${classId}:${year}`}, 0))`);

      await tx.execute(sql`SELECT set_config('school.class_teacher_allocation', 'on', true)`);
      const [targetClass] = await tx
        .select()
        .from(classes)
        .where(and(eq(classes.id, classId), isNull(classes.deletedAt)))
        .limit(1);
      if (!targetClass) throw new Error('Class not found');

      const normalizedTeacherId = teacherId && teacherId.trim() !== '' ? teacherId.trim() : null;
      if (normalizedTeacherId) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`class-teacher:${normalizedTeacherId}`}, 0))`);
        const [candidate] = await tx
          .select({
            id: users.id,
            firstName: users.firstName,
            lastName: users.lastName,
            roleName: roles.name,
          })
          .from(users)
          .innerJoin(roles, eq(roles.id, users.roleId))
          .where(and(eq(users.id, normalizedTeacherId), assignableClassTeacher));
        if (!candidate) throw new Error('Select an active staff member with teaching qualifications.');

        const [existingClass] = await tx
          .select({ id: classes.id, name: classes.name })
          .from(classes)
          .where(
            and(
              eq(classes.classTeacherId, normalizedTeacherId),
              ne(classes.id, classId),
              isNull(classes.deletedAt)
            )
          )
          .limit(1);
        if (existingClass) {
          throw new Error(
            `${candidate.firstName} ${candidate.lastName} is already the Class Teacher of ${existingClass.name}. Unassign them from ${existingClass.name} first.`
          );
        }

        if (isSelfContainedLevel(targetClass.levelCategory)) {
          const seatLabel = leadershipSeat(candidate.roleName);
          if (seatLabel) {
            throw new Error(
              `${candidate.firstName} ${candidate.lastName} (${seatLabel}) cannot be assigned as Class Teacher of ${targetClass.name}. Special/administrative roles can only be Class Teachers for Grades 4–9.`
            );
          }

          const upperAllocs = await tx
            .select({ className: classes.name })
            .from(teacherSubjectAllocations)
            .innerJoin(classes, eq(teacherSubjectAllocations.classId, classes.id))
            .where(
              and(
                eq(teacherSubjectAllocations.teacherId, normalizedTeacherId),
                eq(teacherSubjectAllocations.academicYear, year),
                isNull(teacherSubjectAllocations.deletedAt),
                isNull(classes.deletedAt),
                inArray(classes.levelCategory, ['UPPER_PRIMARY', 'JUNIOR'])
              )
            );
          if (upperAllocs.length > 0) {
            const classNames = [...new Set(upperAllocs.map((a) => a.className))].join(', ');
            throw new Error(
              `${candidate.firstName} ${candidate.lastName} already teaches subjects in ${classNames}. Reassign their Grades 4–9 subjects before assigning them as Class Teacher of ${targetClass.name}.`
            );
          }
        }
      }

    // 1. Update class teacher ID on classes table
      let updatedClass: typeof classes.$inferSelect | undefined;
      try {
        [updatedClass] = await tx
          .update(classes)
          .set({
            classTeacherId: normalizedTeacherId,
            updatedAt: new Date(),
          })
          .where(eq(classes.id, classId))
          .returning();
      } catch (err: any) {
        const code = err?.code ?? err?.cause?.code;
        const constraint = err?.constraint_name ?? err?.cause?.constraint_name;
        if (code === '23505' && constraint === 'classes_unique_active_class_teacher_uq') {
          throw new Error(
            'This teacher is already assigned as Class Teacher of another class. Unassign them from their current class first.'
          );
        }
        throw err;
      }

      if (!updatedClass) throw new Error('Class not found');

    // 2. CBC Rule: If class is PPE or LOWER_PRIMARY (Grades 1-3)
      if (isSelfContainedLevel(updatedClass.levelCategory)) {
        if (!normalizedTeacherId) {
          // Teacher unassigned: soft-delete auto-allocated subject records for this class in this academic year
          await tx
            .update(teacherSubjectAllocations)
            .set({ deletedAt: new Date(), updatedAt: new Date() })
            .where(
              and(
                eq(teacherSubjectAllocations.classId, classId),
                eq(teacherSubjectAllocations.academicYear, year),
                isNull(teacherSubjectAllocations.deletedAt)
              )
            );
        } else {
          const levelSubjects = await tx
            .select()
            .from(subjects)
            .where(
              and(
                eq(subjects.levelCategory, updatedClass.levelCategory),
                isNull(subjects.deletedAt)
              )
            );

          await tx.update(teacherSubjectAllocations).set({ deletedAt: new Date(), updatedAt: new Date() })
            .where(and(eq(teacherSubjectAllocations.classId, classId), eq(teacherSubjectAllocations.academicYear, year), isNull(teacherSubjectAllocations.deletedAt)));
          if (levelSubjects.length) await tx.insert(teacherSubjectAllocations).values(levelSubjects.map(subject => ({
            teacherId: normalizedTeacherId, classId, subjectId: subject.id, academicYear: year,
          }))).onConflictDoUpdate({ target: [teacherSubjectAllocations.academicYear, teacherSubjectAllocations.classId, teacherSubjectAllocations.subjectId, teacherSubjectAllocations.teacherId],
            set: { deletedAt: null, updatedAt: new Date() } });
        }
      }

      return updatedClass;

    });
  }

  static async assignSubjectTeacher(
    classId: string,
    subjectId: string,
    teacherId: string,
    academicYear?: number
  ) {
    const year = academicYear || (await this.getCurrentAcademicYear());
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`allocation:${classId}:${year}`}, 0))`);

      const [targetClass] = await tx
        .select()
        .from(classes)
        .where(and(eq(classes.id, classId), isNull(classes.deletedAt)))
        .limit(1);
      if (!targetClass) throw new Error('Class not found');

      if (isUpperLevel(targetClass.levelCategory)) {
        const [lowerClass] = await tx
          .select({ name: classes.name })
          .from(classes)
          .where(
            and(
              eq(classes.classTeacherId, teacherId),
              isNull(classes.deletedAt),
              inArray(classes.levelCategory, ['PPE', 'LOWER_PRIMARY'])
            )
          )
          .limit(1);
        if (lowerClass) {
          const [teacher] = await tx
            .select({ firstName: users.firstName, lastName: users.lastName })
            .from(users)
            .where(eq(users.id, teacherId))
            .limit(1);
          const teacherName = teacher ? `${teacher.firstName} ${teacher.lastName}` : 'This teacher';
          throw new Error(
            `Cannot allocate: ${teacherName} is the Class Teacher of ${lowerClass.name} (self-contained) and cannot teach Grades 4–9 subjects.`
          );
        }
      }

    // 1. Strict Qualification Validation: Teacher MUST be qualified in user_subjects
      const [qualification] = await tx
        .select()
        .from(userSubjects)
        .innerJoin(users, eq(users.id, userSubjects.userId))
        .where(and(eq(userSubjects.userId, teacherId), eq(userSubjects.subjectId, subjectId), eq(users.isActive, true), isNull(users.deletedAt)))
        .limit(1);

      if (!qualification) {
        const [teacher] = await tx.select().from(users).where(eq(users.id, teacherId)).limit(1);
        const [subject] = await tx.select().from(subjects).where(eq(subjects.id, subjectId)).limit(1);
        const teacherName = teacher ? `${teacher.firstName} ${teacher.lastName}` : 'This teacher';
        const subjectName = subject ? `${subject.name} (${subject.code})` : 'this subject';
        throw new Error(
          `Cannot allocate: ${teacherName} is not qualified/certified to teach ${subjectName}. Only certified subject specialists can be assigned.`
        );
      }

      await tx.update(teacherSubjectAllocations).set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(teacherSubjectAllocations.classId, classId), eq(teacherSubjectAllocations.subjectId, subjectId), eq(teacherSubjectAllocations.academicYear, year), isNull(teacherSubjectAllocations.deletedAt), sql`${teacherSubjectAllocations.teacherId} <> ${teacherId}::uuid`));
      const [created] = await tx.insert(teacherSubjectAllocations).values({ classId, subjectId, teacherId, academicYear: year })
        .onConflictDoUpdate({ target: [teacherSubjectAllocations.academicYear, teacherSubjectAllocations.classId, teacherSubjectAllocations.subjectId, teacherSubjectAllocations.teacherId], set: { deletedAt: null, updatedAt: new Date() } }).returning();

      return created;

    });
  }

  static async removeSubjectAllocation(id: string) {
    const [deleted] = await db
      .update(teacherSubjectAllocations)
      .set({ deletedAt: new Date() })
      .where(eq(teacherSubjectAllocations.id, id))
      .returning();

    return deleted;
  }
}

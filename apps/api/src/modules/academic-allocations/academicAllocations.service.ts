import { db } from '../../config/db.js';
import { isClassIncludedInExam } from '../exams/examScope.js';
import { lockExamSchedule } from '../exams/examScheduling.js';
import {
  invigilatorAllocations,
  markingAllocations,
  markSubmissions,
  examSessions,
  examinations,
  academicTerms,
  systemSettings,
  teacherLeaveRequests,
  classes,
  subjects,
  users,
  roles,
  userSubjects,
  teacherSubjectAllocations,
  eq,
  isNull,
  and,
  desc,
  inArray,
  ne,
  lte,
  gte,
  sql,
  examTimeRange,
  isSelfContainedClass,
} from '@school/shared';

function isLeaveUnreturned(notes?: string | null): boolean {
  if (!notes || !notes.startsWith('{')) return true;
  try {
    const parsed = JSON.parse(notes);
    return parsed?.isReturned !== true;
  } catch {
    return true;
  }
}

async function getActiveYear(reader: Pick<typeof db, 'select'> = db, examId?: string): Promise<number> {
  if (examId) {
    const [row] = await reader
      .select({ year: academicTerms.year })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(eq(examinations.id, examId))
      .limit(1);
    if (row?.year) return row.year;
  }
  const [settings] = await reader
    .select({ currentAcademicYear: systemSettings.currentAcademicYear })
    .from(systemSettings)
    .limit(1);
  return settings?.currentAcademicYear || new Date().getFullYear();
}

export class AcademicAllocationsService {
  // --- Invigilators ---
  static async getInvigilators(roleName?: string) {
    let query = db
      .select({
        allocation: invigilatorAllocations,
        session: examSessions,
        class: classes,
        teacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(invigilatorAllocations)
      .innerJoin(examSessions, eq(invigilatorAllocations.examSessionId, examSessions.id))
      .innerJoin(examinations, eq(examSessions.examId, examinations.id))
      .innerJoin(classes, eq(invigilatorAllocations.classId, classes.id))
      .innerJoin(users, eq(invigilatorAllocations.teacherId, users.id))
      .where(and(isNull(invigilatorAllocations.deletedAt), isNull(examSessions.deletedAt), isNull(examinations.deletedAt), roleName === 'DOS' ? undefined : inArray(examinations.status, ['APPROVED', 'LOCKED'])))
      .orderBy(desc(invigilatorAllocations.createdAt));

    return await query;
  }

  static async getAvailableInvigilators(examSessionId: string) {
    const [session] = await db
      .select({
        id: examSessions.id,
        examId: examSessions.examId,
        classId: examSessions.classId,
        sessionDate: examSessions.sessionDate,
        sessionTime: examSessions.sessionTime,
      })
      .from(examSessions)
      .where(and(eq(examSessions.id, examSessionId), isNull(examSessions.deletedAt)));
    if (!session) {
      throw Object.assign(new Error('Examination paper session not found.'), { status: 404 });
    }

    const activeYear = await getActiveYear(db, session.examId);
    const [allStaff, qualifiedRows, activeAllocRows, sameDateAllocs, leaveRows] = await Promise.all([
      db
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          roleName: roles.name,
        })
        .from(users)
        .leftJoin(roles, eq(users.roleId, roles.id))
        .where(and(eq(users.isActive, true), isNull(users.deletedAt)))
        .orderBy(users.firstName),
      db.select({ userId: userSubjects.userId }).from(userSubjects),
      db
        .select({ teacherId: teacherSubjectAllocations.teacherId })
        .from(teacherSubjectAllocations)
        .where(and(eq(teacherSubjectAllocations.academicYear, activeYear), isNull(teacherSubjectAllocations.deletedAt))),
      db
        .select({
          id: invigilatorAllocations.id,
          examSessionId: invigilatorAllocations.examSessionId,
          teacherId: invigilatorAllocations.teacherId,
          className: classes.name,
          sessionTime: examSessions.sessionTime,
        })
        .from(invigilatorAllocations)
        .innerJoin(examSessions, eq(invigilatorAllocations.examSessionId, examSessions.id))
        .innerJoin(examinations, eq(examSessions.examId, examinations.id))
        .innerJoin(classes, eq(invigilatorAllocations.classId, classes.id))
        .where(
          and(
            eq(examSessions.sessionDate, session.sessionDate),
            ne(examinations.status, 'LOCKED'),
            isNull(invigilatorAllocations.deletedAt),
            isNull(examSessions.deletedAt),
            isNull(examinations.deletedAt),
          ),
        ),
      db
        .select({
          teacherId: teacherLeaveRequests.teacherId,
          notes: teacherLeaveRequests.notes,
        })
        .from(teacherLeaveRequests)
        .where(
          and(
            eq(teacherLeaveRequests.status, 'APPROVED'),
            lte(teacherLeaveRequests.startDate, session.sessionDate),
            gte(teacherLeaveRequests.endDate, session.sessionDate),
            isNull(teacherLeaveRequests.deletedAt),
          ),
        ),
    ]);

    const teachingIds = new Set<string>([
      ...qualifiedRows.map((r) => r.userId),
      ...activeAllocRows.map((r) => r.teacherId),
    ]);
    const eligibleStaff = allStaff.filter(
      (u) => !['BURSAR', 'SECRETARY'].includes(u.roleName || '') || teachingIds.has(u.id),
    );

    const targetRange = examTimeRange(session.sessionTime);
    const conflictMap = new Map<string, string>();
    const assignedToThisSet = new Set<string>();
    const allocationIdByTeacher = new Map<string, string>();
    for (const alloc of sameDateAllocs) {
      if (alloc.examSessionId === examSessionId) {
        assignedToThisSet.add(alloc.teacherId);
        allocationIdByTeacher.set(alloc.teacherId, alloc.id);
        continue;
      }
      const otherRange = examTimeRange(alloc.sessionTime);
      if (targetRange.start < otherRange.end && targetRange.end > otherRange.start) {
        conflictMap.set(alloc.teacherId, `${alloc.className} (${alloc.sessionTime})`);
      }
    }

    const onLeaveSet = new Set<string>();
    for (const leave of leaveRows) {
      if (isLeaveUnreturned(leave.notes)) onLeaveSet.add(leave.teacherId);
    }

    return eligibleStaff.map((teacher) => {
      const assignedToThisSession = assignedToThisSet.has(teacher.id);
      const clash = conflictMap.get(teacher.id) || null;
      const onLeave = onLeaveSet.has(teacher.id);
      const isAvailable = !clash && !onLeave;
      return {
        id: teacher.id,
        firstName: teacher.firstName,
        lastName: teacher.lastName,
        email: teacher.email,
        roleName: teacher.roleName,
        allocationId: allocationIdByTeacher.get(teacher.id) || null,
        assignedToThisSession,
        isAvailable,
        assignedClass: clash,
        conflictReason: onLeave ? 'On approved leave' : clash ? `Clashes with ${clash}` : null,
      };
    });
  }

  static async assignInvigilator(data: {
    examSessionId: string;
    classId?: string;
    teacherId: string;
    replace?: boolean;
  }) {
    return db.transaction(async (tx) => {
      const [session] = await tx
        .select({
          id: examSessions.id,
          examId: examSessions.examId,
          classId: examSessions.classId,
          sessionDate: examSessions.sessionDate,
          sessionTime: examSessions.sessionTime,
        })
        .from(examSessions)
        .where(and(eq(examSessions.id, data.examSessionId), isNull(examSessions.deletedAt)));
      if (!session) throw new Error('Examination paper session not found.');

      const exam = await lockExamSchedule(tx, session.examId);
      const resolvedClassId = data.classId || session.classId;
      if (!resolvedClassId) throw new Error('Class ID is required for invigilator assignment.');
      if (session.classId && data.classId && data.classId !== session.classId) {
        throw new Error('Selected class does not match this examination paper session.');
      }
      const [targetClass] = await tx
        .select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder })
        .from(classes)
        .where(and(eq(classes.id, resolvedClassId), isNull(classes.deletedAt)));
      if (!targetClass) throw new Error('Class not found.');
      if (!isClassIncludedInExam(targetClass, exam.excludedClassIds)) {
        throw new Error(`${targetClass.name} is excluded from this examination.`);
      }

      // Validate teacher is active, non-deleted, and teaching-capable
      const [candidate] = await tx
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          roleName: roles.name,
        })
        .from(users)
        .leftJoin(roles, eq(users.roleId, roles.id))
        .where(and(eq(users.id, data.teacherId), eq(users.isActive, true), isNull(users.deletedAt)))
        .limit(1);
      if (!candidate) {
        throw new Error('Selected staff member is inactive or does not exist.');
      }
      if (candidate.roleName === 'BURSAR' || candidate.roleName === 'SECRETARY') {
        const activeYear = await getActiveYear(tx, session.examId);
        const [qual, alloc] = await Promise.all([
          tx.select({ userId: userSubjects.userId }).from(userSubjects).where(eq(userSubjects.userId, candidate.id)).limit(1),
          tx
            .select({ id: teacherSubjectAllocations.id })
            .from(teacherSubjectAllocations)
            .where(
              and(
                eq(teacherSubjectAllocations.teacherId, candidate.id),
                eq(teacherSubjectAllocations.academicYear, activeYear),
                isNull(teacherSubjectAllocations.deletedAt),
              ),
            )
            .limit(1),
        ]);
        if (!qual.length && !alloc.length) {
          throw new Error(
            `${candidate.firstName} ${candidate.lastName} (${candidate.roleName}) has no teaching subjects and cannot be assigned as an invigilator.`,
          );
        }
      }

      // Reject teachers on approved unreturned leave overlapping session.sessionDate
      const overlappingLeaves = await tx
        .select({ notes: teacherLeaveRequests.notes })
        .from(teacherLeaveRequests)
        .where(
          and(
            eq(teacherLeaveRequests.teacherId, candidate.id),
            eq(teacherLeaveRequests.status, 'APPROVED'),
            lte(teacherLeaveRequests.startDate, session.sessionDate),
            gte(teacherLeaveRequests.endDate, session.sessionDate),
            isNull(teacherLeaveRequests.deletedAt),
          ),
        );
      if (overlappingLeaves.some((l) => isLeaveUnreturned(l.notes))) {
        throw new Error(
          `${candidate.firstName} ${candidate.lastName} is on approved leave on ${session.sessionDate} and cannot invigilate.`,
        );
      }

      const targetRange = examTimeRange(session.sessionTime);

      // Conflict Check 1: is teacher already assigned to ANY other overlapping paper on the same date?
      const sameDateAllocs = await tx
        .select({
          id: invigilatorAllocations.id,
          examSessionId: invigilatorAllocations.examSessionId,
          className: classes.name,
          sessionTime: examSessions.sessionTime,
        })
        .from(invigilatorAllocations)
        .innerJoin(examSessions, eq(invigilatorAllocations.examSessionId, examSessions.id))
        .innerJoin(examinations, eq(examSessions.examId, examinations.id))
        .innerJoin(classes, eq(invigilatorAllocations.classId, classes.id))
        .where(
          and(
            eq(invigilatorAllocations.teacherId, data.teacherId),
            eq(examSessions.sessionDate, session.sessionDate),
            ne(invigilatorAllocations.examSessionId, data.examSessionId),
            ne(examinations.status, 'LOCKED'),
            isNull(invigilatorAllocations.deletedAt),
            isNull(examSessions.deletedAt),
            isNull(examinations.deletedAt),
          ),
        );

      for (const existing of sameDateAllocs) {
        const otherRange = examTimeRange(existing.sessionTime);
        if (targetRange.start < otherRange.end && targetRange.end > otherRange.start) {
          throw new Error(
            `Invigilator Conflict: This teacher is already assigned to supervise ${existing.className} (${existing.sessionTime}) on ${session.sessionDate}.`,
          );
        }
      }

      // Conflict Check 2: replace or reject existing invigilator on this session
      const existingClassAlloc = await tx
        .select({
          id: invigilatorAllocations.id,
          teacherId: invigilatorAllocations.teacherId,
          firstName: users.firstName,
          lastName: users.lastName,
        })
        .from(invigilatorAllocations)
        .innerJoin(users, eq(invigilatorAllocations.teacherId, users.id))
        .where(
          and(
            eq(invigilatorAllocations.examSessionId, data.examSessionId),
            eq(invigilatorAllocations.classId, resolvedClassId),
            isNull(invigilatorAllocations.deletedAt),
          ),
        );

      const others = existingClassAlloc.filter((a) => a.teacherId !== data.teacherId);
      if (others.length > 0) {
        if (data.replace) {
          await tx
            .update(invigilatorAllocations)
            .set({ deletedAt: new Date() })
            .where(inArray(invigilatorAllocations.id, others.map((o) => o.id)));
        } else {
          throw new Error(
            `Class Conflict: ${others[0].firstName} ${others[0].lastName} is already assigned to invigilate this class!`,
          );
        }
      }

      // Upsert so re-assigning a previously soft-deleted invigilator never throws 23505
      const [created] = await tx
        .insert(invigilatorAllocations)
        .values({
          examSessionId: data.examSessionId,
          classId: resolvedClassId,
          teacherId: data.teacherId,
        })
        .onConflictDoUpdate({
          target: [invigilatorAllocations.examSessionId, invigilatorAllocations.teacherId],
          set: { deletedAt: null, classId: resolvedClassId },
        })
        .returning();

      return created;
    });
  }

  static async removeInvigilator(id: string) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: invigilatorAllocations.id,
          examId: examSessions.examId,
        })
        .from(invigilatorAllocations)
        .innerJoin(examSessions, eq(invigilatorAllocations.examSessionId, examSessions.id))
        .where(and(eq(invigilatorAllocations.id, id), isNull(invigilatorAllocations.deletedAt)));
      if (!existing) {
        throw Object.assign(new Error('Invigilator assignment not found.'), { status: 404 });
      }
      await lockExamSchedule(tx, existing.examId);
      const [deleted] = await tx
        .update(invigilatorAllocations)
        .set({ deletedAt: new Date() })
        .where(eq(invigilatorAllocations.id, id))
        .returning();
      return deleted;
    });
  }

  // --- Marking Allocations ---
  static async getMarkingAllocations(roleName?: string) {
    return await db
      .select({
        allocation: markingAllocations,
        exam: examinations,
        subject: subjects,
        class: classes,
        teacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(markingAllocations)
      .innerJoin(examinations, eq(markingAllocations.examId, examinations.id))
      .innerJoin(subjects, eq(markingAllocations.subjectId, subjects.id))
      .innerJoin(classes, eq(markingAllocations.classId, classes.id))
      .innerJoin(users, eq(markingAllocations.teacherId, users.id))
      .where(and(isNull(markingAllocations.deletedAt), isNull(examinations.deletedAt), roleName === 'DOS' ? undefined : inArray(examinations.status, ['APPROVED', 'LOCKED'])))
      .orderBy(desc(markingAllocations.createdAt));
  }

  static async getEligibleMarkingTeachers(subjectId?: string, classId?: string, examId?: string) {
    const activeYear = await getActiveYear(db, examId);
    // 1. All active staff
    const allTeachers = await db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
      })
      .from(users)
      .where(and(eq(users.isActive, true), isNull(users.deletedAt)))
      .orderBy(users.firstName);

    // If single subject requested
    if (subjectId) {
      let classSubjectTeacherId: string | null = null;
      if (classId) {
        const [cur] = await db
          .select({ teacherId: teacherSubjectAllocations.teacherId })
          .from(teacherSubjectAllocations)
          .where(
            and(
              eq(teacherSubjectAllocations.subjectId, subjectId),
              eq(teacherSubjectAllocations.classId, classId),
              eq(teacherSubjectAllocations.academicYear, activeYear),
              isNull(teacherSubjectAllocations.deletedAt)
            )
          );
        if (cur) {
          classSubjectTeacherId = cur.teacherId;
        }
      }

      // 2. Qualified subject specialists from user_subjects
      const qualifiedUsers = await db
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        })
        .from(userSubjects)
        .innerJoin(users, eq(userSubjects.userId, users.id))
        .where(and(eq(userSubjects.subjectId, subjectId), eq(users.isActive, true), isNull(users.deletedAt)))
        .orderBy(users.firstName);

      // 3. Active teachers allocated to this subject across the school (active academic year)
      const teachingAllocations = await db
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        })
        .from(teacherSubjectAllocations)
        .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
        .where(
          and(
            eq(teacherSubjectAllocations.subjectId, subjectId),
            eq(teacherSubjectAllocations.academicYear, activeYear),
            isNull(teacherSubjectAllocations.deletedAt),
            eq(users.isActive, true),
            isNull(users.deletedAt),
          ),
        )
        .orderBy(users.firstName);

      const qualifiedIds = new Set(qualifiedUsers.map((u) => u.id));
      const teachingIds = new Set(teachingAllocations.map((u) => u.id));

      const result = allTeachers.map((t) => {
        let priority = 4;
        let qualificationReason = 'Faculty Teacher';
        let isBestMatch = false;
        let isQualified = false;

        // ONLY teachers who hold certification in user_subjects can be qualified examiners!
        if (qualifiedIds.has(t.id)) {
          isQualified = true;
          if (classSubjectTeacherId && t.id === classSubjectTeacherId) {
            priority = 1;
            qualificationReason = 'Class Subject Teacher (Best Match)';
            isBestMatch = true;
          } else if (teachingIds.has(t.id)) {
            priority = 2;
            qualificationReason = 'Certified Specialist (Teaching Other Classes)';
          } else {
            priority = 3;
            qualificationReason = 'Certified Subject Specialist';
          }
        }

        return {
          ...t,
          priority,
          qualificationReason,
          isBestMatch,
          isQualified,
        };
      });

      return result
        .filter((t) => t.isQualified)
        .sort((a, b) => a.priority - b.priority || a.firstName.localeCompare(b.firstName));
    }

    // BATCH MODE for an entire class:
    // 1. Class subject allocations for this class (active academic year)
    const classTeacherAllocs = classId
      ? await db
          .select({
            subjectId: teacherSubjectAllocations.subjectId,
            teacherId: teacherSubjectAllocations.teacherId,
          })
          .from(teacherSubjectAllocations)
          .where(
            and(
              eq(teacherSubjectAllocations.classId, classId),
              eq(teacherSubjectAllocations.academicYear, activeYear),
              isNull(teacherSubjectAllocations.deletedAt)
            )
          )
      : [];

    const classSubjTeacherMap = new Map<string, string>();
    classTeacherAllocs.forEach((a) => classSubjTeacherMap.set(a.subjectId, a.teacherId));

    // 2. Qualified subject specialists from user_subjects
    const allQualified = await db
      .select({
        subjectId: userSubjects.subjectId,
        teacherId: userSubjects.userId,
      })
      .from(userSubjects)
      .innerJoin(users, eq(userSubjects.userId, users.id))
      .where(and(eq(users.isActive, true), isNull(users.deletedAt)));

    const qualifiedBySubject = new Map<string, Set<string>>();
    allQualified.forEach((q) => {
      if (!qualifiedBySubject.has(q.subjectId)) qualifiedBySubject.set(q.subjectId, new Set());
      qualifiedBySubject.get(q.subjectId)!.add(q.teacherId);
    });

    // 3. Teachers allocated across school (active academic year, non-deleted)
    const allAllocated = await db
      .select({
        subjectId: teacherSubjectAllocations.subjectId,
        teacherId: teacherSubjectAllocations.teacherId,
      })
      .from(teacherSubjectAllocations)
      .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
      .where(
        and(
          eq(teacherSubjectAllocations.academicYear, activeYear),
          isNull(teacherSubjectAllocations.deletedAt),
          eq(users.isActive, true),
          isNull(users.deletedAt),
        ),
      );

    const allocatedBySubject = new Map<string, Set<string>>();
    allAllocated.forEach((a) => {
      if (!allocatedBySubject.has(a.subjectId)) allocatedBySubject.set(a.subjectId, new Set());
      allocatedBySubject.get(a.subjectId)!.add(a.teacherId);
    });

    const allDbSubjects = await db.select({ id: subjects.id }).from(subjects).where(isNull(subjects.deletedAt));
    const bySubject: Record<string, any[]> = {};

    allDbSubjects.forEach((s) => {
      const classTeacherId = classSubjTeacherMap.get(s.id);
      const qSet = qualifiedBySubject.get(s.id) || new Set<string>();
      const aSet = allocatedBySubject.get(s.id) || new Set<string>();

      const subjectTeachers = allTeachers
        .map((t) => {
          let priority = 4;
          let qualificationReason = 'Faculty Teacher';
          let isBestMatch = false;
          let isQualified = false;

          // ONLY teachers who hold certification in user_subjects can be qualified examiners!
          if (qSet.has(t.id)) {
            isQualified = true;
            if (classTeacherId && t.id === classTeacherId) {
              priority = 1;
              qualificationReason = 'Class Subject Teacher (Best Match)';
              isBestMatch = true;
            } else if (aSet.has(t.id)) {
              priority = 2;
              qualificationReason = 'Certified Specialist (Teaching Other Classes)';
            } else {
              priority = 3;
              qualificationReason = 'Certified Subject Specialist';
            }
          }

          return {
            ...t,
            priority,
            qualificationReason,
            isBestMatch,
            isQualified,
          };
        })
        .filter((t) => t.isQualified)
        .sort((a, b) => a.priority - b.priority || a.firstName.localeCompare(b.firstName));

      bySubject[s.id] = subjectTeachers;
    });

    return {
      bySubject,
    };
  }

  // --- Pre-Primary & Lower Primary (PP1 - Grade 3) Self-Contained Marking Roster ---
  static async getSelfContainedRoster() {
    // 1. Fetch PP1, PP2, Grade 1, Grade 2, Grade 3 classes
    const classesList = await db
      .select({
        class: classes,
        classTeacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(classes)
      .leftJoin(users, eq(classes.classTeacherId, users.id))
      .where(
        and(
          inArray(classes.levelCategory, ['PPE', 'LOWER_PRIMARY']),
          isNull(classes.deletedAt)
        )
      )
      .orderBy(classes.numericOrder);

    // 2. Fetch all subjects for PPE and LOWER_PRIMARY
    const subjectsList = await db
      .select()
      .from(subjects)
      .where(
        and(
          inArray(subjects.levelCategory, ['PPE', 'LOWER_PRIMARY']),
          isNull(subjects.deletedAt)
        )
      )
      .orderBy(subjects.name);

    return classesList.map((item) => ({
      ...item,
      subjects: subjectsList.filter((s) => s.levelCategory === item.class.levelCategory),
    }));
  }

  static async assignMarking(data: {
    examId: string;
    subjectId: string;
    classId: string;
    teacherId: string;
  }) {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`marking:${data.examId}:${data.classId}:${data.subjectId}`}, 0))`,
      );

      const [targetClass] = await tx
        .select()
        .from(classes)
        .where(and(eq(classes.id, data.classId), isNull(classes.deletedAt)));
      if (!targetClass) {
        throw new Error('Class not found');
      }

      const [targetExam] = await tx
        .select({
          id: examinations.id,
          status: examinations.status,
          excludedClassIds: examinations.excludedClassIds,
        })
        .from(examinations)
        .where(and(eq(examinations.id, data.examId), isNull(examinations.deletedAt)));
      if (!targetExam) {
        throw new Error('Examination not found');
      }
      if (targetExam.status === 'LOCKED') {
        throw new Error('This examination has concluded. Marking allocations can no longer be changed.');
      }
      if (!isClassIncludedInExam(targetClass, targetExam.excludedClassIds)) {
        throw new Error(`${targetClass.name} is excluded from this examination.`);
      }
      if (isSelfContainedClass(targetClass)) {
        throw new Error(
          `Automated Marking Notice: ${targetClass.name} is a Pre-Primary/Lower Primary class. All subjects are marked exclusively by the assigned Class Teacher.`
        );
      }

      const [targetSubject] = await tx
        .select({ id: subjects.id, name: subjects.name, levelCategory: subjects.levelCategory })
        .from(subjects)
        .where(and(eq(subjects.id, data.subjectId), isNull(subjects.deletedAt)));
      if (!targetSubject) {
        throw new Error('Subject not found');
      }
      if (targetSubject.levelCategory !== targetClass.levelCategory) {
        throw new Error(
          `${targetSubject.name} does not belong to ${targetClass.name}'s level (${targetClass.levelCategory}).`,
        );
      }

      // Verify teacher is active, non-deleted, and certified in user_subjects for this subject
      const [qual] = await tx
        .select({ userId: userSubjects.userId })
        .from(userSubjects)
        .innerJoin(users, eq(userSubjects.userId, users.id))
        .where(
          and(
            eq(userSubjects.userId, data.teacherId),
            eq(userSubjects.subjectId, data.subjectId),
            eq(users.isActive, true),
            isNull(users.deletedAt),
          ),
        )
        .limit(1);

      if (!qual) {
        throw new Error('Selected teacher is inactive or not certified/qualified to examine or mark this subject.');
      }

      // Check if class + subject + exam is already allocated
      const [existing] = await tx
        .select({
          id: markingAllocations.id,
          teacherId: markingAllocations.teacherId,
        })
        .from(markingAllocations)
        .where(
          and(
            eq(markingAllocations.examId, data.examId),
            eq(markingAllocations.subjectId, data.subjectId),
            eq(markingAllocations.classId, data.classId),
            isNull(markingAllocations.deletedAt)
          )
        );

      if (existing) {
        if (existing.teacherId === data.teacherId) {
          return existing;
        }
        // Soft-delete old and insert new so notification triggers fire for both old & new examiner
        await tx
          .update(markingAllocations)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(eq(markingAllocations.id, existing.id));
      }

      const [created] = await tx
        .insert(markingAllocations)
        .values({
          examId: data.examId,
          subjectId: data.subjectId,
          classId: data.classId,
          teacherId: data.teacherId,
        })
        .returning();

      return created;
    });
  }

  static async removeMarking(id: string) {
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: markingAllocations.id,
          examStatus: examinations.status,
        })
        .from(markingAllocations)
        .innerJoin(examinations, eq(markingAllocations.examId, examinations.id))
        .where(and(eq(markingAllocations.id, id), isNull(markingAllocations.deletedAt)));
      if (!existing) {
        throw Object.assign(new Error('Marking allocation not found.'), { status: 404 });
      }
      if (existing.examStatus === 'LOCKED') {
        throw new Error('This examination has concluded. Marking allocations can no longer be removed.');
      }
      const [deleted] = await tx
        .update(markingAllocations)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(markingAllocations.id, id))
        .returning();
      return deleted;
    });
  }

  static async autoAssignMarking(data: { examId: string; classId?: string; overwrite?: boolean }) {
    return db.transaction(async (tx) => {
      const [exam] = await tx
        .select({
          id: examinations.id,
          title: examinations.title,
          status: examinations.status,
          startDate: examinations.startDate,
          endDate: examinations.endDate,
          excludedClassIds: examinations.excludedClassIds,
        })
        .from(examinations)
        .where(and(eq(examinations.id, data.examId), isNull(examinations.deletedAt)));

      if (!exam) {
        throw Object.assign(new Error('Examination not found.'), { status: 404 });
      }
      if (exam.status === 'LOCKED') {
        throw Object.assign(new Error('This examination has concluded. Marking allocations can no longer be changed.'), { status: 400 });
      }

      const activeYear = await getActiveYear(tx, exam.id);
      const allClasses = await tx
        .select()
        .from(classes)
        .where(isNull(classes.deletedAt))
        .orderBy(classes.numericOrder);

      let targetClasses = allClasses.filter(
        (c) => !isSelfContainedClass(c) && isClassIncludedInExam(c, exam.excludedClassIds),
      );
      if (data.classId) {
        const chosen = allClasses.find((c) => c.id === data.classId);
        if (!chosen) {
          throw Object.assign(new Error('Class not found.'), { status: 404 });
        }
        if (isSelfContainedClass(chosen)) {
          throw Object.assign(
            new Error(`${chosen.name} is a Pre-Primary/Lower Primary class marked automatically by its Class Teacher.`),
            { status: 400 },
          );
        }
        if (!isClassIncludedInExam(chosen, exam.excludedClassIds)) {
          throw Object.assign(new Error(`${chosen.name} is excluded from this examination.`), { status: 400 });
        }
        targetClasses = [chosen];
      }

      if (targetClasses.length === 0) {
        return {
          assigned: 0,
          reassigned: 0,
          alreadyAssigned: 0,
          skippedOnLeave: 0,
          skippedNoTeacher: 0,
          skippedHasMarks: 0,
          onLeaveDetails: [] as Array<{ className: string; subjectName: string; teacherName: string }>,
        };
      }

      const targetClassIds = targetClasses.map((c) => c.id);
      const levelCategories = [...new Set(targetClasses.map((c) => c.levelCategory))];
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
      const windowStart = exam.startDate || today;
      const windowEnd = exam.endDate || exam.startDate || today;

      const [
        allSubjects,
        subjectAllocs,
        certifications,
        existingAllocs,
        existingSubs,
        leaveRows,
      ] = await Promise.all([
        tx
          .select({ id: subjects.id, name: subjects.name, levelCategory: subjects.levelCategory })
          .from(subjects)
          .where(and(inArray(subjects.levelCategory, levelCategories), isNull(subjects.deletedAt)))
          .orderBy(subjects.name),
        tx
          .select({
            classId: teacherSubjectAllocations.classId,
            subjectId: teacherSubjectAllocations.subjectId,
            teacherId: teacherSubjectAllocations.teacherId,
            firstName: users.firstName,
            lastName: users.lastName,
            isActive: users.isActive,
            userDeletedAt: users.deletedAt,
          })
          .from(teacherSubjectAllocations)
          .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
          .where(
            and(
              inArray(teacherSubjectAllocations.classId, targetClassIds),
              eq(teacherSubjectAllocations.academicYear, activeYear),
              isNull(teacherSubjectAllocations.deletedAt),
            ),
          ),
        tx
          .select({ userId: userSubjects.userId, subjectId: userSubjects.subjectId })
          .from(userSubjects),
        tx
          .select({
            id: markingAllocations.id,
            classId: markingAllocations.classId,
            subjectId: markingAllocations.subjectId,
            teacherId: markingAllocations.teacherId,
          })
          .from(markingAllocations)
          .where(
            and(
              eq(markingAllocations.examId, exam.id),
              inArray(markingAllocations.classId, targetClassIds),
              isNull(markingAllocations.deletedAt),
            ),
          ),
        tx
          .select({
            classId: markSubmissions.classId,
            subjectId: markSubmissions.subjectId,
          })
          .from(markSubmissions)
          .where(
            and(
              eq(markSubmissions.examId, exam.id),
              inArray(markSubmissions.classId, targetClassIds),
              isNull(markSubmissions.deletedAt),
            ),
          ),
        tx
          .select({
            teacherId: teacherLeaveRequests.teacherId,
            notes: teacherLeaveRequests.notes,
          })
          .from(teacherLeaveRequests)
          .where(
            and(
              eq(teacherLeaveRequests.status, 'APPROVED'),
              lte(teacherLeaveRequests.startDate, windowEnd),
              gte(teacherLeaveRequests.endDate, windowStart),
              isNull(teacherLeaveRequests.deletedAt),
            ),
          ),
      ]);

      const onLeaveTeacherIds = new Set(
        leaveRows.filter((l) => isLeaveUnreturned(l.notes)).map((l) => l.teacherId),
      );
      const certSet = new Set(certifications.map((c) => `${c.userId}:${c.subjectId}`));
      const subjectAllocMap = new Map(subjectAllocs.map((a) => [`${a.classId}:${a.subjectId}`, a]));
      const existingAllocMap = new Map(existingAllocs.map((a) => [`${a.classId}:${a.subjectId}`, a]));
      const hasMarksSet = new Set(existingSubs.map((s) => `${s.classId}:${s.subjectId}`));

      let assigned = 0;
      let reassigned = 0;
      let alreadyAssigned = 0;
      let skippedOnLeave = 0;
      let skippedNoTeacher = 0;
      let skippedHasMarks = 0;
      const onLeaveDetails: Array<{ className: string; subjectName: string; teacherName: string }> = [];

      for (const cls of targetClasses) {
        const classSubjects = allSubjects.filter((subj) => subj.levelCategory === cls.levelCategory);
        for (const subj of classSubjects) {
          const key = `${cls.id}:${subj.id}`;
          const existing = existingAllocMap.get(key);

          if (existing && !data.overwrite) {
            alreadyAssigned++;
            continue;
          }
          if (existing && data.overwrite && hasMarksSet.has(key)) {
            skippedHasMarks++;
            continue;
          }

          const alloc = subjectAllocMap.get(key);
          if (!alloc || !alloc.isActive || alloc.userDeletedAt || !certSet.has(`${alloc.teacherId}:${subj.id}`)) {
            skippedNoTeacher++;
            continue;
          }

          const teacherName = `${alloc.firstName} ${alloc.lastName}`.trim();
          if (onLeaveTeacherIds.has(alloc.teacherId)) {
            skippedOnLeave++;
            onLeaveDetails.push({
              className: cls.name,
              subjectName: subj.name,
              teacherName,
            });
            continue;
          }

          if (existing) {
            if (existing.teacherId === alloc.teacherId) {
              alreadyAssigned++;
              continue;
            }
            await tx
              .update(markingAllocations)
              .set({ deletedAt: new Date(), updatedAt: new Date() })
              .where(eq(markingAllocations.id, existing.id));
            await tx.insert(markingAllocations).values({
              examId: exam.id,
              classId: cls.id,
              subjectId: subj.id,
              teacherId: alloc.teacherId,
            });
            reassigned++;
          } else {
            await tx.insert(markingAllocations).values({
              examId: exam.id,
              classId: cls.id,
              subjectId: subj.id,
              teacherId: alloc.teacherId,
            });
            assigned++;
          }
        }
      }

      return {
        assigned,
        reassigned,
        alreadyAssigned,
        skippedOnLeave,
        skippedNoTeacher,
        skippedHasMarks,
        onLeaveDetails,
      };
    });
  }
}


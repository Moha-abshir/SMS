import { getExamRoster } from '../exams/examRoster.js';
import { isClassIncludedInExam } from '../exams/examScope.js';
import { isAssignedTeachingRole } from '@school/shared';
import { publishedExam, writableExam } from '../exams/examAccess.js';
import type { AuthenticatedUser } from '../../middleware/auth.js';
import { db } from '../../config/db.js';
import {
  markSubmissions,
  classes,
  subjects,
  users,
  examinations,
  academicTerms,
  examScores,
  teacherSubjectAllocations,
  markingAllocations,
  examSessions,
  teacherLeaveRequests,
  calculateCbcRubric,
  calculateJuniorPoints,
  isJuniorSecondaryClass,
  eq,
  ne,
  inArray,
  and,
  or,
  isNull,
  isNotNull,
  desc,
  sql,
} from '@school/shared';
import { LeaveRequestsService } from '../leave-requests/leaveRequests.service.js';

const LEADERSHIP_ROLES = ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'];

function isReviewerOrLeader(actor?: Pick<AuthenticatedUser, 'roleName' | 'delegatedPermissions' | 'permissions'> | string) {
  if (!actor) return false;
  if (typeof actor === 'string') return LEADERSHIP_ROLES.includes(actor);
  if (LEADERSHIP_ROLES.includes(actor.roleName)) return true;
  const delegated = actor.delegatedPermissions || [];
  if (delegated.includes('marks:review') || delegated.includes('marks:approve')) return true;
  if (actor.roleName !== 'SECRETARY') {
    const perms = actor.permissions || [];
    if (perms.includes('marks:review') || perms.includes('marks:approve')) return true;
  }
  return false;
}

async function getExamAcademicYear(examId: string, reader: Pick<typeof db, 'select'> = db): Promise<number | null> {
  const [row] = await reader
    .select({ year: academicTerms.year })
    .from(examinations)
    .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
    .where(eq(examinations.id, examId))
    .limit(1);
  return row?.year ?? null;
}

async function getActiveStandInsByOriginalTeacher(
  teacherIds: string[],
  reader: Pick<typeof db, 'select'> = db,
) {
  const map = new Map<string, { id: string; firstName: string; lastName: string; email: string | null; phoneNumber: string | null }>();
  const uniqueIds = [...new Set(teacherIds.filter(Boolean))];
  if (!uniqueIds.length) return map;

  const leaveRows = await reader
    .select({
      teacherId: teacherLeaveRequests.teacherId,
      notes: teacherLeaveRequests.notes,
    })
    .from(teacherLeaveRequests)
    .where(
      and(
        inArray(teacherLeaveRequests.teacherId, uniqueIds),
        eq(teacherLeaveRequests.status, 'APPROVED'),
        sql`${teacherLeaveRequests.startDate} <= (now() AT TIME ZONE 'Africa/Nairobi')::date`,
        isNull(teacherLeaveRequests.deletedAt),
      ),
    )
    .orderBy(desc(teacherLeaveRequests.createdAt));

  const standInIdByOriginal = new Map<string, string>();
  for (const row of leaveRows) {
    if (standInIdByOriginal.has(row.teacherId)) continue;
    let parsed: any = {};
    try {
      if (row.notes && row.notes.startsWith('{')) parsed = JSON.parse(row.notes);
    } catch {
      continue;
    }
    if (parsed && parsed.isReturned !== true && typeof parsed.standingInTeacherId === 'string' && parsed.standingInTeacherId) {
      standInIdByOriginal.set(row.teacherId, parsed.standingInTeacherId);
    }
  }
  const standInIds = [...new Set(standInIdByOriginal.values())];
  if (!standInIds.length) return map;

  const standInUsers = await reader
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      phoneNumber: users.phoneNumber,
    })
    .from(users)
    .where(inArray(users.id, standInIds));
  const usersById = new Map(standInUsers.map((u) => [u.id, u]));
  for (const [origId, subId] of standInIdByOriginal.entries()) {
    const subUser = usersById.get(subId);
    if (subUser) map.set(origId, subUser);
  }
  return map;
}

function computeGradeMetrics(marksObtained: number, maxMarks: number = 100, isJunior: boolean) {
  const percentage = maxMarks > 0 ? (marksObtained / maxMarks) * 100 : marksObtained;
  if (isJunior) {
    const juniorPoints = calculateJuniorPoints(marksObtained, maxMarks);
    return { percentage, cbcRubricLevel: null, juniorPoints };
  } else {
    const rubricResult = calculateCbcRubric(marksObtained, maxMarks);
    return { percentage, cbcRubricLevel: rubricResult.code, juniorPoints: null };
  }
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function persistExamScores(tx: Transaction, examId: string, classId: string, subjectId: string,
  scores: Array<{ studentId: string; marksObtained: number | string | null; maxMarks?: number; isAbsent?: boolean }>,
  userId: string, isJunior: boolean) {
  const ids = scores.map(s => s.studentId);
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate learners in marksheet');
  const candidateIds = new Set((await getExamRoster(examId, classId, tx)).map((learner) => learner.id));
  if (ids.some((id) => !candidateIds.has(id))) throw new Error('Marksheet contains learners outside the examination roster');
  const clearedIds: string[] = [];
  const values = scores.flatMap((item): Array<typeof examScores.$inferInsert> => {
    const maxMarks = item.maxMarks ?? 100;
    if (!Number.isInteger(maxMarks) || maxMarks < 1 || maxMarks > 999) {
      throw new Error('Invalid maximum marks (maxMarks must be an integer between 1 and 999).');
    }
    if (item.isAbsent === true) {
      return [{ examId, studentId: item.studentId, subjectId, marksObtained: null, maxMarks, isAbsent: true,
        cbcRubricLevel: null, juniorPoints: null, teacherRemarks: null, enteredById: userId }];
    }
    if (item.marksObtained === null || item.marksObtained === '' || item.marksObtained === undefined) {
      clearedIds.push(item.studentId);
      return [];
    }
    const mark = Number(item.marksObtained);
    if (!Number.isFinite(mark) || mark < 0 || mark > maxMarks) {
      throw new Error('Invalid mark or maximum marks (maxMarks must be an integer between 1 and 999).');
    }
    const { cbcRubricLevel, juniorPoints } = computeGradeMetrics(mark, maxMarks, isJunior);
    return [{ examId, studentId: item.studentId, subjectId, marksObtained: mark.toFixed(2), maxMarks, isAbsent: false,
      cbcRubricLevel, juniorPoints, teacherRemarks: null, enteredById: userId }];
  });
  if (clearedIds.length) {
    await tx.delete(examScores).where(
      and(
        eq(examScores.examId, examId),
        eq(examScores.subjectId, subjectId),
        inArray(examScores.studentId, clearedIds),
      ),
    );
  }
  if (values.length) await tx.insert(examScores).values(values).onConflictDoUpdate({
    target: [examScores.examId, examScores.studentId, examScores.subjectId],
    set: { marksObtained: sql`excluded.marks_obtained`, maxMarks: sql`excluded.max_marks`,
      isAbsent: sql`excluded.is_absent`,
      cbcRubricLevel: sql`excluded.cbc_rubric_level`, juniorPoints: sql`excluded.junior_points`,
      teacherRemarks: null, enteredById: userId, updatedAt: new Date() },
  });
}

export class MarkSubmissionsService {
  static async getSubmissions(filterStatus?: string) {
    const conditions = [
      isNull(markSubmissions.deletedAt),
      isNull(examinations.deletedAt),
      inArray(examinations.status, ['APPROVED', 'LOCKED']),
      or(isNotNull(markSubmissions.forwardedToDeputyAt), eq(examinations.status, 'LOCKED')),
    ];
    if (filterStatus && ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'CORRECTION_REQUESTED', 'RESUBMITTED', 'APPROVED', 'LOCKED'].includes(filterStatus)) {
      conditions.push(eq(markSubmissions.status, filterStatus as any));
    }
    const list = await db
      .select({
        submission: markSubmissions,
        class: classes,
        subject: subjects,
        submittedBy: {
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(markSubmissions)
      .innerJoin(examinations, eq(markSubmissions.examId, examinations.id))
      .innerJoin(classes, eq(markSubmissions.classId, classes.id))
      .innerJoin(subjects, eq(markSubmissions.subjectId, subjects.id))
      .innerJoin(users, eq(markSubmissions.teacherId, users.id))
      .where(and(...conditions))
      .orderBy(desc(markSubmissions.updatedAt));

    return list;
  }

  /**
   * Generates a hierarchical class-by-class review summary for the Deputy Head.
   * Lists each class stream, assigned Class Teacher, and submission status of all subject papers.
   */
  static async getClassesReviewOverview(examId: string | undefined, actor: AuthenticatedUser, classId?: string) {
    if (!examId) {
      const [latest] = await db.select({ id: examinations.id }).from(examinations)
        .where(and(isNull(examinations.deletedAt), inArray(examinations.status, ['APPROVED', 'LOCKED'])))
        .orderBy(desc(examinations.createdAt)).limit(1);
      if (!latest) return [];
      examId = latest.id;
    }
    const examination = await publishedExam(examId);
    const leadership = isReviewerOrLeader(actor);
    if (!leadership && !isAssignedTeachingRole(actor.roleName)) throw Object.assign(new Error('Review access denied'), { status: 403 });
    const assigned = leadership ? [] : await db.select({ id: classes.id }).from(classes).where(eq(classes.classTeacherId, actor.id));
    const delegations = leadership ? [] : await LeaveRequestsService.getActiveStandInDelegationsForTeacher(actor.id);
    const allowedClassIds = [...new Set([
      ...assigned.map(c => c.id),
      ...delegations.map(d => d.assignedClass.id),
    ])];
    if (classId && !leadership && !allowedClassIds.includes(classId)) return [];
    const classScope = classId ? [classId] : leadership ? undefined : allowedClassIds;
    // 1. Fetch participating classes ordered by numericOrder (excludes Playgroup and Term 3 excluded classes)
    const rawClasses = await db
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
      .where(and(isNull(classes.deletedAt), classScope && inArray(classes.id, classScope)))
      .orderBy(classes.numericOrder);
    const allClasses = rawClasses.filter((row) =>
      isClassIncludedInExam(row.class, examination.excludedClassIds),
    );

    // 2. Fetch all subjects
    const allSubjects = await db
      .select()
      .from(subjects)
      .where(isNull(subjects.deletedAt))
      .orderBy(subjects.name);

    // 3. Fetch submissions matching examId (or all if not specified)
    const baseConditions = [isNull(markSubmissions.deletedAt)];
    if (classScope) baseConditions.push(inArray(markSubmissions.classId, classScope));
    if (examId) {
      baseConditions.push(eq(markSubmissions.examId, examId));
    }

    const submissions = await db
      .select({
        submission: markSubmissions,
        class: classes,
        subject: subjects,
        submittedBy: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          phoneNumber: users.phoneNumber,
        },
      })
      .from(markSubmissions)
      .innerJoin(classes, eq(markSubmissions.classId, classes.id))
      .innerJoin(subjects, eq(markSubmissions.subjectId, subjects.id))
      .innerJoin(users, eq(markSubmissions.teacherId, users.id))
      .where(and(...baseConditions));

    // Group submissions by classId
    const subMapByClass = new Map<string, any[]>();
    for (const s of submissions) {
      const arr = subMapByClass.get(s.class.id) || [];
      arr.push(s);
      subMapByClass.set(s.class.id, arr);
    }

    // 2b. Fetch teacher allocations (teacherSubjectAllocations & markingAllocations) scoped to exam year
    const examAcademicYear = await getExamAcademicYear(examId);
    const [regularAllocs, examMarkingAllocs, standInByTeacher] = await Promise.all([
      db
        .select({
          classId: teacherSubjectAllocations.classId,
          subjectId: teacherSubjectAllocations.subjectId,
          teacher: {
            id: users.id,
            firstName: users.firstName,
            lastName: users.lastName,
            email: users.email,
            phoneNumber: users.phoneNumber,
          },
        })
        .from(teacherSubjectAllocations)
        .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
        .where(
          and(
            isNull(teacherSubjectAllocations.deletedAt),
            examAcademicYear !== null ? eq(teacherSubjectAllocations.academicYear, examAcademicYear) : undefined,
            classScope && inArray(teacherSubjectAllocations.classId, classScope),
          ),
        ),
      examId
        ? db
            .select({
              classId: markingAllocations.classId,
              subjectId: markingAllocations.subjectId,
              teacher: {
                id: users.id,
                firstName: users.firstName,
                lastName: users.lastName,
                email: users.email,
                phoneNumber: users.phoneNumber,
              },
            })
            .from(markingAllocations)
            .innerJoin(users, eq(markingAllocations.teacherId, users.id))
            .where(
              and(
                eq(markingAllocations.examId, examId),
                isNull(markingAllocations.deletedAt),
                classScope && inArray(markingAllocations.classId, classScope)
              )
            )
        : Promise.resolve([]),
      getActiveStandInsByOriginalTeacher(
        allClasses.map((row) => row.class.classTeacherId || '').filter(Boolean),
      ),
    ]);

    const allocMap = new Map<string, any>();
    for (const a of regularAllocs) {
      allocMap.set(`${a.classId}-${a.subjectId}`, a.teacher);
    }
    for (const ma of examMarkingAllocs) {
      allocMap.set(`${ma.classId}-${ma.subjectId}`, ma.teacher);
    }

    const scheduled = await db.select({ classId: examSessions.classId, subjectId: examSessions.subjectId })
      .from(examSessions).where(and(eq(examSessions.examId, examId), isNull(examSessions.deletedAt), classScope && inArray(examSessions.classId, classScope)));
    const expectedPairs = new Set(scheduled.map(row => `${row.classId}:${row.subjectId}`));
    // Combine into class overview
    return allClasses.map(({ class: cls, classTeacher }) => {
      // Subjects for this class's levelCategory
      const classSubjects = allSubjects.filter(
        (sub) =>
          expectedPairs.has(`${cls.id}:${sub.id}`)
      );

      const classSubs = subMapByClass.get(cls.id) || [];
      const subMap = new Map<string, any>();
      classSubs.forEach((s) => subMap.set(s.subject.id, s));

      const papers = classSubjects.map((sub) => {
        const subData = subMap.get(sub.id);
        const allocatedTeacher = allocMap.get(`${cls.id}-${sub.id}`) || null;
        return {
          subjectId: sub.id,
          subjectName: sub.name,
          subjectCode: sub.code,
          submissionId: subData?.submission?.id || null,
          status: subData?.submission?.status || 'NOT_STARTED',
          submittedBy: subData?.submittedBy || allocatedTeacher || null,
          allocatedTeacher: subData?.submittedBy || allocatedTeacher || null,
          submittedAt: subData?.submission?.submittedAt || null,
          forwardedToDeputyAt: subData?.submission?.forwardedToDeputyAt || null,
          reviewedAt: subData?.submission?.reviewedAt || null,
          correctionReason: subData?.submission?.correctionReason || null,
        };
      });

      const totalExpected = classSubjects.length;
      const submittedCount = papers.filter((p) =>
        ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'LOCKED'].includes(p.status),
      ).length;
      const lockedCount = papers.filter((p) => p.status === 'LOCKED').length;
      // Archived exams predate explicit forwarding records; keep their locked papers readable.
      const isReceived = totalExpected > 0 && papers.every(p =>
        (examination.status === 'LOCKED' || p.forwardedToDeputyAt) && ['LOCKED', 'APPROVED'].includes(p.status));

      const overallStatus: 'AWAITING' | 'RECEIVED' = isReceived ? 'RECEIVED' : 'AWAITING';

      const standIn = cls.classTeacherId ? standInByTeacher.get(cls.classTeacherId) : undefined;
      const effectiveClassTeacher = standIn || (classTeacher?.id ? classTeacher : null);
      return {
        class: cls,
        classTeacher: effectiveClassTeacher,
        totalExpected,
        submittedCount,
        lockedCount,
        isReceived,
        isPermanentlyLocked: isReceived,
        overallStatus,
        papers: isReceived
          ? papers
          : papers.map((p) => ({
              ...p,
              submissionId: null, // Gate access: deputy cannot view marks until CT submits
            })),
      };
    });
  }

  static async submitClassToDeputy(classId: string, examId: string, userId: string, userRole?: string) {
    return db.transaction(async tx => {
      const exam = await writableExam(tx, examId);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`notification-exam-forward:${examId}`}, 0))`);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${examId}:${classId}`}, 0))`);

      const isClassTeacher = await LeaveRequestsService.isEffectiveClassTeacher(userId, classId, tx);

      if (!isAssignedTeachingRole(userRole) && !LEADERSHIP_ROLES.includes(userRole || '')) {
        throw Object.assign(new Error('Only the assigned Class Teacher can submit the class marksheet to the Deputy Head'), { status: 403 });
      }
      if (!isClassTeacher) {
        throw Object.assign(new Error('Only the assigned Class Teacher can submit the class marksheet to the Deputy Head'), { status: 403 });
      }

      const [cls] = await tx.select().from(classes).where(and(eq(classes.id, classId), isNull(classes.deletedAt)));
      if (!cls) {
        throw new Error('Class stream not found');
      }
      if (!isClassIncludedInExam(cls, exam.excludedClassIds)) {
        throw new Error(`${cls.name} is excluded from this examination.`);
      }

      const classSubjects = await tx.select({ id: examSessions.subjectId }).from(examSessions)
        .where(and(eq(examSessions.examId, examId), eq(examSessions.classId, classId), isNull(examSessions.deletedAt)));
      if (!classSubjects.length) throw new Error('This class has no published examination papers.');

      const existingSubs = await tx
        .select()
        .from(markSubmissions)
        .where(
          and(
            eq(markSubmissions.classId, classId),
            eq(markSubmissions.examId, examId),
            isNull(markSubmissions.deletedAt)
          )
        );

      const subMap = new Map<string, any>();
      existingSubs.forEach((s) => subMap.set(s.subjectId, s));

      const missingSubjects = classSubjects.filter((s) => !subMap.has(s.id));
      if (missingSubjects.length > 0) {
        throw new Error(`Cannot submit to Deputy: ${missingSubjects.length} subject(s) have not been submitted yet.`);
      }

      const invalidSubs = existingSubs.filter(
        (s) => s.status === 'DRAFT' || s.status === 'CORRECTION_REQUESTED'
      );
      if (invalidSubs.length > 0) {
        throw new Error('Cannot submit to Deputy: All subjects must be submitted. Some subjects are still in draft or pending correction.');
      }

      const updated = await tx
        .update(markSubmissions)
        .set({
          status: 'LOCKED',
          forwardedToDeputyAt: new Date(),
          submittedAt: sql`COALESCE(${markSubmissions.submittedAt}, now())`,
          reviewedAt: new Date(),
          reviewedById: userId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(markSubmissions.classId, classId),
            eq(markSubmissions.examId, examId),
            isNull(markSubmissions.deletedAt)
          )
        )
        .returning();

      return updated;

    });
  }

  static async lockClassSubmissions(classId: string, examId: string, reviewedById: string, userRole?: string) {
    return db.transaction(async tx => {
      const exam = await writableExam(tx, examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${examId}:${classId}`}, 0))`);
      const [scopeClass] = await tx.select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder }).from(classes).where(eq(classes.id, classId));
      if (!scopeClass || !isClassIncludedInExam(scopeClass, exam.excludedClassIds)) {
        throw new Error(`${scopeClass?.name || 'This class'} is excluded from this examination.`);
      }

      const isPrivileged = isReviewerOrLeader(userRole);
      if (!isPrivileged) {
        throw Object.assign(new Error('Only the Deputy Head or Head Teacher is authorized to permanently lock class marksheets'), { status: 403 });
      }

      const updated = await tx
        .update(markSubmissions)
        .set({
          status: 'LOCKED',
          reviewedById,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(markSubmissions.classId, classId),
            eq(markSubmissions.examId, examId),
            eq(markSubmissions.status, 'SUBMITTED'),
            isNull(markSubmissions.deletedAt)
          )
        )
        .returning();

      return updated;

    });
  }

  static async approveClassSubmissions(classId: string, examId: string, reviewedById: string) {
    return db.transaction(async tx => {
      const exam = await writableExam(tx, examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${examId}:${classId}`}, 0))`);
      const [scopeClass] = await tx.select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder }).from(classes).where(eq(classes.id, classId));
      if (!scopeClass || !isClassIncludedInExam(scopeClass, exam.excludedClassIds)) {
        throw new Error(`${scopeClass?.name || 'This class'} is excluded from this examination.`);
      }

      const updated = await tx
        .update(markSubmissions)
        .set({
          status: 'APPROVED',
          reviewedById,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(markSubmissions.classId, classId),
            eq(markSubmissions.examId, examId),
            eq(markSubmissions.status, 'SUBMITTED'),
            isNull(markSubmissions.deletedAt)
          )
        )
        .returning();

      return updated;

    });
  }

  static async getSubmissionScores(id: string, actor: AuthenticatedUser) {
    const [subData] = await db
      .select({
        submission: markSubmissions,
        class: classes,
        subject: subjects,
        examination: examinations,
        submittedBy: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(markSubmissions)
      .innerJoin(classes, eq(markSubmissions.classId, classes.id))
      .innerJoin(subjects, eq(markSubmissions.subjectId, subjects.id))
      .innerJoin(examinations, eq(markSubmissions.examId, examinations.id))
      .innerJoin(users, eq(markSubmissions.teacherId, users.id))
      .where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));

    if (!subData) {
      throw Object.assign(new Error('Marksheet submission not found'), { status: 404 });
    }

    if (!isClassIncludedInExam(subData.class, subData.examination.excludedClassIds)) {
      throw Object.assign(new Error(`${subData.class.name} is excluded from this examination.`), { status: 403 });
    }

    const leadership = isReviewerOrLeader(actor);
    const isClassTeacher = isAssignedTeachingRole(actor.roleName) && (await LeaveRequestsService.isEffectiveClassTeacher(actor.id, subData.submission.classId));
    const isMarker = isAssignedTeachingRole(actor.roleName) && (await this.verifyTeacherEligibility(subData.submission.examId, subData.submission.classId, subData.submission.subjectId, actor.id));
    if (!leadership && !isClassTeacher && !isMarker) {
      throw Object.assign(new Error('Marksheet access denied'), { status: 403 });
    }

    await publishedExam(subData.submission.examId);
    // Gate pre-forward viewing for leadership/delegated reviewers
    if (!isMarker && !isClassTeacher && !subData.submission.forwardedToDeputyAt && subData.examination.status !== 'LOCKED') {
      throw Object.assign(new Error('Marksheet cannot be viewed until the Class Teacher forwards this class to the Deputy Head.'), { status: 403 });
    }
    // Gate draft viewing for non-marker Class Teachers
    if (isClassTeacher && !isMarker && !leadership && subData.submission.status === 'DRAFT' && !subData.submission.submittedAt) {
      throw Object.assign(new Error('Subject teacher is currently marking. You can view marks once submitted.'), { status: 403 });
    }
    const classStudents = await getExamRoster(subData.submission.examId, subData.class.id);
    // Fetch exam scores for this exam and subject
    const scores = await db
      .select()
      .from(examScores)
      .where(
        and(
          eq(examScores.examId, subData.submission.examId),
          eq(examScores.subjectId, subData.submission.subjectId),
          isNull(examScores.deletedAt)
        )
      );

    const scoresMap = new Map<string, any>();
    scores.forEach((s) => scoresMap.set(s.studentId, s));

    const isJunior = isJuniorSecondaryClass(subData.class);
    const gradingType: 'POINTS' | 'RUBRIC' = isJunior ? 'POINTS' : 'RUBRIC';

    let totalPercentage = 0;
    let scoredCount = 0;
    let absentCount = 0;
    let highestMark = 0;
    let lowestMark = Infinity;
    const rubricCount: Record<'EE' | 'ME' | 'AE' | 'BE', number> = { EE: 0, ME: 0, AE: 0, BE: 0 };
    const pointsCount: Record<number, number> = { 8: 0, 7: 0, 6: 0, 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };

    const studentScores = classStudents.map((st) => {
      const sc = scoresMap.get(st.id);
      const isAbsent = Boolean(sc?.isAbsent);
      const markNum = !isAbsent && sc && sc.marksObtained !== null && sc.marksObtained !== undefined
        ? parseFloat(sc.marksObtained)
        : null;
      const maxMarks = sc?.maxMarks || 100;
      const pct = markNum !== null ? (markNum / maxMarks) * 100 : 0;
      let rubric: 'EE' | 'ME' | 'AE' | 'BE' | null = null;
      let points: number | null = null;

      if (isAbsent) {
        absentCount++;
      } else if (markNum !== null) {
        totalPercentage += pct;
        scoredCount++;
        if (markNum > highestMark) highestMark = markNum;
        if (markNum < lowestMark) lowestMark = markNum;

        if (isJunior) {
          points = sc?.juniorPoints ?? calculateJuniorPoints(markNum, maxMarks);
          if (points !== null && points in pointsCount) {
            pointsCount[points]++;
          }
        } else {
          rubric = (sc?.cbcRubricLevel as 'EE' | 'ME' | 'AE' | 'BE') ?? calculateCbcRubric(markNum, maxMarks).code;
          if (rubric && rubric in rubricCount) {
            rubricCount[rubric]++;
          }
        }
      }

      return {
        studentId: st.id,
        admissionNumber: st.admissionNumber,
        assessmentNumber: st.assessmentNumber,
        fullName: `${st.firstName} ${st.middleName || ''} ${st.lastName}`.replace(/\s+/g, ' ').trim(),
        studentName: `${st.firstName} ${st.middleName || ''} ${st.lastName}`.replace(/\s+/g, ' ').trim(),
        gender: st.gender,
        isAbsent,
        marksObtained: markNum,
        score: markNum,
        maxMarks,
        maxScore: maxMarks,
        percentage: markNum !== null ? Math.round(pct * 10) / 10 : null,
        cbcRubricLevel: isJunior ? null : rubric,
        rubric: isJunior ? null : rubric,
        juniorPoints: isJunior ? points : null,
        points: isJunior ? points : null,
      };
    });

    const averageMark = scoredCount > 0 ? Math.round((totalPercentage / scoredCount) * 10) / 10 : 0;

    return {
      submission: subData.submission,
      class: subData.class,
      subject: subData.subject,
      examination: subData.examination,
      submittedBy: subData.submittedBy,
      isJunior,
      gradingType,
      summary: {
        gradingType,
        isJunior,
        totalStudents: classStudents.length,
        scoredStudents: scoredCount,
        absentStudents: absentCount,
        averageMark,
        averageScore: averageMark,
        highestMark: scoredCount > 0 ? highestMark : 0,
        highestScore: scoredCount > 0 ? highestMark : 0,
        lowestMark: scoredCount > 0 ? lowestMark : 0,
        lowestScore: scoredCount > 0 ? lowestMark : 0,
        rubricBreakdown: isJunior ? null : rubricCount,
        cbcPerformance: isJunior ? null : rubricCount,
        pointsBreakdown: isJunior ? pointsCount : null,
      },
      scores: studentScores,
    };
  }

  /**
   * Helper to verify if user has permission to enter/edit marks for this class & subject
   */
  static async verifyTeacherEligibility(
    examId: string,
    classId: string,
    subjectId: string,
    userId: string,
    reader: Pick<typeof db, 'select'> = db
  ): Promise<boolean> {
    const [user] = await reader
      .select({
        id: users.id,
        roleId: users.roleId,
      })
      .from(users)
      .where(eq(users.id, userId));

    if (!user) return false;

    // Check if class teacher of PPE / Lower Primary (Grades 1-3), including active standing-in teachers
    const [cls] = await reader.select().from(classes).where(eq(classes.id, classId));
    if (
      cls &&
      (cls.levelCategory === 'PPE' || cls.levelCategory === 'LOWER_PRIMARY' || cls.numericOrder <= 6)
    ) {
      const isEffective = await LeaveRequestsService.isEffectiveClassTeacher(userId, classId, reader);
      if (isEffective) return true;
    }

    // Check teacher_subject_allocations scoped to the examination's academic year
    const examAcademicYear = await getExamAcademicYear(examId, reader);
    const [allocation] = await reader
      .select()
      .from(teacherSubjectAllocations)
      .where(
        and(
          eq(teacherSubjectAllocations.classId, classId),
          eq(teacherSubjectAllocations.subjectId, subjectId),
          eq(teacherSubjectAllocations.teacherId, userId),
          examAcademicYear !== null ? eq(teacherSubjectAllocations.academicYear, examAcademicYear) : undefined,
          isNull(teacherSubjectAllocations.deletedAt)
        )
      );
    if (allocation) return true;

    // Check marking_allocations
    const [marking] = await reader
      .select()
      .from(markingAllocations)
      .where(
        and(
          eq(markingAllocations.examId, examId),
          eq(markingAllocations.classId, classId),
          eq(markingAllocations.subjectId, subjectId),
          eq(markingAllocations.teacherId, userId),
          isNull(markingAllocations.deletedAt)
        )
      );
    if (marking) return true;

    return false;
  }

  /**
   * Loads the mark entry sheet for a specific examination, class, and subject
   */
  static async getMarksheetEntry(
    examId: string,
    classId: string,
    subjectId: string,
    userId: string,
    userRole?: string,
    actor?: AuthenticatedUser,
  ) {
    const isPrivileged = isReviewerOrLeader(actor ?? userRole);
    if (!isPrivileged && !isAssignedTeachingRole(actor?.roleName ?? userRole)) {
      throw Object.assign(new Error('You are not authorized to view or enter marks for this class and subject'), { status: 403 });
    }
    const isAllocatedSubjectTeacher = isPrivileged || (await this.verifyTeacherEligibility(examId, classId, subjectId, userId));
    const isClassTeacher = await LeaveRequestsService.isEffectiveClassTeacher(userId, classId);

    if (!isPrivileged && !isAllocatedSubjectTeacher && !isClassTeacher) {
      throw Object.assign(new Error('You are not authorized to view or enter marks for this class and subject'), { status: 403 });
    }

    const examination = await publishedExam(examId);

    const [targetClass] = await db.select().from(classes).where(eq(classes.id, classId));
    if (!targetClass) throw new Error('Class not found');
    if (!isClassIncludedInExam(targetClass, examination.excludedClassIds)) {
      throw new Error(`${targetClass.name} is excluded from this examination.`);
    }

    const [subject] = await db.select().from(subjects).where(eq(subjects.id, subjectId));
    if (!subject) throw new Error('Subject not found');

    // Fetch existing submission record if any
    const [submission] = await db
      .select()
      .from(markSubmissions)
      .where(
        and(
          eq(markSubmissions.examId, examId),
          eq(markSubmissions.classId, classId),
          eq(markSubmissions.subjectId, subjectId)
        )
      );

    const currentStatus = submission?.status || 'DRAFT';

    // If caller is Class Teacher (and NOT the allocated subject teacher and not privileged leadership)
    if (isClassTeacher && !isAllocatedSubjectTeacher && !isPrivileged) {
      if (
        currentStatus !== 'SUBMITTED' &&
        currentStatus !== 'APPROVED' &&
        currentStatus !== 'LOCKED' &&
        currentStatus !== 'CORRECTION_REQUESTED' &&
        !submission?.submittedAt
      ) {
        throw new Error('Subject teacher is currently marking. You can view marks once submitted.');
      }
    }

    // Only allocated subject teacher (or privileged leadership) can edit, and strictly only when draft (NOT when submitted, locked, or awaiting CT unlock)
    const canEdit =
      examination.status === 'APPROVED' && (isAllocatedSubjectTeacher || isPrivileged) &&
      (currentStatus === 'DRAFT' || !submission);

    // Fetch Class Teacher details (name & phone), preferring active stand-in when permanent CT is on leave
    let classTeacherInfo: { id: string; firstName: string; lastName: string; phoneNumber?: string | null } | null = null;
    if (targetClass.classTeacherId) {
      const standInMap = await getActiveStandInsByOriginalTeacher([targetClass.classTeacherId]);
      const standInUser = standInMap.get(targetClass.classTeacherId);
      if (standInUser) {
        classTeacherInfo = {
          id: standInUser.id,
          firstName: standInUser.firstName,
          lastName: standInUser.lastName,
          phoneNumber: standInUser.phoneNumber || null,
        };
      } else {
        const [ctUser] = await db
          .select({
            id: users.id,
            firstName: users.firstName,
            lastName: users.lastName,
            phoneNumber: users.phoneNumber,
          })
          .from(users)
          .where(eq(users.id, targetClass.classTeacherId));
        if (ctUser) {
          classTeacherInfo = {
            id: ctUser.id,
            firstName: ctUser.firstName,
            lastName: ctUser.lastName,
            phoneNumber: ctUser.phoneNumber || null,
          };
        }
      }
    }

    // Fetch Assigned Marker details (name & phone) to provide contact info to Class Teacher
    let markerInfo: { id: string; firstName: string; lastName: string; phoneNumber?: string | null; email?: string | null } | null = null;
    if (submission?.teacherId) {
      const [subTeacher] = await db
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          phoneNumber: users.phoneNumber,
          email: users.email,
        })
        .from(users)
        .where(eq(users.id, submission.teacherId));
      if (subTeacher) {
        markerInfo = subTeacher;
      }
    }
    if (!markerInfo) {
      const [markingAlloc] = await db
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          phoneNumber: users.phoneNumber,
          email: users.email,
        })
        .from(markingAllocations)
        .innerJoin(users, eq(markingAllocations.teacherId, users.id))
        .where(
          and(
            eq(markingAllocations.examId, examId),
            eq(markingAllocations.classId, classId),
            eq(markingAllocations.subjectId, subjectId),
            isNull(markingAllocations.deletedAt)
          )
        );
      if (markingAlloc) {
        markerInfo = markingAlloc;
      }
    }
    if (!markerInfo) {
      const examAcademicYear = await getExamAcademicYear(examId);
      const [regularAlloc] = await db
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          phoneNumber: users.phoneNumber,
          email: users.email,
        })
        .from(teacherSubjectAllocations)
        .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
        .where(
          and(
            eq(teacherSubjectAllocations.classId, classId),
            eq(teacherSubjectAllocations.subjectId, subjectId),
            examAcademicYear !== null ? eq(teacherSubjectAllocations.academicYear, examAcademicYear) : undefined,
            isNull(teacherSubjectAllocations.deletedAt)
          )
        );
      if (regularAlloc) {
        markerInfo = regularAlloc;
      }
    }

    const classStudents = await getExamRoster(examId, classId);

    // Fetch existing scores
    const scores = await db
      .select()
      .from(examScores)
      .where(
        and(
          eq(examScores.examId, examId),
          eq(examScores.subjectId, subjectId),
          inArray(examScores.studentId, classStudents.map(student => student.id)),
          isNull(examScores.deletedAt)
        )
      );

    const scoreMap = new Map<string, any>();
    scores.forEach((s) => scoreMap.set(s.studentId, s));

    const isJunior = isJuniorSecondaryClass(targetClass);
    const gradingType: 'POINTS' | 'RUBRIC' = isJunior ? 'POINTS' : 'RUBRIC';

    let totalPercentage = 0;
    let scoredCount = 0;
    let absentCount = 0;
    let highestMark = 0;
    let lowestMark = Infinity;
    const rubricCount: Record<'EE' | 'ME' | 'AE' | 'BE', number> = { EE: 0, ME: 0, AE: 0, BE: 0 };
    const pointsCount: Record<number, number> = { 8: 0, 7: 0, 6: 0, 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };

    const studentRows = classStudents.map((st) => {
      const sc = scoreMap.get(st.id);
      const isAbsent = Boolean(sc?.isAbsent);
      const markNum = !isAbsent && sc && sc.marksObtained !== null && sc.marksObtained !== undefined
        ? parseFloat(sc.marksObtained)
        : null;
      const maxMarks = sc?.maxMarks || 100;
      let rubric: 'EE' | 'ME' | 'AE' | 'BE' | null = null;
      let points: number | null = null;

      if (isAbsent) {
        absentCount++;
      } else if (markNum !== null) {
        totalPercentage += (markNum / maxMarks) * 100;
        scoredCount++;
        if (markNum > highestMark) highestMark = markNum;
        if (markNum < lowestMark) lowestMark = markNum;

        if (isJunior) {
          points = sc?.juniorPoints ?? calculateJuniorPoints(markNum, maxMarks);
          if (points !== null && points in pointsCount) {
            pointsCount[points]++;
          }
        } else {
          rubric = (sc?.cbcRubricLevel as 'EE' | 'ME' | 'AE' | 'BE') ?? calculateCbcRubric(markNum, maxMarks).code;
          if (rubric && rubric in rubricCount) {
            rubricCount[rubric]++;
          }
        }
      }

      return {
        studentId: st.id,
        admissionNumber: st.admissionNumber,
        assessmentNumber: st.assessmentNumber,
        fullName: `${st.firstName} ${st.middleName || ''} ${st.lastName}`.replace(/\s+/g, ' ').trim(),
        gender: st.gender,
        isAbsent,
        marksObtained: markNum,
        maxMarks,
        cbcRubricLevel: isJunior ? null : rubric,
        juniorPoints: isJunior ? points : null,
      };
    });

    const averageMark = scoredCount > 0 ? Math.round((totalPercentage / scoredCount) * 10) / 10 : 0;

    return {
      examination,
      class: targetClass,
      classTeacher: classTeacherInfo,
      marker: markerInfo,
      subject,
      submission: submission || null,
      status: currentStatus,
      correctionReason: submission?.correctionReason || null,
      canEdit,
      isJunior,
      gradingType,
      scores: studentRows,
      summary: {
        gradingType,
        isJunior,
        totalStudents: classStudents.length,
        scoredStudents: scoredCount,
        absentStudents: absentCount,
        averageMark,
        highestMark: scoredCount > 0 ? highestMark : 0,
        lowestMark: scoredCount > 0 ? lowestMark : 0,
        rubricBreakdown: isJunior ? null : rubricCount,
        pointsBreakdown: isJunior ? pointsCount : null,
      },
    };
  }

  /**
   * Saves mark entry sheet as DRAFT without requiring all students to be filled
   */
  static async saveMarksheetDraft(
    examId: string,
    classId: string,
    subjectId: string,
    scores: Array<{
      studentId: string;
      marksObtained: number | string | null;
      maxMarks?: number;
      isAbsent?: boolean;
    }>,
    userId: string,
    userRole?: string
  ) {
    return db.transaction(async tx => {
      const exam = await writableExam(tx, examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${examId}:${classId}`}, 0))`);
      const [scopeClass] = await tx.select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder }).from(classes).where(eq(classes.id, classId));
      if (!scopeClass || !isClassIncludedInExam(scopeClass, exam.excludedClassIds)) {
        throw new Error(`${scopeClass?.name || 'This class'} is excluded from this examination.`);
      }

      const isPrivileged = isReviewerOrLeader(userRole);
      if (!isPrivileged) {
        if (!isAssignedTeachingRole(userRole)) {
          throw Object.assign(new Error('You are not authorized to enter marks for this class and subject'), { status: 403 });
        }
        const eligible = await this.verifyTeacherEligibility(examId, classId, subjectId, userId, tx);
        if (!eligible) {
          throw Object.assign(new Error('You are not authorized to enter marks for this class and subject'), { status: 403 });
        }
      }

    // Check current submission status
      const [existingSub] = await tx
        .select()
        .from(markSubmissions)
        .where(
          and(
            eq(markSubmissions.examId, examId),
            eq(markSubmissions.classId, classId),
            eq(markSubmissions.subjectId, subjectId)
          )
        );

      if (existingSub && existingSub.status !== 'DRAFT') {
        throw new Error(`Cannot modify draft: marksheet is currently in '${existingSub.status}' status`);
      }

      const [targetClass] = await tx.select().from(classes).where(eq(classes.id, classId));
      const isJunior = isJuniorSecondaryClass(targetClass);

      // Upsert scores (and delete cleared rows)
      await persistExamScores(tx, examId, classId, subjectId, scores, userId, isJunior);

      // Upsert submission record in DRAFT
      if (existingSub) {
        await tx
          .update(markSubmissions)
          .set({
            status: 'DRAFT',
            teacherId: userId,
            updatedAt: new Date(),
          })
          .where(eq(markSubmissions.id, existingSub.id));
      } else {
        await tx.insert(markSubmissions).values({
          examId,
          classId,
          subjectId,
          teacherId: userId,
          status: 'DRAFT',
        });
      }

      return { success: true, message: 'Marksheet saved as draft successfully' };

    });
  }

  /**
   * Submits marksheet for Deputy Head review. Requires all exam candidates to have scores.
   */
  static async submitMarksheet(
    examId: string,
    classId: string,
    subjectId: string,
    scores: Array<{
      studentId: string;
      marksObtained: number | string | null;
      maxMarks?: number;
      isAbsent?: boolean;
    }>,
    userId: string,
    userRole?: string
  ) {
    return db.transaction(async tx => {
      const exam = await writableExam(tx, examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${examId}:${classId}`}, 0))`);
      const [scopeClass] = await tx.select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder }).from(classes).where(eq(classes.id, classId));
      if (!scopeClass || !isClassIncludedInExam(scopeClass, exam.excludedClassIds)) {
        throw new Error(`${scopeClass?.name || 'This class'} is excluded from this examination.`);
      }

      const [state] = await tx.select().from(markSubmissions).where(and(eq(markSubmissions.examId, examId), eq(markSubmissions.classId, classId), eq(markSubmissions.subjectId, subjectId)));
      if (state && state.status !== 'DRAFT') throw new Error('Marksheet must be explicitly unlocked before resubmission');

      const isPrivileged = isReviewerOrLeader(userRole);
      if (!isPrivileged) {
        if (!isAssignedTeachingRole(userRole)) {
          throw Object.assign(new Error('You are not authorized to submit marks for this class and subject'), { status: 403 });
        }
        const eligible = await this.verifyTeacherEligibility(examId, classId, subjectId, userId, tx);
        if (!eligible) {
          throw Object.assign(new Error('You are not authorized to submit marks for this class and subject'), { status: 403 });
        }
      }

      const classStudents = await getExamRoster(examId, classId, tx);

      const scoresMap = new Map<string, any>();
      scores.forEach((s) => scoresMap.set(s.studentId, s));

      const missingLearners = classStudents.filter((st) => {
        const scoreObj = scoresMap.get(st.id);
        return (
          !scoreObj ||
          (!scoreObj.isAbsent &&
            (scoreObj.marksObtained === null ||
              scoreObj.marksObtained === undefined ||
              scoreObj.marksObtained === ''))
        );
      });

      if (missingLearners.length > 0) {
        throw new Error(
          `Cannot submit marksheet: All ${classStudents.length} exam candidates must have a recorded mark or be marked ABS. Missing entries for ${missingLearners.length} learner(s).`
        );
      }

      const [targetClass] = await tx.select().from(classes).where(eq(classes.id, classId));
      const isJunior = isJuniorSecondaryClass(targetClass);

      // Upsert all scores
      await persistExamScores(tx, examId, classId, subjectId, scores, userId, isJunior);

      // Transition submission to SUBMITTED
      const [existingSub] = await tx
        .select()
        .from(markSubmissions)
        .where(
          and(
            eq(markSubmissions.examId, examId),
            eq(markSubmissions.classId, classId),
            eq(markSubmissions.subjectId, subjectId)
          )
        );

      if (existingSub) {
        await tx
          .update(markSubmissions)
          .set({
            status: 'SUBMITTED',
            teacherId: userId,
            submittedAt: new Date(),
            correctionReason: null,
            updatedAt: new Date(),
          })
          .where(eq(markSubmissions.id, existingSub.id));
      } else {
        await tx.insert(markSubmissions).values({
          examId,
          classId,
          subjectId,
          teacherId: userId,
          status: 'SUBMITTED',
          submittedAt: new Date(),
        });
      }

      return {
        success: true,
        message: `Marksheet for ${classStudents.length} learners submitted successfully to the Class Teacher for review`,
      };

    });
  }

  /**
   * Teacher request to Class Teacher for permission to correct submitted marks
   */
  static async requestCorrectionByTeacher(
    examId: string,
    classId: string,
    subjectId: string,
    reason: string | undefined,
    userId: string
  ) {
    return db.transaction(async tx => {
      const exam = await writableExam(tx, examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${examId}:${classId}`}, 0))`);
      const [scopeClass] = await tx.select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder }).from(classes).where(eq(classes.id, classId));
      if (!scopeClass || !isClassIncludedInExam(scopeClass, exam.excludedClassIds)) {
        throw new Error(`${scopeClass?.name || 'This class'} is excluded from this examination.`);
      }

      if (!await this.verifyTeacherEligibility(examId, classId, subjectId, userId, tx)) throw new Error('Not authorized to request corrections for this marksheet');

      const [sub] = await tx
        .select()
        .from(markSubmissions)
        .where(
          and(
            eq(markSubmissions.examId, examId),
            eq(markSubmissions.classId, classId),
            eq(markSubmissions.subjectId, subjectId)
          )
        );

      if (!sub) {
        throw new Error('Marksheet submission not found');
      }

      if (sub.status === 'LOCKED') {
        throw new Error('This marksheet has been submitted to the Deputy Head and is under permanent lock. Correction requests can no longer be sent.');
      }

      if (sub.status !== 'SUBMITTED') {
        throw new Error(`Correction requests can only be sent for submitted marksheets (current: ${sub.status})`);
      }

      const note = reason?.trim() || `Correction requested by subject teacher (${new Date().toLocaleDateString('en-KE', { timeZone: 'Africa/Nairobi' })})`;
      await tx.execute(sql`SELECT set_config('school.teacher_requested_correction', 'on', true)`);
      const [updated] = await tx
        .update(markSubmissions)
        .set({
          status: 'CORRECTION_REQUESTED',
          correctionReason: note,
          updatedAt: new Date(),
        })
        .where(eq(markSubmissions.id, sub.id))
        .returning();

      return updated;

    });
  }

  static async approveSubmission(id: string, reviewedById: string) {
    const [scope] = await db.select().from(markSubmissions).where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));
    if (!scope) throw new Error('Marksheet submission not found');

    return db.transaction(async tx => {
      await writableExam(tx, scope.examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${scope.examId}:${scope.classId}`}, 0))`);
      const [state] = await tx.select().from(markSubmissions).where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));
      if (!state) throw new Error('Marksheet submission not found');
      if (state.status === 'LOCKED' || state.forwardedToDeputyAt) throw new Error('Forwarded or permanently locked marksheets cannot be modified');
      if (state.status !== 'SUBMITTED') throw new Error(`Only submitted marksheets can be approved (current: ${state.status})`);

      const [updated] = await tx
        .update(markSubmissions)
        .set({
          status: 'APPROVED',
          reviewedById,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(markSubmissions.id, id), eq(markSubmissions.status, 'SUBMITTED'), isNull(markSubmissions.deletedAt)))
        .returning();

      return updated;

    });
  }

  static async requestCorrection(id: string, reason: string) {
    const [scope] = await db.select().from(markSubmissions).where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));
    if (!scope) throw new Error('Marksheet submission not found');

    return db.transaction(async tx => {
      await writableExam(tx, scope.examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${scope.examId}:${scope.classId}`}, 0))`);
      const [state] = await tx.select().from(markSubmissions).where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));
      if (!state) throw new Error('Marksheet submission not found');
      if (state.status === 'LOCKED' || state.forwardedToDeputyAt) throw new Error('Forwarded or permanently locked marksheets cannot be returned for correction');
      if (state.status !== 'SUBMITTED') throw new Error(`Only submitted marksheets can be returned for correction (current: ${state.status})`);

      const [updated] = await tx
        .update(markSubmissions)
        .set({
          status: 'CORRECTION_REQUESTED',
          correctionReason: reason,
          updatedAt: new Date(),
        })
        .where(and(eq(markSubmissions.id, id), eq(markSubmissions.status, 'SUBMITTED'), isNull(markSubmissions.deletedAt)))
        .returning();

      return updated;

    });
  }

  static async lockSubmission(id: string, reviewedById: string, userRole?: string) {
    const [scope] = await db.select().from(markSubmissions).where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));
    if (!scope) throw new Error('Marksheet submission not found');

    return db.transaction(async tx => {
      await writableExam(tx, scope.examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${scope.examId}:${scope.classId}`}, 0))`);

      const [sub] = await tx.select().from(markSubmissions).where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));
      if (!sub) {
        throw new Error('Marksheet submission not found');
      }

      const isPrivileged = isReviewerOrLeader(userRole);
      const isClassTeacher = isAssignedTeachingRole(userRole) && (await LeaveRequestsService.isEffectiveClassTeacher(reviewedById, sub.classId, tx));

      if (!isPrivileged && !isClassTeacher) {
        throw Object.assign(new Error('You are not authorized to regulate locking for this class marksheet'), { status: 403 });
      }
      if (sub.status === 'LOCKED') return sub;
      if (sub.status !== 'SUBMITTED') {
        throw new Error(`Only completed, submitted marksheets can be locked (current: ${sub.status}).`);
      }

      const roster = await getExamRoster(sub.examId, sub.classId, tx);
      if (roster.length > 0) {
        const existingScores = await tx
          .select({ studentId: examScores.studentId })
          .from(examScores)
          .where(
            and(
              eq(examScores.examId, sub.examId),
              eq(examScores.subjectId, sub.subjectId),
              inArray(examScores.studentId, roster.map((r) => r.id)),
              isNull(examScores.deletedAt),
            ),
          );
        const scoredIds = new Set(existingScores.map((s) => s.studentId));
        const missingCount = roster.filter((r) => !scoredIds.has(r.id)).length;
        if (missingCount > 0) {
          throw new Error(`Cannot lock marksheet: Missing scores for ${missingCount} exam candidate(s).`);
        }
      }

      const [updated] = await tx
        .update(markSubmissions)
        .set({
          status: 'LOCKED',
          reviewedById,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(markSubmissions.id, id))
        .returning();

      return updated;

    });
  }

  static async unlockSubmission(id: string, reviewedById: string, userRole?: string) {
    const [scope] = await db.select().from(markSubmissions).where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));
    if (!scope) throw new Error('Marksheet submission not found');

    return db.transaction(async tx => {
      await writableExam(tx, scope.examId);
      // Shared class/exam lock serializes entry, review and lock transitions across instances.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${scope.examId}:${scope.classId}`}, 0))`);

      const [sub] = await tx.select().from(markSubmissions).where(and(eq(markSubmissions.id, id), isNull(markSubmissions.deletedAt)));
      if (!sub) {
        throw new Error('Marksheet submission not found');
      }

      const isPrivileged = isReviewerOrLeader(userRole);
      const isClassTeacher = isAssignedTeachingRole(userRole) && (await LeaveRequestsService.isEffectiveClassTeacher(reviewedById, sub.classId, tx));

      if (!isPrivileged && !isClassTeacher) {
        throw Object.assign(new Error('You are not authorized to return this class marksheet for correction'), { status: 403 });
      }
      if (sub.status === 'LOCKED' || sub.forwardedToDeputyAt !== null) {
        throw Object.assign(
          new Error('Forwarded or permanently locked marksheets cannot be unlocked.'),
          { status: 403 },
        );
      }
      if (sub.status !== 'SUBMITTED' && sub.status !== 'CORRECTION_REQUESTED') {
        throw new Error(`Only submitted marksheets awaiting forwarding can be returned for correction (current: ${sub.status}).`);
      }

      const [updated] = await tx
        .update(markSubmissions)
        .set({
          status: 'DRAFT',
          reviewedById,
          reviewedAt: new Date(),
          correctionReason: sub.correctionReason || 'RETURNED_FOR_CORRECTION',
          updatedAt: new Date(),
        })
        .where(eq(markSubmissions.id, id))
        .returning();

      return updated;

    });
  }
}

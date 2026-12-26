import { getExamCandidates } from '../exams/examRoster.js';
import { isClassIncludedInExam } from '../exams/examScope.js';
import { recordedAttendance, summarizeAttendance } from '../attendance/recordedAttendance.js';
import { isAssignedTeachingRole } from '@school/shared';
import type { AuthenticatedUser } from '../../middleware/auth.js';
import { db } from '../../config/db.js';
import { AcademicTermsService } from '../academic-terms/academicTerms.service.js';
import {
  classes,
  students,
  guardians,
  teacherSubjectAllocations,
  markingAllocations,
  subjects,
  examinations,
  examScores,
  markSubmissions,
  attendanceRegisters,
  attendanceRecords,
  academicTerms,
  users,
  calculateCbcRubric,
  calculateJuniorPoints,
  isJuniorSecondaryClass,
  eq,
  ne,
  and,
  isNull,
  desc,
  inArray,
  sql,
} from '@school/shared';
import { LeaveRequestsService } from '../leave-requests/leaveRequests.service.js';

export class TeacherService {
  static async assertClassAccess(actor: AuthenticatedUser, classId: string) {
    if (['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'].includes(actor.roleName)) return;
    if (!isAssignedTeachingRole(actor.roleName) || !await LeaveRequestsService.isEffectiveClassTeacher(actor.id, classId))
      throw Object.assign(new Error('Learner access denied for this class'), { status: 403 });
  }

  /**
   * Aggregates live workstation overview data for the authenticated teacher:
   * 1. Assigned class as Class Teacher (if any) + today's attendance status
   * 2. Subject allocations as Subject Teacher
   * 3. Active examination mark entry queues and submission statuses
   */
  static async getTeacherWorkstation(userId: string) {
    // 1. Fetch Teacher User Profile
    const [teacher] = await db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        tscNumber: users.tscNumber,
        phoneNumber: users.phoneNumber,
      })
      .from(users)
      .where(eq(users.id, userId));

    if (!teacher) {
      throw new Error('Teacher not found');
    }

    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
    const activeTerm = await AcademicTermsService.getActiveTerm();
    const activeAcademicYear = activeTerm?.year ?? new Date().getFullYear();

    // 2. Check if assigned as Class Teacher for any active class AND any stand-in cover classes
    const [ownClass] = await db
      .select()
      .from(classes)
      .where(and(eq(classes.classTeacherId, userId), isNull(classes.deletedAt)));

    const delegations = await LeaveRequestsService.getActiveStandInDelegationsForTeacher(userId);
    const managedClassEntries: Array<{
      cls: NonNullable<typeof ownClass>;
      isStandingIn: boolean;
      standingInFor: string | null;
    }> = [];

    if (ownClass) {
      managedClassEntries.push({ cls: ownClass, isStandingIn: false, standingInFor: null });
    }
    for (const delegation of delegations) {
      if (!managedClassEntries.some((entry) => entry.cls.id === delegation.assignedClass.id)) {
        managedClassEntries.push({
          cls: delegation.assignedClass,
          isStandingIn: true,
          standingInFor: `${delegation.originalTeacher.firstName} ${delegation.originalTeacher.lastName}`.trim(),
        });
      }
    }

    const assignedClass = managedClassEntries[0]?.cls;
    const managedClasses: any[] = [];

    for (const entry of managedClassEntries) {
      const cls = entry.cls;
      const enrolledStudents = await db
        .select({ id: students.id })
        .from(students)
        .where(
          and(
            eq(students.classId, cls.id),
            eq(students.status, 'ACTIVE'),
            isNull(students.deletedAt)
          )
        );

      const [todayRegister] = await db
        .select()
        .from(attendanceRegisters)
        .where(
          and(
            eq(attendanceRegisters.classId, cls.id),
            eq(attendanceRegisters.date, todayStr),
            isNull(attendanceRegisters.deletedAt)
          )
        );

      let todayStats = {
        isSubmitted: false,
        presentCount: 0,
        absentCount: 0,
        excusedCount: 0,
        totalEnrolled: enrolledStudents.length,
      };

      if (todayRegister) {
        const records = await db
          .select()
          .from(attendanceRecords)
          .where(eq(attendanceRecords.registerId, todayRegister.id));

        todayStats = {
          isSubmitted: true,
          presentCount: records.filter((r) => r.status === 'PRESENT').length,
          absentCount: records.filter((r) => r.status === 'ABSENT').length,
          excusedCount: records.filter((r) => r.status === 'EXCUSED').length,
          totalEnrolled: enrolledStudents.length,
        };
      }

      managedClasses.push({
        classId: cls.id,
        className: cls.name,
        levelCategory: cls.levelCategory,
        numericOrder: cls.numericOrder,
        studentCount: enrolledStudents.length,
        todayAttendance: todayStats,
        isStandingIn: entry.isStandingIn,
        standingInFor: entry.standingInFor,
      });
    }

    const classTeacherInfo: any = managedClasses[0] ?? null;

    // 3. Fetch Subject Allocations where teacher is allocated
    const allYearAllocations = await db
      .select({
        allocationId: teacherSubjectAllocations.id,
        academicYear: teacherSubjectAllocations.academicYear,
        classId: classes.id,
        className: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
        subjectId: subjects.id,
        subjectName: subjects.name,
        subjectCode: subjects.code,
      })
      .from(teacherSubjectAllocations)
      .innerJoin(classes, eq(teacherSubjectAllocations.classId, classes.id))
      .innerJoin(subjects, eq(teacherSubjectAllocations.subjectId, subjects.id))
      .where(
        and(
          eq(teacherSubjectAllocations.teacherId, userId),
          isNull(teacherSubjectAllocations.deletedAt),
          isNull(classes.deletedAt)
        )
      )
      .orderBy(classes.numericOrder, subjects.name);

    // Keep returned subjectAllocations scoped to active academic year
    const allocations = allYearAllocations.filter((a) => a.academicYear === activeAcademicYear);

    // If teacher is Class Teacher for PPE or Lower Primary (Grades 1-3),
    // they also teach all subjects for their assigned class
    interface TeachingAreaItem {
      allocationId: string;
      academicYear: number;
      classId: string;
      className: string;
      levelCategory: any;
      numericOrder: number;
      subjectId: string;
      subjectName: string;
      subjectCode: string;
      isDoSMarkingAllocation?: boolean;
      examId?: string;
    }

    let allTeachingAreas: TeachingAreaItem[] = allocations.map((a) => ({ ...a }));

    if (
      assignedClass &&
      (assignedClass.levelCategory === 'PPE' ||
        assignedClass.levelCategory === 'LOWER_PRIMARY' ||
        assignedClass.numericOrder <= 6)
    ) {
      // Fetch all subjects for this level category
      const classSubjects = await db
        .select()
        .from(subjects)
        .where(
          and(
            eq(subjects.levelCategory, assignedClass.levelCategory),
            isNull(subjects.deletedAt)
          )
        );

      for (const subj of classSubjects) {
        const alreadyIncluded = allTeachingAreas.some(
          (a) => a.classId === assignedClass.id && a.subjectId === subj.id
        );
        if (!alreadyIncluded) {
          allTeachingAreas.push({
            allocationId: `class-teacher-${subj.id}`,
            academicYear: new Date().getFullYear(),
            classId: assignedClass.id,
            className: assignedClass.name,
            levelCategory: assignedClass.levelCategory,
            numericOrder: assignedClass.numericOrder,
            subjectId: subj.id,
            subjectName: subj.name,
            subjectCode: subj.code,
          });
        }
      }
    }

    // 3b. Fetch DoS Paper Marking Allocations for this examiner (Grades 4-9)
    const markingAllocs = await db
      .select({
        allocationId: markingAllocations.id,
        examId: markingAllocations.examId,
        classId: classes.id,
        className: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
        subjectId: subjects.id,
        subjectName: subjects.name,
        subjectCode: subjects.code,
      })
      .from(markingAllocations)
      .innerJoin(examinations, eq(markingAllocations.examId, examinations.id))
      .innerJoin(classes, eq(markingAllocations.classId, classes.id))
      .innerJoin(subjects, eq(markingAllocations.subjectId, subjects.id))
      .where(
        and(
          eq(markingAllocations.teacherId, userId),
          inArray(examinations.status, ['APPROVED', 'LOCKED']),
          isNull(examinations.deletedAt),
          isNull(markingAllocations.deletedAt),
          isNull(classes.deletedAt)
        )
      );

    for (const ma of markingAllocs) {
      const alreadyIncluded = allTeachingAreas.some(
        (a) => a.classId === ma.classId && a.subjectId === ma.subjectId
      );
      if (!alreadyIncluded) {
        allTeachingAreas.push({
          allocationId: ma.allocationId,
          academicYear: new Date().getFullYear(),
          classId: ma.classId,
          className: ma.className,
          levelCategory: ma.levelCategory,
          numericOrder: ma.numericOrder,
          subjectId: ma.subjectId,
          subjectName: ma.subjectName,
          subjectCode: ma.subjectCode,
          isDoSMarkingAllocation: true,
          examId: ma.examId,
        });
      }
    }

    // 4. Fetch Active Examinations with term year & excluded classes, and construct Mark Entry Queue
    const activeExams = await db
      .select({
        id: examinations.id,
        title: examinations.title,
        status: examinations.status,
        termId: examinations.termId,
        termYear: academicTerms.year,
        startDate: examinations.startDate,
        endDate: examinations.endDate,
        excludedClassIds: examinations.excludedClassIds,
        createdAt: examinations.createdAt,
      })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(and(isNull(examinations.deletedAt), inArray(examinations.status, ['APPROVED', 'LOCKED'])))
      .orderBy(desc(examinations.createdAt));

    const markEntryTeachingAreas: TeachingAreaItem[] = [
      ...allTeachingAreas,
      ...allYearAllocations
        .filter((a) => a.academicYear !== activeAcademicYear)
        .map((a) => ({ ...a })),
    ];

    const markEntryTasks: any[] = [];
    let pendingCorrectionsCount = 0;

    if (activeExams.length > 0 && markEntryTeachingAreas.length > 0) {
      const examIds = activeExams.map((e) => e.id);
      const classIds = Array.from(new Set(markEntryTeachingAreas.map((a) => a.classId)));
      const subjectIds = Array.from(new Set(markEntryTeachingAreas.map((a) => a.subjectId)));

      const classSet = new Set(classIds);
      const classByExamAndStudent = new Map<string, Map<string, string>>();
      const studentCountMap = new Map<string, number>();
      const candidateIds = new Set<string>();
      for (const examId of examIds) {
        const classByStudent = new Map<string, string>();
        for (const candidate of await getExamCandidates(examId)) {
          if (!classSet.has(candidate.classId)) continue;
          classByStudent.set(candidate.studentId, candidate.classId);
          candidateIds.add(candidate.studentId);
          const key = `${examId}-${candidate.classId}`;
          studentCountMap.set(key, (studentCountMap.get(key) ?? 0) + 1);
        }
        classByExamAndStudent.set(examId, classByStudent);
      }

      const [submissions, scores] = await Promise.all([
        db.select().from(markSubmissions).where(and(
          inArray(markSubmissions.examId, examIds),
          inArray(markSubmissions.classId, classIds),
          inArray(markSubmissions.subjectId, subjectIds),
        )),
        db.select({
          examId: examScores.examId,
          subjectId: examScores.subjectId,
          studentId: examScores.studentId,
        }).from(examScores).where(and(
          inArray(examScores.examId, examIds),
          inArray(examScores.subjectId, subjectIds),
          inArray(examScores.studentId, [...candidateIds]),
          isNull(examScores.deletedAt),
        )),
      ]);

      const submissionMap = new Map<string, (typeof submissions)[number]>(submissions.map((submission) =>
        [`${submission.examId}-${submission.classId}-${submission.subjectId}`, submission] as const));
      const scoredCountMap = new Map<string, number>();
      for (const { examId, subjectId, studentId } of scores) {
        const classId = classByExamAndStudent.get(examId)?.get(studentId);
        if (!classId) continue;
        const key = `${examId}-${classId}-${subjectId}`;
        scoredCountMap.set(key, (scoredCountMap.get(key) ?? 0) + 1);
      }

      const seenTasks = new Set<string>();
      for (const exam of activeExams) {
        for (const area of markEntryTeachingAreas) {
          // If this area was allocated by DoS specifically for an exam, only generate task for that exam
          if ((area as any).examId && (area as any).examId !== exam.id) {
            continue;
          }
          // Skip subject allocations from other academic years
          if (!(area as any).examId && !String(area.allocationId).startsWith('class-teacher-') && area.academicYear !== exam.termYear) {
            continue;
          }
          // Skip Playgroup and Term 3 excluded national-exam classes
          if (
            !isClassIncludedInExam(
              { id: area.classId, name: area.className, numericOrder: area.numericOrder },
              exam.excludedClassIds,
            )
          ) {
            continue;
          }

          const key = `${exam.id}-${area.classId}-${area.subjectId}`;
          if (seenTasks.has(key)) {
            continue;
          }
          seenTasks.add(key);

          const submission = submissionMap.get(key);
          const scoredCount = scoredCountMap.get(key) || 0;
          const totalStudents = studentCountMap.get(`${exam.id}-${area.classId}`) || 0;

          let status = submission?.status || (scoredCount > 0 ? 'DRAFT' : 'NOT_STARTED');
          const isUnlockedForCorrection = status === 'DRAFT' && Boolean(submission?.correctionReason);
          if (isUnlockedForCorrection) {
            pendingCorrectionsCount++;
          }

          markEntryTasks.push({
            examId: exam.id,
            examTitle: exam.title,
            classId: area.classId,
            className: area.className,
            levelCategory: area.levelCategory,
            numericOrder: area.numericOrder,
            subjectId: area.subjectId,
            subjectName: area.subjectName,
            subjectCode: area.subjectCode,
            submissionId: submission?.id || null,
            status,
            correctionReason: submission?.correctionReason || null,
            isUnlockedForCorrection,
            scoredStudents: scoredCount,
            totalStudents,
            isComplete: scoredCount >= totalStudents && totalStudents > 0,
          });
        }
      }
    }


    return {
      teacher,
      classTeacher: classTeacherInfo,
      managedClasses,
      subjectAllocations: allTeachingAreas,
      markEntryTasks,
      academicYear: activeTerm?.year || new Date().getFullYear(),
      currentTermNumber: activeTerm?.termNumber || 1,
      alerts: {
        pendingCorrections: pendingCorrectionsCount,
        hasUnmarkedAttendanceToday: managedClasses.some((c) => !c.todayAttendance.isSubmitted),
      },
    };
  }

  /**
   * Retrieves student roster for teacher's class with guardian contacts,
   * attendance history %, and recent academic standing
   */
  static async getClassLearners(userId: string, requestedClassId: string | undefined, actor: AuthenticatedUser) {
    const [ownClass] = await db
      .select()
      .from(classes)
      .where(and(eq(classes.classTeacherId, userId), isNull(classes.deletedAt)));

    const delegations = await LeaveRequestsService.getActiveStandInDelegationsForTeacher(userId);
    const managedClasses: Array<{
      classId: string;
      className: string;
      isStandingIn: boolean;
      standingInFor: string | null;
    }> = [];

    if (ownClass) {
      managedClasses.push({
        classId: ownClass.id,
        className: ownClass.name,
        isStandingIn: false,
        standingInFor: null,
      });
    }
    for (const delegation of delegations) {
      if (!managedClasses.some((c) => c.classId === delegation.assignedClass.id)) {
        managedClasses.push({
          classId: delegation.assignedClass.id,
          className: delegation.assignedClass.name,
          isStandingIn: true,
          standingInFor: `${delegation.originalTeacher.firstName} ${delegation.originalTeacher.lastName}`.trim(),
        });
      }
    }

    let targetClassId = requestedClassId;

    if (!targetClassId) {
      if (!managedClasses[0]) {
        throw new Error('No class assigned to you as Class Teacher');
      }
      targetClassId = managedClasses[0].classId;
    }

    const [targetClass] = await db
      .select()
      .from(classes)
      .where(eq(classes.id, targetClassId));

    if (!targetClass) {
      throw new Error('Class not found');
    }

    await this.assertClassAccess(actor, targetClassId);

    // Fetch active students in class
    const classStudents = await db
      .select({
        student: students,
        guardian: guardians,
      })
      .from(students)
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .where(
        and(
          eq(students.classId, targetClassId),
          eq(students.status, 'ACTIVE'),
          isNull(students.deletedAt)
        )
      )
      .orderBy(students.firstName, students.lastName);

    const attendanceByStudent = await recordedAttendance(targetClassId);

    // Fetch recent exam scores for these students to compute average mark
    const studentIds = classStudents.map((cs) => cs.student.id);
    let allScores: any[] = [];
    if (studentIds.length > 0) {
      allScores = await db
        .select()
        .from(examScores)
        .where(inArray(examScores.studentId, studentIds));
    }

    let classTotalScore = 0;
    let scoredLearnersCount = 0;
    let chronicAbsenteeCount = 0;

    const learners = classStudents.map((cs) => {
      const attendance = summarizeAttendance(attendanceByStudent.get(cs.student.id));
      if (attendance.isChronicAbsent) chronicAbsenteeCount++;

      const scores = allScores.filter((s) => s.studentId === cs.student.id && !s.isAbsent && s.marksObtained !== null && !s.deletedAt);
      let studentAvg: number | null = null;
      if (scores.length > 0) {
        const sum = scores.reduce((acc, curr) => acc + parseFloat(curr.marksObtained), 0);
        studentAvg = Math.round((sum / scores.length) * 10) / 10;
        classTotalScore += studentAvg;
        scoredLearnersCount++;
      }

      return {
        studentId: cs.student.id,
        admissionNumber: cs.student.admissionNumber,
        assessmentNumber: cs.student.assessmentNumber,
        fullName: `${cs.student.firstName} ${cs.student.middleName || ''} ${cs.student.lastName}`
          .replace(/\s+/g, ' ')
          .trim(),
        gender: cs.student.gender,
        guardianName: cs.guardian.fullName,
        guardianPhone: cs.guardian.phoneNumber,
        emergencyContact: cs.guardian.emergencyContact,
        attendance,
        academicAverage: studentAvg,
      };
    });

    const overallClassAverage =
      scoredLearnersCount > 0 ? Math.round((classTotalScore / scoredLearnersCount) * 10) / 10 : 0;

    return {
      class: targetClass,
      managedClasses,
      totalLearners: learners.length,
      overallClassAverage,
      chronicAbsenteeCount,
      learners,
    };
  }

  /**
   * Retrieves a learner's comprehensive academic scorecard and performance trend across examinations
   */
  static async getLearnerPerformance(studentId: string, actor: AuthenticatedUser) {
    const [studentData] = await db
      .select({
        student: students,
        guardian: guardians,
        class: classes,
      })
      .from(students)
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .where(and(eq(students.id, studentId), ne(students.status, 'PENDING'), isNull(students.deletedAt)));

    if (!studentData) {
      throw Object.assign(new Error('Student not found'), { status: 404 });
    }

    await this.assertClassAccess(actor, studentData.student.classId);
    // Only exams with recorded scores appear in the learner's history.
    const scores = await db
      .select({
        score: examScores,
        exam: examinations,
        subject: subjects,
      })
      .from(examScores)
      .innerJoin(examinations, eq(examScores.examId, examinations.id))
      .innerJoin(subjects, eq(examScores.subjectId, subjects.id))
      .where(and(
        eq(examScores.studentId, studentId),
        isNull(examScores.deletedAt),
        isNull(examinations.deletedAt),
        inArray(examinations.status, ['APPROVED', 'LOCKED']),
      ))
      .orderBy(desc(sql`coalesce(${examinations.endDate}, ${examinations.startDate}, ${examinations.createdAt}::date)`),
        desc(examinations.createdAt), examinations.id, subjects.name);

    // Group scores by examination
    const examMap = new Map<string, { exam: any; scores: any[]; total: number }>();
    const isJunior = isJuniorSecondaryClass(studentData.class);
    const gradingType: 'POINTS' | 'RUBRIC' = isJunior ? 'POINTS' : 'RUBRIC';

    for (const item of scores) {
      if (!examMap.has(item.exam.id)) {
        examMap.set(item.exam.id, {
          exam: item.exam,
          scores: [],
          total: 0,
        });
      }
      const entry = examMap.get(item.exam.id)!;
      const isAbsent = Boolean(item.score.isAbsent);
      const maxMarks = item.score.maxMarks || 100;
      const usesPoints = item.score.juniorPoints !== null ||
        (!item.score.cbcRubricLevel && item.subject.levelCategory === 'JUNIOR');
      if (isAbsent || item.score.marksObtained === null) {
        entry.scores.push({
          subjectId: item.subject.id,
          subjectName: item.subject.name,
          subjectCode: item.subject.code,
          isAbsent: true,
          marksObtained: null,
          maxMarks,
          cbcRubricLevel: null,
          juniorPoints: null,
        });
      } else {
        const markNum = parseFloat(item.score.marksObtained);
        entry.scores.push({
          subjectId: item.subject.id,
          subjectName: item.subject.name,
          subjectCode: item.subject.code,
          isAbsent: false,
          marksObtained: markNum,
          maxMarks,
          cbcRubricLevel: usesPoints ? null : (item.score.cbcRubricLevel || calculateCbcRubric(markNum, maxMarks).code),
          juniorPoints: usesPoints ? (item.score.juniorPoints ?? calculateJuniorPoints(markNum, maxMarks)) : null,
        });
        entry.total += markNum / maxMarks * 100;
      }
    }

    const examHistory = Array.from(examMap.values()).map((e) => {
      const satScores = e.scores.filter((sc) => !sc.isAbsent && sc.marksObtained !== null);
      const avg = satScores.length > 0 ? Math.round((e.total / satScores.length) * 10) / 10 : 0;
      return {
        examId: e.exam.id,
        examTitle: e.exam.title,
        createdAt: e.exam.createdAt,
        examDate: e.exam.endDate || e.exam.startDate,
        isJunior: e.scores.some((score) => score.juniorPoints !== null),
        subjectCount: e.scores.length,
        averageMark: avg,
        scores: e.scores,
      };
    });

    // Determine performance trend
    let trend: 'IMPROVING' | 'DECLINING' | 'STABLE' | 'INSUFFICIENT_DATA' = 'INSUFFICIENT_DATA';
    if (examHistory.length >= 2) {
      const recent = examHistory[0].averageMark;
      const previous = examHistory[1].averageMark;
      const diff = recent - previous;
      if (diff >= 2) trend = 'IMPROVING';
      else if (diff <= -2) trend = 'DECLINING';
      else trend = 'STABLE';
    }

    return {
      student: {
        id: studentData.student.id,
        admissionNumber: studentData.student.admissionNumber,
        assessmentNumber: studentData.student.assessmentNumber,
        fullName: `${studentData.student.firstName} ${studentData.student.middleName || ''} ${studentData.student.lastName}`
          .replace(/\s+/g, ' ')
          .trim(),
        gender: studentData.student.gender,
        className: studentData.class.name,
        guardianName: studentData.guardian.fullName,
        guardianPhone: studentData.guardian.phoneNumber,
        isJunior,
        gradingType,
      },
      isJunior,
      gradingType,
      examHistory,
      trend,
    };
  }
}

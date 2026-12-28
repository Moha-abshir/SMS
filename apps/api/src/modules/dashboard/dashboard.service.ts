import { db } from '../../config/db.js';
import { AcademicTermsService } from '../academic-terms/academicTerms.service.js';
import { isClassIncludedInExam } from '../exams/examScope.js';
import { feeAccountProjection } from '../finance/feeAccounts.js';
import {
  students,
  studentTransferRequests,
  users,
  classes,
  subjects,
  attendanceRecords,
  attendanceRegisters,
  feeDeferrals,
  feePayments,
  studentBills,
  teacherSubjectAllocations,
  markSubmissions,
  inventoryCheckouts,
  teacherLeaveRequests,
  examinations,
  examSessions,
  invigilatorAllocations,
  markingAllocations,
  examScores,
  catAssessments,
  catScores,
  systemSettings,
  academicTerms,
  eq,
  ne,
  desc,
  and,
  count,
  inArray,
  isNull,
  isNotNull,
  sql,
} from '@school/shared';

const nairobiToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());

export class DashboardService {
  static async getHeadTeacherOverview() {
    // 1. System settings, active term, and pending governance counts
    const [[settings], currentTerm, [studentsResult], [staffResult], [pendingAdmissionsResult], [pendingCarryForwardsResult], [pendingGraduationsResult], [pendingTransfersResult]] = await Promise.all([
      db.select().from(systemSettings).limit(1),
      AcademicTermsService.getActiveTerm(),
      db.select({ total: count() }).from(students).where(and(eq(students.status, 'ACTIVE'), isNull(students.deletedAt))),
      db.select({ total: count() }).from(users).where(and(eq(users.isActive, true), isNull(users.deletedAt))),
      db.select({ total: count() }).from(students).where(and(eq(students.status, 'PENDING'), isNull(students.deletedAt))),
      db.select({ total: count() }).from(feeDeferrals).where(eq(feeDeferrals.status, 'PENDING')),
      db.select({ total: count() }).from(students).where(and(eq(students.status, 'PENDING_GRADUATION'), isNull(students.deletedAt))),
      db.select({ total: count() }).from(studentTransferRequests).where(and(eq(studentTransferRequests.status, 'PENDING'), isNull(studentTransferRequests.deletedAt))).catch(() => [{ total: 0 }]),
    ]);

    // 2. Today's Attendance % calculation (Africa/Nairobi date)
    const todayStr = nairobiToday();
    const todayRegisters = await db
      .select()
      .from(attendanceRegisters)
      .where(and(eq(attendanceRegisters.date, todayStr), isNull(attendanceRegisters.deletedAt)));

    let attendancePercentage = 0;
    let absentCount = 0;

    if (todayRegisters.length > 0) {
      const registerIds = todayRegisters.map((r) => r.id);
      const records = await db
        .select()
        .from(attendanceRecords)
        .where(inArray(attendanceRecords.registerId, registerIds));

      if (records.length > 0) {
        const present = records.filter((r) => r.status === 'PRESENT').length;
        absentCount = records.filter((r) => r.status === 'ABSENT').length;
        attendancePercentage = Math.round((present / records.length) * 1000) / 10;
      }
    }

    // 3. Financial Fee Collections scoped to active academic year & term
    const activeYear = currentTerm?.year ?? settings?.currentAcademicYear ?? new Date().getFullYear();
    const activeTermNumber = currentTerm?.termNumber ?? 1;
    let totalPaid = 0;
    let totalBilled = 0;
    let totalBalance = 0;
    let collectionRate = 0;

    try {
      const { base } = await feeAccountProjection({
        academicYear: activeYear,
        termNumber: activeTermNumber,
      });
      const [totals] = await db.execute<{
        totalExpected: string;
        totalPaid: string;
        totalApplied: string;
        totalOutstanding: string;
      }>(sql`
        ${base}
        SELECT
          coalesce(sum(expected), 0)::text AS "totalExpected",
          coalesce(sum(paid), 0)::text AS "totalPaid",
          coalesce(sum(coalesce(nullif("appliedToTerm", ''), '0')::numeric), 0)::text AS "totalApplied",
          coalesce(sum(outstanding::numeric), 0)::text AS "totalOutstanding"
        FROM accounts
        WHERE "activeLearner"
      `);
      totalBilled = parseFloat(totals?.totalExpected || '0');
      totalPaid = parseFloat(totals?.totalPaid || '0');
      totalBalance = parseFloat(totals?.totalOutstanding || '0');
      const totalApplied = parseFloat(totals?.totalApplied || '0');
      if (totalBilled > 0) {
        collectionRate = Math.min(100, Math.round((totalApplied / totalBilled) * 1000) / 10);
      }
    } catch {
      const [paymentsSum] = await db
        .select({ totalPaid: sql<string>`COALESCE(SUM(amount_paid), 0)` })
        .from(feePayments)
        .where(and(eq(feePayments.isReversed, false), eq(feePayments.academicYear, activeYear), eq(feePayments.termNumber, activeTermNumber), isNull(feePayments.deletedAt)));
      const [billsSum] = await db
        .select({
          totalBilled: sql<string>`COALESCE(SUM(net_amount), 0)`,
          totalBalance: sql<string>`COALESCE(SUM(GREATEST(balance, 0)), 0)`,
        })
        .from(studentBills)
        .innerJoin(academicTerms, eq(studentBills.termId, academicTerms.id))
        .innerJoin(students, eq(studentBills.studentId, students.id))
        .where(
          and(
            eq(academicTerms.year, activeYear),
            eq(academicTerms.termNumber, activeTermNumber),
            isNull(studentBills.deletedAt),
            isNull(academicTerms.deletedAt),
            isNull(students.deletedAt),
            eq(students.status, 'ACTIVE'),
          ),
        );
      totalPaid = parseFloat(paymentsSum?.totalPaid || '0');
      totalBilled = parseFloat(billsSum?.totalBilled || '0');
      totalBalance = parseFloat(billsSum?.totalBalance || '0');
      if (totalBilled > 0) {
        collectionRate = Math.min(100, Math.round((totalPaid / totalBilled) * 1000) / 10);
      }
    }

    return {
      totalLearners: studentsResult?.total || 0,
      totalStaff: staffResult?.total || 0,
      todayAttendancePercentage: attendancePercentage,
      absentCount,
      totalFeePaid: totalPaid,
      totalFeeBilled: totalBilled,
      totalOutstandingBalance: totalBalance,
      feeCollectionRate: collectionRate,
      pendingAdmissionsCount: Number(pendingAdmissionsResult?.total || 0),
      pendingCarryForwardsCount: Number(pendingCarryForwardsResult?.total || 0),
      pendingGraduationsCount: Number(pendingGraduationsResult?.total || 0),
      pendingTransfersCount: Number(pendingTransfersResult?.total || 0),
      schoolName: settings?.schoolName || 'Eldoret Muslim Academy',
      academicYear: activeYear,
      currentTermNumber: activeTermNumber,
    };
  }

  static async getDeputyOverview() {
    const todayStr = nairobiToday();

    const [classList] = await db.select({ total: count() }).from(classes).where(isNull(classes.deletedAt));
    const [allocationsCount] = await db.select({ total: count() }).from(teacherSubjectAllocations).where(isNull(teacherSubjectAllocations.deletedAt));
    const [submissionsCount] = await db.select({ total: count() }).from(markSubmissions).where(isNull(markSubmissions.deletedAt));
    const [pendingReviews] = await db.select({ total: count() }).from(markSubmissions).where(eq(markSubmissions.status, 'SUBMITTED'));
    const [approvedCount] = await db.select({ total: count() }).from(markSubmissions).where(eq(markSubmissions.status, 'APPROVED'));
    const [studentsResult] = await db.select({ total: count() }).from(students).where(eq(students.status, 'ACTIVE'));

    // Attendance stats for today
    const todayRegisters = await db.select().from(attendanceRegisters).where(eq(attendanceRegisters.date, todayStr));
    let attendancePercentage = 0;
    let absentCount = 0;
    let presentCount = 0;
    const totalStudents = studentsResult?.total || 0;

    if (todayRegisters.length > 0) {
      const registerIds = todayRegisters.map((r) => r.id);
      const records = await db
        .select()
        .from(attendanceRecords)
        .where(inArray(attendanceRecords.registerId, registerIds));
      if (records.length > 0) {
        presentCount = records.filter((r) => r.status === 'PRESENT').length;
        absentCount = records.filter((r) => r.status === 'ABSENT').length;
        attendancePercentage = Math.round((presentCount / records.length) * 1000) / 10;
      }
    }

    // Inventory checkouts & overdue
    const checkouts = await db.select().from(inventoryCheckouts).where(isNull(inventoryCheckouts.deletedAt));
    const activeCheckouts = checkouts.filter((c) => c.status === 'CHECKED_OUT');
    const overdueCheckouts = checkouts.filter((c) => {
      if (c.status === 'OVERDUE') return true;
      if (c.status === 'CHECKED_OUT' && c.expectedReturnDate && c.expectedReturnDate < todayStr) return true;
      return false;
    });

    // Active staff on leave (approved, started, and not yet marked as returned)
    const allLeaves = await db
      .select({
        teacherId: teacherLeaveRequests.teacherId,
        startDate: teacherLeaveRequests.startDate,
        notes: teacherLeaveRequests.notes,
      })
      .from(teacherLeaveRequests)
      .where(and(eq(teacherLeaveRequests.status, 'APPROVED'), isNull(teacherLeaveRequests.deletedAt)));
    const activeLeaveTeacherIds = new Set<string>();
    for (const l of allLeaves) {
      if (l.startDate > todayStr) continue;
      let parsedNotes: any = {};
      try {
        if (l.notes && l.notes.startsWith('{')) parsedNotes = JSON.parse(l.notes);
      } catch {
        parsedNotes = {};
      }
      if (!parsedNotes || parsedNotes.isReturned !== true) {
        activeLeaveTeacherIds.add(l.teacherId);
      }
    }
    const activeStaffOnLeaveCount = activeLeaveTeacherIds.size;

    const [settings] = await db.select().from(systemSettings).limit(1);
    const currentTerm = await AcademicTermsService.getActiveTerm();

    return {
      totalClasses: classList?.total || 12,
      activeAllocations: allocationsCount?.total || 0,
      totalMarkSubmissions: submissionsCount?.total || 0,
      pendingMarkReviews: pendingReviews?.total || 0,
      approvedMarkSubmissions: approvedCount?.total || 0,
      attendance: {
        totalStudents,
        presentCount,
        absentCount,
        attendanceRate: attendancePercentage,
        registersSubmitted: todayRegisters.length,
        totalClasses: classList?.total || 12,
      },
      inventory: {
        activeCheckouts: activeCheckouts.length,
        overdueCheckouts: overdueCheckouts.length,
      },
      staffOnLeaveToday: activeStaffOnLeaveCount,
      todayAttendancePercentage: attendancePercentage,
      todayAbsentCount: absentCount,
      activeCheckoutsCount: activeCheckouts.length,
      overdueCheckoutsCount: overdueCheckouts.length,
      staffOnLeaveTodayCount: activeStaffOnLeaveCount,
      schoolName: settings?.schoolName || 'Eldoret Muslim Academy',
      academicYear: settings?.currentAcademicYear || new Date().getFullYear(),
      currentTermNumber: currentTerm?.termNumber || 1,
    };
  }

  static async getDosOverview(selectedExamId?: string) {
    const [settings] = await db.select().from(systemSettings).limit(1);
    const currentTerm = await AcademicTermsService.getActiveTerm();

    // 1. All examinations with term year & excluded classes
    const allExams = await db
      .select({
        id: examinations.id,
        title: examinations.title,
        status: examinations.status,
        startDate: examinations.startDate,
        endDate: examinations.endDate,
        excludedClassIds: examinations.excludedClassIds,
        termYear: academicTerms.year,
        termNumber: academicTerms.termNumber,
        createdAt: examinations.createdAt,
      })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(isNull(examinations.deletedAt))
      .orderBy(desc(examinations.createdAt));

    const activeExams = allExams.filter((e) => e.status === 'APPROVED');
    const concludedExams = allExams.filter((e) => e.status === 'LOCKED');
    const isExamPeriodActive = activeExams.length > 0;
    const activeMode: 'EXAMS' | 'CATS' = isExamPeriodActive ? 'EXAMS' : 'CATS';

    // 2. Identify target exams for KPIs
    let targetExams: typeof allExams = [];
    let selectedExamTitle = 'All Term Exams';

    if (selectedExamId && selectedExamId !== 'all') {
      const match = allExams.find((e) => e.id === selectedExamId);
      if (match) {
        targetExams = [match];
        selectedExamTitle = match.title;
      }
    }

    if (targetExams.length === 0) {
      if (activeExams.length > 0) {
        targetExams = activeExams;
      } else if (allExams.length > 0) {
        targetExams = allExams;
      }
    }
    const targetExamIds = targetExams.map((e) => e.id);

    // 3. Option 3 KPI: Paper Sessions Completion (Africa/Nairobi date)
    let totalSessions = 0;
    let completedSessions = 0;
    let completionRate = 0;
    const todayStr = nairobiToday();

    if (targetExamIds.length > 0) {
      const sessions = await db
        .select({
          id: examSessions.id,
          sessionDate: examSessions.sessionDate,
        })
        .from(examSessions)
        .where(and(inArray(examSessions.examId, targetExamIds), isNull(examSessions.deletedAt)));

      totalSessions = sessions.length;
      completedSessions = sessions.filter((s) => s.sessionDate <= todayStr).length;
      completionRate = totalSessions > 0 ? Math.round((completedSessions / totalSessions) * 100) : 0;
    }

    // 4. Option 3 KPI: Class Marksheet Submissions Progress (scoped to target exams' years & participating classes)
    let submittedCount = 0;
    let verifiedCount = 0;
    let pendingCount = 0;
    let correctionCount = 0;
    let totalSubmissionsCount = 0;
    const allSubmissions: Array<{ id: string; examId: string; classId: string; subjectId: string; status: string }> = [];

    if (targetExamIds.length > 0) {
      const submissions = await db
        .select({
          id: markSubmissions.id,
          examId: markSubmissions.examId,
          classId: markSubmissions.classId,
          subjectId: markSubmissions.subjectId,
          status: markSubmissions.status,
        })
        .from(markSubmissions)
        .where(and(inArray(markSubmissions.examId, targetExamIds), isNull(markSubmissions.deletedAt)));

      allSubmissions.push(...submissions);
      totalSubmissionsCount = submissions.length;

      submissions.forEach((s) => {
        if (['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'LOCKED'].includes(s.status)) {
          submittedCount++;
        }
        if (['APPROVED', 'LOCKED'].includes(s.status)) {
          verifiedCount++;
        } else if (['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW'].includes(s.status)) {
          pendingCount++;
        } else if (s.status === 'CORRECTION_REQUESTED') {
          correctionCount++;
        }
      });
    }

    const activeClasses = await db
      .select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder, levelCategory: classes.levelCategory })
      .from(classes)
      .where(isNull(classes.deletedAt));
    const nonPlaygroupClasses = activeClasses.filter((cls) => isClassIncludedInExam(cls));

    const targetYears = [...new Set(targetExams.map((e) => e.termYear))];
    const yearAllocations = targetYears.length && nonPlaygroupClasses.length
      ? await db
          .select({
            academicYear: teacherSubjectAllocations.academicYear,
            classId: teacherSubjectAllocations.classId,
          })
          .from(teacherSubjectAllocations)
          .where(
            and(
              inArray(teacherSubjectAllocations.academicYear, targetYears),
              inArray(teacherSubjectAllocations.classId, nonPlaygroupClasses.map((c) => c.id)),
              isNull(teacherSubjectAllocations.deletedAt),
            ),
          )
      : [];

    const allSessionsByExam = targetExamIds.length
      ? await db
          .select({
            examId: examSessions.examId,
            classId: examSessions.classId,
            subjectId: examSessions.subjectId,
          })
          .from(examSessions)
          .where(and(inArray(examSessions.examId, targetExamIds), isNull(examSessions.deletedAt)))
      : [];

    let expectedAllocations = 0;
    let totalClassesCount = 0;
    let activeLocksCount = 0;

    for (const exam of targetExams) {
      const participating = nonPlaygroupClasses.filter((cls) =>
        isClassIncludedInExam(cls, exam.excludedClassIds),
      );
      const participatingIds = new Set(participating.map((cls) => cls.id));
      totalClassesCount += participating.length;

      const scheduledForExam = allSessionsByExam.filter(
        (s) => s.examId === exam.id && s.classId && participatingIds.has(s.classId),
      );
      if (scheduledForExam.length > 0) {
        expectedAllocations += scheduledForExam.length;
      } else {
        expectedAllocations += yearAllocations.filter(
          (alloc) => alloc.academicYear === exam.termYear && participatingIds.has(alloc.classId),
        ).length;
      }

      // Compute class readiness from real submissions/concluded exam status instead of unused report_card_locks
      if (exam.status === 'LOCKED') {
        activeLocksCount += participating.length;
      } else {
        const subMap = new Map(
          allSubmissions
            .filter((s) => s.examId === exam.id)
            .map((s) => [`${s.classId}:${s.subjectId}`, s.status]),
        );
        for (const cls of participating) {
          const classPapers = scheduledForExam.filter((s) => s.classId === cls.id);
          if (
            classPapers.length > 0 &&
            classPapers.every((paper) => ['APPROVED', 'LOCKED'].includes(subMap.get(`${cls.id}:${paper.subjectId}`) || ''))
          ) {
            activeLocksCount++;
          }
        }
      }
    }

    const totalExpected = Math.max(totalSubmissionsCount, expectedAllocations);
    const marksSubmissionRate = totalExpected > 0 ? Math.min(100, Math.round((submittedCount / totalExpected) * 100)) : 0;
    const dosVerificationRate = submittedCount > 0 ? Math.round((verifiedCount / submittedCount) * 100) : 0;

    if (totalClassesCount === 0) totalClassesCount = nonPlaygroupClasses.length;
    const reportReleaseReadiness = totalClassesCount > 0 ? Math.round((activeLocksCount / totalClassesCount) * 100) : 0;

    // 6. Academic Score Average scoped strictly to target exams (excluding ABS learners)
    const scores = targetExamIds.length
      ? await db
          .select({ marksObtained: examScores.marksObtained })
          .from(examScores)
          .where(
            and(
              inArray(examScores.examId, targetExamIds),
              eq(examScores.isAbsent, false),
              isNotNull(examScores.marksObtained),
              isNull(examScores.deletedAt),
            ),
          )
      : [];

    let totalMarks = 0;
    scores.forEach((s) => {
      totalMarks += parseFloat(s.marksObtained || '0');
    });
    const schoolAverage = scores.length > 0 ? Math.round((totalMarks / scores.length) * 10) / 10 : 0;

    // 7. Continuous Assessment Tests (CATs) Metrics (Ready to occupy CATs change)
    const catList = await db.select().from(catAssessments).where(isNull(catAssessments.deletedAt));
    const catScoreList = await db.select().from(catScores).where(isNull(catScores.deletedAt));
    const classesWithCats = new Set(catList.map((c) => c.classId)).size;
    const catsClassCoverageRate = totalClassesCount > 0 ? Math.round((classesWithCats / totalClassesCount) * 100) : 0;
    let totalCatScore = 0;
    catScoreList.forEach((s) => {
      totalCatScore += parseFloat(s.marksObtained || '0');
    });
    const catsAverage = catScoreList.length > 0 ? Math.round((totalCatScore / catScoreList.length) * 10) / 10 : 0;
    const rubricMeetingCount = catScoreList.filter((s) => parseFloat(s.marksObtained || '0') >= 50).length;
    const rubricMeetingRate = catScoreList.length > 0 ? Math.round((rubricMeetingCount / catScoreList.length) * 100) : 0;

    const [invigilationCount] = await db.select({ total: count() }).from(invigilatorAllocations).where(isNull(invigilatorAllocations.deletedAt));
    const [markingCount] = await db.select({ total: count() }).from(markingAllocations).where(isNull(markingAllocations.deletedAt));

    return {
      // Smart Mode & Multiple Exams State
      activeMode,
      isExamPeriodActive,
      selectedExamId: selectedExamId || 'all',
      selectedExamTitle,
      examsList: allExams,

      // Option 3 Exam Lifecycle KPIs
      examSeries: {
        total: allExams.length,
        active: activeExams.length,
        concluded: concludedExams.length,
      },
      sessionProgress: {
        totalSessions,
        completedSessions,
        completionRate,
      },
      marksSubmission: {
        totalExpected,
        submittedCount,
        submissionRate: marksSubmissionRate,
      },
      dosVerification: {
        totalSubmitted: submittedCount,
        verifiedCount,
        pendingCount,
        correctionCount,
        verificationRate: dosVerificationRate,
      },
      reportRelease: {
        totalClasses: totalClassesCount,
        lockedClasses: activeLocksCount,
        readinessRate: reportReleaseReadiness,
      },

      // CATs Mode Metrics (Occupies and surfaces CATs when active)
      catsMetrics: {
        activeCatAssessments: catList.length,
        catsClassCoverageRate,
        catScoresCount: catScoreList.length,
        rubricMeetingRate,
        catsAverage,
      },

      // School Academic Mean & Baseline Totals
      schoolAverage,
      totalScoresEntered: scores.length,
      schoolName: settings?.schoolName || 'Eldoret Muslim Academy',
      academicYear: settings?.currentAcademicYear || new Date().getFullYear(),
      currentTermNumber: currentTerm?.termNumber || 1,

      // Legacy fallback fields for backward compatibility
      totalExams: allExams.length,
      publishedExams: activeExams.length,
      scheduledSessions: totalSessions,
      invigilationsCount: invigilationCount?.total || 0,
      markingCount: markingCount?.total || 0,
      totalReportLocks: totalClassesCount,
      activeLocksCount,
      releasedReportsCount: Math.max(0, totalClassesCount - activeLocksCount),
    };
  }
}

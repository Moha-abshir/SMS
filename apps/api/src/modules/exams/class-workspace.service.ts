import { getExamRoster } from './examRoster.js';
import { isClassIncludedInExam } from './examScope.js';
import { formatSummativeCell, selectSummativeExams, type SummativeAssessmentCell } from './summativeReports.js';
import { recordedAttendance, summarizeAttendance } from '../attendance/recordedAttendance.js';
import { publishedExam } from './examAccess.js';
import { db } from '../../config/db.js';
import {
  classes,
  students,
  systemSettings,
  examinations,
  academicTerms,
  examScores,
  subjects,
  teacherSubjectAllocations,
  users,
  markSubmissions,
  catAssessments,
  catScores,
  classExamTargets,
  yearEndPromotions,
  isNationalExamClass,
  eq,
  and,
  isNull,
  isNotNull,
  desc,
  inArray,
  sql,
} from '@school/shared';
import { LeaveRequestsService } from '../leave-requests/leaveRequests.service.js';
import {
  SchoolwideOverviewService,
  getPrimaryRubric,
  getJuniorPointScale,
  isJuniorGrade,
} from './schoolwide-overview.service.js';
import {
  assignCompetitionRanks,
  isJuniorRemedial,
  normalizeScorePct,
} from './examScoring.js';
import { AuthenticatedUser } from '../../middleware/auth.js';

export interface ClassWorkspaceUserScope {
  isLeadership: boolean;
  isAssignedClassTeacher: boolean;
  assignedClassId: string | null;
}

export class ClassWorkspaceService {
  /**
   * Resolves whether the user has permission to view this class workspace.
   */
  static async resolveUserScope(user?: AuthenticatedUser, targetClassId?: string): Promise<ClassWorkspaceUserScope> {
    if (!user) {
      return { isLeadership: false, isAssignedClassTeacher: false, assignedClassId: null };
    }

    const leadershipRoles = ['HEAD_TEACHER', 'DOS', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'ADMIN'];
    const isLeadership = leadershipRoles.includes(user.roleName);

    // Check direct class teacher assignments AND active stand-in delegations together
    const assignedClasses = await db
      .select({ id: classes.id })
      .from(classes)
      .where(and(eq(classes.classTeacherId, user.id), isNull(classes.deletedAt)));

    const managedClassIds = new Set<string>(assignedClasses.map((c) => c.id));
    try {
      const delegations = await LeaveRequestsService.getActiveStandInDelegationsForTeacher(user.id);
      for (const delegation of delegations) {
        if (delegation?.assignedClass) {
          managedClassIds.add(delegation.assignedClass.id);
        }
      }
    } catch (e) {
      // proceed if delegation check fails
    }

    const assignedClassId =
      targetClassId && managedClassIds.has(targetClassId)
        ? targetClassId
        : ([...managedClassIds][0] ?? null);
    const isAssignedClassTeacher =
      managedClassIds.size > 0 && (targetClassId ? managedClassIds.has(targetClassId) : true);

    return {
      isLeadership,
      isAssignedClassTeacher,
      assignedClassId,
    };
  }

  /**
   * Retrieves full Class Workspace data
   */
  static async getClassWorkspace(
    classId: string,
    examId?: string,
    compareExamId?: string,
    user?: AuthenticatedUser
  ) {
    const userScope = await this.resolveUserScope(user, classId);
    let { selectedExam, compareExam, pendingExam, availableExams, allExams } = await SchoolwideOverviewService.resolveExams(
      examId,
      compareExamId
    );

    if (!selectedExam) {
      const [classRow] = await db
        .select({
          id: classes.id,
          name: classes.name,
          levelCategory: classes.levelCategory,
          numericOrder: classes.numericOrder,
        })
        .from(classes)
        .where(and(eq(classes.id, classId), isNull(classes.deletedAt)));
      if (!classRow) {
        const err: any = new Error('Class not found.');
        err.statusCode = 404;
        throw err;
      }
      const availableClasses = userScope.isLeadership
        ? await db
            .select({ id: classes.id, name: classes.name })
            .from(classes)
            .where(isNull(classes.deletedAt))
            .orderBy(classes.numericOrder, classes.name)
        : [{ id: classRow.id, name: classRow.name }];
      const matchingPendingExam =
        pendingExam && isClassIncludedInExam(classRow, pendingExam.excludedClassIds)
          ? { id: pendingExam.id, title: pendingExam.title }
          : null;
      return {
        empty: true,
        pendingExam: matchingPendingExam,
        classInfo: {
          id: classRow.id,
          name: classRow.name,
          levelCategory: classRow.levelCategory,
          isJuniorSecondary: isJuniorGrade(classRow),
          classTeacherName: null,
        },
        selectedExam: null,
        compareExam: null,
        availableExams: [],
        availableClasses,
        academicSummary: null,
        subjects: [],
        learners: [],
        trajectoryCounts: { improvedCount: 0, stableCount: 0, droppedCount: 0 },
        targetMean: null,
        nextExam: null,
        nextExamTarget: null,
        submissionStatus: null,
      };
    }
    if ((!examId || examId === 'latest') && (selectedExam.excludedClassIds ?? []).includes(classId)) {
      const fallback = allExams.find((exam) => !(exam.excludedClassIds ?? []).includes(classId));
      if (fallback) {
        ({ selectedExam, compareExam, availableExams, allExams } = await SchoolwideOverviewService.resolveExams(
          fallback.id,
          compareExamId,
        ));
        if (!selectedExam) {
          const err: any = new Error('No examinations found for this class.');
          err.statusCode = 404;
          throw err;
        }
      }
    }
    const [archive] = await db.select({ teachers: yearEndPromotions.classTeachers })
      .from(yearEndPromotions).where(eq(yearEndPromotions.fromYear, selectedExam.year));
    if (!userScope.isLeadership) {
      const formerClass = archive && user ? archive.teachers.find(item => item.teacherId === user.id) : undefined;
      if (formerClass && (userScope.isAssignedClassTeacher || formerClass.classId === classId)) {
        classId = formerClass.classId;
      } else if (archive || !userScope.isAssignedClassTeacher) {
        throw Object.assign(new Error('Access denied: You are not assigned as the Class Teacher for this grade.'), { statusCode: 403 });
      }
    }

    const archivedAssignment = archive?.teachers.find(item => item.classId === classId);
    const [archivedTeacher] = archivedAssignment?.teacherId ? await db
      .select({ firstName: users.firstName, lastName: users.lastName }).from(users)
      .where(eq(users.id, archivedAssignment.teacherId)) : [];
    const now = new Date();
    const selectedStartDate = selectedExam.startDate ? new Date(selectedExam.startDate) : null;
    const selectedExamHasStarted =
      selectedExam.status === 'LOCKED' ||
      (selectedStartDate ? selectedStartDate <= now : selectedExam.status !== 'DRAFT');

    // 3. Resolve target class
    const targetClassRows = await db
      .select({
        id: classes.id,
        name: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
        classTeacherId: classes.classTeacherId,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(classes)
      .leftJoin(users, eq(classes.classTeacherId, users.id))
      .where(and(eq(classes.id, classId), isNull(classes.deletedAt)));

    if (targetClassRows.length === 0) {
      const err: any = new Error('Specified class was not found.');
      err.statusCode = 404;
      throw err;
    }

    const targetClass = targetClassRows[0];
    if (!isClassIncludedInExam(targetClass, selectedExam.excludedClassIds)) {
      const err: any = new Error(`${targetClass.name} is excluded from this examination.`);
      err.statusCode = 400;
      throw err;
    }
    const isJunior = isJuniorGrade(targetClass);

    // Identify next upcoming published examination (never LOCKED, never started, no entered marks)
    const publishedUpcomingCandidates = await db
      .select({
        id: examinations.id,
        title: examinations.title,
        startDate: examinations.startDate,
        endDate: examinations.endDate,
        status: examinations.status,
        excludedClassIds: examinations.excludedClassIds,
        createdAt: examinations.createdAt,
        termNumber: academicTerms.termNumber,
        year: academicTerms.year,
      })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(and(isNull(examinations.deletedAt), eq(examinations.status, 'APPROVED')));

    const candidateIds = publishedUpcomingCandidates.map((e) => e.id);
    const scoredExamIds = new Set<string>();
    if (candidateIds.length > 0) {
      const scoredRows = await db
        .selectDistinct({ examId: examScores.examId })
        .from(examScores)
        .where(and(inArray(examScores.examId, candidateIds), isNull(examScores.deletedAt)));
      for (const r of scoredRows) scoredExamIds.add(r.examId);
    }

    const upcomingExams = publishedUpcomingCandidates.filter((e) => {
      if (e.id === selectedExam.id) return false;
      if (!isClassIncludedInExam(targetClass, e.excludedClassIds)) return false;
      if (scoredExamIds.has(e.id)) return false;
      const sDate = e.startDate ? new Date(e.startDate) : null;
      return !sDate || sDate > now;
    });

    upcomingExams.sort((a, b) => {
      if (a.startDate && b.startDate) return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
      if (a.startDate) return -1;
      if (b.startDate) return 1;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

    const nextExam = upcomingExams[0] || null;
    let nextExamTarget: any = null;

    if (nextExam) {
      const nextTargetRows = await db
        .select({
          id: classExamTargets.id,
          targetMeanPercentage: classExamTargets.targetMeanPercentage,
          targetMeanPoints: classExamTargets.targetMeanPoints,
          notes: classExamTargets.notes,
          createdAt: classExamTargets.createdAt,
        })
        .from(classExamTargets)
        .where(
          and(
            eq(classExamTargets.examId, nextExam.id),
            eq(classExamTargets.classId, classId),
            isNull(classExamTargets.deletedAt)
          )
        )
        .limit(1);

      if (nextTargetRows.length > 0) {
        const nt = nextTargetRows[0];
        nextExamTarget = {
          id: nt.id,
          targetMeanPercentage: parseFloat(nt.targetMeanPercentage as any),
          targetMeanPoints: nt.targetMeanPoints ? parseFloat(nt.targetMeanPoints as any) : null,
          notes: nt.notes || null,
          isQueued: false,
        };
      }
    }

    if (!nextExamTarget) {
      const [pendingTarget] = await db
        .select({
          id: classExamTargets.id,
          targetMeanPercentage: classExamTargets.targetMeanPercentage,
          targetMeanPoints: classExamTargets.targetMeanPoints,
          notes: classExamTargets.notes,
          createdAt: classExamTargets.createdAt,
        })
        .from(classExamTargets)
        .where(
          and(
            isNull(classExamTargets.examId),
            eq(classExamTargets.classId, classId),
            isNull(classExamTargets.deletedAt)
          )
        )
        .limit(1);

      if (pendingTarget) {
        nextExamTarget = {
          id: pendingTarget.id,
          targetMeanPercentage: parseFloat(pendingTarget.targetMeanPercentage as any),
          targetMeanPoints: pendingTarget.targetMeanPoints ? parseFloat(pendingTarget.targetMeanPoints as any) : null,
          notes: pendingTarget.notes || null,
          isQueued: true,
        };
      }
    }

    if (nextExamTarget && isJunior && nextExamTarget.targetMeanPoints === null && Number.isFinite(nextExamTarget.targetMeanPercentage)) {
      nextExamTarget.targetMeanPoints = getJuniorPointScale(nextExamTarget.targetMeanPercentage).points;
    }

    // 4. Resolve participating classes (for navigation dropdown)
    const allDbClasses = (await db
      .select({
        id: classes.id,
        name: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
      })
      .from(classes)
      .where(isNull(classes.deletedAt))
      .orderBy(classes.numericOrder)).filter((cls) =>
      isClassIncludedInExam(cls, selectedExam!.excludedClassIds),
    );

    const examRoster = (await getExamRoster(selectedExam.id)).filter((candidate) => !candidate.deletedAt);
    const enrolledStudents = examRoster.filter((candidate) => candidate.classId === classId);
    const comparisonStudents = compareExam
      ? (await getExamRoster(compareExam.id, classId)).filter((candidate) => !candidate.deletedAt)
      : [];
    const studentIds = enrolledStudents.map((student) => student.id);
    const comparisonStudentIds = comparisonStudents.map((student) => student.id);

    // 6. Fetch subjects allocated to this class
    const subjectAllocations = await db
      .select({
        subjectId: subjects.id,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        teacherId: users.id,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(teacherSubjectAllocations)
      .innerJoin(subjects, eq(teacherSubjectAllocations.subjectId, subjects.id))
      .leftJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
      .where(
        and(
          eq(teacherSubjectAllocations.classId, classId),
          isNull(teacherSubjectAllocations.deletedAt),
          isNull(subjects.deletedAt)
        )
      );

    // If no explicit allocations, fallback to subjects that have scores for this exam
    let classSubjects = subjectAllocations.map((sa) => ({
      id: sa.subjectId,
      name: sa.subjectName,
      code: sa.subjectCode,
      teacherName: sa.teacherFirstName ? `${sa.teacherFirstName} ${sa.teacherLastName}` : 'Unallocated',
      teacherId: sa.teacherId || null,
    }));

    if (classSubjects.length === 0) {
      const distinctExamSubjects = await db
        .selectDistinct({
          id: subjects.id,
          name: subjects.name,
          code: subjects.code,
        })
        .from(examScores)
        .innerJoin(subjects, eq(examScores.subjectId, subjects.id))
        .where(
          and(
            eq(examScores.examId, selectedExam.id),
            studentIds.length > 0 ? inArray(examScores.studentId, studentIds) : sql`1=0`,
            isNull(examScores.deletedAt)
          )
        );

      classSubjects = distinctExamSubjects.map((s) => ({
        id: s.id,
        name: s.name,
        code: s.code,
        teacherName: 'Assigned Staff',
        teacherId: null,
      }));
    }

    const classSubjectIds = classSubjects.map((s) => s.id);

    // 7. Fetch current exam scores
    const currentScores = studentIds.length > 0 && classSubjectIds.length > 0
      ? await db
          .select({
            studentId: examScores.studentId,
            subjectId: examScores.subjectId,
            marksObtained: examScores.marksObtained,
            maxMarks: examScores.maxMarks,
            isAbsent: examScores.isAbsent,
            cbcRubricLevel: examScores.cbcRubricLevel,
            juniorPoints: examScores.juniorPoints,
          })
          .from(examScores)
          .where(
            and(
              eq(examScores.examId, selectedExam.id),
              inArray(examScores.studentId, studentIds),
              isNull(examScores.deletedAt)
            )
          )
      : [];

    // 8. Fetch baseline comparison scores
    const baselineScores = compareExam && comparisonStudentIds.length > 0
      ? await db
          .select({
            studentId: examScores.studentId,
            subjectId: examScores.subjectId,
            marksObtained: examScores.marksObtained,
            maxMarks: examScores.maxMarks,
            isAbsent: examScores.isAbsent,
            cbcRubricLevel: examScores.cbcRubricLevel,
            juniorPoints: examScores.juniorPoints,
          })
          .from(examScores)
          .where(
            and(
              eq(examScores.examId, compareExam.id),
              inArray(examScores.studentId, comparisonStudentIds),
              isNull(examScores.deletedAt)
            )
          )
      : [];

    // 9. Fetch mark submissions status for this class
    const submissions = await db
      .select({
        subjectId: markSubmissions.subjectId,
        status: markSubmissions.status,
        submittedAt: markSubmissions.submittedAt,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(markSubmissions)
      .leftJoin(users, eq(markSubmissions.teacherId, users.id))
      .where(
        and(
          eq(markSubmissions.examId, selectedExam.id),
          eq(markSubmissions.classId, classId),
          isNull(markSubmissions.deletedAt)
        )
      );

    const submissionMap = new Map<string, { status: string; teacherName: string }>();
    for (const sub of submissions) {
      submissionMap.set(sub.subjectId, {
        status: sub.status,
        teacherName: sub.teacherFirstName ? `${sub.teacherFirstName} ${sub.teacherLastName}` : 'Subject Teacher',
      });
    }

    // 10. Fetch CAT assessments and scores for the active term (only for national transition cohorts: Grades 3, 6, 9)
    const isNationalCohort = isNationalExamClass(targetClass);
    const termCats = isNationalCohort
      ? await db
          .select({
            id: catAssessments.id,
            subjectId: catAssessments.subjectId,
            catNumber: catAssessments.catNumber,
            maxMarks: catAssessments.maxMarks,
          })
          .from(catAssessments)
          .where(
            and(
              eq(catAssessments.termId, selectedExam.termId),
              eq(catAssessments.classId, classId),
              isNull(catAssessments.deletedAt)
            )
          )
      : [];

    const catIds = termCats.map((c) => c.id);
    const catScoresList = catIds.length > 0 && studentIds.length > 0
      ? await db
          .select({
            catId: catScores.catId,
            studentId: catScores.studentId,
            marksObtained: catScores.marksObtained,
          })
          .from(catScores)
          .where(
            and(
              inArray(catScores.catId, catIds),
              inArray(catScores.studentId, studentIds),
              eq(catScores.isAbsent, false),
              isNotNull(catScores.marksObtained),
              isNull(catScores.deletedAt)
            )
          )
      : [];

    // Map CAT scores by (studentId, subjectId) and by subjectId
    const catAssessmentMap = new Map(termCats.map((c) => [c.id, c]));
    const studentCatMap = new Map<string, Map<string, number[]>>(); // studentId -> subjectId -> marks[]
    const subjectCatMap = new Map<string, number[]>(); // subjectId -> marks[]

    for (const cs of catScoresList) {
      const cat = catAssessmentMap.get(cs.catId);
      if (!cat) continue;
      const marks = typeof cs.marksObtained === 'number' ? cs.marksObtained : parseFloat(cs.marksObtained as any) || 0;
      const normalizedPct = cat.maxMarks > 0 ? (marks / cat.maxMarks) * 100 : marks;

      // Student level
      if (!studentCatMap.has(cs.studentId)) studentCatMap.set(cs.studentId, new Map());
      const sMap = studentCatMap.get(cs.studentId)!;
      if (!sMap.has(cat.subjectId)) sMap.set(cat.subjectId, []);
      sMap.get(cat.subjectId)!.push(normalizedPct);

      // Subject level
      if (!subjectCatMap.has(cat.subjectId)) subjectCatMap.set(cat.subjectId, []);
      subjectCatMap.get(cat.subjectId)!.push(normalizedPct);
    }

    // -------------------------------------------------------------
    // CALCULATIONS & AGGREGATIONS
    // -------------------------------------------------------------

    // A. Operational mark readiness
    let submittedSubjectsCount = 0;
    const pendingSubjects: Array<{ subjectId: string; subjectName: string; teacherName: string }> = [];

    for (const sub of classSubjects) {
      const submission = submissionMap.get(sub.id);
      const isSubmitted = submission && ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'LOCKED'].includes(submission.status);
      if (isSubmitted) {
        submittedSubjectsCount++;
      } else {
        pendingSubjects.push({
          subjectId: sub.id,
          subjectName: sub.name,
          teacherName: sub.teacherName,
        });
      }
    }

    // B. Group current scores by student (normalized to percentage) and track ABS papers separately
    const subjectMaxMarksMap = new Map<string, number>();
    const studentCurrentMap = new Map<string, Map<string, { pct: number; raw: number; max: number }>>();
    const studentAbsentMap = new Map<string, Set<string>>();
    for (const cs of currentScores) {
      if (cs.isAbsent || cs.marksObtained === null || cs.marksObtained === undefined) {
        if (cs.isAbsent) {
          if (!studentAbsentMap.has(cs.studentId)) studentAbsentMap.set(cs.studentId, new Set());
          studentAbsentMap.get(cs.studentId)!.add(cs.subjectId);
        }
        continue;
      }
      const raw = typeof cs.marksObtained === 'number' ? cs.marksObtained : parseFloat(cs.marksObtained as any) || 0;
      const max = typeof cs.maxMarks === 'number' && Number.isFinite(cs.maxMarks) && cs.maxMarks > 0 ? cs.maxMarks : 100;
      const pct = normalizeScorePct(raw, max);
      subjectMaxMarksMap.set(cs.subjectId, Math.max(subjectMaxMarksMap.get(cs.subjectId) || 0, max));
      if (!studentCurrentMap.has(cs.studentId)) studentCurrentMap.set(cs.studentId, new Map());
      studentCurrentMap.get(cs.studentId)!.set(cs.subjectId, { pct, raw, max });
    }

    // C. Group baseline scores by student (normalized to percentage)
    const studentBaselineMap = new Map<string, Map<string, number>>();
    const baselineAbsentSet = new Set<string>();
    for (const bs of baselineScores) {
      if (bs.isAbsent || bs.marksObtained === null || bs.marksObtained === undefined) {
        if (bs.isAbsent) baselineAbsentSet.add(bs.studentId);
        continue;
      }
      const pct = normalizeScorePct(bs.marksObtained, bs.maxMarks);
      if (!studentBaselineMap.has(bs.studentId)) studentBaselineMap.set(bs.studentId, new Map());
      studentBaselineMap.get(bs.studentId)!.set(bs.subjectId, pct);
    }

    // Calculate baseline student means & competition ranks (1, 1, 3; exclude partial-ABS learners from ranking)
    const baselineLearnerStats: Array<{ studentId: string; meanPct: number; points: number; hasAbsent: boolean }> = [];
    for (const student of comparisonStudents) {
      const bScores = studentBaselineMap.get(student.id);
      if (bScores && bScores.size > 0) {
        let total = 0;
        for (const m of bScores.values()) total += m;
        const meanPct = +(total / bScores.size).toFixed(1);
        const pts = getJuniorPointScale(meanPct).points;
        baselineLearnerStats.push({ studentId: student.id, meanPct, points: pts, hasAbsent: baselineAbsentSet.has(student.id) });
      }
    }
    const baselineRankLookup = assignCompetitionRanks(baselineLearnerStats, (stat) => (stat.hasAbsent ? null : stat.meanPct));
    const baselineRankMap = new Map<string, { rank: number | null; meanPct: number; points: number }>();
    for (const stat of baselineLearnerStats) {
      baselineRankMap.set(stat.studentId, { rank: baselineRankLookup.get(stat) ?? null, meanPct: stat.meanPct, points: stat.points });
    }

    // D. Process Learner Broadsheet Rows
    interface LearnerRow {
      studentId: string;
      admissionNo: string;
      fullName: string;
      gender: string | null;
      rank: number | null;
      previousRank: number | null;
      rankDelta: number | null;
      totalMarks: number;
      maxMarks: number;
      meanPct: number | null;
      deltaPct: number | null;
      overallRubricOrPoints: string;
      points: number;
      deltaPoints: number | null;
      missingSubjectsCount: number;
      absentSubjectsCount: number;
      personalBottleneckSubject: {
        subjectId: string;
        name: string;
        code: string;
        marks: number;
        rubricOrPoints: string;
        varianceFromLearnerMean: number;
      } | null;
      scoresBySubject: Record<
        string,
        {
          marks: number | null;
          rubricOrPoints: string;
          isMissing: boolean;
          isAbsent: boolean;
          isBelowExpectations: boolean;
        }
      >;
    }

    const unrankedLearners: Omit<LearnerRow, 'rank' | 'rankDelta'>[] = [];
    let classTotalSat = 0;

    for (const student of enrolledStudents) {
      const sScores = studentCurrentMap.get(student.id) || new Map<string, { pct: number; raw: number; max: number }>();
      const sAbsent = studentAbsentMap.get(student.id) || new Set<string>();
      const satCount = sScores.size;
      if (satCount > 0) classTotalSat++;

      let totalRawMarks = 0;
      let totalPct = 0;
      let maxMarksSum = 0;
      let missingCount = 0;
      let absentCount = 0;
      const scoresBySubject: LearnerRow['scoresBySubject'] = {};
      let bottleneck: LearnerRow['personalBottleneckSubject'] = null;
      let minDiff = Infinity;

      for (const sub of classSubjects) {
        if (sScores.has(sub.id)) {
          const entry = sScores.get(sub.id)!;
          const m = entry.pct;
          totalRawMarks += entry.raw;
          totalPct += m;
          maxMarksSum += entry.max;
          const rubricOrPts = isJunior
            ? `${getJuniorPointScale(m).points} pts (${getJuniorPointScale(m).label})`
            : getPrimaryRubric(m);
          const isBe = isJunior ? isJuniorRemedial(getJuniorPointScale(m).points) : m < 40;

          scoresBySubject[sub.id] = {
            marks: m,
            rubricOrPoints: rubricOrPts,
            isMissing: false,
            isAbsent: false,
            isBelowExpectations: isBe,
          };
        } else if (sAbsent.has(sub.id)) {
          absentCount++;
          scoresBySubject[sub.id] = {
            marks: null,
            rubricOrPoints: 'ABS',
            isMissing: false,
            isAbsent: true,
            isBelowExpectations: false,
          };
        } else {
          missingCount++;
          maxMarksSum += subjectMaxMarksMap.get(sub.id) || 100;
          scoresBySubject[sub.id] = {
            marks: null,
            rubricOrPoints: '—',
            isMissing: true,
            isAbsent: false,
            isBelowExpectations: false,
          };
        }
      }

      // Mean calculations: only if learner sat at least one subject
      const hasSatAny = satCount > 0;
      const meanPct = hasSatAny ? +(totalPct / satCount).toFixed(1) : null;
      const maxMarks = maxMarksSum;
      const rubric = hasSatAny ? getPrimaryRubric(meanPct!) : (absentCount > 0 ? 'ABS' : '—');
      const jScale = hasSatAny ? getJuniorPointScale(meanPct!) : null;
      const overallRubricOrPoints = hasSatAny
        ? (isJunior ? `${jScale!.points} pts (${jScale!.label})` : rubric)
        : (absentCount > 0 ? 'ABS' : '—');
      const points = jScale ? jScale.points : 0;

      // Personal bottleneck determination
      if (hasSatAny) {
        for (const sub of classSubjects) {
          if (sScores.has(sub.id)) {
            const m = sScores.get(sub.id)!.pct;
            const diff = m - meanPct!;
            if (diff < minDiff) {
              minDiff = diff;
              bottleneck = {
                subjectId: sub.id,
                name: sub.name,
                code: sub.code,
                marks: m,
                rubricOrPoints: isJunior ? `${getJuniorPointScale(m).points} pts` : getPrimaryRubric(m),
                varianceFromLearnerMean: +diff.toFixed(1),
              };
            }
          }
        }
      }

      // Baseline delta: only compute if learner has marks in this exam!
      const bStat = baselineRankMap.get(student.id);
      const deltaPct = (hasSatAny && bStat) ? +(meanPct! - bStat.meanPct).toFixed(1) : null;
      const deltaPoints = (hasSatAny && bStat && isJunior && jScale) ? +(jScale.points - bStat.points).toFixed(1) : null;

      unrankedLearners.push({
        studentId: student.id,
        admissionNo: student.admissionNumber || student.assessmentNumber || 'N/A',
        fullName: `${student.firstName} ${student.lastName}`.trim(),
        gender: student.gender,
        previousRank: bStat ? bStat.rank : null,
        totalMarks: +totalRawMarks.toFixed(1),
        maxMarks,
        meanPct,
        deltaPct,
        overallRubricOrPoints,
        points,
        deltaPoints,
        missingSubjectsCount: missingCount,
        absentSubjectsCount: absentCount,
        personalBottleneckSubject: bottleneck,
        scoresBySubject,
      });
    }

    // Sort learners: ranked (zero ABS) first, then partial-ABS with marks, then unentered/all-ABS by name
    unrankedLearners.sort((a, b) => {
      const aRanked = a.meanPct !== null && a.absentSubjectsCount === 0;
      const bRanked = b.meanPct !== null && b.absentSubjectsCount === 0;
      if (aRanked && !bRanked) return -1;
      if (!aRanked && bRanked) return 1;
      if (a.meanPct !== null && b.meanPct !== null) {
        if (b.meanPct !== a.meanPct) return b.meanPct - a.meanPct;
        return b.totalMarks - a.totalMarks;
      }
      if (a.meanPct !== null && b.meanPct === null) return -1;
      if (a.meanPct === null && b.meanPct !== null) return 1;
      return a.fullName.localeCompare(b.fullName);
    });

    // Competition tie-ranking (1, 1, 3) on meanPct; learners with ANY ABS paper or 0 papers stay null
    const currentRankLookup = assignCompetitionRanks(
      unrankedLearners,
      (lr) => (lr.meanPct !== null && lr.absentSubjectsCount === 0 ? lr.meanPct : null),
    );
    const learners: LearnerRow[] = unrankedLearners.map((lr) => {
      const rank = currentRankLookup.get(lr) ?? null;
      const rankDelta = (rank !== null && lr.previousRank !== null) ? lr.previousRank - rank : null;
      return {
        ...lr,
        rank,
        rankDelta,
      };
    });

    // E. Subject Analysis Table (View B)
    const subjectAnalysisList: Array<{
      subjectId: string;
      subjectName: string;
      subjectCode: string;
      teacherName: string;
      submissionState: 'SUBMITTED' | 'PENDING';
      examMeanPct: number | null;
      examDeltaPct: number | null;
      examMeanPointsOrRubric: string;
      catMeanPct: number | null;
      catsList?: Array<{
        id: string;
        catNumber: number;
        maxMarks: number;
        meanPct: number | null;
        scoredCount: number;
        totalCount: number;
      }>;
      catToExamVariancePct: number | null;
      distributionCounts: Record<string, number>;
      beCount: number;
      absentCount: number;
    }> = [];

    // Pre-calculate baseline subject means (normalized to percentage, excluding ABS)
    const baselineSubjectMeans = new Map<string, number>();
    if (compareExam && baselineScores.length > 0) {
      const bSubTotals = new Map<string, { sum: number; count: number }>();
      for (const bs of baselineScores) {
        if (bs.isAbsent || bs.marksObtained === null || bs.marksObtained === undefined) continue;
        const mark = normalizeScorePct(bs.marksObtained, bs.maxMarks);
        if (!bSubTotals.has(bs.subjectId)) bSubTotals.set(bs.subjectId, { sum: 0, count: 0 });
        const cur = bSubTotals.get(bs.subjectId)!;
        cur.sum += mark;
        cur.count++;
      }
      for (const [subId, data] of bSubTotals.entries()) {
        baselineSubjectMeans.set(subId, data.count > 0 ? +(data.sum / data.count).toFixed(1) : 0);
      }
    }

    const catsBySubject = new Map<string, typeof termCats>();
    for (const cat of termCats) {
      const group = catsBySubject.get(cat.subjectId) || [];
      group.push(cat);
      catsBySubject.set(cat.subjectId, group);
    }
    const scoresByCat = new Map<string, typeof catScoresList>();
    for (const score of catScoresList) {
      const group = scoresByCat.get(score.catId) || [];
      group.push(score);
      scoresByCat.set(score.catId, group);
    }

    for (const sub of classSubjects) {
      const subScores: number[] = [];
      const distributionCounts: Record<string, number> = isJunior
        ? { 8: 0, 7: 0, 6: 0, 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }
        : { EE: 0, ME: 0, AE: 0, BE: 0 };
      let beCount = 0;
      let absentCount = 0;

      for (const learner of learners) {
        const scoreEntry = learner.scoresBySubject[sub.id];
        if (scoreEntry?.isAbsent) {
          absentCount++;
        } else if (scoreEntry && scoreEntry.marks !== null) {
          const m = scoreEntry.marks;
          subScores.push(m);
          if (isJunior) {
            const pt = getJuniorPointScale(m).points;
            distributionCounts[pt] = (distributionCounts[pt] || 0) + 1;
            if (pt <= 2) beCount++;
          } else {
            const rub = getPrimaryRubric(m);
            distributionCounts[rub] = (distributionCounts[rub] || 0) + 1;
            if (rub === 'BE') beCount++;
          }
        }
      }

      const hasSubScores = subScores.length > 0;
      const examMeanPct = hasSubScores
        ? +(subScores.reduce((a, b) => a + b, 0) / subScores.length).toFixed(1)
        : null;

      const baseMean = baselineSubjectMeans.get(sub.id);
      const examDeltaPct = (hasSubScores && baseMean !== undefined) ? +(examMeanPct! - baseMean).toFixed(1) : null;

      const examMeanPointsOrRubric = hasSubScores
        ? (isJunior
          ? `${getJuniorPointScale(examMeanPct!).points} pts (${getJuniorPointScale(examMeanPct!).label})`
          : getPrimaryRubric(examMeanPct!))
        : '—';

      // CAT assessments breakdown for this subject (only if national transition cohort)
      const subCats = isNationalCohort ? (catsBySubject.get(sub.id) || []) : [];
      const catsList = isNationalCohort
        ? subCats.map((c) => {
            const scores = (scoresByCat.get(c.id) || []);
            const pcts = scores.map((cs) => {
              const m = typeof cs.marksObtained === 'number' ? cs.marksObtained : parseFloat(cs.marksObtained as any) || 0;
              return c.maxMarks > 0 ? (m / c.maxMarks) * 100 : m;
            });
            const mPct = pcts.length > 0 ? +(pcts.reduce((a, b) => a + b, 0) / pcts.length).toFixed(1) : null;
            return {
              id: c.id,
              catNumber: c.catNumber,
              maxMarks: c.maxMarks,
              meanPct: mPct,
              scoredCount: pcts.length,
              totalCount: studentIds.length,
            };
          })
        : [];

      // CAT average
      const catMarks = isNationalCohort ? (subjectCatMap.get(sub.id) || []) : [];
      const catMeanPct = catMarks.length > 0
        ? +(catMarks.reduce((a, b) => a + b, 0) / catMarks.length).toFixed(1)
        : null;

      const catToExamVariancePct = (isNationalCohort && hasSubScores && catMeanPct !== null)
        ? +(examMeanPct! - catMeanPct).toFixed(1)
        : null;

      const subState = submissionMap.get(sub.id);
      const isSubSubmitted = subState && ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'LOCKED'].includes(subState.status);

      subjectAnalysisList.push({
        subjectId: sub.id,
        subjectName: sub.name,
        subjectCode: sub.code,
        teacherName: sub.teacherName,
        submissionState: isSubSubmitted ? 'SUBMITTED' : 'PENDING',
        examMeanPct,
        examDeltaPct,
        examMeanPointsOrRubric,
        catMeanPct,
        catsList,
        catToExamVariancePct,
        distributionCounts,
        beCount,
        absentCount,
      });
    }

    // F. Overall Class Academic Summary
    const satLearners = learners.filter((l) => l.meanPct !== null);
    const classMeanPct = satLearners.length > 0
      ? +(satLearners.reduce((acc, l) => acc + l.meanPct!, 0) / satLearners.length).toFixed(1)
      : null;

    let baselineClassMean: number | null = null;
    if (baselineLearnerStats.length > 0) {
      baselineClassMean = +(
        baselineLearnerStats.reduce((acc, l) => acc + l.meanPct, 0) / baselineLearnerStats.length
      ).toFixed(1);
    }
    const classDeltaPct = (classMeanPct !== null && baselineClassMean !== null)
      ? +(classMeanPct - baselineClassMean).toFixed(1)
      : null;

    // Trajectory counts (only count learners who sat this exam)
    let improvedCount = 0;
    let stableCount = 0;
    let droppedCount = 0;

    if (satLearners.length > 0) {
      for (const l of satLearners) {
        if (l.deltaPct !== null) {
          if (l.deltaPct >= 2.0) improvedCount++;
          else if (l.deltaPct <= -2.0) droppedCount++;
          else stableCount++;
        }
      }
    }

    // Primary summary vs JSS summary
    let modeRubric: 'EE' | 'ME' | 'AE' | 'BE' = 'ME';
    let classMeanPoints: number | undefined;
    let classDeltaPoints: number | undefined;
    let masteryRatePct = 0;
    let beLearnerCount = 0;

    if (satLearners.length > 0) {
      if (isJunior) {
        const totalPoints = satLearners.reduce((acc, l) => acc + (l.points || 0), 0);
        classMeanPoints = +(totalPoints / satLearners.length).toFixed(1);

        if (baselineLearnerStats.length > 0) {
          const baseTotalPoints = baselineLearnerStats.reduce((acc, l) => acc + l.points, 0);
          const baseMeanPoints = +(baseTotalPoints / baselineLearnerStats.length).toFixed(1);
          classDeltaPoints = +(classMeanPoints - baseMeanPoints).toFixed(1);
        }

        // Mastery: 5-8 pts (ME1, EE2, EE1)
        const masteryCount = satLearners.filter((l) => (l.points || 0) >= 5).length;
        masteryRatePct = Math.round((masteryCount / satLearners.length) * 100);
        beLearnerCount = satLearners.filter((l) => (l.points || 0) <= 2).length;
      } else {
        const rubricFreq: Record<string, number> = { EE: 0, ME: 0, AE: 0, BE: 0 };
        for (const l of satLearners) {
          const r = getPrimaryRubric(l.meanPct!);
          rubricFreq[r] = (rubricFreq[r] || 0) + 1;
        }
        let highestCount = -1;
        for (const [r, count] of Object.entries(rubricFreq)) {
          if (count > highestCount) {
            highestCount = count;
            modeRubric = r as any;
          }
        }

        // Mastery: EE + ME
        const masteryCount = (rubricFreq.EE || 0) + (rubricFreq.ME || 0);
        masteryRatePct = Math.round((masteryCount / satLearners.length) * 100);
        beLearnerCount = rubricFreq.BE || 0;
      }
    }

    // G. Fetch Class Target Mean for this exam
    const targetRows = await db
      .select({
        id: classExamTargets.id,
        targetMeanPercentage: classExamTargets.targetMeanPercentage,
        targetMeanPoints: classExamTargets.targetMeanPoints,
        notes: classExamTargets.notes,
        setById: classExamTargets.setById,
        createdAt: classExamTargets.createdAt,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(classExamTargets)
      .leftJoin(users, eq(classExamTargets.setById, users.id))
      .where(
        and(
          eq(classExamTargets.examId, selectedExam.id),
          eq(classExamTargets.classId, classId),
          isNull(classExamTargets.deletedAt)
        )
      )
      .limit(1);

    const targetRow = targetRows[0] || null;
    const rawTargetPct = targetRow ? parseFloat(targetRow.targetMeanPercentage as any) : null;
    const rawTargetPoints = targetRow && targetRow.targetMeanPoints ? parseFloat(targetRow.targetMeanPoints as any) : null;

    // Condition: The target mean shown should be the one set before the exams started
    let wasSetBeforeExamStarted = false;
    if (targetRow) {
      if (selectedStartDate) {
        const examStartCutoff = new Date(selectedStartDate).setHours(23, 59, 59, 999);
        wasSetBeforeExamStarted = new Date(targetRow.createdAt).getTime() <= examStartCutoff;
      } else {
        wasSetBeforeExamStarted = true;
      }
    }

    const targetMeanPct = wasSetBeforeExamStarted ? rawTargetPct : null;
    const targetPoints = wasSetBeforeExamStarted
      ? (rawTargetPoints !== null
          ? rawTargetPoints
          : (isJunior && targetMeanPct !== null ? getJuniorPointScale(targetMeanPct).points : null))
      : null;
    const diffFromTargetPct = (targetMeanPct !== null && classMeanPct !== null) ? +(classMeanPct - targetMeanPct).toFixed(1) : null;
    const isTargetMet = (targetMeanPct !== null && classMeanPct !== null) ? classMeanPct >= targetMeanPct : null;
    const setByTeacherName = targetRow && targetRow.teacherFirstName ? `${targetRow.teacherFirstName} ${targetRow.teacherLastName}` : null;

    // Calculate Schoolwide Curriculum-Tier Mean for this exam
    let schoolMeanPct: number | null = null;
    let schoolModeRubric: string | null = null;
    let schoolMeanPoints: number | null = null;

    try {
      const tierClasses = allDbClasses.filter((c) =>
        isJunior ? c.levelCategory === 'JUNIOR' : c.levelCategory !== 'JUNIOR'
      );
      const tierClassIds = tierClasses.map((c) => c.id);

      if (tierClassIds.length > 0) {
        const tierClassSet = new Set(tierClassIds);
        const tierStudentIds = examRoster
          .filter((learner) => tierClassSet.has(learner.classId)).map((learner) => learner.id);
        const tierScores = await db.select({
          marksObtained: examScores.marksObtained,
          maxMarks: examScores.maxMarks,
          juniorPoints: examScores.juniorPoints,
        }).from(examScores).where(and(
          eq(examScores.examId, selectedExam.id),
          inArray(examScores.studentId, tierStudentIds),
          eq(examScores.isAbsent, false),
          isNotNull(examScores.marksObtained),
          isNull(examScores.deletedAt),
        ));

        if (tierScores.length > 0) {
          const sumMarks = tierScores.reduce((acc, s) => acc + normalizeScorePct(s.marksObtained!, s.maxMarks), 0);
          schoolMeanPct = +(sumMarks / tierScores.length).toFixed(1);
          if (!isJunior) {
            schoolModeRubric = getPrimaryRubric(schoolMeanPct);
          } else {
            const sumPts = tierScores.reduce(
              (acc, s) => acc + getJuniorPointScale(normalizeScorePct(s.marksObtained!, s.maxMarks)).points,
              0,
            );
            schoolMeanPoints = +(sumPts / tierScores.length).toFixed(1);
          }
        }
      }
    } catch (e) {
      console.warn('Failed to calculate schoolMeanPct:', e);
    }

    return {
      availableExams,
      availableClasses: allDbClasses,
      selectedExam: {
        id: selectedExam.id,
        title: selectedExam.title,
        termNumber: selectedExam.termNumber,
        year: selectedExam.year,
        startDate: selectedExam.startDate,
        endDate: selectedExam.endDate,
        status: selectedExam.status,
        hasStarted: selectedExamHasStarted,
      },
      nextExam: nextExam
        ? {
            id: nextExam.id,
            title: nextExam.title,
            termNumber: nextExam.termNumber,
            year: nextExam.year,
            startDate: nextExam.startDate,
            endDate: nextExam.endDate,
            status: nextExam.status,
            hasStarted: false,
          }
        : null,
      nextExamTarget,
      compareExam: compareExam
        ? {
            id: compareExam.id,
            title: compareExam.title,
            termNumber: compareExam.termNumber,
            year: compareExam.year,
          }
        : null,
      classInfo: {
        id: targetClass.id,
        name: targetClass.name,
        levelCategory: targetClass.levelCategory,
        numericOrder: targetClass.numericOrder,
        isJuniorSecondary: isJunior,
        isNationalTransition: isNationalCohort,
        classTeacherName: archivedAssignment
          ? archivedTeacher ? `${archivedTeacher.firstName} ${archivedTeacher.lastName}` : 'Unassigned'
          : targetClass.teacherFirstName ? `${targetClass.teacherFirstName} ${targetClass.teacherLastName}` : 'Unassigned',
        classTeacherId: archivedAssignment ? archivedAssignment.teacherId : targetClass.classTeacherId,
        enrolledCount: enrolledStudents.length,
        satCount: classTotalSat,
      },
      submissionStatus: {
        submittedSubjectsCount,
        totalSubjectsCount: classSubjects.length,
        pendingSubjects,
      },
      academicSummary: {
        meanPct: classMeanPct,
        deltaPct: classDeltaPct,
        modeRubric: isJunior ? undefined : modeRubric,
        meanPoints: classMeanPoints,
        deltaPoints: classDeltaPoints,
        masteryRatePct,
        beLearnerCount,
        schoolMeanPct,
        schoolModeRubric,
        schoolMeanPoints,
      },
      targetMean: {
        targetMeanPercentage: targetMeanPct,
        rawTargetPercentage: rawTargetPct,
        targetMeanPoints: targetPoints,
        isMet: isTargetMet,
        diffFromTarget: diffFromTargetPct,
        setByTeacherName,
        notes: targetRow?.notes || null,
        wasSetBeforeExamStarted,
        hasExamStarted: selectedExamHasStarted,
      },
      trajectoryCounts: {
        improvedCount,
        stableCount,
        droppedCount,
      },
      learners,
      subjects: subjectAnalysisList,
    };
  }

  /**
   * Retrieves Learner 360 Diagnostic data for Slide-Over Drawer using lean, targeted queries
   * (avoids re-running the full 12-query getClassWorkspace payload on every learner click).
   */
  static async getLearnerDiagnostic(
    classId: string,
    studentId: string,
    examId?: string,
    user?: AuthenticatedUser
  ) {
    const userScope = await this.resolveUserScope(user, classId);
    const { selectedExam, compareExam, allExams } = await SchoolwideOverviewService.resolveExams(
      examId,
      undefined,
    );
    if (!selectedExam) {
      const err: any = new Error('No deployed examinations found in the system.');
      err.statusCode = 404;
      throw err;
    }

    const [archive] = await db
      .select({ teachers: yearEndPromotions.classTeachers })
      .from(yearEndPromotions)
      .where(eq(yearEndPromotions.fromYear, selectedExam.year));
    if (!userScope.isLeadership) {
      const formerClass = archive && user ? archive.teachers.find((item) => item.teacherId === user.id) : undefined;
      if (formerClass && (userScope.isAssignedClassTeacher || formerClass.classId === classId)) {
        classId = formerClass.classId;
      } else if (archive || !userScope.isAssignedClassTeacher) {
        throw Object.assign(new Error('Access denied: You are not assigned as the Class Teacher for this grade.'), { statusCode: 403 });
      }
    }

    const [targetClassRows, rawRoster, subjectAllocations] = await Promise.all([
      db
        .select({
          id: classes.id,
          name: classes.name,
          levelCategory: classes.levelCategory,
          numericOrder: classes.numericOrder,
          classTeacherId: classes.classTeacherId,
          teacherFirstName: users.firstName,
          teacherLastName: users.lastName,
        })
        .from(classes)
        .leftJoin(users, eq(classes.classTeacherId, users.id))
        .where(and(eq(classes.id, classId), isNull(classes.deletedAt))),
      getExamRoster(selectedExam.id, classId),
      db
        .select({
          subjectId: subjects.id,
          subjectName: subjects.name,
          subjectCode: subjects.code,
          teacherId: users.id,
          teacherFirstName: users.firstName,
          teacherLastName: users.lastName,
        })
        .from(teacherSubjectAllocations)
        .innerJoin(subjects, eq(teacherSubjectAllocations.subjectId, subjects.id))
        .leftJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
        .where(
          and(
            eq(teacherSubjectAllocations.classId, classId),
            eq(teacherSubjectAllocations.academicYear, selectedExam.year),
            isNull(teacherSubjectAllocations.deletedAt),
            isNull(subjects.deletedAt),
          ),
        ),
    ]);

    const targetClass = targetClassRows[0];
    if (!targetClass) {
      const err: any = new Error('Specified class was not found.');
      err.statusCode = 404;
      throw err;
    }
    if (!isClassIncludedInExam(targetClass, selectedExam.excludedClassIds)) {
      const err: any = new Error(`${targetClass.name} is excluded from this examination.`);
      err.statusCode = 400;
      throw err;
    }

    const enrolledStudents = rawRoster.filter((candidate) => !candidate.deletedAt);
    const targetStudent = enrolledStudents.find((st) => st.id === studentId);
    if (!targetStudent) {
      const err: any = new Error('Student not found in this class.');
      err.statusCode = 404;
      throw err;
    }

    const isJunior = isJuniorGrade(targetClass);
    const isNationalCohort = isNationalExamClass(targetClass);
    const studentIds = enrolledStudents.map((st) => st.id);

    // Fetch current exam scores once for rank & class subject means
    const currentScores = studentIds.length > 0
      ? await db
          .select({
            studentId: examScores.studentId,
            subjectId: examScores.subjectId,
            marksObtained: examScores.marksObtained,
            maxMarks: examScores.maxMarks,
            isAbsent: examScores.isAbsent,
          })
          .from(examScores)
          .where(
            and(
              eq(examScores.examId, selectedExam.id),
              inArray(examScores.studentId, studentIds),
              isNull(examScores.deletedAt),
            ),
          )
      : [];

    let classSubjects = subjectAllocations.map((sa) => ({
      id: sa.subjectId,
      name: sa.subjectName,
      code: sa.subjectCode,
      teacherName: sa.teacherFirstName ? `${sa.teacherFirstName} ${sa.teacherLastName}` : 'Unallocated',
    }));

    if (classSubjects.length === 0 && studentIds.length > 0) {
      const distinctExamSubjects = await db
        .selectDistinct({
          id: subjects.id,
          name: subjects.name,
          code: subjects.code,
        })
        .from(examScores)
        .innerJoin(subjects, eq(examScores.subjectId, subjects.id))
        .where(
          and(
            eq(examScores.examId, selectedExam.id),
            inArray(examScores.studentId, studentIds),
            isNull(examScores.deletedAt),
          ),
        );
      classSubjects = distinctExamSubjects.map((s) => ({
        id: s.id,
        name: s.name,
        code: s.code,
        teacherName: 'Assigned Staff',
      }));
    }

    // Group normalized scores by student and subject (excluding ABS)
    const subjectTotals = new Map<string, { sum: number; count: number }>();
    const studentPctMap = new Map<string, Map<string, number>>();
    const diagAbsentMap = new Map<string, Set<string>>();
    for (const cs of currentScores) {
      if (cs.isAbsent || cs.marksObtained === null || cs.marksObtained === undefined) {
        if (cs.isAbsent) {
          if (!diagAbsentMap.has(cs.studentId)) diagAbsentMap.set(cs.studentId, new Set());
          diagAbsentMap.get(cs.studentId)!.add(cs.subjectId);
        }
        continue;
      }
      const pct = normalizeScorePct(cs.marksObtained, cs.maxMarks);
      if (!studentPctMap.has(cs.studentId)) studentPctMap.set(cs.studentId, new Map());
      studentPctMap.get(cs.studentId)!.set(cs.subjectId, pct);
      if (!subjectTotals.has(cs.subjectId)) subjectTotals.set(cs.subjectId, { sum: 0, count: 0 });
      const st = subjectTotals.get(cs.subjectId)!;
      st.sum += pct;
      st.count += 1;
    }

    const rankCandidates = enrolledStudents.map((st) => {
      const map = studentPctMap.get(st.id);
      const absSet = diagAbsentMap.get(st.id);
      let sum = 0;
      let count = 0;
      for (const sub of classSubjects) {
        if (map?.has(sub.id)) {
          sum += map.get(sub.id)!;
          count += 1;
        }
      }
      return {
        studentId: st.id,
        meanPct: count > 0 ? +(sum / count).toFixed(1) : null,
        hasAbsent: Boolean(absSet && absSet.size > 0),
      };
    });
    const currentRankLookup = assignCompetitionRanks(
      rankCandidates,
      (item) => (item.meanPct !== null && !item.hasAbsent ? item.meanPct : null),
    );
    const currentCandidate = rankCandidates.find((c) => c.studentId === studentId)!;
    const learnerRank = currentRankLookup.get(currentCandidate) ?? null;
    const learnerMeanPct = currentCandidate.meanPct;
    const learnerOverallRubricOrPoints = learnerMeanPct !== null
      ? (isJunior
        ? `${getJuniorPointScale(learnerMeanPct).points} pts (${getJuniorPointScale(learnerMeanPct).label})`
        : getPrimaryRubric(learnerMeanPct))
      : '—';

    // Run independent follow-up queries in parallel (past 4 exams, baseline learner scores, CATs, term dates)
    const pastExams = [...allExams].slice(0, 4);
    const pastExamIds = pastExams.map((e) => e.id);

    const [prevExamScores, historyScores, pastRosters, termCats, termRows] = await Promise.all([
      compareExam
        ? db
            .select({
              subjectId: examScores.subjectId,
              marksObtained: examScores.marksObtained,
              maxMarks: examScores.maxMarks,
            })
            .from(examScores)
            .where(
              and(
                eq(examScores.examId, compareExam.id),
                eq(examScores.studentId, studentId),
                eq(examScores.isAbsent, false),
                isNotNull(examScores.marksObtained),
                isNull(examScores.deletedAt),
              ),
            )
        : Promise.resolve([]),
      pastExamIds.length > 0
        ? db
            .select({
              examId: examScores.examId,
              studentId: examScores.studentId,
              marksObtained: examScores.marksObtained,
              maxMarks: examScores.maxMarks,
              isAbsent: examScores.isAbsent,
            })
            .from(examScores)
            .where(and(inArray(examScores.examId, pastExamIds), isNull(examScores.deletedAt)))
        : Promise.resolve([]),
      Promise.all(pastExams.map((ex) => (ex.id === selectedExam.id ? Promise.resolve(rawRoster) : getExamRoster(ex.id, classId)))),
      isNationalCohort
        ? db
            .select({
              id: catAssessments.id,
              subjectId: catAssessments.subjectId,
              maxMarks: catAssessments.maxMarks,
            })
            .from(catAssessments)
            .where(
              and(
                eq(catAssessments.termId, selectedExam.termId),
                eq(catAssessments.classId, classId),
                isNull(catAssessments.deletedAt),
              ),
            )
        : Promise.resolve([]),
      db
        .select({ startDate: academicTerms.startDate, endDate: academicTerms.endDate })
        .from(academicTerms)
        .where(eq(academicTerms.id, selectedExam.termId))
        .limit(1),
    ]);

    const prevMarksMap = new Map<string, number>();
    let prevSumPct = 0;
    for (const ps of prevExamScores) {
      const pct = normalizeScorePct(ps.marksObtained!, ps.maxMarks);
      prevMarksMap.set(ps.subjectId, pct);
      prevSumPct += pct;
    }
    const prevMeanPct = prevExamScores.length > 0 ? +(prevSumPct / prevExamScores.length).toFixed(1) : null;
    const learnerDeltaPct = learnerMeanPct !== null && prevMeanPct !== null
      ? +(learnerMeanPct - prevMeanPct).toFixed(1)
      : null;

    // Historical trajectory (oldest -> newest)
    const historyByExam = new Map<string, Map<string, { sumPct: number; count: number; hasAbsent: boolean }>>();
    for (const score of historyScores) {
      if (!historyByExam.has(score.examId)) historyByExam.set(score.examId, new Map());
      const byStu = historyByExam.get(score.examId)!;
      if (!byStu.has(score.studentId)) byStu.set(score.studentId, { sumPct: 0, count: 0, hasAbsent: false });
      const entry = byStu.get(score.studentId)!;
      if (score.isAbsent || score.marksObtained === null || score.marksObtained === undefined) {
        if (score.isAbsent) entry.hasAbsent = true;
        continue;
      }
      entry.sumPct += normalizeScorePct(score.marksObtained, score.maxMarks);
      entry.count += 1;
    }

    const rosterByExamId = new Map(pastExams.map((ex, idx) => [ex.id, pastRosters[idx]]));
    const examHistory: Array<{
      examId: string;
      examName: string;
      termName: string;
      meanPct: number;
      rubricOrPoints: string;
      rank: number | null;
    }> = [];

    for (const ex of [...pastExams].reverse()) {
      const byStu = historyByExam.get(ex.id);
      const stuEntry = byStu?.get(studentId);
      if (!stuEntry || stuEntry.count === 0) continue;

      const meanPct = +(stuEntry.sumPct / stuEntry.count).toFixed(1);
      const rubricOrPts = isJunior
        ? `${getJuniorPointScale(meanPct).points} pts (${getJuniorPointScale(meanPct).label})`
        : getPrimaryRubric(meanPct);

      let computedRank: number | null = learnerRank;
      if (ex.id !== selectedExam.id) {
        const rosterIds = new Set(
          (rosterByExamId.get(ex.id) || []).filter((r) => !r.deletedAt).map((r) => r.id),
        );
        const classMeans = [...rosterIds].map((id) => {
          const e = byStu?.get(id);
          return { id, mean: e && e.count > 0 && !e.hasAbsent ? +(e.sumPct / e.count).toFixed(1) : null };
        });
        const rankMap = assignCompetitionRanks(classMeans, (item) => item.mean);
        const target = classMeans.find((item) => item.id === studentId);
        computedRank = target ? (rankMap.get(target) ?? null) : null;
      }

      examHistory.push({
        examId: ex.id,
        examName: ex.title,
        termName: `T${ex.termNumber} ${ex.year}`,
        meanPct,
        rubricOrPoints: rubricOrPts,
        rank: computedRank,
      });
    }

    // CAT scores for national transition cohorts + attendance in parallel
    const catIds = termCats.map((c) => c.id);
    const term = termRows[0];
    const [learnerCatScores, attendance] = await Promise.all([
      catIds.length > 0
        ? db
            .select({
              catId: catScores.catId,
              marksObtained: catScores.marksObtained,
            })
            .from(catScores)
            .where(
              and(
                inArray(catScores.catId, catIds),
                eq(catScores.studentId, studentId),
                isNull(catScores.deletedAt),
              ),
            )
        : Promise.resolve([]),
      term ? recordedAttendance(classId, { studentId, ...term }) : Promise.resolve(undefined),
    ]);

    const catMap = new Map(termCats.map((c) => [c.id, c]));
    const subCatTotals = new Map<string, { sum: number; count: number }>();
    for (const cs of learnerCatScores) {
      const cat = catMap.get(cs.catId);
      if (!cat) continue;
      const marks = typeof cs.marksObtained === 'number' ? cs.marksObtained : parseFloat(cs.marksObtained as any) || 0;
      const normalizedPct = cat.maxMarks > 0 ? (marks / cat.maxMarks) * 100 : marks;
      if (!subCatTotals.has(cat.subjectId)) subCatTotals.set(cat.subjectId, { sum: 0, count: 0 });
      const cur = subCatTotals.get(cat.subjectId)!;
      cur.sum += normalizedPct;
      cur.count += 1;
    }

    const learnerScores = studentPctMap.get(studentId);
    const learnerAbsentSubjects = diagAbsentMap.get(studentId);
    const subjectComparison = classSubjects.map((sub) => {
      const isAbsent = Boolean(learnerAbsentSubjects?.has(sub.id));
      const examMark = !isAbsent && learnerScores?.has(sub.id) ? learnerScores.get(sub.id)! : null;
      const rubricOrPts = isAbsent
        ? 'ABS'
        : examMark !== null
        ? (isJunior
          ? `${getJuniorPointScale(examMark).points} pts (${getJuniorPointScale(examMark).label})`
          : getPrimaryRubric(examMark))
        : null;
      const subTot = subjectTotals.get(sub.id);
      const classMean = subTot && subTot.count > 0 ? +(subTot.sum / subTot.count).toFixed(1) : null;
      const varianceFromClass = examMark !== null && classMean !== null ? +(examMark - classMean).toFixed(1) : null;
      const catTot = subCatTotals.get(sub.id);
      const catAvg = catTot && catTot.count > 0 ? +(catTot.sum / catTot.count).toFixed(1) : null;
      const catGap = examMark !== null && catAvg !== null ? +(examMark - catAvg).toFixed(1) : null;
      const prevMark = prevMarksMap.has(sub.id) ? prevMarksMap.get(sub.id)! : null;
      const subDelta = examMark !== null && prevMark !== null ? +(examMark - prevMark).toFixed(1) : null;

      return {
        subjectId: sub.id,
        subjectName: sub.name,
        subjectCode: sub.code,
        teacherName: sub.teacherName,
        isAbsent,
        learnerExamMarks: examMark,
        learnerRubricOrPoints: rubricOrPts,
        classSubjectMeanPct: classMean,
        varianceFromClassMean: varianceFromClass,
        learnerCatAvgPct: catAvg,
        catToExamGap: catGap,
        previousExamMarks: prevMark,
        subjectDelta: subDelta,
      };
    });

    const attendanceStats = summarizeAttendance(attendance?.get(studentId));
    const attendanceSummary = attendanceStats.attendanceRate === null
      ? null
      : {
          totalSchoolDays: attendanceStats.totalDays,
          daysPresent: attendanceStats.presentDays,
          daysAbsent: attendanceStats.absentDays,
          attendancePct: attendanceStats.attendanceRate,
        };

    return {
      studentProfile: {
        id: targetStudent.id,
        fullName: `${targetStudent.firstName} ${targetStudent.lastName}`.trim(),
        admissionNo: targetStudent.admissionNumber || targetStudent.assessmentNumber || 'N/A',
        gender: targetStudent.gender,
        rank: learnerRank,
        totalLearners: enrolledStudents.length,
        meanPct: learnerMeanPct,
        overallRubricOrPoints: learnerOverallRubricOrPoints,
        deltaPct: learnerDeltaPct,
      },
      classInfo: {
        id: targetClass.id,
        name: targetClass.name,
        levelCategory: targetClass.levelCategory,
        numericOrder: targetClass.numericOrder,
        isJuniorSecondary: isJunior,
        isNationalTransition: isNationalCohort,
        classTeacherName: targetClass.teacherFirstName
          ? `${targetClass.teacherFirstName} ${targetClass.teacherLastName}`.trim()
          : 'Unassigned',
        classTeacherId: targetClass.classTeacherId,
        enrolledCount: enrolledStudents.length,
      },
      examHistory,
      subjectComparison,
      attendanceSummary,
    };
  }

  /**
   * Sets or updates Class Target Mean for an examination
   */
  static async setTargetMean(
    classId: string,
    body: {
      examId?: string | null;
      targetMeanPercentage: number;
      targetMeanPoints?: number;
      notes?: string;
    },
    user?: AuthenticatedUser
  ) {
    if (!user) {
      const err: any = new Error('Authentication required');
      err.statusCode = 401;
      throw err;
    }

    const userScope = await this.resolveUserScope(user, classId);
    if (!userScope.isLeadership && !userScope.isAssignedClassTeacher) {
      const err: any = new Error('Access denied: Only assigned Class Teachers or leadership can set class target expectations.');
      err.statusCode = 403;
      throw err;
    }

    if (body.targetMeanPercentage === undefined || isNaN(Number(body.targetMeanPercentage))) {
      const err: any = new Error('A valid Target Mean Percentage is required.');
      err.statusCode = 400;
      throw err;
    }

    const [targetClass] = await db
      .select({
        id: classes.id,
        name: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
      })
      .from(classes)
      .where(and(eq(classes.id, classId), isNull(classes.deletedAt)));

    if (!targetClass) {
      const err: any = new Error('Specified class was not found.');
      err.statusCode = 404;
      throw err;
    }

    const now = new Date();
    let resolvedExamId: string | null = null;

    if (body.examId) {
      await publishedExam(body.examId);
      // Verify examination exists, is not deployed, includes class, has not started, and has no marks yet
      const [targetExam] = await db
        .select({
          id: examinations.id,
          title: examinations.title,
          startDate: examinations.startDate,
          status: examinations.status,
          excludedClassIds: examinations.excludedClassIds,
        })
        .from(examinations)
        .where(and(eq(examinations.id, body.examId), isNull(examinations.deletedAt)));

      if (!targetExam) {
        const err: any = new Error('Specified examination was not found.');
        err.statusCode = 404;
        throw err;
      }

      if (targetExam.status === 'LOCKED') {
        const err: any = new Error(
          `Results for ${targetExam.title} have already been deployed. Target mean can only be set for an upcoming examination.`
        );
        err.statusCode = 400;
        throw err;
      }

      if (!isClassIncludedInExam(targetClass, targetExam.excludedClassIds)) {
        const err: any = new Error(`${targetClass.name} is excluded from ${targetExam.title}.`);
        err.statusCode = 400;
        throw err;
      }

      const examStart = targetExam.startDate ? new Date(targetExam.startDate) : null;
      if (examStart && examStart <= now) {
        const err: any = new Error(
          `This examination (${targetExam.title}) has already started. Target expectations can only be set before an examination commences.`
        );
        err.statusCode = 400;
        throw err;
      }

      const [existingScore] = await db
        .select({ id: examScores.id })
        .from(examScores)
        .where(and(eq(examScores.examId, body.examId), isNull(examScores.deletedAt)))
        .limit(1);

      if (existingScore) {
        const err: any = new Error(
          `Marking has already begun for ${targetExam.title}. Target mean can only be set for an upcoming examination before marking starts.`
        );
        err.statusCode = 400;
        throw err;
      }

      resolvedExamId = targetExam.id;
    } else {
      const candidates = await db
        .select({
          id: examinations.id,
          startDate: examinations.startDate,
          excludedClassIds: examinations.excludedClassIds,
          createdAt: examinations.createdAt,
        })
        .from(examinations)
        .where(and(isNull(examinations.deletedAt), eq(examinations.status, 'APPROVED')));

      const candidateIds = candidates.map((e) => e.id);
      const scoredIds = new Set<string>();
      if (candidateIds.length > 0) {
        const scoredRows = await db
          .selectDistinct({ examId: examScores.examId })
          .from(examScores)
          .where(and(inArray(examScores.examId, candidateIds), isNull(examScores.deletedAt)));
        for (const r of scoredRows) scoredIds.add(r.examId);
      }

      const eligible = candidates
        .filter((e) => {
          if (!isClassIncludedInExam(targetClass, e.excludedClassIds)) return false;
          if (scoredIds.has(e.id)) return false;
          const sDate = e.startDate ? new Date(e.startDate) : null;
          return !sDate || sDate > now;
        })
        .sort((a, b) => {
          if (a.startDate && b.startDate) return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
          if (a.startDate) return -1;
          if (b.startDate) return 1;
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        });

      resolvedExamId = eligible[0]?.id ?? null;
    }

    const targetPct = Number(body.targetMeanPercentage);
    if (targetPct < 0 || targetPct > 100) {
      const err: any = new Error('Target Mean Percentage must be between 0 and 100.');
      err.statusCode = 400;
      throw err;
    }

    if (resolvedExamId) {
      await db
        .insert(classExamTargets)
        .values({
          examId: resolvedExamId,
          classId,
          targetMeanPercentage: String(targetPct),
          targetMeanPoints: body.targetMeanPoints ? String(body.targetMeanPoints) : null,
          setById: user.id,
          notes: body.notes || null,
        })
        .onConflictDoUpdate({
          target: [classExamTargets.examId, classExamTargets.classId],
          set: {
            targetMeanPercentage: String(targetPct),
            targetMeanPoints: body.targetMeanPoints ? String(body.targetMeanPoints) : null,
            setById: user.id,
            notes: body.notes || null,
            updatedAt: new Date(),
          },
        });
    } else {
      const [existingPending] = await db
        .select({ id: classExamTargets.id })
        .from(classExamTargets)
        .where(
          and(
            isNull(classExamTargets.examId),
            eq(classExamTargets.classId, classId),
            isNull(classExamTargets.deletedAt),
          ),
        )
        .limit(1);

      if (existingPending) {
        await db
          .update(classExamTargets)
          .set({
            targetMeanPercentage: String(targetPct),
            targetMeanPoints: body.targetMeanPoints ? String(body.targetMeanPoints) : null,
            setById: user.id,
            notes: body.notes || null,
            updatedAt: new Date(),
          })
          .where(eq(classExamTargets.id, existingPending.id));
      } else {
        await db.insert(classExamTargets).values({
          examId: null,
          classId,
          targetMeanPercentage: String(targetPct),
          targetMeanPoints: body.targetMeanPoints ? String(body.targetMeanPoints) : null,
          setById: user.id,
          notes: body.notes || null,
        });
      }
    }

    const isQueued = resolvedExamId === null;
    return {
      success: true,
      queued: isQueued,
      message: isQueued
        ? 'Class target mean saved for the next examination.'
        : 'Class target mean expectation saved successfully.',
      targetMean: {
        targetMeanPercentage: targetPct,
        targetMeanPoints: body.targetMeanPoints || null,
        isQueued,
      },
    };
  }

  /**
   * Returns per-learner summative report sheets (up to 3 assessments side by side)
   * matching the school's physical term summative report booklet.
   */
  static async getSummativeReports(
    classId: string,
    user?: AuthenticatedUser,
    query: { termId?: string; examIds?: string[] } = {},
  ) {
    const scope = await this.resolveUserScope(user, classId);
    if (!scope.isLeadership && !scope.isAssignedClassTeacher) {
      const err: any = new Error('You do not have permission to view summative reports for this class.');
      err.statusCode = 403;
      throw err;
    }

    const [classRow] = await db
      .select({
        id: classes.id,
        name: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
        classTeacherId: classes.classTeacherId,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(classes)
      .leftJoin(users, eq(classes.classTeacherId, users.id))
      .where(and(eq(classes.id, classId), isNull(classes.deletedAt)));

    if (!classRow) {
      const err: any = new Error('Class not found.');
      err.statusCode = 404;
      throw err;
    }

    if (classRow.name.trim().toLowerCase() === 'playgroup') {
      const err: any = new Error('Playgroup does not sit examinations or generate summative report sheets.');
      err.statusCode = 400;
      throw err;
    }

    const isJuniorSecondary = isJuniorGrade(classRow);
    const classTeacherName = classRow.teacherFirstName
      ? `${classRow.teacherFirstName} ${classRow.teacherLastName || ''}`.trim()
      : 'Unassigned';

    const [settingsRow] = await db
      .select({ schoolName: systemSettings.schoolName })
      .from(systemSettings)
      .where(isNull(systemSettings.deletedAt))
      .limit(1);

    const availableTerms = await db
      .select({
        id: academicTerms.id,
        year: academicTerms.year,
        termNumber: academicTerms.termNumber,
        startDate: academicTerms.startDate,
        endDate: academicTerms.endDate,
        isCurrent: academicTerms.isCurrent,
      })
      .from(academicTerms)
      .where(isNull(academicTerms.deletedAt))
      .orderBy(desc(academicTerms.year), desc(academicTerms.termNumber));

    const selectedTerm =
      (query.termId ? availableTerms.find((t) => t.id === query.termId) : undefined) ||
      availableTerms.find((t) => t.isCurrent) ||
      availableTerms[0] ||
      null;

    if (!selectedTerm) {
      return {
        schoolName: settingsRow?.schoolName || 'Eldoret Muslim Academy',
        term: null,
        nextTermStartDate: null,
        availableTerms: [],
        classInfo: {
          id: classRow.id,
          name: classRow.name,
          levelCategory: classRow.levelCategory,
          numericOrder: classRow.numericOrder,
          isJuniorSecondary,
          classTeacherName,
        },
        termExams: [],
        selectedExamIds: [],
        subjects: [],
        learners: [],
      };
    }

    const nextTermYear = selectedTerm.termNumber >= 3 ? selectedTerm.year + 1 : selectedTerm.year;
    const nextTermNumber = selectedTerm.termNumber >= 3 ? 1 : selectedTerm.termNumber + 1;
    const nextTerm = availableTerms.find(
      (t) => t.year === nextTermYear && t.termNumber === nextTermNumber,
    );

    const rawTermExams = await db
      .select({
        id: examinations.id,
        title: examinations.title,
        startDate: examinations.startDate,
        endDate: examinations.endDate,
        status: examinations.status,
        excludedClassIds: examinations.excludedClassIds,
        createdAt: examinations.createdAt,
      })
      .from(examinations)
      .where(
        and(
          eq(examinations.termId, selectedTerm.id),
          isNull(examinations.deletedAt),
          eq(examinations.status, 'LOCKED'),
        ),
      )
      .orderBy(sql`${examinations.startDate} ASC NULLS LAST`, sql`${examinations.createdAt} ASC`);

    const termExams = rawTermExams
      .filter((exam) => isClassIncludedInExam(classRow, exam.excludedClassIds))
      .map(({ excludedClassIds: _excl, ...rest }) => rest);

    let pendingExam: { id: string; title: string } | null = null;
    if (termExams.length === 0) {
      const pendingCandidates = await db
        .select({
          id: examinations.id,
          title: examinations.title,
          excludedClassIds: examinations.excludedClassIds,
        })
        .from(examinations)
        .where(
          and(
            eq(examinations.termId, selectedTerm.id),
            isNull(examinations.deletedAt),
            eq(examinations.status, 'APPROVED'),
          ),
        )
        .orderBy(desc(examinations.createdAt));
      const matched = pendingCandidates.find((exam) =>
        isClassIncludedInExam(classRow, exam.excludedClassIds),
      );
      if (matched) {
        pendingExam = { id: matched.id, title: matched.title };
      }
    }

    const selectedExams = selectSummativeExams(termExams, query.examIds);
    const selectedExamIds = selectedExams.map((e) => e.id);

    const classSubjects = await db
      .select({
        id: subjects.id,
        name: subjects.name,
        code: subjects.code,
      })
      .from(subjects)
      .where(and(eq(subjects.levelCategory, classRow.levelCategory), isNull(subjects.deletedAt)))
      .orderBy(sql`${subjects.name} ASC`);

    // Build learner list strictly from selected exam rosters when exams are chosen (avoid injecting current active students into historical rosters)
    const learnerMap = new Map<
      string,
      { id: string; fullName: string; assessmentNumber: string | null; admissionNumber: string | null }
    >();

    if (selectedExams.length > 0) {
      for (const exam of selectedExams) {
        const roster = await getExamRoster(exam.id, classId);
        for (const st of roster) {
          if (st.deletedAt) continue;
          if (!learnerMap.has(st.id)) {
            learnerMap.set(st.id, {
              id: st.id,
              fullName: `${st.firstName} ${st.middleName || ''} ${st.lastName}`.replace(/\s+/g, ' ').trim(),
              assessmentNumber: st.assessmentNumber,
              admissionNumber: st.admissionNumber,
            });
          }
        }
      }
    } else {
      const activeLearners = await db
        .select({
          id: students.id,
          firstName: students.firstName,
          middleName: students.middleName,
          lastName: students.lastName,
          assessmentNumber: students.assessmentNumber,
          admissionNumber: students.admissionNumber,
        })
        .from(students)
        .where(and(eq(students.classId, classId), eq(students.status, 'ACTIVE'), isNull(students.deletedAt)));

      for (const st of activeLearners) {
        learnerMap.set(st.id, {
          id: st.id,
          fullName: `${st.firstName} ${st.middleName || ''} ${st.lastName}`.replace(/\s+/g, ' ').trim(),
          assessmentNumber: st.assessmentNumber,
          admissionNumber: st.admissionNumber,
        });
      }
    }

    const sortedLearners = [...learnerMap.values()].sort((a, b) =>
      a.fullName.localeCompare(b.fullName, 'en', { sensitivity: 'base' }),
    );
    const studentIds = sortedLearners.map((l) => l.id);

    const scoreLookup = new Map<string, SummativeAssessmentCell>();
    if (selectedExamIds.length > 0 && studentIds.length > 0) {
      const rawScores = await db
        .select({
          examId: examScores.examId,
          studentId: examScores.studentId,
          subjectId: examScores.subjectId,
          marksObtained: examScores.marksObtained,
          maxMarks: examScores.maxMarks,
          isAbsent: examScores.isAbsent,
        })
        .from(examScores)
        .where(
          and(
            inArray(examScores.examId, selectedExamIds),
            inArray(examScores.studentId, studentIds),
            isNull(examScores.deletedAt),
          ),
        );

      for (const row of rawScores) {
        const formatted = formatSummativeCell(row.marksObtained, row.maxMarks, isJuniorSecondary, Boolean(row.isAbsent));
        if (formatted) {
          scoreLookup.set(`${row.studentId}:${row.subjectId}:${row.examId}`, formatted);
        }
      }
    }

    const learners = sortedLearners.map((learner) => ({
      ...learner,
      rows: classSubjects.map((subject) => ({
        subjectId: subject.id,
        subjectName: subject.name,
        subjectCode: subject.code,
        assessments: [0, 1, 2].map((slot) => {
          const exam = selectedExams[slot];
          if (!exam) return null;
          return scoreLookup.get(`${learner.id}:${subject.id}:${exam.id}`) ?? null;
        }) as [SummativeAssessmentCell | null, SummativeAssessmentCell | null, SummativeAssessmentCell | null],
      })),
    }));

    return {
      schoolName: settingsRow?.schoolName || 'Eldoret Muslim Academy',
      term: selectedTerm,
      nextTermStartDate: nextTerm?.startDate ?? null,
      availableTerms,
      classInfo: {
        id: classRow.id,
        name: classRow.name,
        levelCategory: classRow.levelCategory,
        numericOrder: classRow.numericOrder,
        isJuniorSecondary,
        classTeacherName,
      },
      termExams,
      pendingExam,
      selectedExamIds,
      subjects: classSubjects,
      learners,
    };
  }
}

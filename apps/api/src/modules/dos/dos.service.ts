import { getExamRoster } from '../exams/examRoster.js';
import { isClassIncludedInExam } from '../exams/examScope.js';
import {
  assignCompetitionRanks,
  isJuniorExceeding,
  isJuniorNeedsAttention,
  isJuniorProficient,
  normalizeScorePct,
} from '../exams/examScoring.js';
import { teachingScope } from '../academic-access/teachingScope.js';
import { publishedExam } from '../exams/examAccess.js';
import { db } from '../../config/db.js';
import { AcademicTermsService } from '../academic-terms/academicTerms.service.js';
import {
  examScores,
  subjects,
  classes,
  students,
  examinations,
  academicTerms,
  systemSettings,
  users,
  teacherSubjectAllocations,
  markingAllocations,
  catAssessments,
  catScores,
  markSubmissions,
  subjectExamTargets,
  calculateCbcRubric,
  calculateJuniorPoints,
  isJuniorSecondaryClass,
  eq,
  isNull,
  isNotNull,
  and,
  desc,
  sql,
  inArray,
  count,
} from '@school/shared';
import { AuthenticatedUser } from '../../middleware/auth.js';
import { LeaveRequestsService } from '../leave-requests/leaveRequests.service.js';

export class DosService {
  static async getSubjectAnalytics(user?: AuthenticatedUser) {
    const isLeadership = !user || ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'].includes(user.roleName || '');
    const managedClassIds = new Set<string>();
    const allocatedClassSubjectPairs = new Set<string>();
    const allocatedClassIds = new Set<string>();
    const allocatedSubjectIds = new Set<string>();

    if (!isLeadership && user) {
      // 1. Resolve Class Teacher assignments
      const assignedClasses = await db
        .select({
          id: classes.id,
          levelCategory: classes.levelCategory,
        })
        .from(classes)
        .where(and(eq(classes.classTeacherId, user.id), isNull(classes.deletedAt)));

      for (const cls of assignedClasses) {
        managedClassIds.add(cls.id);
      }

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

      // 2. Resolve Subject Allocations
      const [teacherAllocs, markingAllocs] = await Promise.all([
        db
          .select({
            classId: teacherSubjectAllocations.classId,
            subjectId: teacherSubjectAllocations.subjectId,
          })
          .from(teacherSubjectAllocations)
          .where(and(eq(teacherSubjectAllocations.teacherId, user.id), isNull(teacherSubjectAllocations.deletedAt))),
        db
          .select({
            classId: markingAllocations.classId,
            subjectId: markingAllocations.subjectId,
          })
          .from(markingAllocations)
          .where(and(eq(markingAllocations.teacherId, user.id), isNull(markingAllocations.deletedAt))),
      ]);

      for (const a of [...teacherAllocs, ...markingAllocs]) {
        allocatedClassSubjectPairs.add(`${a.classId}:${a.subjectId}`);
        allocatedClassIds.add(a.classId);
        allocatedSubjectIds.add(a.subjectId);
      }

      // Zero-allocation check
      if (managedClassIds.size === 0 && allocatedClassSubjectPairs.size === 0) {
        const forbiddenError = new Error('Access denied: You do not have an active class assignment or subject allocation.');
        (forbiddenError as any).statusCode = 403;
        throw forbiddenError;
      }
    }

    const [subjectsList, allClassesList] = await Promise.all([
      db
        .select()
        .from(subjects)
        .where(isNull(subjects.deletedAt))
        .orderBy(subjects.name),
      db
        .select({
          id: classes.id,
          levelCategory: classes.levelCategory,
          numericOrder: classes.numericOrder,
        })
        .from(classes)
        .where(isNull(classes.deletedAt)),
    ]);

    let visibleSubjectsList = subjectsList;
    if (!isLeadership) {
      visibleSubjectsList = subjectsList.filter((s) => {
        if (allocatedSubjectIds.has(s.id)) return true;
        if (managedClassIds.size > 0) {
          return Array.from(managedClassIds).some((cId) => {
            const cls = allClassesList.find((c) => c.id === cId);
            if (!cls) return false;
            if (cls.levelCategory === s.levelCategory) return true;
            if (
              ['PRIMARY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(cls.levelCategory) &&
              ['PRIMARY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(s.levelCategory)
            ) {
              return isJuniorSecondaryClass(cls as any) === (s.levelCategory === 'JUNIOR');
            }
            return false;
          });
        }
        return false;
      });
    }

    const allowedClassIds = isLeadership
      ? null
      : (managedClassIds.size > 0
          ? Array.from(managedClassIds)
          : Array.from(allocatedClassIds));

    const whereConditions: any[] = [
      isNull(examScores.deletedAt),
      eq(examScores.isAbsent, false),
      isNotNull(examScores.marksObtained),
      isNull(students.deletedAt),
      isNull(subjects.deletedAt),
      isNull(classes.deletedAt),
    ];
    if (allowedClassIds && allowedClassIds.length > 0) {
      whereConditions.push(inArray(classes.id, allowedClassIds));
    }

    const scores = await db
      .select({
        score: {
          marksObtained: examScores.marksObtained,
          maxMarks: examScores.maxMarks,
        },
        subject: {
          id: subjects.id,
        },
        class: {
          id: classes.id,
          name: classes.name,
          numericOrder: classes.numericOrder,
          levelCategory: classes.levelCategory,
        },
      })
      .from(examScores)
      .innerJoin(subjects, eq(examScores.subjectId, subjects.id))
      .innerJoin(students, eq(examScores.studentId, students.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .where(and(...whereConditions));

    const authorizedScores = (isLeadership
      ? scores
      : scores.filter((row) => {
          if (managedClassIds.has(row.class.id)) return true;
          if (allocatedClassSubjectPairs.has(`${row.class.id}:${row.subject.id}`)) return true;
          return false;
        })
    ).filter((row) => isClassIncludedInExam(row.class, []));

    const distribution = visibleSubjectsList.map((s) => {
      const subjectScores = authorizedScores.filter((sc) => sc.subject.id === s.id);
      const totalCount = subjectScores.length;

      let eeCount = 0;
      let meCount = 0;
      let aeCount = 0;
      let beCount = 0;
      let totalMarksSum = 0;

      subjectScores.forEach((sc) => {
        const marks = normalizeScorePct(sc.score.marksObtained!, sc.score.maxMarks);
        totalMarksSum += marks;
        const rub = calculateCbcRubric(marks, 100).code;
        if (rub === 'EE') eeCount++;
        else if (rub === 'ME') meCount++;
        else if (rub === 'AE') aeCount++;
        else beCount++;
      });

      const averageScore = totalCount > 0 ? Math.round((totalMarksSum / totalCount) * 10) / 10 : 0;

      return {
        subjectId: s.id,
        subjectName: s.name,
        subjectCode: s.code,
        levelCategory: s.levelCategory,
        totalLearnersTested: totalCount,
        averageScore,
        gradeBreakdown: {
          EE: eeCount,
          ME: meCount,
          AE: aeCount,
          BE: beCount,
        },
      };
    });

    return distribution;
  }

  static async getExamAnalysis(examId?: string, classId?: string, user?: AuthenticatedUser) {
    if (examId) await publishedExam(examId);
    const isLeadership = !user || ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'].includes(user.roleName || '');

    const managedClassIds = new Set<string>();
    const allocatedClassSubjectPairs = new Set<string>();
    const allocatedClassIds = new Set<string>();
    const allocatedSubjectIds = new Set<string>();

    if (!isLeadership && user) {
      // 1. Resolve Class Teacher assignments
      const assignedClasses = await db
        .select({
          id: classes.id,
          name: classes.name,
          levelCategory: classes.levelCategory,
          numericOrder: classes.numericOrder,
        })
        .from(classes)
        .where(and(eq(classes.classTeacherId, user.id), isNull(classes.deletedAt)));

      for (const cls of assignedClasses) {
        managedClassIds.add(cls.id);
      }

      // Check stand-in delegation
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

      // 2. Resolve Subject Allocations
      const [teacherAllocs, markingAllocs] = await Promise.all([
        db
          .select({
            classId: teacherSubjectAllocations.classId,
            subjectId: teacherSubjectAllocations.subjectId,
          })
          .from(teacherSubjectAllocations)
          .where(
            and(
              eq(teacherSubjectAllocations.teacherId, user.id),
              isNull(teacherSubjectAllocations.deletedAt)
            )
          ),
        db
          .select({
            classId: markingAllocations.classId,
            subjectId: markingAllocations.subjectId,
          })
          .from(markingAllocations)
          .where(
            and(
              eq(markingAllocations.teacherId, user.id),
              isNull(markingAllocations.deletedAt)
            )
          ),
      ]);

      for (const a of [...teacherAllocs, ...markingAllocs]) {
        allocatedClassSubjectPairs.add(`${a.classId}:${a.subjectId}`);
        allocatedClassIds.add(a.classId);
        allocatedSubjectIds.add(a.subjectId);
      }

      // 3. Zero-allocation check: If teacher has neither class teacher assignment nor subject allocations, forbid access
      if (managedClassIds.size === 0 && allocatedClassSubjectPairs.size === 0) {
        const forbiddenError = new Error('Access denied: You do not have an active class assignment or subject allocation.');
        (forbiddenError as any).statusCode = 403;
        throw forbiddenError;
      }

      // 4. Requested classId check: if teacher explicitly requested an unallocated class
      if (classId) {
        const hasAccessToRequestedClass = managedClassIds.has(classId) || allocatedClassIds.has(classId);
        if (!hasAccessToRequestedClass) {
          const forbiddenError = new Error('Access denied: You do not have authorization to view academic results for this class.');
          (forbiddenError as any).statusCode = 403;
          throw forbiddenError;
        }
      }
    }

    // Default targetClassId if teacher did not provide classId
    let targetClassId = classId;
    if (!targetClassId && !isLeadership) {
      if (managedClassIds.size > 0) {
        targetClassId = Array.from(managedClassIds)[0];
      } else if (allocatedClassIds.size > 0) {
        targetClassId = Array.from(allocatedClassIds)[0];
      }
    }

    // 1. Resolve target exam
    let targetExamId = examId;
    if (!targetExamId) {
      const [latestExam] = await db
        .select()
        .from(examinations)
        .where(and(isNull(examinations.deletedAt), eq(examinations.status, 'LOCKED')))
        .orderBy(desc(examinations.createdAt))
        .limit(1);
      if (latestExam) {
        targetExamId = latestExam.id;
      }
    }

    const allExams = await db
      .select({
        exam: examinations,
        term: academicTerms,
      })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(and(isNull(examinations.deletedAt), eq(examinations.status, 'LOCKED')))
      .orderBy(desc(examinations.createdAt));

    const targetExamRecord = allExams.find((e) => e.exam.id === targetExamId);

    // 2. Fetch all classes, teachers, active students, and subjects (filtered by exam scope)
    const rawClasses = await db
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
      .where(isNull(classes.deletedAt))
      .orderBy(classes.numericOrder, classes.name);
    const allClasses = rawClasses.filter((cls) =>
      isClassIncludedInExam(cls, targetExamRecord?.exam.excludedClassIds ?? []),
    );

    const activeStudents = targetExamRecord
      ? (await getExamRoster(targetExamRecord.exam.id)).filter((s) => !s.deletedAt)
      : await db.select({ id: students.id, classId: students.classId }).from(students)
          .where(and(eq(students.status, 'ACTIVE'), isNull(students.deletedAt)));
    const classByCandidate = new Map(activeStudents.map((learner) => [learner.id, learner.classId]));

    const allSubjects = await db
      .select()
      .from(subjects)
      .where(isNull(subjects.deletedAt))
      .orderBy(subjects.name);

    const visibleClasses = isLeadership
      ? allClasses
      : (managedClassIds.size > 0
          ? allClasses.filter((c) => managedClassIds.has(c.id))
          : allClasses.filter((c) => allocatedClassIds.has(c.id)));

    let visibleSubjects = allSubjects;
    if (!isLeadership) {
      if (targetClassId) {
        if (managedClassIds.has(targetClassId)) {
          // Class Teacher viewing their assigned class stream:
          // Full subject access for this class's level category
          const targetCls = allClasses.find((c) => c.id === targetClassId);
          visibleSubjects = allSubjects.filter((s) => {
            if (!targetCls) return false;
            if (targetCls.levelCategory === s.levelCategory) return true;
            if (
              ['PRIMARY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(targetCls.levelCategory) &&
              ['PRIMARY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(s.levelCategory)
            ) {
              return isJuniorSecondaryClass(targetCls as any) === (s.levelCategory === 'JUNIOR');
            }
            return false;
          });
        } else {
          // Subject Teacher viewing an allocated class:
          // ONLY view performance for specific learning areas allocated to them in this class
          visibleSubjects = allSubjects.filter((s) =>
            allocatedClassSubjectPairs.has(`${targetClassId}:${s.id}`)
          );
        }
      } else {
        visibleSubjects = allSubjects.filter((s) => {
          if (allocatedSubjectIds.has(s.id)) return true;
          if (managedClassIds.size > 0) {
            return Array.from(managedClassIds).some((cId) => {
              const cls = allClasses.find((c) => c.id === cId);
              if (!cls) return false;
              if (cls.levelCategory === s.levelCategory) return true;
              if (
                ['PRIMARY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(cls.levelCategory) &&
                ['PRIMARY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(s.levelCategory)
              ) {
                return isJuniorSecondaryClass(cls as any) === (s.levelCategory === 'JUNIOR');
              }
              return false;
            });
          }
          return false;
        });
      }
    }

    // 3. Fetch scores for this exam
    const allowedClassIds = isLeadership
      ? null
      : (managedClassIds.size > 0
          ? Array.from(managedClassIds)
          : Array.from(allocatedClassIds));

    const whereConditions = [
      isNull(examScores.deletedAt),
      eq(examScores.isAbsent, false),
      isNotNull(examScores.marksObtained),
      isNull(subjects.deletedAt),
      isNull(classes.deletedAt),
    ];
    if (targetExamId) {
      whereConditions.push(eq(examScores.examId, targetExamId));
    }
    if (targetExamRecord) {
      const allowed = allowedClassIds ? new Set(allowedClassIds) : null;
      whereConditions.push(inArray(examScores.studentId, activeStudents
        .filter((learner) => !allowed || allowed.has(learner.classId))
        .map((learner) => learner.id)));
    } else if (allowedClassIds && allowedClassIds.length > 0) {
      whereConditions.push(inArray(classes.id, allowedClassIds));
    }

    const scoresQuery = db
      .select({
        score: {
          id: examScores.id,
          marksObtained: examScores.marksObtained,
          cbcRubricLevel: examScores.cbcRubricLevel,
          juniorPoints: examScores.juniorPoints,
          maxMarks: examScores.maxMarks,
        },
        student: {
          id: students.id,
          firstName: students.firstName,
          lastName: students.lastName,
          assessmentNumber: students.assessmentNumber,
          admissionNumber: students.admissionNumber,
        },
        subject: {
          id: subjects.id,
          name: subjects.name,
          code: subjects.code,
          levelCategory: subjects.levelCategory,
        },
        class: {
          id: classes.id,
          name: classes.name,
          levelCategory: classes.levelCategory,
        },
      })
      .from(examScores)
      .innerJoin(students, eq(examScores.studentId, students.id))
      .innerJoin(subjects, eq(examScores.subjectId, subjects.id))
      .innerJoin(classes, eq(students.classId, classes.id))
      .where(and(...whereConditions));

    const classesById = new Map(allClasses.map((grade) => [grade.id, grade]));
    const rawScores = (await scoresQuery).flatMap((row) => {
      if (!targetExamRecord) return [row];
      const grade = classesById.get(classByCandidate.get(row.student.id) ?? '');
      return grade ? [{ ...row, class: grade }] : [];
    });

    const isScoreAuthorized = (row: typeof rawScores[0]) => {
      if (isLeadership) return true;
      if (managedClassIds.has(row.class.id)) return true;
      if (allocatedClassSubjectPairs.has(`${row.class.id}:${row.subject.id}`)) return true;
      return false;
    };

    const authorizedScores = isLeadership ? rawScores : rawScores.filter(isScoreAuthorized);

    // If viewing as a teacher (non-leadership), scope the overview, rubrics, honor roll, and remedial watchlist
    // strictly to the targeted class (and allocated subjects for that class if subject teacher)
    const isTargetClassClassTeacher = targetClassId ? managedClassIds.has(targetClassId) : false;
    let viewScores = authorizedScores;
    if (!isLeadership && targetClassId) {
      if (isTargetClassClassTeacher) {
        // Class Teacher: strictly view all scores for their assigned class
        viewScores = authorizedScores.filter((r) => r.class.id === targetClassId);
      } else {
        // Subject Teacher: strictly view allocated subjects in this class
        viewScores = authorizedScores.filter(
          (r) => r.class.id === targetClassId && allocatedClassSubjectPairs.has(`${targetClassId}:${r.subject.id}`)
        );
      }
    }

    // 4. Compute Overview & Student Aggregates (Class-Scoped for Teachers, School-Wide for Leadership)
    let totalMarksSum = 0;
    let eeTotal = 0;
    let meTotal = 0;
    let aeTotal = 0;
    let beTotal = 0;
    const pointsTotal: Record<number, number> = { 8: 0, 7: 0, 6: 0, 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    const uniqueStudents = new Set<string>();

    const globalStudentMap = new Map<string, {
      studentId: string;
      studentName: string;
      assessmentNumber: string | null;
      admissionNumber: string | null;
      classId: string;
      className: string;
      levelCategory: string;
      isJunior: boolean;
      subjectsCount: number;
      totalMarks: number;
      topSubject: string;
      topScore: number;
      distinctionCount: number;
      failingCount: number;
      subjectScores: { subjectName: string; score: number; rubric: string | null; points: number | null }[];
    }>();

    const globalRemedialMap = new Map<string, {
      studentId: string;
      studentName: string;
      assessmentNumber: string | null;
      admissionNumber: string | null;
      classId: string;
      className: string;
      classTeacher: string;
      failingSubjects: { subjectName: string; marksObtained: number; rubric: string | null; points: number | null }[];
    }>();

    viewScores.forEach((row) => {
      const marks = normalizeScorePct(row.score.marksObtained!, row.score.maxMarks);
      totalMarksSum += marks;
      const sId = row.student.id;
      uniqueStudents.add(sId);

      const isJunior = isJuniorSecondaryClass(row.class);
      const rubCode = calculateCbcRubric(marks, 100).code;
      if (rubCode === 'EE') eeTotal++;
      else if (rubCode === 'ME') meTotal++;
      else if (rubCode === 'AE') aeTotal++;
      else beTotal++;

      let ptsValue: number | null = null;
      if (isJunior) {
        ptsValue = calculateJuniorPoints(marks, 100);
        if (ptsValue in pointsTotal) {
          pointsTotal[ptsValue]++;
        }
      }

      // Populate global student map for Merit List (Honor Roll)
      if (!globalStudentMap.has(sId)) {
        globalStudentMap.set(sId, {
          studentId: sId,
          studentName: `${row.student.firstName} ${row.student.lastName}`,
          assessmentNumber: row.student.assessmentNumber || row.student.admissionNumber || '—',
          admissionNumber: row.student.assessmentNumber || row.student.admissionNumber || '—',
          classId: row.class.id,
          className: row.class.name,
          levelCategory: row.class.levelCategory,
          isJunior,
          subjectsCount: 0,
          totalMarks: 0,
          topSubject: '',
          topScore: -1,
          distinctionCount: 0,
          failingCount: 0,
          subjectScores: [],
        });
      }
      const sEntry = globalStudentMap.get(sId)!;
      sEntry.subjectsCount++;
      sEntry.totalMarks += marks;
      if (marks > sEntry.topScore) {
        sEntry.topScore = marks;
        sEntry.topSubject = row.subject.name;
      }
      const isDistinction = isJunior
        ? isJuniorExceeding(ptsValue ?? 0)
        : marks >= 75 || rubCode === 'EE';
      const needsAttention = isJunior
        ? isJuniorNeedsAttention(ptsValue ?? 0)
        : marks < 50 || rubCode === 'BE';
      if (isDistinction) {
        sEntry.distinctionCount++;
      }
      if (needsAttention) {
        sEntry.failingCount++;
      }
      sEntry.subjectScores.push({
        subjectName: row.subject.name,
        score: marks,
        rubric: rubCode,
        points: ptsValue,
      });

      // Populate Remedial Watchlist aligned strictly with Primary vs Junior 8-point CBC bands
      if (needsAttention) {
        if (!globalRemedialMap.has(sId)) {
          const clsMatch = allClasses.find((c) => c.id === row.class.id);
          const teacherName = clsMatch?.teacherFirstName ? `${clsMatch.teacherFirstName} ${clsMatch.teacherLastName}` : 'Unassigned';
          globalRemedialMap.set(sId, {
            studentId: sId,
            studentName: `${row.student.firstName} ${row.student.lastName}`,
            assessmentNumber: row.student.assessmentNumber || row.student.admissionNumber || '—',
            admissionNumber: row.student.assessmentNumber || row.student.admissionNumber || '—',
            classId: row.class.id,
            className: row.class.name,
            classTeacher: teacherName,
            failingSubjects: [],
          });
        }
        const rEntry = globalRemedialMap.get(sId)!;
        rEntry.failingSubjects.push({
          subjectName: row.subject.name,
          marksObtained: marks,
          rubric: rubCode,
          points: ptsValue,
        });
      }
    });

    const schoolAverage = viewScores.length > 0 ? Math.round((totalMarksSum / viewScores.length) * 10) / 10 : 0;
    const scopedActiveStudents = (!isLeadership && targetClassId)
      ? activeStudents.filter((s) => s.classId === targetClassId)
      : (isLeadership
          ? activeStudents
          : activeStudents.filter((s) => visibleClasses.some((c) => c.id === s.classId)));
    const totalEnrolled = scopedActiveStudents.length || uniqueStudents.size;
    const totalSat = uniqueStudents.size;
    const absentCount = Math.max(0, totalEnrolled - totalSat);
    const candidacyRate = totalEnrolled > 0 ? Math.round((totalSat / totalEnrolled) * 1000) / 10 : 100;

    const totalScoresCount = viewScores.length;
    const eeRate = totalScoresCount > 0 ? Math.round((eeTotal / totalScoresCount) * 100) : 0;
    const meRate = totalScoresCount > 0 ? Math.round((meTotal / totalScoresCount) * 100) : 0;
    const aeRate = totalScoresCount > 0 ? Math.round((aeTotal / totalScoresCount) * 100) : 0;
    const beRate = totalScoresCount > 0 ? Math.round((beTotal / totalScoresCount) * 100) : 0;
    const proficiencyBenchmark = eeRate + meRate;

    // 5. Subject Breakdown & Matrix
    const subjectSummaries = visibleSubjects.map((s) => {
      const subScores = viewScores.filter((r) => r.subject.id === s.id);
      const subCount = subScores.length;
      let subMarksSum = 0;
      let highest = 0;
      let lowest = subCount > 0 ? 100 : 0;
      let ee = 0;
      let me = 0;
      let ae = 0;
      let be = 0;
      const subPoints: Record<number, number> = { 8: 0, 7: 0, 6: 0, 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
      const isSubJunior = s.levelCategory === 'JUNIOR';

      subScores.forEach((sc) => {
        const m = parseFloat(sc.score.marksObtained!);
        subMarksSum += m;
        if (m > highest) highest = m;
        if (m < lowest) lowest = m;

        const rub = sc.score.cbcRubricLevel || calculateCbcRubric(m, sc.score.maxMarks || 100).code;
        if (rub === 'EE') ee++;
        else if (rub === 'ME') me++;
        else if (rub === 'AE') ae++;
        else be++;

        const isJunior = isJuniorSecondaryClass(sc.class);
        if (isJunior) {
          const pts = sc.score.juniorPoints ?? calculateJuniorPoints(m, sc.score.maxMarks || 100);
          if (pts in subPoints) {
            subPoints[pts]++;
          }
        }
      });

      const avg = subCount > 0 ? Math.round((subMarksSum / subCount) * 10) / 10 : 0;
      const targetScore = 70;
      const status: 'DISTINCTION' | 'ON_TRACK' | 'NEEDS_ATTENTION' =
        avg >= 75 ? 'DISTINCTION' : avg >= 60 ? 'ON_TRACK' : 'NEEDS_ATTENTION';

      return {
        subjectId: s.id,
        subjectName: s.name,
        subjectCode: s.code,
        levelCategory: s.levelCategory,
        isJunior: isSubJunior,
        testedCount: subCount,
        averageScore: avg,
        targetScore,
        variance: Math.round((avg - targetScore) * 10) / 10,
        highestScore: highest,
        lowestScore: lowest,
        status,
        needsAttention: subCount > 0 && (avg < 55 || (be / subCount) > 0.3),
        rubric: { EE: ee, ME: me, AE: ae, BE: be },
        points: subPoints,
      };
    });

    const activeSubjects = subjectSummaries.filter((s) => s.testedCount > 0);
    activeSubjects.sort((a, b) => b.averageScore - a.averageScore);
    const topSubject = activeSubjects.length > 0 ? activeSubjects[0] : null;
    const lowestSubject = activeSubjects.length > 0 ? activeSubjects[activeSubjects.length - 1] : null;

    // 6. Class Breakdown & Comparative League Table
    const classSummaries = visibleClasses.map((cls) => {
      const clsScores = authorizedScores.filter((r) => r.class.id === cls.id);
      const studentMap = new Map<string, { student: any; scores: any[]; totalMarks: number }>();
      let clsMarksSum = 0;
      let highestMark = 0;
      let lowestMark = clsScores.length > 0 ? 100 : 0;
      let ee = 0;
      let me = 0;
      let ae = 0;
      let be = 0;

      clsScores.forEach((r) => {
        if (!studentMap.has(r.student.id)) {
          studentMap.set(r.student.id, { student: r.student, scores: [], totalMarks: 0 });
        }
        const sEntry = studentMap.get(r.student.id)!;
        const m = normalizeScorePct(r.score.marksObtained!, r.score.maxMarks);
        sEntry.scores.push(r);
        sEntry.totalMarks += m;

        clsMarksSum += m;
        if (m > highestMark) highestMark = m;
        if (m < lowestMark) lowestMark = m;

        const rub = calculateCbcRubric(m, 100).code;
        if (rub === 'EE') ee++;
        else if (rub === 'ME') me++;
        else if (rub === 'AE') ae++;
        else be++;
      });

      const enrolledCount = activeStudents.filter((s) => s.classId === cls.id).length;
      const testedCount = studentMap.size;
      const classAverage = clsScores.length > 0 ? Math.round((clsMarksSum / clsScores.length) * 10) / 10 : 0;
      const clsIsJunior = isJuniorSecondaryClass(cls as any);

      let topStudent: any = null;
      let maxStudentAvg = -1;
      let strugglingCount = 0;

      studentMap.forEach((entry) => {
        const sAvg = entry.scores.length > 0 ? entry.totalMarks / entry.scores.length : 0;
        if (sAvg > maxStudentAvg) {
          maxStudentAvg = sAvg;
          topStudent = {
            studentId: entry.student.id,
            name: `${entry.student.firstName} ${entry.student.lastName}`,
            assessmentNumber: entry.student.assessmentNumber || entry.student.admissionNumber || '—',
            admissionNumber: entry.student.assessmentNumber || entry.student.admissionNumber || '—',
            average: Math.round(sAvg * 10) / 10,
          };
        }
        const isStruggling = clsIsJunior
          ? isJuniorNeedsAttention(calculateJuniorPoints(sAvg, 100))
          : sAvg < 50;
        if (isStruggling) {
          strugglingCount++;
        }
      });

      const teacherName = cls.teacherFirstName ? `${cls.teacherFirstName} ${cls.teacherLastName}` : 'Unassigned';

      return {
        classId: cls.id,
        className: cls.name,
        levelCategory: cls.levelCategory,
        isJunior: isJuniorSecondaryClass(cls as any),
        classTeacher: teacherName,
        roleInClass: managedClassIds.has(cls.id) ? 'CLASS_TEACHER' : 'SUBJECT_TEACHER',
        enrolledCount: Math.max(enrolledCount, testedCount),
        testedCount,
        totalScores: clsScores.length,
        classAverage,
        highestMark,
        lowestMark: clsScores.length > 0 ? lowestMark : 0,
        rubric: { EE: ee, ME: me, AE: ae, BE: be },
        topStudent,
        strugglingCount,
      };
    });

    // Rank classes with competition tie-ranking (1, 1, 3) by classAverage descending
    classSummaries.sort((a, b) => b.classAverage - a.classAverage);
    const classRankMap = assignCompetitionRanks(classSummaries, (c) => (c.testedCount > 0 ? c.classAverage : null));
    const rankedClassSummaries = classSummaries.map((cls) => ({
      ...cls,
      rank: classRankMap.get(cls) ?? null,
    }));

    // 7. Top Achievers Honor Roll (Schoolwide Merit List)
    const juniorLevelLabel = (pts: number) => {
      if (pts === 8) return 'EE1';
      if (pts === 7) return 'EE2';
      if (pts === 6) return 'ME1';
      if (pts === 5) return 'ME2';
      if (pts === 4) return 'AE1';
      if (pts === 3) return 'AE2';
      if (pts === 2) return 'BE1';
      return 'BE2';
    };
    const allRankedStudents = Array.from(globalStudentMap.values())
      .map((s) => {
        const avg = s.subjectsCount > 0 ? Math.round((s.totalMarks / s.subjectsCount) * 10) / 10 : 0;
        const proficiencyLevel = s.isJunior
          ? juniorLevelLabel(calculateJuniorPoints(avg, 100))
          : calculateCbcRubric(avg, 100).code;

        return {
          ...s,
          averageScore: avg,
          proficiencyLevel,
        };
      })
      .sort((a, b) => b.averageScore - a.averageScore);

    const honorRankMap = assignCompetitionRanks(allRankedStudents, (s) => (s.subjectsCount > 0 ? s.averageScore : null));
    const honorRoll = allRankedStudents.slice(0, 25).map((s) => ({
      ...s,
      rank: honorRankMap.get(s) ?? null,
    }));

    // 8. Academic Intervention & Remedial Watchlist
    const remedialWatchlist = Array.from(globalRemedialMap.values())
      .map((r) => {
        const fullProfile = globalStudentMap.get(r.studentId);
        const overallAvg =
          fullProfile && fullProfile.subjectsCount > 0
            ? Math.round((fullProfile.totalMarks / fullProfile.subjectsCount) * 10) / 10
            : 0;
        const failingCount = r.failingSubjects.length;
        const riskLevel: 'HIGH' | 'MEDIUM' | 'LOW' =
          failingCount >= 3 ? 'HIGH' : failingCount >= 2 ? 'MEDIUM' : 'LOW';

        return {
          studentId: r.studentId,
          studentName: r.studentName,
          assessmentNumber: r.assessmentNumber || r.admissionNumber || '—',
          admissionNumber: r.assessmentNumber || r.admissionNumber || '—',
          classId: r.classId,
          className: r.className,
          classTeacher: r.classTeacher,
          overallAverage: overallAvg,
          failingCount,
          riskLevel,
          failingSubjects: r.failingSubjects,
        };
      })
      .sort((a, b) => b.failingCount - a.failingCount || a.overallAverage - b.overallAverage);

    // Backward compatible intervention learners flat list
    const interventionLearners = viewScores
      .filter((r) => parseFloat(r.score.marksObtained!) < 50)
      .map((r) => {
        const isJunior = isJuniorSecondaryClass(r.class);
        const marks = parseFloat(r.score.marksObtained!);
        return {
          scoreId: r.score.id,
          studentId: r.student.id,
          studentName: `${r.student.firstName} ${r.student.lastName}`,
          assessmentNumber: r.student.assessmentNumber || r.student.admissionNumber || '—',
          admissionNumber: r.student.assessmentNumber || r.student.admissionNumber || '—',
          className: r.class.name,
          subjectName: r.subject.name,
          marksObtained: marks,
          isJunior,
          rubric: isJunior ? null : (r.score.cbcRubricLevel || calculateCbcRubric(marks, 100).code),
          points: isJunior ? (r.score.juniorPoints ?? calculateJuniorPoints(marks, 100)) : null,
        };
      });

    // 9. Specific Class Drill-Down (if requested or defaulted)
    let selectedClassDetail: any = null;
    const drilldownClassId = classId || targetClassId;
    if (drilldownClassId) {
      const clsScores = authorizedScores.filter((r) => r.class.id === drilldownClassId);
      const studentScoreMap = new Map<string, any>();
      const targetCls = allClasses.find((c) => c.id === drilldownClassId);
      const isJunior = isJuniorSecondaryClass(targetCls as any);

      clsScores.forEach((r) => {
        if (!studentScoreMap.has(r.student.id)) {
          studentScoreMap.set(r.student.id, {
            studentId: r.student.id,
            studentName: `${r.student.firstName} ${r.student.lastName}`,
            assessmentNumber: r.student.assessmentNumber || r.student.admissionNumber || '—',
            admissionNumber: r.student.assessmentNumber || r.student.admissionNumber || '—',
            subjects: [],
            totalMarks: 0,
          });
        }
        const sObj = studentScoreMap.get(r.student.id);
        const marks = normalizeScorePct(r.score.marksObtained!, r.score.maxMarks);
        sObj.subjects.push({
          subjectId: r.subject.id,
          subjectName: r.subject.name,
          subjectCode: r.subject.code,
          score: marks,
          maxMarks: r.score.maxMarks || 100,
          rubric: calculateCbcRubric(marks, 100).code,
          points: isJunior ? calculateJuniorPoints(marks, 100) : null,
        });
        sObj.totalMarks += marks;
      });

      const studentRankings = Array.from(studentScoreMap.values()).map((s) => ({
        ...s,
        average: s.subjects.length > 0 ? Math.round((s.totalMarks / s.subjects.length) * 10) / 10 : 0,
      }));

      studentRankings.sort((a, b) => b.average - a.average);
      const detailRanks = assignCompetitionRanks(studentRankings, (s) => (s.subjects.length > 0 ? s.average : null));

      selectedClassDetail = {
        classId: drilldownClassId,
        className: targetCls?.name || 'Class Drill-Down',
        isJunior,
        gradingType: isJunior ? 'POINTS' : 'RUBRIC',
        isClassTeacherScope: isLeadership || managedClassIds.has(drilldownClassId),
        students: studentRankings.map((s) => ({ ...s, rank: detailRanks.get(s) ?? null })),
      };
    }

    const userScope = {
      role: isLeadership
        ? 'LEADERSHIP'
        : managedClassIds.size > 0 && allocatedClassSubjectPairs.size > 0
        ? 'DUAL_ROLE'
        : managedClassIds.size > 0
        ? 'CLASS_TEACHER'
        : 'SUBJECT_TEACHER',
      isLeadership,
      isClassTeacher: managedClassIds.size > 0,
      isSubjectTeacher: allocatedClassSubjectPairs.size > 0,
      managedClassIds: Array.from(managedClassIds),
      allocatedClassIds: Array.from(allocatedClassIds),
      defaultClassId: targetClassId || null,
    };

    const targetClassRecord = targetClassId ? allClasses.find((c) => c.id === targetClassId) : null;
    const topStudentOverall = allRankedStudents.length > 0 ? allRankedStudents[0] : null;

    return {
      examsList: allExams.map((e) => ({
        id: e.exam.id,
        title: e.exam.title,
        status: e.exam.status,
        termName: `Term ${e.term.termNumber} (${e.term.year})`,
      })),
      selectedExam: targetExamRecord
        ? {
            id: targetExamRecord.exam.id,
            title: targetExamRecord.exam.title,
            status: targetExamRecord.exam.status,
            termName: `Term ${targetExamRecord.term.termNumber} (${targetExamRecord.term.year})`,
          }
        : null,
      schoolOverview: {
        schoolAverage,
        totalLearnersTested: totalSat,
        totalEnrolled,
        absentCount,
        candidacyRate,
        totalScoresEntered: totalScoresCount,
        topSubject: topSubject ? { name: topSubject.subjectName, average: topSubject.averageScore } : null,
        lowestSubject: lowestSubject ? { name: lowestSubject.subjectName, average: lowestSubject.averageScore } : null,
        topStream: isLeadership && !targetClassId
          ? (rankedClassSummaries.length > 0 ? { name: rankedClassSummaries[0].className, average: rankedClassSummaries[0].classAverage } : null)
          : null,
        topStudent: topStudentOverall ? { name: topStudentOverall.studentName, average: topStudentOverall.averageScore } : null,
        lowestStudent: allRankedStudents.length > 0 ? {
          name: allRankedStudents[allRankedStudents.length - 1].studentName,
          average: allRankedStudents[allRankedStudents.length - 1].averageScore,
          rank: allRankedStudents.length,
        } : null,
        rubricDistribution: { EE: eeTotal, ME: meTotal, AE: aeTotal, BE: beTotal },
        rubricPercentages: { EE: eeRate, ME: meRate, AE: aeRate, BE: beRate },
        proficiencyBenchmark,
        pointsDistribution: pointsTotal,
        strugglingTotal: remedialWatchlist.length,
        isClassScoped: !isLeadership || Boolean(targetClassId),
        className: targetClassRecord?.name || null,
        scopeType: isLeadership
          ? (targetClassId ? 'CLASS' : 'SCHOOLWIDE')
          : (targetClassId && managedClassIds.has(targetClassId) ? 'CLASS' : 'SUBJECT'),
      },
      subjects: subjectSummaries,
      classes: rankedClassSummaries,
      honorRoll,
      remedialWatchlist,
      interventionLearners,
      selectedClassDetail,
      userScope,
    };
  }

  static async getAcademicInsights(examId?: string, user?: AuthenticatedUser) {
    const analysis = await this.getExamAnalysis(examId, undefined, user);
    const insights: Array<{ type: 'ALERT' | 'INFO' | 'ACHIEVEMENT' | 'ACTION'; title: string; message: string }> = [];

    // Insight 1: Subject Bottlenecks
    const strugglingSubjects = analysis.subjects.filter((s) => s.needsAttention && s.testedCount > 0);
    if (strugglingSubjects.length > 0) {
      strugglingSubjects.forEach((sub) => {
        insights.push({
          type: 'ALERT',
          title: `Academic Focus: ${sub.subjectName}`,
          message: `${sub.subjectName} recorded an average of ${sub.averageScore}%, with ${sub.rubric.BE} learner(s) performing Below Expectations. Recommend remedial homework and targeted departmental review.`,
        });
      });
    }

    // Insight 2: Top Academic Achievement
    if (analysis.schoolOverview.topSubject) {
      insights.push({
        type: 'ACHIEVEMENT',
        title: `Top Performing Learning Area: ${analysis.schoolOverview.topSubject.name}`,
        message: `${analysis.schoolOverview.topSubject.name} achieved the school-wide highest average of ${analysis.schoolOverview.topSubject.average}%. commend subject teachers during staff meeting.`,
      });
    }

    // Insight 3: Intervention Summary for Staff Meeting
    const strugglingCount = analysis.interventionLearners.length;
    if (strugglingCount > 0) {
      insights.push({
        type: 'ACTION',
        title: `${strugglingCount} Learners Below 50% Threshold`,
        message: `Across active classes, ${strugglingCount} learner subject test score(s) are below the academic passing threshold (50%). Priority intervention list compiled for subject teachers.`,
      });
    } else {
      insights.push({
        type: 'ACHIEVEMENT',
        title: 'Strong Academic Retention',
        message: 'No learners scored below the critical 50% passing threshold in recorded examinations.',
      });
    }

    // Insight 4: Class Ranking Highlights
    const activeClasses = analysis.classes.filter((c) => c.testedCount > 0);
    if (activeClasses.length > 1) {
      activeClasses.sort((a, b) => b.classAverage - a.classAverage);
      const topCls = activeClasses[0];
      const botCls = activeClasses[activeClasses.length - 1];

      insights.push({
        type: 'INFO',
        title: `Class Stream Comparison: ${topCls.className} vs ${botCls.className}`,
        message: `${topCls.className} leads with a ${topCls.classAverage}% average, while ${botCls.className} recorded ${botCls.classAverage}%. Consider peer lesson observations between class teachers.`,
      });
    }

    // Fetch school name and current term
    const [settings] = await db.select().from(systemSettings).limit(1);
    const currentTerm = await AcademicTermsService.getActiveTerm();

    return {
      exam: analysis.selectedExam,
      schoolName: settings?.schoolName || 'Eldoret Muslim Academy',
      academicYear: settings?.currentAcademicYear || new Date().getFullYear(),
      currentTermNumber: currentTerm?.termNumber || 1,
      schoolOverview: analysis.schoolOverview,
      insights,
      actionableRecommendations: [
        'Organize targeted remedial clinics for learners scoring below 50% in mathematics & science areas.',
        'Share high-performing teaching methodologies from top subject teachers in next staff briefing.',
        'Schedule parent-teacher academic review sessions for learners with multiple Below Expectations marks.',
      ],
    };
  }

  static async getSubjectPerformance(
    examId?: string,
    subjectId?: string,
    classId?: string,
    user?: AuthenticatedUser,
    compareExamId?: string
  ) {
    const isLeadership = !user || ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'].includes(user.roleName || '');

    // 1. Fetch all subjects and classes
    const [allSubjects, allClasses] = await Promise.all([
      db.select().from(subjects).where(isNull(subjects.deletedAt)).orderBy(subjects.name),
      db.select().from(classes).where(isNull(classes.deletedAt)).orderBy(classes.numericOrder, classes.name),
    ]);

    const classMap = new Map(allClasses.map((c) => [c.id, c]));
    const subjectMap = new Map(allSubjects.map((s) => [s.id, s]));

    // Helper: strip level prefixes UP-, LP-, JSS-, PPE-, PP-
    const cleanSubjectCode = (code?: string | null, name?: string | null): string => {
      const raw = code || name || 'SUBJ';
      return raw.replace(/^(UP|LP|JSS|PPE|PP)-/i, '').trim() || raw;
    };

    // Only current teaching ownership belongs on this personal performance page.
    if (!user) throw Object.assign(new Error('Authentication required'), { statusCode: 401 });
    const scope = await teachingScope(user.id);
    const pairMap = new Map(scope.allocations.map(a => [`${a.classId}:${a.subjectId}`, a]));
    for (const cls of scope.managedClasses) {
      if (!['PPE', 'LOWER_PRIMARY'].includes(cls.levelCategory)) continue;
      for (const subject of allSubjects) {
        if (subject.levelCategory === cls.levelCategory)
          pairMap.set(`${cls.id}:${subject.id}`, { classId: cls.id, subjectId: subject.id });
      }
    }
    const userAllocations = [...pairMap.values()].filter(a => classMap.has(a.classId) && subjectMap.has(a.subjectId));
    if (!userAllocations.length)
      throw Object.assign(new Error('You do not have any active teaching allocations. Subject Performance shows only the learners you teach.'), { statusCode: 403 });

    // Sort allocations by class numeric order ascending, then subject name
    userAllocations.sort((a, b) => {
      const clsA = classMap.get(a.classId);
      const clsB = classMap.get(b.classId);
      const ordA = clsA?.numericOrder ?? 99;
      const ordB = clsB?.numericOrder ?? 99;
      if (ordA !== ordB) return ordA - ordB;
      const subA = subjectMap.get(a.subjectId)?.name || '';
      const subB = subjectMap.get(b.subjectId)?.name || '';
      return subA.localeCompare(subB);
    });

    if (examId && examId !== 'latest') await publishedExam(examId);
    if (compareExamId && !['auto', 'none'].includes(compareExamId)) await publishedExam(compareExamId);

    // 3. Resolve Target Exam & Baseline Exam
    const allExams = await db
      .select({
        exam: examinations,
        term: academicTerms,
      })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(and(isNull(examinations.deletedAt), inArray(examinations.status, ['APPROVED', 'LOCKED'])))
      .orderBy(desc(academicTerms.year), desc(academicTerms.termNumber), desc(examinations.createdAt));

    // Validate explicit classId/subjectId authorization against the teacher's allocations
    const requestedMatchesAlloc = (!classId && !subjectId) || userAllocations.some(
      (a) => (!classId || a.classId === classId) && (!subjectId || a.subjectId === subjectId),
    );
    if (!requestedMatchesAlloc) {
      throw Object.assign(new Error('This class and subject are outside your teaching allocations.'), { statusCode: 403 });
    }

    const allocatedClassIds = [...new Set(userAllocations.map((a) => a.classId))];
    const allocatedSubjectIds = [...new Set(userAllocations.map((a) => a.subjectId))];

    // Query which exams have recorded scores & finalized (forwarded/locked) submissions
    const [scoreCounts, allSubRows] = await Promise.all([
      db
        .select({
          examId: examScores.examId,
          scoreCount: count(examScores.id),
        })
        .from(examScores)
        .where(isNull(examScores.deletedAt))
        .groupBy(examScores.examId),
      allExams.length > 0 && allocatedClassIds.length > 0 && allocatedSubjectIds.length > 0
        ? db
            .select({
              examId: markSubmissions.examId,
              classId: markSubmissions.classId,
              subjectId: markSubmissions.subjectId,
              status: markSubmissions.status,
              forwardedToDeputyAt: markSubmissions.forwardedToDeputyAt,
            })
            .from(markSubmissions)
            .where(
              and(
                inArray(markSubmissions.examId, allExams.map((e) => e.exam.id)),
                inArray(markSubmissions.classId, allocatedClassIds),
                inArray(markSubmissions.subjectId, allocatedSubjectIds),
                isNull(markSubmissions.deletedAt),
              ),
            )
        : Promise.resolve([]),
    ]);

    const scoreCountMap = new Map(scoreCounts.map((s) => [s.examId, Number(s.scoreCount)]));
    const subByExamAndPair = new Map<string, (typeof allSubRows)[number]>();
    for (const row of allSubRows) {
      subByExamAndPair.set(`${row.examId}:${row.classId}:${row.subjectId}`, row);
    }

    const finalizedByExam = new Map<string, Set<string>>();
    for (const e of allExams) {
      const set = new Set<string>();
      if (e.exam.status === 'LOCKED') {
        for (const a of userAllocations) {
          const cls = classMap.get(a.classId);
          if (!cls || !isClassIncludedInExam(cls, e.exam.excludedClassIds)) continue;
          set.add(`${a.classId}:${a.subjectId}`);
        }
      }
      finalizedByExam.set(e.exam.id, set);
    }

    const eligibleExams = allExams.filter(
      (e) => e.exam.status === 'LOCKED' && (finalizedByExam.get(e.exam.id)?.size || 0) > 0,
    );
    const pendingExamCount = allExams.filter((e) => e.exam.status !== 'LOCKED').length;
    const pendingExamRow =
      allExams.find(
        (e) =>
          e.exam.status === 'APPROVED' &&
          userAllocations.some((a) => {
            const cls = classMap.get(a.classId);
            return cls && isClassIncludedInExam(cls, e.exam.excludedClassIds);
          }),
      ) || null;
    const pendingExam = pendingExamRow
      ? { id: pendingExamRow.exam.id, title: pendingExamRow.exam.title }
      : null;
    const now = new Date();

    // Identify next upcoming published examination (never LOCKED/DRAFT, not started, no marks entered)
    const upcomingExamsEmptyCheck = allExams.filter((e) => {
      if (e.exam.status !== 'APPROVED') return false;
      if ((scoreCountMap.get(e.exam.id) || 0) > 0) return false;
      const sDate = e.exam.startDate ? new Date(e.exam.startDate) : null;
      return !sDate || sDate > now;
    });
    upcomingExamsEmptyCheck.sort((a, b) => {
      if (a.exam.startDate && b.exam.startDate) return new Date(a.exam.startDate).getTime() - new Date(b.exam.startDate).getTime();
      if (a.exam.startDate) return -1;
      if (b.exam.startDate) return 1;
      return new Date(a.exam.createdAt).getTime() - new Date(b.exam.createdAt).getTime();
    });

    if (eligibleExams.length === 0) {
      const nextExamRecord = upcomingExamsEmptyCheck[0] || null;
      return {
        examsList: [],
        selectedExam: null,
        compareExam: null,
        pendingExamCount,
        pendingExam,
        pendingAllocationsCount: userAllocations.length,
        targetMean: null,
        nextExam: nextExamRecord
          ? {
              id: nextExamRecord.exam.id,
              title: nextExamRecord.exam.title,
              status: nextExamRecord.exam.status,
              startDate: nextExamRecord.exam.startDate,
              termName: `Term ${nextExamRecord.term.termNumber} (${nextExamRecord.term.year})`,
              hasStarted: false,
            }
          : null,
        nextExamTarget: null,
        subjectsList: [],
        selectedSubject: null,
        selectedClass: null,
        teacherAllocations: [],
        subjectMetrics: null,
        remedialLearners: [],
        topPerformers: [],
        droppedLearners: [],
        studentsMarksheet: [],
        userScope: {
          isLeadership,
          isSubjectTeacher: true,
          totalAllocations: userAllocations.length,
        },
      };
    }

    let selectedExamRecord = (examId && examId !== 'latest')
      ? eligibleExams.find((e) => e.exam.id === examId)
      : null;

    if (!selectedExamRecord) {
      selectedExamRecord = eligibleExams[0];
    }

    const selectedExam = selectedExamRecord.exam;
    const selectedTerm = selectedExamRecord.term;
    const selectedFinalizedKeys = finalizedByExam.get(selectedExam.id) || new Set<string>();

    // Resolve compareExam (Baseline Exam) strictly from finalized eligibleExams
    let compareExam: (typeof selectedExam) | null = null;
    let compareExamRecord: (typeof eligibleExams)[0] | null = null;
    const currIdx = eligibleExams.findIndex((e) => e.exam.id === selectedExam.id);
    if (compareExamId && compareExamId !== 'auto' && compareExamId !== 'none') {
      compareExamRecord = eligibleExams.find((e) => e.exam.id === compareExamId) || null;
      compareExam = compareExamRecord?.exam || null;
    } else if (compareExamId !== 'none' && currIdx >= 0 && currIdx + 1 < eligibleExams.length) {
      compareExamRecord = eligibleExams[currIdx + 1];
      compareExam = compareExamRecord.exam;
    }
    const compareFinalizedKeys = compareExam
      ? (finalizedByExam.get(compareExam.id) || new Set<string>())
      : new Set<string>();

    // 4. Resolve Active Selected Allocation strictly from finalized allocations for selectedExam
    const finalizedAllocations = userAllocations.filter((a) =>
      selectedFinalizedKeys.has(`${a.classId}:${a.subjectId}`),
    );
    const pendingAllocationsCount = userAllocations.length - finalizedAllocations.length;

    let selectedAlloc = finalizedAllocations[0];
    if (classId && subjectId) {
      const found = finalizedAllocations.find((a) => a.classId === classId && a.subjectId === subjectId);
      if (found) selectedAlloc = found;
    } else if (classId) {
      const found = finalizedAllocations.find((a) => a.classId === classId);
      if (found) selectedAlloc = found;
    } else if (subjectId) {
      const found = finalizedAllocations.find((a) => a.subjectId === subjectId);
      if (found) selectedAlloc = found;
    }

    const selectedClass = classMap.get(selectedAlloc.classId) || allClasses[0];
    const selectedSubject = subjectMap.get(selectedAlloc.subjectId) || allSubjects[0];
    const isJunior = isJuniorSecondaryClass(selectedClass as any);

    // 5. Batch Fetch Data for Finalized Allocations (Enrolled Students, Current Scores, Baseline Scores)
    const finalizedClassIds = [...new Set(finalizedAllocations.map((a) => a.classId))];
    const finalizedSubjectIds = [...new Set(finalizedAllocations.map((a) => a.subjectId))];
    const classIds = new Set(finalizedClassIds);
    const activeStudents = (await getExamRoster(selectedExam.id)).filter((learner) => classIds.has(learner.classId));
    const activeStudentClassMap = new Map(activeStudents.map((learner) => [learner.id, learner.classId]));

    const comparisonStudents = compareExam
      ? (await getExamRoster(compareExam.id)).filter((learner) => classIds.has(learner.classId))
      : [];
    const comparisonStudentClassMap = new Map(comparisonStudents.map((learner) => [learner.id, learner.classId]));

    const rawExamScoreRows = (finalizedSubjectIds.length > 0 && activeStudents.length > 0)
      ? await db
          .select({
            id: examScores.id,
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
              inArray(examScores.subjectId, finalizedSubjectIds),
              inArray(examScores.studentId, activeStudents.map((learner) => learner.id)),
              isNull(examScores.deletedAt)
            )
          )
      : [];
    const examScoreRows = rawExamScoreRows.filter((r) => {
      const clsId = activeStudentClassMap.get(r.studentId);
      return Boolean(clsId && selectedFinalizedKeys.has(`${clsId}:${r.subjectId}`));
    });

    const rawBaselineScoreRows = (compareExam && finalizedSubjectIds.length > 0 && comparisonStudents.length > 0)
      ? await db
          .select({
            id: examScores.id,
            studentId: examScores.studentId,
            subjectId: examScores.subjectId,
            marksObtained: examScores.marksObtained,
            maxMarks: examScores.maxMarks,
            juniorPoints: examScores.juniorPoints,
          })
          .from(examScores)
          .where(
            and(
              eq(examScores.examId, compareExam.id),
              inArray(examScores.subjectId, finalizedSubjectIds),
              inArray(examScores.studentId, comparisonStudents.map((learner) => learner.id)),
              eq(examScores.isAbsent, false),
              isNotNull(examScores.marksObtained),
              isNull(examScores.deletedAt)
            )
          )
      : [];
    const baselineScoreRows = rawBaselineScoreRows.filter((r) => {
      const clsId = comparisonStudentClassMap.get(r.studentId);
      return Boolean(clsId && compareFinalizedKeys.has(`${clsId}:${r.subjectId}`));
    });

    // 6. Compute Teacher Allocations (strictly finalized for selectedExam)
    const teacherAllocations = finalizedAllocations.map((alloc) => {
      const cls = classMap.get(alloc.classId)!;
      const subj = subjectMap.get(alloc.subjectId)!;
      const allocIsJunior = isJuniorSecondaryClass(cls as any);
      const clsStudents = activeStudents.filter((s) => s.classId === alloc.classId);
      const clsStudentIds = new Set(clsStudents.map((s) => s.id));
      const clsScores = examScoreRows.filter(
        (r) => r.subjectId === alloc.subjectId && clsStudentIds.has(r.studentId) && !r.isAbsent && r.marksObtained !== null,
      );
      const baselineIds = new Set(comparisonStudents.filter((learner) => learner.classId === alloc.classId).map(({ id }) => id));
      const clsBaseScores = baselineScoreRows.filter((r) => r.subjectId === alloc.subjectId && baselineIds.has(r.studentId));

      const totalEnrolled = clsStudents.length;
      const totalSat = clsScores.length;
      let marksSum = 0;
      let pointsSum = 0;
      let eeCount = 0;
      let meCount = 0;
      let juniorPassCount = 0;

      for (const sc of clsScores) {
        const m = normalizeScorePct(sc.marksObtained!, sc.maxMarks);
        marksSum += m;
        const rub = calculateCbcRubric(m, 100);
        if (rub.code === 'EE') eeCount++;
        else if (rub.code === 'ME') meCount++;

        const pts = calculateJuniorPoints(m, 100);
        pointsSum += pts;
        if (isJuniorProficient(pts)) juniorPassCount++;
      }

      const averageScore = totalSat > 0 ? Math.round((marksSum / totalSat) * 10) / 10 : 0;
      const juniorPointsAvg = totalSat > 0 ? Math.round((pointsSum / totalSat) * 10) / 10 : 0;

      // Base comparison
      let baseAvg: number | null = null;
      if (clsBaseScores.length > 0) {
        const baseSum = clsBaseScores.reduce((acc, r) => acc + normalizeScorePct(r.marksObtained!, r.maxMarks), 0);
        baseAvg = Math.round((baseSum / clsBaseScores.length) * 10) / 10;
      }
      const deltaScore = (totalSat > 0 && baseAvg !== null) ? +(averageScore - baseAvg).toFixed(1) : null;

      let rubricOrPointsLabel = 'No marks';
      let proficiencyRate = 0;

      if (totalSat > 0) {
        if (allocIsJunior) {
          const ptRubric = juniorPointsAvg >= 7 ? 'EE' : juniorPointsAvg >= 5 ? 'ME' : juniorPointsAvg >= 3 ? 'AE' : 'BE';
          rubricOrPointsLabel = `${juniorPointsAvg} pts (${ptRubric})`;
          proficiencyRate = Math.round((juniorPassCount / totalSat) * 100);
        } else {
          const rub = calculateCbcRubric(averageScore, 100).code;
          rubricOrPointsLabel = `${averageScore}% (${rub})`;
          proficiencyRate = Math.round(((eeCount + meCount) / totalSat) * 100);
        }
      }

      return {
        allocationId: `${alloc.classId}:${alloc.subjectId}`,
        classId: alloc.classId,
        className: cls.name,
        levelCategory: cls.levelCategory,
        isJunior: allocIsJunior,
        numericOrder: cls.numericOrder ?? 99,
        subjectId: alloc.subjectId,
        subjectName: subj.name,
        subjectCode: cleanSubjectCode(subj.code, subj.name),
        fullSubjectCode: subj.code || subj.name,
        totalEnrolled,
        totalSat,
        hasMarks: totalSat > 0,
        averageScore,
        juniorPointsAvg,
        deltaScore,
        proficiencyRate,
        rubricOrPointsLabel,
      };
    });

    // 7. Compute Selected Allocation Marksheet & Detailed Diagnostics
    const selectedClassStudents = activeStudents.filter((s) => s.classId === selectedAlloc.classId);
    const selectedStudentIds = new Set(selectedClassStudents.map((s) => s.id));
    const currentClassScores = examScoreRows.filter((r) => r.subjectId === selectedAlloc.subjectId && selectedStudentIds.has(r.studentId));
    const selectedBaselineIds = new Set(comparisonStudents.filter((learner) => learner.classId === selectedAlloc.classId).map(({ id }) => id));
    const baselineClassScores = baselineScoreRows.filter((r) => r.subjectId === selectedAlloc.subjectId && selectedBaselineIds.has(r.studentId));

    // Baseline ranking map (normalized % + competition tie-ranking 1, 1, 3)
    const baseRankMap = new Map<string, { rank: number; marks: number }>();
    if (baselineClassScores.length > 0) {
      const normalizedBase = baselineClassScores.map((r) => ({
        studentId: r.studentId,
        marks: normalizeScorePct(r.marksObtained!, r.maxMarks),
      }));
      const baseRanks = assignCompetitionRanks(normalizedBase, (item) => item.marks);
      for (const item of normalizedBase) {
        const rank = baseRanks.get(item);
        if (rank !== null && rank !== undefined) {
          baseRankMap.set(item.studentId, { rank, marks: item.marks });
        }
      }
    }

    // CAT assessments and scores for this class & subject in the selected term
    let overallCatAverage: number | null = null;
    const studentCatMap = new Map<string, number>();

    if (selectedExam && selectedTerm) {
      const termCats = await db
        .select({
          id: catAssessments.id,
          catNumber: catAssessments.catNumber,
          maxMarks: catAssessments.maxMarks,
        })
        .from(catAssessments)
        .where(
          and(
            eq(catAssessments.termId, selectedExam.termId),
            eq(catAssessments.classId, selectedAlloc.classId),
            eq(catAssessments.subjectId, selectedAlloc.subjectId),
            isNull(catAssessments.deletedAt)
          )
        );

      const catIds = termCats.map((c) => c.id);
      if (catIds.length > 0 && selectedClassStudents.length > 0) {
        const catScoresList = await db
          .select({
            catId: catScores.catId,
            studentId: catScores.studentId,
            marksObtained: catScores.marksObtained,
          })
          .from(catScores)
          .where(
            and(
              inArray(catScores.catId, catIds),
              inArray(catScores.studentId, [...selectedStudentIds]),
              isNull(catScores.deletedAt)
            )
          );

        const catAssessmentMap = new Map(termCats.map((c) => [c.id, c]));
        const studentCatListMap = new Map<string, number[]>();
        let catMarksSum = 0;
        let catMarksCount = 0;

        for (const cs of catScoresList) {
          const cat = catAssessmentMap.get(cs.catId);
          if (!cat) continue;
          const marks = typeof cs.marksObtained === 'number' ? cs.marksObtained : parseFloat(cs.marksObtained as any) || 0;
          const normalizedPct = cat.maxMarks > 0 ? (marks / cat.maxMarks) * 100 : marks;

          if (!studentCatListMap.has(cs.studentId)) studentCatListMap.set(cs.studentId, []);
          studentCatListMap.get(cs.studentId)!.push(normalizedPct);

          catMarksSum += normalizedPct;
          catMarksCount++;
        }

        if (catMarksCount > 0) {
          overallCatAverage = Math.round((catMarksSum / catMarksCount) * 10) / 10;
        }

        for (const [sId, list] of studentCatListMap.entries()) {
          if (list.length > 0) {
            const avg = list.reduce((a, b) => a + b, 0) / list.length;
            studentCatMap.set(sId, Math.round(avg * 10) / 10);
          }
        }
      }
    }

    // Submission Status (selected allocation is guaranteed finalized/locked)
    const selectedSub = subByExamAndPair.get(`${selectedExam.id}:${selectedAlloc.classId}:${selectedAlloc.subjectId}`);
    const submissionStatus: 'LOCKED' | 'SUBMITTED' =
      selectedExam.status === 'LOCKED' || selectedSub?.status === 'LOCKED'
        ? 'LOCKED'
        : 'SUBMITTED';

    // Calculate class subject mean
    const scoreByStudentId = new Map(currentClassScores.map((s) => [s.studentId, s]));
    const satClassScores = currentClassScores.filter((s) => !s.isAbsent && s.marksObtained !== null);
    let totalMarksSum = 0;
    let totalPointsSum = 0;
    let highestScore = 0;
    let lowestScore = satClassScores.length > 0 ? 100 : 0;
    let eeCount = 0;
    let meCount = 0;
    let aeCount = 0;
    let beCount = 0;
    const pointsSpread: Record<number, number> = { 8: 0, 7: 0, 6: 0, 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };

    for (const sc of satClassScores) {
      const marks = normalizeScorePct(sc.marksObtained!, sc.maxMarks);
      totalMarksSum += marks;
      if (marks > highestScore) highestScore = marks;
      if (marks < lowestScore) lowestScore = marks;

      const rub = calculateCbcRubric(marks, 100);
      if (rub.code === 'EE') eeCount++;
      else if (rub.code === 'ME') meCount++;
      else if (rub.code === 'AE') aeCount++;
      else beCount++;

      const pts = calculateJuniorPoints(marks, 100);
      totalPointsSum += pts;
      if (pts in pointsSpread) pointsSpread[pts]++;
    }

    const totalSat = satClassScores.length;
    const totalEnrolled = selectedClassStudents.length;
    const absentCount = Math.max(0, totalEnrolled - totalSat);
    const averageScore = totalSat > 0 ? Math.round((totalMarksSum / totalSat) * 10) / 10 : null;
    const juniorPointsAvg = totalSat > 0 ? Math.round((totalPointsSum / totalSat) * 10) / 10 : null;
    const proficiencyRate = totalSat > 0
      ? isJunior
        ? Math.round(((pointsSpread[8] + pointsSpread[7] + pointsSpread[6] + pointsSpread[5]) / totalSat) * 100)
        : Math.round(((eeCount + meCount) / totalSat) * 100)
      : 0;

    // Delta vs baseline exam for selected class
    let baseClassAvg: number | null = null;
    if (baselineClassScores.length > 0) {
      const baseSum = baselineClassScores.reduce((acc, r) => acc + normalizeScorePct(r.marksObtained!, r.maxMarks), 0);
      baseClassAvg = Math.round((baseSum / baselineClassScores.length) * 10) / 10;
    }
    const deltaScore = (totalSat > 0 && averageScore !== null && baseClassAvg !== null) ? +(averageScore - baseClassAvg).toFixed(1) : null;
    const catGap = (overallCatAverage !== null && totalSat > 0 && averageScore !== null) ? +(averageScore - overallCatAverage).toFixed(1) : null;

    // Build Marksheet Rows
    const isExamPending = currentClassScores.length === 0;
    const marksheetRows = selectedClassStudents.map((stu) => {
      const sc = scoreByStudentId.get(stu.id);
      const baseInfo = baseRankMap.get(stu.id) || null;
      const catAvg = studentCatMap.has(stu.id) ? studentCatMap.get(stu.id)! : null;

      if (!sc || sc.isAbsent || sc.marksObtained === null) {
        const explicitlyAbsent = Boolean(sc?.isAbsent);
        return {
          studentId: stu.id,
          studentName: `${stu.firstName} ${stu.lastName}`,
          admissionNumber: stu.admissionNumber,
          assessmentNumber: stu.assessmentNumber || '—',
          marksObtained: null,
          maxMarks: sc?.maxMarks || 100,
          catAverage: catAvg,
          prevMarks: baseInfo ? baseInfo.marks : null,
          deltaMarks: null,
          deltaRank: null,
          rubric: null,
          rubricLabel: null,
          points: null,
          pointsLabel: null,
          diffFromClassMean: null,
          isAbsent: explicitlyAbsent || !isExamPending,
          isPending: !explicitlyAbsent && isExamPending,
          rank: null as number | null,
        };
      }

      const marks = normalizeScorePct(sc.marksObtained!, sc.maxMarks);
      const prevMarks = baseInfo ? baseInfo.marks : null;
      const deltaMarks = prevMarks !== null ? +(marks - prevMarks).toFixed(1) : null;
      const diffFromClassMean = averageScore !== null ? +(marks - averageScore).toFixed(1) : null;

      const rub = calculateCbcRubric(marks, 100);
      const pts = calculateJuniorPoints(marks, 100);
      const ptsLabel = isJunior
        ? `${pts} pts · ${pts >= 7 ? 'EE' : pts >= 5 ? 'ME' : pts >= 3 ? 'AE' : 'BE'}${pts % 2 === 0 ? '1' : '2'}`
        : null;

      return {
        studentId: stu.id,
        studentName: `${stu.firstName} ${stu.lastName}`,
        admissionNumber: stu.admissionNumber,
        assessmentNumber: stu.assessmentNumber || '—',
        marksObtained: marks,
        maxMarks: sc.maxMarks || 100,
        catAverage: catAvg,
        prevMarks,
        deltaMarks,
        deltaRank: null as number | null,
        rubric: rub.code,
        rubricLabel: rub.label,
        points: isJunior ? pts : null,
        pointsLabel: ptsLabel,
        diffFromClassMean,
        isAbsent: false,
        isPending: false,
        rank: null as number | null,
      };
    });

    // Rank tested students descending by marksObtained with competition tie-ranking (1, 1, 3)
    const testedRows = marksheetRows.filter((r) => !r.isAbsent && !r.isPending && r.marksObtained !== null);
    testedRows.sort((a, b) => (b.marksObtained ?? 0) - (a.marksObtained ?? 0));
    const testedRankMap = assignCompetitionRanks(testedRows, (r) => r.marksObtained);
    for (const r of testedRows) {
      r.rank = testedRankMap.get(r) ?? null;
      const baseInfo = baseRankMap.get(r.studentId);
      if (baseInfo?.rank && r.rank !== null) {
        // Delta rank: positive means moved up in ranking (e.g. was #4 now #2 -> +2)
        r.deltaRank = baseInfo.rank - r.rank;
      }
    }

    const absentRows = marksheetRows.filter((r) => r.isAbsent || r.isPending || r.marksObtained === null);
    const finalMarksheet = [...testedRows, ...absentRows];

    // Filter categories aligned strictly to Junior 8-point CBC bands (locked decision #4)
    const remedialLearners = totalSat > 0 ? testedRows.filter((r) => {
      if (isJunior) return isJuniorNeedsAttention(r.points ?? 0);
      return (r.marksObtained ?? 0) < 50 || r.rubric === 'BE';
    }) : [];

    const topPerformers = totalSat > 0 ? testedRows.filter((r) => {
      if (isJunior) return isJuniorExceeding(r.points ?? 0);
      return (r.marksObtained ?? 0) >= 75 || r.rubric === 'EE';
    }) : [];

    const droppedLearners = totalSat > 0 ? testedRows.filter((r) => r.deltaMarks !== null && r.deltaMarks <= -3) : [];

    const topLearner = testedRows.length > 0 ? testedRows[0] : null;
    const lowestLearner = testedRows.length > 0 ? testedRows[testedRows.length - 1] : null;

    // 8. Fetch Subject Target Mean for this exam, class, and subject
    const targetRows = await db
      .select({
        id: subjectExamTargets.id,
        targetMeanPercentage: subjectExamTargets.targetMeanPercentage,
        targetMeanPoints: subjectExamTargets.targetMeanPoints,
        notes: subjectExamTargets.notes,
        setById: subjectExamTargets.setById,
        createdAt: subjectExamTargets.createdAt,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(subjectExamTargets)
      .leftJoin(users, eq(subjectExamTargets.setById, users.id))
      .where(
        and(
          eq(subjectExamTargets.examId, selectedExam.id),
          eq(subjectExamTargets.classId, selectedAlloc.classId),
          eq(subjectExamTargets.subjectId, selectedAlloc.subjectId),
          isNull(subjectExamTargets.deletedAt)
        )
      )
      .limit(1);

    const targetRow = targetRows[0] || null;
    const rawTargetPct = targetRow ? parseFloat(targetRow.targetMeanPercentage as any) : null;
    const rawTargetPoints = targetRow && targetRow.targetMeanPoints ? parseFloat(targetRow.targetMeanPoints as any) : null;

    const selectedStartDate = selectedExam.startDate ? new Date(selectedExam.startDate) : null;
    const selectedExamHasStarted =
      selectedExam.status === 'LOCKED' ||
      (selectedStartDate ? selectedStartDate <= now : selectedExam.status !== 'DRAFT');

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
          : (isJunior && targetMeanPct !== null ? calculateJuniorPoints(targetMeanPct, 100) : null))
      : null;
    const diffFromTargetPct = (targetMeanPct !== null && averageScore !== null) ? +(averageScore - targetMeanPct).toFixed(1) : null;
    const isTargetMet = (targetMeanPct !== null && averageScore !== null) ? averageScore >= targetMeanPct : null;
    const setByTeacherName = targetRow && targetRow.teacherFirstName ? `${targetRow.teacherFirstName} ${targetRow.teacherLastName}` : null;

    // Identify next upcoming published examination (never LOCKED/DRAFT, includes class, not started, no marks entered)
    const upcomingExams = allExams.filter((e) => {
      if (e.exam.id === selectedExam.id) return false;
      if (e.exam.status !== 'APPROVED') return false;
      if (!isClassIncludedInExam(selectedClass as any, e.exam.excludedClassIds)) return false;
      if ((scoreCountMap.get(e.exam.id) || 0) > 0) return false;
      const sDate = e.exam.startDate ? new Date(e.exam.startDate) : null;
      return !sDate || sDate > now;
    });

    upcomingExams.sort((a, b) => {
      if (a.exam.startDate && b.exam.startDate) return new Date(a.exam.startDate).getTime() - new Date(b.exam.startDate).getTime();
      if (a.exam.startDate) return -1;
      if (b.exam.startDate) return 1;
      return new Date(a.exam.createdAt).getTime() - new Date(b.exam.createdAt).getTime();
    });

    const nextExamRecord = upcomingExams[0] || null;
    let nextExamTarget: any = null;

    if (nextExamRecord) {
      const [nt] = await db
        .select({
          id: subjectExamTargets.id,
          targetMeanPercentage: subjectExamTargets.targetMeanPercentage,
          targetMeanPoints: subjectExamTargets.targetMeanPoints,
          notes: subjectExamTargets.notes,
        })
        .from(subjectExamTargets)
        .where(
          and(
            eq(subjectExamTargets.examId, nextExamRecord.exam.id),
            eq(subjectExamTargets.classId, selectedAlloc.classId),
            eq(subjectExamTargets.subjectId, selectedAlloc.subjectId),
            isNull(subjectExamTargets.deletedAt)
          )
        )
        .limit(1);

      if (nt) {
        const nextPct = parseFloat(nt.targetMeanPercentage as any);
        nextExamTarget = {
          id: nt.id,
          targetMeanPercentage: nextPct,
          targetMeanPoints: nt.targetMeanPoints
            ? parseFloat(nt.targetMeanPoints as any)
            : (isJunior && Number.isFinite(nextPct) ? calculateJuniorPoints(nextPct, 100) : null),
          notes: nt.notes || null,
          isQueued: false,
        };
      }
    }

    if (!nextExamTarget) {
      const [pendingTarget] = await db
        .select({
          id: subjectExamTargets.id,
          targetMeanPercentage: subjectExamTargets.targetMeanPercentage,
          targetMeanPoints: subjectExamTargets.targetMeanPoints,
          notes: subjectExamTargets.notes,
        })
        .from(subjectExamTargets)
        .where(
          and(
            isNull(subjectExamTargets.examId),
            eq(subjectExamTargets.classId, selectedAlloc.classId),
            eq(subjectExamTargets.subjectId, selectedAlloc.subjectId),
            isNull(subjectExamTargets.deletedAt)
          )
        )
        .limit(1);

      if (pendingTarget) {
        const nextPct = parseFloat(pendingTarget.targetMeanPercentage as any);
        nextExamTarget = {
          id: pendingTarget.id,
          targetMeanPercentage: nextPct,
          targetMeanPoints: pendingTarget.targetMeanPoints
            ? parseFloat(pendingTarget.targetMeanPoints as any)
            : (isJunior && Number.isFinite(nextPct) ? calculateJuniorPoints(nextPct, 100) : null),
          notes: pendingTarget.notes || null,
          isQueued: true,
        };
      }
    }

    return {
      examsList: eligibleExams.map((e) => {
        const hasScores = (scoreCountMap.get(e.exam.id) || 0) > 0;
        return {
          id: e.exam.id,
          title: e.exam.title,
          status: e.exam.status,
          hasScores,
          startDate: e.exam.startDate,
          termName: `Term ${e.term.termNumber} (${e.term.year})`,
          label: `${e.exam.title} (Term ${e.term.termNumber} ${e.term.year})`,
        };
      }),
      pendingExamCount,
      pendingExam,
      pendingAllocationsCount,
      selectedExam: selectedExam
        ? {
            id: selectedExam.id,
            title: selectedExam.title,
            status: selectedExam.status,
            startDate: selectedExam.startDate,
            termName: selectedTerm ? `Term ${selectedTerm.termNumber} (${selectedTerm.year})` : '',
            hasStarted: selectedExamHasStarted,
          }
        : null,
      compareExam: compareExam
        ? {
            id: compareExam.id,
            title: compareExam.title,
            status: compareExam.status,
            termName: compareExamRecord?.term ? `Term ${compareExamRecord.term.termNumber} (${compareExamRecord.term.year})` : '',
          }
        : null,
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
      nextExam: nextExamRecord
        ? {
            id: nextExamRecord.exam.id,
            title: nextExamRecord.exam.title,
            status: nextExamRecord.exam.status,
            startDate: nextExamRecord.exam.startDate,
            termName: `Term ${nextExamRecord.term.termNumber} (${nextExamRecord.term.year})`,
            hasStarted: false,
          }
        : null,
      nextExamTarget,
      subjectsList: allSubjects
        .filter((s) => finalizedAllocations.some((a) => a.subjectId === s.id))
        .map((s) => ({
        id: s.id,
        name: s.name,
        code: s.code,
        levelCategory: s.levelCategory,
      })),
      selectedSubject: {
        id: selectedSubject.id,
        name: selectedSubject.name,
        code: selectedSubject.code,
        cleanCode: cleanSubjectCode(selectedSubject.code, selectedSubject.name),
        levelCategory: selectedSubject.levelCategory,
      },
      selectedClass: {
        id: selectedClass.id,
        name: selectedClass.name,
        levelCategory: selectedClass.levelCategory,
        isJunior,
      },
      teacherAllocations,
      subjectMetrics: {
        averageScore,
        juniorPointsAvg,
        highestScore: totalSat > 0 ? highestScore : 0,
        lowestScore: totalSat > 0 ? lowestScore : 0,
        totalEnrolled,
        totalSat,
        absentCount,
        candidacyRate: totalEnrolled > 0 ? Math.round((totalSat / totalEnrolled) * 1000) / 10 : 100,
        proficiencyRate,
        deltaScore,
        catAverage: overallCatAverage,
        catGap,
        submissionStatus,
        rubricDistribution: { EE: eeCount, ME: meCount, AE: aeCount, BE: beCount },
        rubricPercentages: {
          EE: totalSat > 0 ? Math.round((eeCount / totalSat) * 100) : 0,
          ME: totalSat > 0 ? Math.round((meCount / totalSat) * 100) : 0,
          AE: totalSat > 0 ? Math.round((aeCount / totalSat) * 100) : 0,
          BE: totalSat > 0 ? Math.round((beCount / totalSat) * 100) : 0,
        },
        pointsDistribution: pointsSpread,
        topLearner,
        lowestLearner,
        remedialCount: remedialLearners.length,
      },
      remedialLearners,
      topPerformers,
      droppedLearners,
      studentsMarksheet: finalMarksheet,
      userScope: {
        isLeadership,
        isSubjectTeacher: true,
        totalAllocations: teacherAllocations.length,
      },
    };
  }

  /**
   * Sets or updates Subject Target Mean for an examination
   */
  static async setSubjectTargetMean(
    classId: string,
    subjectId: string,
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

    const scope = await teachingScope(user.id);
    const [subject] = await db.select().from(subjects).where(and(eq(subjects.id, subjectId), isNull(subjects.deletedAt)));
    const allowed = scope.allocations.some(a => a.classId === classId && a.subjectId === subjectId)
      || scope.managedClasses.some(c => c.id === classId && ['PPE', 'LOWER_PRIMARY'].includes(c.levelCategory) && subject?.levelCategory === c.levelCategory);
    if (!allowed) throw Object.assign(new Error('This subject is outside your teaching allocations.'), { statusCode: 403 });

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
      const targetExam = await publishedExam(body.examId);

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
        .insert(subjectExamTargets)
        .values({
          examId: resolvedExamId,
          classId,
          subjectId,
          targetMeanPercentage: String(targetPct),
          targetMeanPoints: body.targetMeanPoints ? String(body.targetMeanPoints) : null,
          setById: user.id,
          notes: body.notes || null,
        })
        .onConflictDoUpdate({
          target: [subjectExamTargets.examId, subjectExamTargets.classId, subjectExamTargets.subjectId],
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
        .select({ id: subjectExamTargets.id })
        .from(subjectExamTargets)
        .where(
          and(
            isNull(subjectExamTargets.examId),
            eq(subjectExamTargets.classId, classId),
            eq(subjectExamTargets.subjectId, subjectId),
            isNull(subjectExamTargets.deletedAt),
          ),
        )
        .limit(1);

      if (existingPending) {
        await db
          .update(subjectExamTargets)
          .set({
            targetMeanPercentage: String(targetPct),
            targetMeanPoints: body.targetMeanPoints ? String(body.targetMeanPoints) : null,
            setById: user.id,
            notes: body.notes || null,
            updatedAt: new Date(),
          })
          .where(eq(subjectExamTargets.id, existingPending.id));
      } else {
        await db.insert(subjectExamTargets).values({
          examId: null,
          classId,
          subjectId,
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
        ? 'Subject target mean saved for the next examination.'
        : 'Subject target mean expectation saved successfully.',
      targetMean: {
        targetMeanPercentage: targetPct,
        targetMeanPoints: body.targetMeanPoints || null,
        isQueued,
      },
    };
  }

  /**
   * Schoolwide subject results categorized by CBC education level.
   */
  static async getSchoolwideSubjectResults(examId?: string) {
    if (examId && examId !== 'latest') await publishedExam(examId);

    const allExams = await db
      .select({
        exam: examinations,
        term: academicTerms,
      })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(and(isNull(examinations.deletedAt), inArray(examinations.status, ['APPROVED', 'LOCKED'])))
      .orderBy(desc(academicTerms.year), desc(academicTerms.termNumber), desc(examinations.createdAt));

    if (allExams.length === 0) {
      return { examsList: [], selectedExam: null, categories: [] };
    }

    const [scoreCounts, allSubRows] = await Promise.all([
      db
        .select({
          examId: examScores.examId,
          scoreCount: count(examScores.id),
        })
        .from(examScores)
        .where(isNull(examScores.deletedAt))
        .groupBy(examScores.examId),
      db
        .select({
          examId: markSubmissions.examId,
          classId: markSubmissions.classId,
          subjectId: markSubmissions.subjectId,
          status: markSubmissions.status,
          forwardedToDeputyAt: markSubmissions.forwardedToDeputyAt,
        })
        .from(markSubmissions)
        .where(
          and(
            inArray(markSubmissions.examId, allExams.map((e) => e.exam.id)),
            isNull(markSubmissions.deletedAt),
          ),
        ),
    ]);

    const scoreCountMap = new Map(scoreCounts.map((s) => [s.examId, Number(s.scoreCount)]));
    const finalizedPairsByExam = new Map<string, Set<string>>();
    for (const sub of allSubRows) {
      const examRow = allExams.find((e) => e.exam.id === sub.examId);
      if (!examRow) continue;
      const isFinalized =
        examRow.exam.status === 'LOCKED'
          ? ['LOCKED', 'APPROVED'].includes(sub.status)
          : sub.forwardedToDeputyAt !== null &&
            sub.forwardedToDeputyAt !== undefined &&
            ['LOCKED', 'APPROVED'].includes(sub.status);
      if (!isFinalized) continue;
      let set = finalizedPairsByExam.get(sub.examId);
      if (!set) {
        set = new Set<string>();
        finalizedPairsByExam.set(sub.examId, set);
      }
      set.add(`${sub.classId}:${sub.subjectId}`);
    }

    const eligibleExams = allExams.filter((e) => e.exam.status === 'LOCKED');
    const pendingExamCount = allExams.length - eligibleExams.length;
    const pendingExamRow = allExams.find((e) => e.exam.status === 'APPROVED') || null;
    const pendingExam = pendingExamRow
      ? { id: pendingExamRow.exam.id, title: pendingExamRow.exam.title }
      : null;

    if (eligibleExams.length === 0) {
      return {
        examsList: [],
        selectedExam: null,
        pendingExam,
        categories: [],
        pendingExamCount,
      };
    }

    let selectedExamRecord =
      examId && examId !== 'latest'
        ? eligibleExams.find((e) => e.exam.id === examId)
        : null;

    if (!selectedExamRecord) {
      selectedExamRecord = eligibleExams[0];
    }

    const selectedExam = selectedExamRecord.exam;
    const selectedTerm = selectedExamRecord.term;
    const selectedFinalizedPairs = finalizedPairsByExam.get(selectedExam.id) || new Set<string>();

    const [
      allSubjects,
      allClassesRows,
      roster,
      scoreRows,
      submissionRows,
      teacherAllocRows,
      markingAllocRows,
    ] = await Promise.all([
      db
        .select()
        .from(subjects)
        .where(isNull(subjects.deletedAt))
        .orderBy(subjects.name),
      db
        .select({
          id: classes.id,
          name: classes.name,
          levelCategory: classes.levelCategory,
          numericOrder: classes.numericOrder,
          classTeacherFirstName: users.firstName,
          classTeacherLastName: users.lastName,
        })
        .from(classes)
        .leftJoin(users, eq(classes.classTeacherId, users.id))
        .where(isNull(classes.deletedAt))
        .orderBy(classes.numericOrder, classes.name),
      getExamRoster(selectedExam.id),
      db
        .select({
          studentId: examScores.studentId,
          subjectId: examScores.subjectId,
          marksObtained: examScores.marksObtained,
          maxMarks: examScores.maxMarks,
          isAbsent: examScores.isAbsent,
        })
        .from(examScores)
        .where(and(eq(examScores.examId, selectedExam.id), isNull(examScores.deletedAt))),
      db
        .select({
          classId: markSubmissions.classId,
          subjectId: markSubmissions.subjectId,
          status: markSubmissions.status,
        })
        .from(markSubmissions)
        .where(and(eq(markSubmissions.examId, selectedExam.id), isNull(markSubmissions.deletedAt))),
      db
        .select({
          classId: teacherSubjectAllocations.classId,
          subjectId: teacherSubjectAllocations.subjectId,
          firstName: users.firstName,
          lastName: users.lastName,
        })
        .from(teacherSubjectAllocations)
        .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
        .where(isNull(teacherSubjectAllocations.deletedAt)),
      db
        .select({
          classId: markingAllocations.classId,
          subjectId: markingAllocations.subjectId,
          firstName: users.firstName,
          lastName: users.lastName,
        })
        .from(markingAllocations)
        .innerJoin(users, eq(markingAllocations.teacherId, users.id))
        .where(and(eq(markingAllocations.examId, selectedExam.id), isNull(markingAllocations.deletedAt))),
    ]);

    const includedClasses = allClassesRows.filter((cls) =>
      isClassIncludedInExam(cls, selectedExam.excludedClassIds),
    );

    const studentClassMap = new Map<string, string>();
    const studentsByClass = new Map<string, number>();
    for (const st of roster) {
      studentClassMap.set(st.id, st.classId);
      studentsByClass.set(st.classId, (studentsByClass.get(st.classId) || 0) + 1);
    }

    const submissionStatusMap = new Map<string, string>();
    for (const sub of submissionRows) {
      submissionStatusMap.set(`${sub.classId}:${sub.subjectId}`, sub.status);
    }

    const subjectTeacherMap = new Map<string, string>();
    for (const row of teacherAllocRows) {
      subjectTeacherMap.set(`${row.classId}:${row.subjectId}`, `${row.firstName} ${row.lastName}`.trim());
    }
    const markingTeacherMap = new Map<string, string>();
    for (const row of markingAllocRows) {
      markingTeacherMap.set(`${row.classId}:${row.subjectId}`, `${row.firstName} ${row.lastName}`.trim());
    }

    // Group scores strictly for finalized (forwarded/locked) class-subject pairs
    type ScoreEntry = { marksObtained: string | number | null; maxMarks: number | null; isAbsent: boolean };
    const scoresByPair = new Map<string, ScoreEntry[]>();
    for (const sc of scoreRows) {
      const clsId = studentClassMap.get(sc.studentId);
      if (!clsId) continue;
      const key = `${clsId}:${sc.subjectId}`;
      if (selectedExam.status !== 'LOCKED' && !selectedFinalizedPairs.has(key)) continue;
      const list = scoresByPair.get(key);
      if (list) list.push(sc);
      else scoresByPair.set(key, [sc]);
    }

    const cleanSubjectCode = (code?: string | null, name?: string | null): string => {
      const raw = code || name || 'SUBJ';
      return raw.replace(/^(UP|LP|JSS|PPE|PP)-/i, '').trim() || raw;
    };

    const normalizeLevelCategory = (cat?: string | null): 'PPE' | 'LOWER_PRIMARY' | 'UPPER_PRIMARY' | 'JUNIOR' => {
      const upper = String(cat || '').toUpperCase();
      if (upper === 'PPE') return 'PPE';
      if (upper === 'LOWER_PRIMARY') return 'LOWER_PRIMARY';
      if (upper === 'JUNIOR') return 'JUNIOR';
      return 'UPPER_PRIMARY';
    };

    const toShortClassName = (name: string): string => {
      const match = name.match(/^Grade\s+(\d+)/i);
      if (match) return `G${match[1]}`;
      return name;
    };

    const categoryDefs: Array<{
      key: 'PPE' | 'LOWER_PRIMARY' | 'UPPER_PRIMARY' | 'JUNIOR';
      label: string;
      gradesLabel: string;
      isJunior: boolean;
    }> = [
      { key: 'PPE', label: 'Pre-Primary', gradesLabel: 'PP1 – PP2', isJunior: false },
      { key: 'LOWER_PRIMARY', label: 'Lower Primary', gradesLabel: 'Grades 1 – 3', isJunior: false },
      { key: 'UPPER_PRIMARY', label: 'Upper Primary', gradesLabel: 'Grades 4 – 6', isJunior: false },
      { key: 'JUNIOR', label: 'Junior Secondary', gradesLabel: 'Grades 7 – 9', isJunior: true },
    ];

    const categories = categoryDefs
      .map((cat) => {
        const catClasses = includedClasses.filter((cls) => normalizeLevelCategory(cls.levelCategory) === cat.key);
        const catSubjects = allSubjects.filter((subj) => normalizeLevelCategory(subj.levelCategory) === cat.key);
        if (catSubjects.length === 0 && catClasses.length === 0) return null;

        let catMarksSum = 0;
        let catPointsSum = 0;
        let catSatTotal = 0;
        let catProficientTotal = 0;
        let subjectsWithMarks = 0;

        const subjectItems = catSubjects.map((subj) => {
          let subjMarksSum = 0;
          let subjPointsSum = 0;
          let subjSat = 0;
          let subjEnrolled = 0;
          let subjAbsent = 0;
          let subjProficient = 0;
          let subjRemedial = 0;
          let classesWithMarks = 0;
          const subjRubrics = { EE: 0, ME: 0, AE: 0, BE: 0 };

          const classItems = catClasses.map((cls) => {
            const key = `${cls.id}:${subj.id}`;
            const isFinalized =
              selectedExam.status === 'LOCKED' || selectedFinalizedPairs.has(key);
            const classTeacherName =
              cls.classTeacherFirstName || cls.classTeacherLastName
                ? `${cls.classTeacherFirstName || ''} ${cls.classTeacherLastName || ''}`.trim()
                : null;
            const teacherName =
              cat.key === 'PPE' || cat.key === 'LOWER_PRIMARY'
                ? classTeacherName
                : subjectTeacherMap.get(key) || markingTeacherMap.get(key) || null;
            const totalEnrolled = studentsByClass.get(cls.id) || 0;

            if (!isFinalized) {
              subjEnrolled += totalEnrolled;
              return {
                classId: cls.id,
                className: cls.name,
                shortClassName: toShortClassName(cls.name),
                teacherName,
                totalEnrolled,
                totalSat: 0,
                absentCount: 0,
                meanPercentage: null,
                meanPoints: null,
                rubricCode: null,
                proficiencyRate: null,
                remedialCount: 0,
                rubricDistribution: { EE: 0, ME: 0, AE: 0, BE: 0 },
                submissionStatus: 'AWAITING_CT',
                isFinalized: false,
              };
            }

            const pairScores = scoresByPair.get(key) || [];
            const satScores = pairScores.filter((s) => !s.isAbsent && s.marksObtained !== null);
            const explicitAbsent = pairScores.filter((s) => s.isAbsent).length;

            const totalSat = satScores.length;
            const absentCount =
              pairScores.length > 0 ? Math.max(explicitAbsent, totalEnrolled - totalSat) : 0;

            let marksSum = 0;
            let pointsSum = 0;
            let proficientCount = 0;
            let remedialCount = 0;
            const rubrics = { EE: 0, ME: 0, AE: 0, BE: 0 };

            for (const sc of satScores) {
              const pct = normalizeScorePct(sc.marksObtained!, sc.maxMarks ?? 100);
              marksSum += pct;
              const rub = calculateCbcRubric(pct, 100);
              rubrics[rub.code]++;
              const pts = calculateJuniorPoints(pct, 100);
              pointsSum += pts;

              if (cat.isJunior) {
                if (isJuniorProficient(pts)) proficientCount++;
                if (isJuniorNeedsAttention(pts)) remedialCount++;
              } else {
                if (rub.code === 'EE' || rub.code === 'ME') proficientCount++;
                if (pct < 50 || rub.code === 'BE') remedialCount++;
              }
            }

            const meanPercentage = totalSat > 0 ? Math.round((marksSum / totalSat) * 10) / 10 : null;
            const meanPoints = totalSat > 0 && cat.isJunior ? Math.round((pointsSum / totalSat) * 10) / 10 : null;
            const rubricCode =
              totalSat > 0
                ? cat.isJunior
                  ? meanPoints! >= 7
                    ? 'EE'
                    : meanPoints! >= 5
                      ? 'ME'
                      : meanPoints! >= 3
                        ? 'AE'
                        : 'BE'
                  : calculateCbcRubric(meanPercentage!, 100).code
                : null;
            const proficiencyRate = totalSat > 0 ? Math.round((proficientCount / totalSat) * 100) : null;

            const subStatus = submissionStatusMap.get(key);
            const submissionStatus = subStatus || (selectedExam.status === 'LOCKED' ? 'LOCKED' : 'APPROVED');

            if (totalSat > 0) classesWithMarks++;
            subjEnrolled += totalEnrolled;
            subjSat += totalSat;
            subjAbsent += absentCount;
            subjMarksSum += marksSum;
            subjPointsSum += pointsSum;
            subjProficient += proficientCount;
            subjRemedial += remedialCount;
            subjRubrics.EE += rubrics.EE;
            subjRubrics.ME += rubrics.ME;
            subjRubrics.AE += rubrics.AE;
            subjRubrics.BE += rubrics.BE;

            return {
              classId: cls.id,
              className: cls.name,
              shortClassName: toShortClassName(cls.name),
              teacherName,
              totalEnrolled,
              totalSat,
              absentCount,
              meanPercentage,
              meanPoints,
              rubricCode,
              proficiencyRate,
              remedialCount,
              rubricDistribution: rubrics,
              submissionStatus,
              isFinalized: true,
            };
          });

          if (subjSat > 0) {
            subjectsWithMarks++;
            catMarksSum += subjMarksSum;
            catPointsSum += subjPointsSum;
            catSatTotal += subjSat;
            catProficientTotal += subjProficient;
          }

          const meanPercentage = subjSat > 0 ? Math.round((subjMarksSum / subjSat) * 10) / 10 : null;
          const meanPoints = subjSat > 0 && cat.isJunior ? Math.round((subjPointsSum / subjSat) * 10) / 10 : null;
          const rubricCode =
            subjSat > 0
              ? cat.isJunior
                ? meanPoints! >= 7
                  ? 'EE'
                  : meanPoints! >= 5
                    ? 'ME'
                    : meanPoints! >= 3
                      ? 'AE'
                      : 'BE'
                : calculateCbcRubric(meanPercentage!, 100).code
              : null;
          const proficiencyRate = subjSat > 0 ? Math.round((subjProficient / subjSat) * 100) : null;

          return {
            subjectId: subj.id,
            subjectName: subj.name,
            subjectCode: subj.code || subj.name,
            cleanCode: cleanSubjectCode(subj.code, subj.name),
            isJunior: cat.isJunior,
            totalEnrolled: subjEnrolled,
            totalSat: subjSat,
            absentCount: subjAbsent,
            classesWithMarks,
            totalClasses: catClasses.length,
            meanPercentage,
            meanPoints,
            rubricCode,
            proficiencyRate,
            remedialCount: subjRemedial,
            rubricDistribution: subjRubrics,
            classes: classItems,
          };
        });

        const categoryMeanPct = catSatTotal > 0 ? Math.round((catMarksSum / catSatTotal) * 10) / 10 : null;
        const categoryMeanPts = catSatTotal > 0 && cat.isJunior ? Math.round((catPointsSum / catSatTotal) * 10) / 10 : null;
        const categoryProficiency = catSatTotal > 0 ? Math.round((catProficientTotal / catSatTotal) * 100) : null;

        return {
          key: cat.key,
          label: cat.label,
          gradesLabel: cat.gradesLabel,
          isJunior: cat.isJunior,
          subjectCount: subjectItems.length,
          subjectsWithMarks,
          meanPercentage: categoryMeanPct,
          meanPoints: categoryMeanPts,
          proficiencyRate: categoryProficiency,
          subjects: subjectItems,
        };
      })
      .filter((c): c is NonNullable<typeof c> => Boolean(c));

    return {
      examsList: eligibleExams.map((e) => {
        const hasScores = (scoreCountMap.get(e.exam.id) || 0) > 0;
        return {
          id: e.exam.id,
          title: e.exam.title,
          status: e.exam.status,
          hasScores,
          termName: `Term ${e.term.termNumber} (${e.term.year})`,
        };
      }),
      pendingExamCount,
      pendingExam,
      selectedExam: {
        id: selectedExam.id,
        title: selectedExam.title,
        status: selectedExam.status,
        termName: `Term ${selectedTerm.termNumber} (${selectedTerm.year})`,
      },
      categories,
    };
  }
}


import { recordedCatMark } from './catMarks.js';
import { isAssignedTeachingRole } from '@school/shared';
import { catPerformanceScope } from './catPerformanceScope.js';
import type { AuthenticatedUser } from '../../middleware/auth.js';
import { LeaveRequestsService } from '../leave-requests/leaveRequests.service.js';
import { teachingScope } from '../academic-access/teachingScope.js';
import { db } from '../../config/db.js';
import { AcademicTermsService } from '../academic-terms/academicTerms.service.js';
import {
  catAssessments,
  catScores,
  classes,
  subjects,
  academicTerms,
  students,
  teacherSubjectAllocations,
  markingAllocations,
  users,
  isNationalExamClass,
  isJuniorSecondaryClass,
  calculateCbcRubric,
  calculateJuniorPoints,
  eq,
  and,
  inArray,
  isNull,
  isNotNull,
  desc,
  asc,
  sql,
} from '@school/shared';

export interface CreateCatDto {
  classId: string;
  subjectId: string;
  catNumber: number;
  maxMarks?: number;
  termId?: string;
}

export interface SaveCatScoresDto {
  scores: Array<{
    studentId: string;
    marksObtained: number | string | null;
    isAbsent?: boolean;
  }>;
}

export class CatsService {
  /**
   * Fetch current or latest active academic term
   */
  static async assertAccess(actor: Pick<AuthenticatedUser, 'id' | 'roleName'>, classId: string, subjectId?: string, reader: Pick<typeof db, 'select'> = db) {
    if (['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'].includes(actor.roleName)) return;
    const denied = () => Object.assign(new Error('CAT access denied for this class and subject'), { status: 403 });
    if (!isAssignedTeachingRole(actor.roleName)) throw denied();
    const [cls] = await reader.select().from(classes).where(and(eq(classes.id, classId), isNull(classes.deletedAt)));
    if (!cls) throw denied();
    const effective = await LeaveRequestsService.isEffectiveClassTeacher(actor.id, classId, reader);
    // Whole-class analysis belongs to its class teacher. Subject teachers use their own marksheet.
    if (!subjectId) { if (effective) return; throw denied(); }
    if (effective && cls.levelCategory === 'LOWER_PRIMARY') return;
    const [allocation] = await reader.select({ id: teacherSubjectAllocations.id }).from(teacherSubjectAllocations)
      .where(and(eq(teacherSubjectAllocations.classId, classId), eq(teacherSubjectAllocations.subjectId, subjectId),
        eq(teacherSubjectAllocations.teacherId, actor.id), isNull(teacherSubjectAllocations.deletedAt)));
    if (!allocation) throw denied();
  }

  static async getActiveTerm() {
    const current = await AcademicTermsService.getActiveTerm();

    if (current) return current;

    const [latest] = await db
      .select()
      .from(academicTerms)
      .where(isNull(academicTerms.deletedAt))
      .orderBy(desc(academicTerms.year), desc(academicTerms.termNumber))
      .limit(1);

    return latest || null;
  }

  /**
   * Get all teaching allocations for national transition cohorts (Grades 3, 6, 9)
   * for the authenticated teacher, along with their existing CAT assessments.
   */
  static async getTeacherCatAllocations(userId: string) {
    const activeTerm = await this.getActiveTerm();
    if (!activeTerm) {
      return {
        activeTerm: null,
        allocations: [],
      };
    }

    // 1. Fetch user's teaching scope (subject allocations + regular/stand-in managed classes)
    const scope = await teachingScope(userId);
    const subjectAllocs = await db
      .select({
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
          isNull(classes.deletedAt),
          isNull(subjects.deletedAt)
        )
      );

    // 2. Include self-contained Grade 3 classes where user is regular or stand-in Class Teacher
    const classTeacherClasses = scope.managedClasses;

    const candidateAllocations: Array<{
      classId: string;
      className: string;
      levelCategory: string;
      numericOrder: number;
      subjectId: string;
      subjectName: string;
      subjectCode: string;
    }> = [...subjectAllocs];

    const eligibleClasses = classTeacherClasses.filter(c =>
      isNationalExamClass(c) && c.levelCategory === 'LOWER_PRIMARY');
    const categories = [...new Set(eligibleClasses.map(c => c.levelCategory))];
    const relevantSubjects = categories.length ? await db.select().from(subjects)
      .where(and(inArray(subjects.levelCategory, categories), isNull(subjects.deletedAt))) : [];
    const allocationKeys = new Set(candidateAllocations.map(a => `${a.classId}:${a.subjectId}`));
    for (const c of eligibleClasses) {
      {
        const classSubjects = relevantSubjects.filter(s => s.levelCategory === c.levelCategory);
        for (const sub of classSubjects) {
          const key = `${c.id}:${sub.id}`;
          const exists = allocationKeys.has(key);
          if (!exists) {
            allocationKeys.add(key);
            candidateAllocations.push({
              classId: c.id,
              className: c.name,
              levelCategory: c.levelCategory,
              numericOrder: c.numericOrder,
              subjectId: sub.id,
              subjectName: sub.name,
              subjectCode: sub.code,
            });
          }
        }
      }
    }

    // 3. Filter STRICTLY for national examination transition cohorts (Grades 3, 6, 9)
    const nationalAllocations = candidateAllocations.filter((alloc) =>
      isNationalExamClass({
        name: alloc.className,
        numericOrder: alloc.numericOrder,
        levelCategory: alloc.levelCategory,
      })
    );

    if (nationalAllocations.length === 0) {
      return {
        activeTerm: {
          id: activeTerm.id,
          year: activeTerm.year,
          termNumber: activeTerm.termNumber,
        },
        allocations: [],
      };
    }

    // 4. Batch query existing CAT assessments and scores for these allocations in this term
    const classIds = Array.from(new Set(nationalAllocations.map((a) => a.classId)));
    const subjectIds = Array.from(new Set(nationalAllocations.map((a) => a.subjectId)));

    const existingCats = await db
      .select({
        id: catAssessments.id,
        termId: catAssessments.termId,
        classId: catAssessments.classId,
        subjectId: catAssessments.subjectId,
        catNumber: catAssessments.catNumber,
        maxMarks: catAssessments.maxMarks,
        createdAt: catAssessments.createdAt,
      })
      .from(catAssessments)
      .where(
        and(
          eq(catAssessments.termId, activeTerm.id),
          inArray(catAssessments.classId, classIds),
          inArray(catAssessments.subjectId, subjectIds),
          isNull(catAssessments.deletedAt)
        )
      )
      .orderBy(asc(catAssessments.catNumber));
    const allowedPairs = new Set(nationalAllocations.map((row) => `${row.classId}:${row.subjectId}`));
    const scopedCats = existingCats.filter((cat) => allowedPairs.has(`${cat.classId}:${cat.subjectId}`));
    const byCat = new Map(scopedCats.map((cat) => [cat.id, cat]));

    const catIds = scopedCats.map((c) => c.id);

    // Fetch scores count and averages for these CATs
    const scores = catIds.length > 0
      ? await db
          .select({
            catId: catScores.catId,
            studentId: catScores.studentId,
            marksObtained: catScores.marksObtained,
            isAbsent: catScores.isAbsent,
          })
          .from(catScores)
          .innerJoin(students, eq(students.id, catScores.studentId))
          .innerJoin(catAssessments, eq(catScores.catId, catAssessments.id))
          .where(and(inArray(catScores.catId, catIds), isNull(catScores.deletedAt),
            eq(students.classId, catAssessments.classId), eq(students.status, 'ACTIVE'), isNull(students.deletedAt)))
      : [];

    // Fetch total active students per class
    const studentCounts = await db
      .select({
        classId: students.classId,
        total: sql<number>`count(*)::int`,
      })
      .from(students)
      .where(and(inArray(students.classId, classIds), eq(students.status, 'ACTIVE'), isNull(students.deletedAt)))
      .groupBy(students.classId);

    const studentCountMap = new Map<string, number>();
    for (const sc of studentCounts) {
      if (sc.classId) studentCountMap.set(sc.classId, sc.total);
    }

    // Map CAT scores and absent counts by catId
    const scoresByCatId = new Map<string, number[]>();
    const absentByCatId = new Map<string, number>();
    for (const s of scores) {
      if (s.isAbsent) {
        absentByCatId.set(s.catId, (absentByCatId.get(s.catId) || 0) + 1);
        continue;
      }
      const mark = recordedCatMark(s.marksObtained, byCat.get(s.catId)?.maxMarks ?? 0);
      if (mark === null) continue;
      if (!scoresByCatId.has(s.catId)) scoresByCatId.set(s.catId, []);
      scoresByCatId.get(s.catId)!.push(mark);
    }

    // Group CATs by `classId-subjectId`
    const catsByAlloc = new Map<string, any[]>();
    for (const cat of scopedCats) {
      const key = `${cat.classId}-${cat.subjectId}`;
      const rawScores = scoresByCatId.get(cat.id) || [];
      const normalizedScores = rawScores.map((raw) => (cat.maxMarks > 0 ? (raw / cat.maxMarks) * 100 : raw));
      const meanPct =
        normalizedScores.length > 0
          ? +(normalizedScores.reduce((a, b) => a + b, 0) / normalizedScores.length).toFixed(1)
          : null;

      const rubric = meanPct !== null ? calculateCbcRubric(meanPct).code : null;

      const catItem = {
        id: cat.id,
        catNumber: cat.catNumber,
        maxMarks: cat.maxMarks,
        createdAt: cat.createdAt,
        scoredStudents: rawScores.length,
        absentStudents: absentByCatId.get(cat.id) || 0,
        totalStudents: studentCountMap.get(cat.classId) || 0,
        meanPct,
        percentageSum: normalizedScores.reduce((sum, value) => sum + value, 0),
        rubric,
      };

      if (!catsByAlloc.has(key)) catsByAlloc.set(key, []);
      catsByAlloc.get(key)!.push(catItem);
    }

    // Assemble allocation response
    const allocationsResult = nationalAllocations.map((alloc) => {
      const key = `${alloc.classId}-${alloc.subjectId}`;
      const cats = catsByAlloc.get(key) || [];
      const totalStudents = studentCountMap.get(alloc.classId) || 0;

      // Calculate combined running CAT average
      const recorded = cats.reduce((sum, cat) => sum + cat.scoredStudents, 0);
      const runningCatAverage = recorded
        ? +(cats.reduce((sum, cat) => sum + cat.percentageSum, 0) / recorded).toFixed(1)
        : null;

      const isJunior = isJuniorSecondaryClass({
        name: alloc.className,
        numericOrder: alloc.numericOrder,
        levelCategory: alloc.levelCategory,
      });

      return {
        classId: alloc.classId,
        className: alloc.className,
        numericOrder: alloc.numericOrder,
        levelCategory: alloc.levelCategory,
        isJuniorSecondary: isJunior,
        subjectId: alloc.subjectId,
        subjectName: alloc.subjectName,
        subjectCode: alloc.subjectCode,
        totalStudents,
        cats: cats.map(({ percentageSum, ...cat }) => cat),
        runningCatAverage,
        runningCatRubric:
          runningCatAverage !== null ? calculateCbcRubric(runningCatAverage).code : null,
      };
    });

    return {
      activeTerm: {
        id: activeTerm.id,
        year: activeTerm.year,
        termNumber: activeTerm.termNumber,
      },
      allocations: allocationsResult,
    };
  }

  /**
   * Create a new Continuous Assessment Test (CAT)
   */
  static async createCat(userId: string, data: CreateCatDto, actor: AuthenticatedUser) {
    const resolvedTerm = data.termId || (await this.getActiveTerm())?.id;
    if (!resolvedTerm) throw new Error('No active academic term found');
    data = { ...data, termId: resolvedTerm };
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`cat:${data.classId}:${data.subjectId}:${resolvedTerm}`}, 0))`);

      const { classId, subjectId, catNumber, maxMarks = 100 } = data;
      await this.assertAccess(actor, classId, subjectId, tx);

    // 1. Verify class exists and is a National Exam Transition Cohort (Grades 3, 6, 9)
      const [targetClass] = await tx
        .select()
        .from(classes)
        .where(and(eq(classes.id, classId), isNull(classes.deletedAt)));

      if (!targetClass) {
        throw new Error('Class not found');
      }

      if (!isNationalExamClass(targetClass)) {
        throw new Error(
          'Continuous Assessment Tests (CATs) are restricted to national examination cohorts (Grades 3, 6, and 9).'
        );
      }

    // 2. Verify subject exists
      const [targetSubject] = await tx
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, subjectId), isNull(subjects.deletedAt)));

      if (!targetSubject) {
        throw new Error('Subject not found');
      }

      if (targetSubject.levelCategory !== targetClass.levelCategory && !(targetClass.levelCategory === 'PRIMARY' && ['LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(targetSubject.levelCategory)))
        throw new Error('Subject does not belong to this class level');
    // 3. Resolve active term
      let termId = data.termId;
      if (!termId) {
        const activeTerm = await this.getActiveTerm();
        if (!activeTerm) {
          throw new Error('No active academic term found to attach CAT assessment to.');
        }
        termId = activeTerm.id;
      }

    // 4. Validate CAT number and maxMarks
      if (!Number.isInteger(catNumber) || catNumber < 1 || catNumber > 10 || !Number.isInteger(maxMarks) || maxMarks < 5 || maxMarks > 1000)
        throw new Error('Invalid CAT number or maximum marks');
      const parsedCatNumber = catNumber;
      const parsedMaxMarks = maxMarks;

    // 5. Check if this CAT number already exists for this term, class, and subject
      const [existing] = await tx
        .select()
        .from(catAssessments)
        .where(
          and(
            eq(catAssessments.termId, termId),
            eq(catAssessments.classId, classId),
            eq(catAssessments.subjectId, subjectId),
            eq(catAssessments.catNumber, parsedCatNumber),
            isNull(catAssessments.deletedAt)
          )
        );

      if (existing) {
        throw new Error(
          `CAT ${parsedCatNumber} already exists for ${targetClass.name} - ${targetSubject.name} in this term.`
        );
      }

    // 6. Insert new CAT assessment
      const [created] = await tx
        .insert(catAssessments)
        .values({
          termId,
          classId,
          subjectId,
          catNumber: parsedCatNumber,
          maxMarks: parsedMaxMarks,
          createdById: userId,
        })
        .returning();

      return created;
    });
  }

  /**
   * Get CAT Marksheet for scoring
   */
  static async getCatMarksheet(catId: string, actor: AuthenticatedUser) {
    // 1. Fetch CAT with Class, Subject, and Term details
    const [cat] = await db
      .select({
        id: catAssessments.id,
        termId: catAssessments.termId,
        classId: catAssessments.classId,
        subjectId: catAssessments.subjectId,
        catNumber: catAssessments.catNumber,
        maxMarks: catAssessments.maxMarks,
        createdAt: catAssessments.createdAt,
        className: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        termNumber: academicTerms.termNumber,
        academicYear: academicTerms.year,
      })
      .from(catAssessments)
      .innerJoin(classes, eq(catAssessments.classId, classes.id))
      .innerJoin(subjects, eq(catAssessments.subjectId, subjects.id))
      .innerJoin(academicTerms, eq(catAssessments.termId, academicTerms.id))
      .where(and(eq(catAssessments.id, catId), isNull(catAssessments.deletedAt)));

    if (!cat) {
      throw new Error('CAT assessment not found or has been deleted.');
    }
    const scope = await catPerformanceScope(actor);
    if (!isNationalExamClass({ name: cat.className, numericOrder: cat.numericOrder }) || !scope.allows(cat.classId, cat.subjectId)) {
      throw Object.assign(new Error('CAT access denied: results are outside your assigned classes and subjects.'), { status: 403 });
    }

    const isJunior = isJuniorSecondaryClass({
      name: cat.className,
      numericOrder: cat.numericOrder,
      levelCategory: cat.levelCategory,
    });

    // 2. Fetch all active students in the class
    const learners = await db
      .select({
        id: students.id,
        admissionNumber: students.admissionNumber,
        assessmentNumber: students.assessmentNumber,
        fullName: sql<string>`concat(${students.firstName}, ' ', ${students.lastName})`,
        gender: students.gender,
      })
      .from(students)
      .where(and(eq(students.classId, cat.classId), eq(students.status, 'ACTIVE'), isNull(students.deletedAt)))
      .orderBy(asc(students.lastName), asc(students.firstName));

    // 3. Fetch existing CAT scores
    const scores = await db
      .select({
        studentId: catScores.studentId,
        marksObtained: catScores.marksObtained,
        isAbsent: catScores.isAbsent,
      })
      .from(catScores)
      .where(and(eq(catScores.catId, catId), isNull(catScores.deletedAt)));

    const scoreMap = new Map<string, { marksObtained: number | null; isAbsent: boolean }>();
    for (const sc of scores) {
      scoreMap.set(sc.studentId, {
        marksObtained: sc.isAbsent ? null : recordedCatMark(sc.marksObtained, cat.maxMarks),
        isAbsent: Boolean(sc.isAbsent),
      });
    }

    // 4. Map learners with scores and calculated rubrics
    let scoredCount = 0;
    let absentCount = 0;
    let totalMarksSum = 0;
    let highestPct = 0;
    let lowestPct = 100;
    const rubricBreakdown = { EE: 0, ME: 0, AE: 0, BE: 0 };

    const learnerRows = learners.map((l) => {
      const existingScore = scoreMap.get(l.id);
      const isAbsent = Boolean(existingScore?.isAbsent);
      const rawMark = isAbsent ? null : (existingScore ? existingScore.marksObtained : null);

      let percentage: number | null = null;
      let rubric: 'EE' | 'ME' | 'AE' | 'BE' | null = null;
      let juniorPoints: number | null = null;

      if (isAbsent) {
        absentCount++;
      } else if (rawMark !== null && rawMark !== undefined) {
        percentage = cat.maxMarks > 0 ? +((rawMark / cat.maxMarks) * 100).toFixed(1) : +rawMark.toFixed(1);
        scoredCount++;
        totalMarksSum += percentage;

        if (percentage > highestPct) highestPct = percentage;
        if (percentage < lowestPct) lowestPct = percentage;

        const cbc = calculateCbcRubric(percentage);
        rubric = cbc.code;
        rubricBreakdown[cbc.code]++;

        if (isJunior) {
          juniorPoints = calculateJuniorPoints(percentage);
        }
      }

      return {
        studentId: l.id,
        admissionNumber: l.admissionNumber,
        assessmentNumber: l.assessmentNumber,
        fullName: l.fullName,
        gender: l.gender,
        marksObtained: rawMark,
        isAbsent,
        percentage,
        rubric,
        juniorPoints,
      };
    });

    const averagePct = scoredCount > 0 ? +(totalMarksSum / scoredCount).toFixed(1) : null;

    return {
      cat: {
        id: cat.id,
        termId: cat.termId,
        classId: cat.classId,
        className: cat.className,
        isJuniorSecondary: isJunior,
        subjectId: cat.subjectId,
        subjectName: cat.subjectName,
        subjectCode: cat.subjectCode,
        catNumber: cat.catNumber,
        maxMarks: cat.maxMarks,
        createdAt: cat.createdAt,
        academicYear: cat.academicYear,
        termNumber: cat.termNumber,
      },
      learners: learnerRows,
      summary: {
        totalStudents: learners.length,
        scoredStudents: scoredCount,
        absentCount,
        averagePct,
        highestPct: scoredCount > 0 ? highestPct : null,
        lowestPct: scoredCount > 0 ? lowestPct : null,
        rubricBreakdown,
      },
    };
  }

  /**
   * Save or update marksheet scores for a CAT
   */
  static async saveCatScores(catId: string, _userId: string, data: SaveCatScoresDto, actor: AuthenticatedUser) {
    const [cat] = await db
      .select()
      .from(catAssessments)
      .where(and(eq(catAssessments.id, catId), isNull(catAssessments.deletedAt)));

    if (!cat) {
      throw new Error('CAT assessment not found or has been deleted.');
    }

    await this.assertAccess(actor, cat.classId, cat.subjectId);
    const { scores } = data;
    if (!Array.isArray(scores)) {
      throw new Error('Invalid scores payload: array of learner scores expected.');
    }

    const ids = scores.map(item => item.studentId);
    if (new Set(ids).size !== ids.length) throw new Error('Duplicate learners in CAT scores');
    await db.transaction(async tx => {
      const [lockedCat] = await tx.select().from(catAssessments).where(eq(catAssessments.id, catId)).for('update');
      if (!lockedCat || lockedCat.deletedAt) throw new Error('CAT assessment has been deleted');
      const valid = ids.length ? await tx.select({ id: students.id }).from(students)
        .where(and(inArray(students.id, ids), eq(students.classId, cat.classId), isNull(students.deletedAt))) : [];
      if (valid.length !== ids.length) throw new Error('CAT scores include learners outside this class');
      const blanks: string[] = [];
      const values: Array<typeof catScores.$inferInsert> = [];
      for (const item of scores) {
        if (item.isAbsent === true) {
          values.push({ catId, studentId: item.studentId, marksObtained: null, isAbsent: true, remarks: null });
          continue;
        }
        if (item.marksObtained === null || item.marksObtained === undefined || (typeof item.marksObtained === 'string' && !item.marksObtained.trim())) {
          blanks.push(item.studentId);
          continue;
        }
        const mark = Number(item.marksObtained);
        if (!Number.isFinite(mark) || mark < 0 || mark > lockedCat.maxMarks) throw new Error('Invalid CAT mark');
        values.push({ catId, studentId: item.studentId, marksObtained: mark.toFixed(2), isAbsent: false, remarks: null });
      }
      if (blanks.length) await tx.delete(catScores).where(and(eq(catScores.catId, catId), inArray(catScores.studentId, blanks)));
      if (values.length) await tx.insert(catScores).values(values).onConflictDoUpdate({
        target: [catScores.catId, catScores.studentId],
        set: {
          marksObtained: sql`excluded.marks_obtained`,
          isAbsent: sql`excluded.is_absent`,
          remarks: null,
          updatedAt: new Date(),
          deletedAt: null,
        },
      });
    });

    return {
      success: true,
      message: 'Continuous Assessment Test marks saved successfully.',
    };
  }

  /**
   * Update a CAT assessment's maximum marks (preventing lowering below existing recorded marks)
   */
  static async updateCat(catId: string, data: { maxMarks: number }, actor: AuthenticatedUser) {
    const parsedMaxMarks = data.maxMarks;
    if (!Number.isInteger(parsedMaxMarks) || parsedMaxMarks < 5 || parsedMaxMarks > 1000) {
      throw Object.assign(new Error('Maximum marks must be a whole number between 5 and 1000.'), { status: 400 });
    }

    return db.transaction(async (tx) => {
      const [lockedCat] = await tx
        .select()
        .from(catAssessments)
        .where(eq(catAssessments.id, catId))
        .for('update');

      if (!lockedCat || lockedCat.deletedAt) {
        throw Object.assign(new Error('CAT assessment not found or has been deleted.'), { status: 404 });
      }

      await this.assertAccess(actor, lockedCat.classId, lockedCat.subjectId, tx);

      const [highestRow] = await tx
        .select({
          maxScore: sql<string | null>`max(${catScores.marksObtained})`,
        })
        .from(catScores)
        .where(
          and(
            eq(catScores.catId, catId),
            eq(catScores.isAbsent, false),
            isNotNull(catScores.marksObtained),
            isNull(catScores.deletedAt),
          ),
        );

      const highestMark = highestRow?.maxScore !== null && highestRow?.maxScore !== undefined
        ? Number(highestRow.maxScore)
        : null;

      if (highestMark !== null && Number.isFinite(highestMark) && highestMark > parsedMaxMarks) {
        throw Object.assign(
          new Error(
            `Cannot set maximum marks to ${parsedMaxMarks} because a learner already has a score of ${highestMark}. Lower or clear exceeding scores first.`,
          ),
          { status: 400 },
        );
      }

      const [updated] = await tx
        .update(catAssessments)
        .set({ maxMarks: parsedMaxMarks, updatedAt: new Date() })
        .where(eq(catAssessments.id, catId))
        .returning();

      return updated;
    });
  }

  /**
   * Delete a CAT assessment
   */
  static async deleteCat(catId: string, _userId: string, actor: AuthenticatedUser) {
    const [cat] = await db
      .select()
      .from(catAssessments)
      .where(and(eq(catAssessments.id, catId), isNull(catAssessments.deletedAt)));

    if (!cat) {
      throw new Error('CAT assessment not found or already deleted.');
    }

    await this.assertAccess(actor, cat.classId, cat.subjectId);
    // Soft delete CAT and scores
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(catAssessments).where(eq(catAssessments.id, catId)).for('update');
      if (!current || current.deletedAt) throw new Error('CAT assessment has already been deleted');
      await tx
        .update(catAssessments)
        .set({ deletedAt: new Date() })
        .where(eq(catAssessments.id, catId));

      await tx
        .update(catScores)
        .set({ deletedAt: new Date() })
        .where(eq(catScores.catId, catId));
    });

    return {
      success: true,
      id: catId,
      message: `CAT ${cat.catNumber} deleted successfully.`,
    };
  }

  /**
   * Get all CATs and learner marks for a class in the current term
   * For Class Teacher and Leadership oversight
   */
  static async getClassCatsDetail(classId: string, actor: AuthenticatedUser, termId?: string) {
    await this.assertAccess(actor, classId);
    const [targetClass] = await db
      .select()
      .from(classes)
      .where(and(eq(classes.id, classId), isNull(classes.deletedAt)));

    if (!targetClass) {
      throw new Error('Class not found');
    }

    let activeTermId = termId;
    if (!activeTermId) {
      const activeTerm = await this.getActiveTerm();
      if (!activeTerm) throw new Error('No active term found');
      activeTermId = activeTerm.id;
    }

    // Fetch all CAT assessments for this class in this term
    const cats = await db
      .select({
        id: catAssessments.id,
        catNumber: catAssessments.catNumber,
        maxMarks: catAssessments.maxMarks,
        subjectId: catAssessments.subjectId,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        createdAt: catAssessments.createdAt,
      })
      .from(catAssessments)
      .innerJoin(subjects, eq(catAssessments.subjectId, subjects.id))
      .where(
        and(
          eq(catAssessments.classId, classId),
          eq(catAssessments.termId, activeTermId),
          isNull(catAssessments.deletedAt)
        )
      )
      .orderBy(asc(subjects.name), asc(catAssessments.catNumber));

    const catIds = cats.map((c) => c.id);

    // Fetch all active learners in class
    const learners = await db
      .select({
        id: students.id,
        admissionNumber: students.admissionNumber,
        assessmentNumber: students.assessmentNumber,
        fullName: sql<string>`concat(${students.firstName}, ' ', ${students.lastName})`,
        gender: students.gender,
      })
      .from(students)
      .where(and(eq(students.classId, classId), eq(students.status, 'ACTIVE'), isNull(students.deletedAt)))
      .orderBy(asc(students.lastName), asc(students.firstName));

    // Fetch scores
    const scores =
      catIds.length > 0
        ? await db
            .select({
              catId: catScores.catId,
              studentId: catScores.studentId,
              marksObtained: catScores.marksObtained,
              isAbsent: catScores.isAbsent,
            })
            .from(catScores)
            .where(and(inArray(catScores.catId, catIds), isNull(catScores.deletedAt)))
        : [];

    return {
      class: targetClass,
      cats,
      learners,
      scores,
    };
  }
}

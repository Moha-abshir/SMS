import { captureExamRoster, getExamRoster } from './examRoster.js';
import { isClassIncludedInExam, validateExcludedClassIds } from './examScope.js';
import type { AuthenticatedUser } from '../../middleware/auth.js';
import { randomUUID } from 'node:crypto';
import { parseISO, format, isWeekend, eachDayOfInterval } from 'date-fns';
import { db } from '../../config/db.js';
import { lockExamSchedule, validatePaperEdits } from './examScheduling.js';
import {
  validateExamSchedule,
  examTestingIntervals,
  examTimeLabel,
  examTimeRange,
  type ExamScheduleConfig,
} from '@school/shared';
import {
  examinations,
  examSessions,
  academicTerms,
  subjects,
  invigilatorAllocations,
  markingAllocations,
  classes,
  users,
  roles,
  userSubjects,
  teacherLeaveRequests,
  teacherSubjectAllocations,
  markSubmissions,
  examScores,
  classExamTargets,
  subjectExamTargets,
  eq,
  and,
  ne,
  inArray,
  isNull,
  lte,
  gte,
  desc,
  count,
  sql,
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

async function assertNoLiveExamMarks(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], examId: string, message: string) {
  const [[subCount], [scoreCount]] = await Promise.all([
    tx
      .select({ total: count() })
      .from(markSubmissions)
      .where(and(eq(markSubmissions.examId, examId), isNull(markSubmissions.deletedAt))),
    tx
      .select({ total: count() })
      .from(examScores)
      .where(and(eq(examScores.examId, examId), isNull(examScores.deletedAt))),
  ]);
  if ((Number(subCount?.total) || 0) > 0 || (Number(scoreCount?.total) || 0) > 0) {
    throw new Error(message);
  }
}

export class ExamsService {
  static async getExams(actor?: Pick<AuthenticatedUser, 'roleName'>, publishedOnly = false) {
    const list = await db
      .select({
        exam: examinations,
        term: academicTerms,
      })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(and(isNull(examinations.deletedAt), actor?.roleName === 'DOS' && !publishedOnly ? undefined : inArray(examinations.status, ['APPROVED', 'LOCKED'])))
      .orderBy(desc(examinations.createdAt));

    return list;
  }

  static async createExam(data: {
    termId: string;
    title: string;
    startDate?: string;
    endDate?: string;
    excludedClassIds?: string[];
  }) {
    const excludedClassIds = await validateExcludedClassIds(
      db,
      data.termId,
      data.excludedClassIds,
    );
    const [created] = await db
      .insert(examinations)
      .values({
        termId: data.termId,
        title: data.title,
        startDate: data.startDate || null,
        endDate: data.endDate || null,
        excludedClassIds,
        status: 'DRAFT',
      })
      .returning();

    return created;
  }

  static async updateExam(
    id: string,
    data: {
      title?: string;
      termId?: string;
      startDate?: string;
      endDate?: string;
      scheduleConfig?: ExamScheduleConfig;
      excludedClassIds?: string[];
    },
  ) {
    return db.transaction(async (tx) => {
      const existing = await lockExamSchedule(tx, id);
      const fields: Partial<typeof examinations.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (data.title !== undefined) {
        if (!data.title.trim())
          throw new Error('Examination title is required');
        fields.title = data.title.trim();
      }
      const nextTermId = data.termId || existing.termId;
      if (
        existing.status !== 'DRAFT' &&
        (data.termId !== undefined ||
          data.startDate !== undefined ||
          data.endDate !== undefined ||
          data.scheduleConfig !== undefined ||
          data.excludedClassIds !== undefined)
      ) {
        throw new Error(
          'Examination dates, hours, and breaks can only be modified while the timetable is in Draft mode.',
        );
      }
      if (data.termId) {
        fields.termId = data.termId;
        if (data.excludedClassIds === undefined && data.termId !== existing.termId) {
          const [termRow] = await tx
            .select({ termNumber: academicTerms.termNumber })
            .from(academicTerms)
            .where(and(eq(academicTerms.id, data.termId), isNull(academicTerms.deletedAt)))
            .limit(1);
          if (termRow && termRow.termNumber !== 3) {
            fields.excludedClassIds = [];
          }
        }
      }
      if (data.startDate !== undefined)
        fields.startDate = data.startDate || null;
      if (data.endDate !== undefined) fields.endDate = data.endDate || null;
      if (data.scheduleConfig !== undefined)
        fields.scheduleConfig = validateExamSchedule(data.scheduleConfig);
      if (data.excludedClassIds !== undefined) {
        if (existing.status !== 'DRAFT') {
          throw new Error(
            'Excluded classes can only be changed while the examination is a Draft.',
          );
        }
        const validatedExcluded = await validateExcludedClassIds(
          tx as unknown as typeof db,
          nextTermId,
          data.excludedClassIds,
        );
        fields.excludedClassIds = validatedExcluded;
        if (validatedExcluded.length > 0) {
          const removedSessions = await tx
            .select({ id: examSessions.id })
            .from(examSessions)
            .where(
              and(
                eq(examSessions.examId, id),
                inArray(examSessions.classId, validatedExcluded),
                isNull(examSessions.deletedAt),
              ),
            );
          if (removedSessions.length) {
            await tx
              .update(invigilatorAllocations)
              .set({ deletedAt: new Date() })
              .where(
                and(
                  inArray(
                    invigilatorAllocations.examSessionId,
                    removedSessions.map((r) => r.id),
                  ),
                  isNull(invigilatorAllocations.deletedAt),
                ),
              );
            await tx
              .update(examSessions)
              .set({ deletedAt: new Date() })
              .where(
                and(
                  inArray(
                    examSessions.id,
                    removedSessions.map((r) => r.id),
                  ),
                  isNull(examSessions.deletedAt),
                ),
              );
          }
          await tx
            .update(markingAllocations)
            .set({ deletedAt: new Date() })
            .where(
              and(
                eq(markingAllocations.examId, id),
                inArray(markingAllocations.classId, validatedExcluded),
                isNull(markingAllocations.deletedAt),
              ),
            );
        }
      }
      if (
        existing.status === 'APPROVED' &&
        (data.scheduleConfig !== undefined ||
          data.startDate !== undefined ||
          data.endDate !== undefined)
      ) {
        const papers = await tx
          .select()
          .from(examSessions)
          .where(
            and(eq(examSessions.examId, id), isNull(examSessions.deletedAt)),
          );
        await validatePaperEdits(
          tx,
          { ...existing, ...fields } as typeof existing,
          papers,
          papers.map((row) => row.id),
        );
      }
      const [updated] = await tx
        .update(examinations)
        .set(fields)
        .where(eq(examinations.id, id))
        .returning();
      return updated;
    });
  }

  static async deleteExam(id: string) {
    return db.transaction(async (tx) => {
      await lockExamSchedule(tx, id);
      const [existingExam] = await tx
        .select()
        .from(examinations)
        .where(and(eq(examinations.id, id), isNull(examinations.deletedAt)));

      if (!existingExam) {
        throw new Error('Examination not found');
      }

      // Safeguard: Check if any mark submissions or exam scores exist for this exam
      const [submissionsCount] = await tx
        .select({ total: count() })
        .from(markSubmissions)
        .where(
          and(
            eq(markSubmissions.examId, id),
            isNull(markSubmissions.deletedAt),
          ),
        );

      const [scoresCount] = await tx
        .select({ total: count() })
        .from(examScores)
        .where(and(eq(examScores.examId, id), isNull(examScores.deletedAt)));

      if (
        (Number(submissionsCount?.total) || 0) > 0 ||
        (Number(scoresCount?.total) || 0) > 0
      ) {
        throw new Error(
          'Cannot delete this examination series because student scores or mark submissions are already recorded. Please archive or lock it instead.',
        );
      }

      // Soft delete child invigilator allocations, marking allocations, and sessions
      const sessionRows = await tx
        .select({ id: examSessions.id })
        .from(examSessions)
        .where(and(eq(examSessions.examId, id), isNull(examSessions.deletedAt)));
      if (sessionRows.length) {
        await tx
          .update(invigilatorAllocations)
          .set({ deletedAt: new Date() })
          .where(
            and(
              inArray(invigilatorAllocations.examSessionId, sessionRows.map((s) => s.id)),
              isNull(invigilatorAllocations.deletedAt),
            ),
          );
      }
      await tx
        .update(markingAllocations)
        .set({ deletedAt: new Date() })
        .where(and(eq(markingAllocations.examId, id), isNull(markingAllocations.deletedAt)));
      await tx
        .update(examSessions)
        .set({ deletedAt: new Date() })
        .where(eq(examSessions.examId, id));

      // Soft delete the exam
      const [deleted] = await tx
        .update(examinations)
        .set({ deletedAt: new Date() })
        .where(eq(examinations.id, id))
        .returning();

      return deleted;
    });
  }

  static async updateExamStatus(id: string, status: unknown) {
    if (status === 'LOCKED') {
      throw new Error(
        'Only the Deputy Head can deploy and finalize examination results from Exam Mark Review.',
      );
    }
    if (status !== 'DRAFT' && status !== 'APPROVED')
      throw new Error(
        'Use Draft or Published for an examination timetable.',
      );
    return db.transaction(async (tx) => {
      const exam = await lockExamSchedule(tx, id);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`exam-lifecycle:${id}`}, 0))`);
      if (status === 'DRAFT' && exam.status !== 'DRAFT') {
        throw new Error(
          'A published examination timetable cannot be returned to draft. Only invigilator reassignments are allowed after publication.',
        );
      }
      if (status === 'APPROVED') {
        validateExamSchedule(exam.scheduleConfig);
        const papers = await tx
          .select()
          .from(examSessions)
          .where(
            and(eq(examSessions.examId, id), isNull(examSessions.deletedAt)),
          );
        if (!papers.length)
          throw new Error('Schedule examination papers before publishing.');
        await validatePaperEdits(
          tx,
          exam,
          papers,
          papers.map((row) => row.id),
        );
      }
      const [updated] = await tx
        .update(examinations)
        .set({ status, updatedAt: new Date() })
        .where(eq(examinations.id, id))
        .returning();

      if (status === 'APPROVED') {
        const allClasses = await tx
          .select({
            id: classes.id,
            levelCategory: classes.levelCategory,
            numericOrder: classes.numericOrder,
          })
          .from(classes)
          .where(isNull(classes.deletedAt));

        const includedClassIds = allClasses
          .filter((cls) => isClassIncludedInExam(cls, updated.excludedClassIds))
          .map((cls) => cls.id);

        if (includedClassIds.length > 0) {
          const [pendingClassTargets, existingClassTargets, pendingSubjectTargets, existingSubjectTargets] =
            await Promise.all([
              tx
                .select({
                  id: classExamTargets.id,
                  classId: classExamTargets.classId,
                })
                .from(classExamTargets)
                .where(
                  and(
                    isNull(classExamTargets.examId),
                    isNull(classExamTargets.deletedAt),
                    inArray(classExamTargets.classId, includedClassIds),
                  ),
                ),
              tx
                .select({ classId: classExamTargets.classId })
                .from(classExamTargets)
                .where(
                  and(
                    eq(classExamTargets.examId, updated.id),
                    isNull(classExamTargets.deletedAt),
                    inArray(classExamTargets.classId, includedClassIds),
                  ),
                ),
              tx
                .select({
                  id: subjectExamTargets.id,
                  classId: subjectExamTargets.classId,
                  subjectId: subjectExamTargets.subjectId,
                })
                .from(subjectExamTargets)
                .where(
                  and(
                    isNull(subjectExamTargets.examId),
                    isNull(subjectExamTargets.deletedAt),
                    inArray(subjectExamTargets.classId, includedClassIds),
                  ),
                ),
              tx
                .select({
                  classId: subjectExamTargets.classId,
                  subjectId: subjectExamTargets.subjectId,
                })
                .from(subjectExamTargets)
                .where(
                  and(
                    eq(subjectExamTargets.examId, updated.id),
                    isNull(subjectExamTargets.deletedAt),
                    inArray(subjectExamTargets.classId, includedClassIds),
                  ),
                ),
            ]);

          const existingClassSet = new Set(existingClassTargets.map((t) => t.classId));
          const now = new Date();
          for (const row of pendingClassTargets) {
            if (existingClassSet.has(row.classId)) continue;
            await tx
              .update(classExamTargets)
              .set({ examId: updated.id, updatedAt: now })
              .where(eq(classExamTargets.id, row.id));
            existingClassSet.add(row.classId);
          }

          const existingSubjectSet = new Set(
            existingSubjectTargets.map((t) => `${t.classId}:${t.subjectId}`),
          );
          for (const row of pendingSubjectTargets) {
            const key = `${row.classId}:${row.subjectId}`;
            if (existingSubjectSet.has(key)) continue;
            await tx
              .update(subjectExamTargets)
              .set({ examId: updated.id, updatedAt: now })
              .where(eq(subjectExamTargets.id, row.id));
            existingSubjectSet.add(key);
          }
        }
      }

      return updated;
    });
  }

  static async terminationReadiness(examId: string, reader: Pick<typeof db, 'select'> = db) {
    const [exam] = await reader.select().from(examinations).where(and(eq(examinations.id, examId), isNull(examinations.deletedAt)));
    if (!exam) throw new Error('Examination series not found');
    const allClasses = await reader.select({ id: classes.id, name: classes.name, numericOrder: classes.numericOrder })
      .from(classes).where(isNull(classes.deletedAt));
    const includedClassIds = new Set(
      allClasses.filter((cls) => isClassIncludedInExam(cls, exam.excludedClassIds)).map((cls) => cls.id),
    );
    const papers = (await reader.select({ classId: examSessions.classId, subjectId: examSessions.subjectId })
      .from(examSessions).where(and(eq(examSessions.examId, examId), isNull(examSessions.deletedAt))))
      .filter((paper) => !paper.classId || includedClassIds.has(paper.classId));
    const submissions = await reader.select().from(markSubmissions)
      .where(and(eq(markSubmissions.examId, examId), isNull(markSubmissions.deletedAt)));
    const byPair = new Map(submissions.map(row => [`${row.classId}:${row.subjectId}`, row]));
    const pending = new Set<string>();
    for (const paper of papers) {
      if (!paper.classId) continue;
      const submission = byPair.get(`${paper.classId}:${paper.subjectId}`);
      if (!submission?.forwardedToDeputyAt || !['LOCKED', 'APPROVED'].includes(submission.status)) pending.add(paper.classId);
    }
    const canConclude = exam.status === 'APPROVED' && papers.some(paper => paper.classId) && pending.size === 0;
    const reason = exam.status === 'LOCKED' ? 'Results for this examination have already been deployed.'
      : exam.status !== 'APPROVED' ? 'Publish the examination before deploying results.'
      : !papers.length ? 'No examination papers are scheduled.'
      : pending.size ? `Waiting for ${pending.size} class marksheet(s) to be forwarded to the Deputy Head.`
      : 'All class marksheets have been forwarded and are ready for deployment.';
    return { canDeploy: canConclude, canConclude, reason, pendingClassIds: [...pending] };
  }

  static async deployExamResults(examId?: string) {
    if (!examId) throw new Error('Select the examination to deploy.');
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('exam-timetable-edit',0))`);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`exam-lifecycle:${examId}`}, 0))`);
      const readiness = await this.terminationReadiness(examId, tx);
      if (!readiness.canDeploy) throw new Error(readiness.reason);
      await captureExamRoster(tx, examId);
      await tx.update(examinations).set({ status: 'LOCKED', updatedAt: new Date() }).where(eq(examinations.id, examId));
    });
    return { success: true, message: 'Examination results deployed. Results are now visible across all roles.' };
  }

  static async terminateExamPeriod(examId?: string) {
    return this.deployExamResults(examId);
  }

  static async getExamSessions(examId: string, classId?: string) {
    const whereConditions = [
      eq(examSessions.examId, examId),
      isNull(examSessions.deletedAt),
    ];
    if (classId) {
      whereConditions.push(eq(examSessions.classId, classId));
    }

    const sessions = await db
      .select({
        session: examSessions,
        subject: subjects,
        class: classes,
      })
      .from(examSessions)
      .innerJoin(subjects, eq(examSessions.subjectId, subjects.id))
      .leftJoin(classes, eq(examSessions.classId, classes.id))
      .where(and(...whereConditions))
      .orderBy(examSessions.sessionDate, examSessions.sessionTime);

    if (sessions.length === 0) {
      return [];
    }

    const sessionIds = sessions.map((s) => s.session.id);

    // Get assigned invigilators per session (filtered to the current class/exam sessions)
    const invigAllocs = await db
      .select({
        sessionId: invigilatorAllocations.examSessionId,
        teacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(invigilatorAllocations)
      .innerJoin(users, eq(invigilatorAllocations.teacherId, users.id))
      .where(
        and(
          inArray(invigilatorAllocations.examSessionId, sessionIds),
          isNull(invigilatorAllocations.deletedAt),
        ),
      );

    const invigMap = new Map<string, any>();
    invigAllocs.forEach((a) => {
      invigMap.set(a.sessionId, a.teacher);
    });

    return sessions.map((s) => ({
      ...s,
      invigilator: invigMap.get(s.session.id) || null,
      invigilatorsCount: invigMap.has(s.session.id) ? 1 : 0,
    }));
  }

  static async getInvigilationAssignments(teacherId: string, examId?: string) {
    const currentExam = db
      .select({ id: examinations.id, title: examinations.title })
      .from(examinations)
      .where(
        and(
          examId ? eq(examinations.id, examId) : eq(examinations.status, 'APPROVED'),
          inArray(examinations.status, ['APPROVED', 'LOCKED']),
          isNull(examinations.deletedAt),
        ),
      )
      .orderBy(desc(examinations.createdAt), desc(examinations.id))
      .limit(1)
      .as('current_exam');
    const duties = db
      .select({
        id: examSessions.id,
        examId: examSessions.examId,
        subjectName: sql<string>`${subjects.name}`.as('subject_name'),
        className: sql<string>`${classes.name}`.as('class_name'),
        sessionDate: examSessions.sessionDate,
        sessionTime: examSessions.sessionTime,
        durationMinutes: examSessions.durationMinutes,
      })
      .from(invigilatorAllocations)
      .innerJoin(examSessions, eq(examSessions.id, invigilatorAllocations.examSessionId))
      .innerJoin(subjects, eq(subjects.id, examSessions.subjectId))
      .innerJoin(classes, eq(classes.id, invigilatorAllocations.classId))
      .where(and(
        eq(invigilatorAllocations.teacherId, teacherId),
        isNull(invigilatorAllocations.deletedAt),
        isNull(examSessions.deletedAt),
      ))
      .as('duties');
    const rows = await db
      .select({
        exam: { id: currentExam.id, title: currentExam.title },
        assignment: {
          id: duties.id,
          subjectName: duties.subjectName,
          className: duties.className,
          sessionDate: duties.sessionDate,
          sessionTime: duties.sessionTime,
          durationMinutes: duties.durationMinutes,
        },
      })
      .from(currentExam)
      .leftJoin(duties, eq(duties.examId, currentExam.id))
      .orderBy(duties.sessionDate, duties.sessionTime, duties.id);
    return {
      exam: rows[0]?.exam ?? null,
      assignments: rows.flatMap(({ assignment }) => assignment ? [assignment] : []),
    };
  }

  static async generateExamTimetable(data: {
    examId: string;
    startDate: string;
    endDate: string;
    dailyStartTime: string;
    dailyEndTime: string;
    breaks: Array<{ name: string; startTime: string; endTime: string }>;
    gradeSubjectDurations?: Record<string, Record<string, number>>;
    classInvigilators?: Record<string, string>;
    excludedClassIds?: string[];
  }) {
    const [exam] = await db
      .select()
      .from(examinations)
      .where(
        and(eq(examinations.id, data.examId), isNull(examinations.deletedAt)),
      );

    if (!exam) {
      throw new Error('Examination series not found');
    }

    if (exam.status === 'LOCKED')
      throw new Error(
        'This examination has concluded and cannot be regenerated.',
      );
    const scheduleConfig = validateExamSchedule({
      dailyStartTime: data.dailyStartTime,
      dailyEndTime: data.dailyEndTime,
      breaks: data.breaks,
    });

    // Parse and validate start/end dates using date-fns
    const start = parseISO(data.startDate);
    const end = parseISO(data.endDate);
    if (!start || !end || isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new Error('Valid start date and end date are required.');
    }
    if (start > end) {
      throw new Error('Start date must be before or equal to end date.');
    }

    if (end.getTime() - start.getTime() > 366 * 86400_000)
      throw new Error('Examination date range must not exceed one year');
    // Extract all weekdays across the exam date interval using date-fns
    const allDays = eachDayOfInterval({ start, end });
    const examDates = allDays
      .filter((d) => !isWeekend(d))
      .map((d) => format(d, 'yyyy-MM-dd'));

    if (examDates.length === 0) {
      throw new Error('The exam period must include at least one weekday.');
    }

    const testingIntervals = examTestingIntervals(scheduleConfig);
    if (!testingIntervals.length)
      throw new Error('Examination hours must include time outside breaks.');

    const invigilatorIds = [...new Set(Object.values(data.classInvigilators || {}).filter((v): v is string => typeof v === 'string' && v.trim().length > 0))];

    let totalSessionsGenerated = 0;
    let classesCount = 0;

    await db.transaction(async (tx) => {
      const freshExam = await lockExamSchedule(tx, data.examId);
      if (freshExam.status !== 'DRAFT') {
        throw new Error(
          'Cannot regenerate an examination timetable after it has been published. Only invigilator reassignments are allowed.',
        );
      }
      await assertNoLiveExamMarks(
        tx,
        data.examId,
        'Cannot regenerate this examination timetable because student marks or submissions already exist. Use individual paper rescheduling or invigilator reassignment instead.',
      );

      // Allow unchanged excludedClassIds on APPROVED Term 3 exams; only reject actual changes
      let excludedClassIds = freshExam.excludedClassIds ?? [];
      if (data.excludedClassIds !== undefined) {
        const incomingSet = new Set(data.excludedClassIds.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()));
        const existingSet = new Set(excludedClassIds);
        const unchanged = incomingSet.size === existingSet.size && [...incomingSet].every((id) => existingSet.has(id));
        if (freshExam.status !== 'DRAFT') {
          if (!unchanged) {
            throw new Error('Excluded classes can only be changed while the examination is a Draft.');
          }
        } else {
          excludedClassIds = await validateExcludedClassIds(tx as unknown as typeof db, freshExam.termId, [...incomingSet]);
        }
      }

      // Validate assigned invigilators (active, non-deleted, teaching-capable, not on approved leave)
      if (invigilatorIds.length > 0) {
        const [termRow] = await tx
          .select({ year: academicTerms.year })
          .from(academicTerms)
          .where(eq(academicTerms.id, freshExam.termId))
          .limit(1);
        const examYear = termRow?.year || new Date().getFullYear();

        const [foundUsers, qualRows, allocRows, leaveRows] = await Promise.all([
          tx
            .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, roleName: roles.name })
            .from(users)
            .leftJoin(roles, eq(users.roleId, roles.id))
            .where(and(inArray(users.id, invigilatorIds), eq(users.isActive, true), isNull(users.deletedAt))),
          tx.select({ userId: userSubjects.userId }).from(userSubjects).where(inArray(userSubjects.userId, invigilatorIds)),
          tx
            .select({ teacherId: teacherSubjectAllocations.teacherId })
            .from(teacherSubjectAllocations)
            .where(
              and(
                inArray(teacherSubjectAllocations.teacherId, invigilatorIds),
                eq(teacherSubjectAllocations.academicYear, examYear),
                isNull(teacherSubjectAllocations.deletedAt),
              ),
            ),
          tx
            .select({ teacherId: teacherLeaveRequests.teacherId, startDate: teacherLeaveRequests.startDate, endDate: teacherLeaveRequests.endDate, notes: teacherLeaveRequests.notes })
            .from(teacherLeaveRequests)
            .where(
              and(
                inArray(teacherLeaveRequests.teacherId, invigilatorIds),
                eq(teacherLeaveRequests.status, 'APPROVED'),
                lte(teacherLeaveRequests.startDate, data.endDate),
                gte(teacherLeaveRequests.endDate, data.startDate),
                isNull(teacherLeaveRequests.deletedAt),
              ),
            ),
        ]);

        const userMap = new Map(foundUsers.map((u) => [u.id, u]));
        const teachingIds = new Set([...qualRows.map((r) => r.userId), ...allocRows.map((r) => r.teacherId)]);
        const onLeaveMap = new Map<string, string>();
        for (const l of leaveRows) {
          if (isLeaveUnreturned(l.notes)) onLeaveMap.set(l.teacherId, `${l.startDate} to ${l.endDate}`);
        }

        for (const invId of invigilatorIds) {
          const u = userMap.get(invId);
          if (!u) {
            throw new Error('One or more selected invigilators are inactive, pending invitation, or do not exist.');
          }
          if (['BURSAR', 'SECRETARY'].includes(u.roleName || '') && !teachingIds.has(u.id)) {
            throw new Error(`${u.firstName} ${u.lastName} (${u.roleName}) has no teaching subjects and cannot be assigned as an invigilator.`);
          }
          if (onLeaveMap.has(u.id)) {
            throw new Error(`${u.firstName} ${u.lastName} is on approved leave (${onLeaveMap.get(u.id)}) during this exam period.`);
          }
        }
      }

      const schoolClasses = await tx
        .select()
        .from(classes)
        .where(isNull(classes.deletedAt))
        .orderBy(classes.numericOrder);
      const allSubjects = await tx
        .select()
        .from(subjects)
        .where(isNull(subjects.deletedAt))
        .orderBy(subjects.name);
      const targetClasses = schoolClasses.filter((c) => isClassIncludedInExam(c, excludedClassIds));
      if (targetClasses.length === 0) {
        throw new Error('At least one participating class is required to generate an examination timetable.');
      }
      classesCount = targetClasses.length;

      const plannedSessions: Array<typeof examSessions.$inferInsert> = [];
      const plannedInvigilators: Array<typeof invigilatorAllocations.$inferInsert> = [];
      const bookings = new Map<string, Array<{ start: number; end: number }>>();
      const classDayCounts = new Map<string, number>();
      const dateOrder = new Map(examDates.map((d, idx) => [d, idx]));
      const book = (key: string, range: { start: number; end: number }) => {
        if (!bookings.has(key)) bookings.set(key, []);
        bookings.get(key)!.push(range);
      };
      for (const cls of targetClasses) {
        const classSubjects = allSubjects.filter((subject) => subject.levelCategory === cls.levelCategory);
        for (const subj of classSubjects) {
          const duration =
            data.gradeSubjectDurations?.[cls.name]?.[subj.id] ??
            data.gradeSubjectDurations?.[cls.levelCategory]?.[subj.id] ??
            (cls.levelCategory === 'PPE' ? 45 : cls.levelCategory === 'LOWER_PRIMARY' ? 60 : cls.levelCategory === 'UPPER_PRIMARY' ? 80 : 90);
          if (!Number.isInteger(duration) || duration <= 0 || duration > 1440) {
            throw new Error('Invalid examination duration');
          }
          const invigilatorId = data.classInvigilators?.[cls.id];
          // Spread papers evenly across all exam weekdays (least-loaded day first, then chronological order)
          const orderedDates = [...examDates].sort((a, b) => {
            const countDiff = (classDayCounts.get(`${cls.id}:${a}`) || 0) - (classDayCounts.get(`${cls.id}:${b}`) || 0);
            if (countDiff !== 0) return countDiff;
            return (dateOrder.get(a) || 0) - (dateOrder.get(b) || 0);
          });
          // Prefer a 15-minute turnaround buffer between same-class papers, gracefully relaxing to 0 if tight
          let placement: { date: string; start: number; end: number } | null = null;
          for (const gap of [15, 10, 5, 0]) {
            for (const date of orderedDates) {
              const classBusy = (bookings.get(`class:${cls.id}:${date}`) || []).map((b) => ({ ...b, pad: gap }));
              const teacherBusy = invigilatorId
                ? (bookings.get(`teacher:${invigilatorId}:${date}`) || []).map((b) => ({ ...b, pad: 0 }))
                : [];
              const busy = [...classBusy, ...teacherBusy].sort((a, b) => a.start - b.start);
              for (const window of testingIntervals) {
                let start = window.start;
                for (const occupied of busy) {
                  if (start + duration + occupied.pad <= occupied.start) continue;
                  if (start < occupied.end + occupied.pad && start + duration > occupied.start - occupied.pad) {
                    start = Math.max(start, occupied.end + occupied.pad);
                  }
                }
                if (start + duration <= window.end) {
                  placement = { date, start, end: start + duration };
                  break;
                }
              }
              if (placement) break;
            }
            if (placement) break;
          }
          if (!placement) {
            throw new Error(
              `Not enough examination time for ${subj.name} in ${cls.name}. Extend the period or adjust hours, breaks or invigilators.`,
            );
          }
          const id = randomUUID();
          plannedSessions.push({
            id,
            examId: data.examId,
            classId: cls.id,
            subjectId: subj.id,
            sessionDate: placement.date,
            sessionTime: `${examTimeLabel(placement.start)} - ${examTimeLabel(placement.end)}`,
            durationMinutes: duration,
          });
          book(`class:${cls.id}:${placement.date}`, placement);
          classDayCounts.set(`${cls.id}:${placement.date}`, (classDayCounts.get(`${cls.id}:${placement.date}`) || 0) + 1);
          if (invigilatorId) {
            book(`teacher:${invigilatorId}:${placement.date}`, placement);
            plannedInvigilators.push({
              examSessionId: id,
              classId: cls.id,
              teacherId: invigilatorId,
            });
          }
          totalSessionsGenerated++;
        }
      }

      const previous = await tx
        .select({ id: examSessions.id })
        .from(examSessions)
        .where(and(eq(examSessions.examId, data.examId), isNull(examSessions.deletedAt)));
      await validatePaperEdits(
        tx,
        { ...freshExam, startDate: data.startDate, endDate: data.endDate, scheduleConfig },
        plannedSessions as Array<typeof examSessions.$inferSelect>,
        previous.map((row) => row.id),
        plannedInvigilators as Array<typeof invigilatorAllocations.$inferSelect>,
      );
      if (previous.length) {
        await tx
          .update(invigilatorAllocations)
          .set({ deletedAt: new Date() })
          .where(and(inArray(invigilatorAllocations.examSessionId, previous.map((session) => session.id)), isNull(invigilatorAllocations.deletedAt)));
        await tx
          .update(examSessions)
          .set({ deletedAt: new Date() })
          .where(and(eq(examSessions.examId, data.examId), isNull(examSessions.deletedAt)));
      }
      if (excludedClassIds.length > 0) {
        await tx
          .update(markingAllocations)
          .set({ deletedAt: new Date() })
          .where(and(eq(markingAllocations.examId, data.examId), inArray(markingAllocations.classId, excludedClassIds), isNull(markingAllocations.deletedAt)));
      }
      for (let offset = 0; offset < plannedSessions.length; offset += 500) {
        await tx.insert(examSessions).values(plannedSessions.slice(offset, offset + 500));
      }
      for (let offset = 0; offset < plannedInvigilators.length; offset += 500) {
        await tx.insert(invigilatorAllocations).values(plannedInvigilators.slice(offset, offset + 500));
      }
      await tx
        .update(examinations)
        .set({ startDate: data.startDate, endDate: data.endDate, scheduleConfig, excludedClassIds, updatedAt: new Date() })
        .where(eq(examinations.id, data.examId));
    });

    return {
      success: true,
      sessionsCount: totalSessionsGenerated,
      classesCount,
      examDates,
    };
  }

  static async swapExamSessions(sessionAId: string, sessionBId: string) {
    if (sessionAId === sessionBId)
      throw new Error('Choose two different papers.');
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended('exam-timetable-edit',0))`,
      );
      const rows = await tx
        .select()
        .from(examSessions)
        .where(
          and(
            inArray(examSessions.id, [sessionAId, sessionBId]),
            isNull(examSessions.deletedAt),
          ),
        );
      const a = rows.find((row) => row.id === sessionAId),
        b = rows.find((row) => row.id === sessionBId);
      if (!a || !b)
        throw new Error('One or both examination papers were not found.');
      if (a.examId !== b.examId || a.classId !== b.classId)
        throw new Error(
          'Only papers in the same examination and class can be swapped.',
        );
      const exam = await lockExamSchedule(tx, a.examId);
      if (exam.status !== 'DRAFT') {
        throw new Error(
          'Papers cannot be swapped after the examination timetable has been published. Only invigilator reassignments are allowed.',
        );
      }
      const durationA =
        a.durationMinutes ??
        examTimeRange(a.sessionTime).end - examTimeRange(a.sessionTime).start;
      const durationB =
        b.durationMinutes ??
        examTimeRange(b.sessionTime).end - examTimeRange(b.sessionTime).start;
      if (durationA !== durationB)
        throw new Error('Papers must have the same duration to swap.');
      const nextA = {
        ...a,
        sessionDate: b.sessionDate,
        sessionTime: b.sessionTime,
      };
      const nextB = {
        ...b,
        sessionDate: a.sessionDate,
        sessionTime: a.sessionTime,
      };
      await validatePaperEdits(tx, exam, [nextA, nextB], [a.id, b.id]);
      await tx
        .update(examSessions)
        .set({
          sessionDate: nextA.sessionDate,
          sessionTime: nextA.sessionTime,
          updatedAt: new Date(),
        })
        .where(eq(examSessions.id, a.id));
      await tx
        .update(examSessions)
        .set({
          sessionDate: nextB.sessionDate,
          sessionTime: nextB.sessionTime,
          updatedAt: new Date(),
        })
        .where(eq(examSessions.id, b.id));
      return { success: true, message: 'Examination papers swapped.' };
    });
  }

  static async createExamSession(data: {
    examId: string;
    classId: string;
    subjectId: string;
    sessionDate: string;
    sessionTime: string;
    durationMinutes?: number;
  }) {
    return db.transaction(async (tx) => {
      const exam = await lockExamSchedule(tx, data.examId);
      if (exam.status !== 'DRAFT') {
        throw new Error(
          'New papers cannot be added after the examination timetable has been published.',
        );
      }
      if (!data.classId)
        throw new Error('A class is required for an examination paper.');
      const [targetClass] = await tx
        .select()
        .from(classes)
        .where(and(eq(classes.id, data.classId), isNull(classes.deletedAt)));
      if (!targetClass) throw new Error('Selected class was not found.');
      if (!isClassIncludedInExam(targetClass, exam.excludedClassIds)) {
        throw new Error(`${targetClass.name} is excluded from this examination.`);
      }
      const [targetSubject] = await tx
        .select({ id: subjects.id, name: subjects.name, levelCategory: subjects.levelCategory })
        .from(subjects)
        .where(and(eq(subjects.id, data.subjectId), isNull(subjects.deletedAt)));
      if (!targetSubject) throw new Error('Selected subject was not found.');
      if (targetSubject.levelCategory !== targetClass.levelCategory) {
        throw new Error(`${targetSubject.name} does not belong to ${targetClass.name}'s level (${targetClass.levelCategory}).`);
      }
      const [dup] = await tx
        .select({ id: examSessions.id })
        .from(examSessions)
        .where(
          and(
            eq(examSessions.examId, data.examId),
            eq(examSessions.classId, data.classId),
            eq(examSessions.subjectId, data.subjectId),
            isNull(examSessions.deletedAt),
          ),
        )
        .limit(1);
      if (dup) {
        throw new Error(`${targetSubject.name} is already scheduled for ${targetClass.name} in this examination.`);
      }
      const range = examTimeRange(data.sessionTime);
      const paper = {
        id: randomUUID(),
        examId: data.examId,
        classId: data.classId,
        subjectId: data.subjectId,
        sessionDate: data.sessionDate,
        sessionTime: data.sessionTime,
        durationMinutes: data.durationMinutes ?? range.end - range.start,
      };
      await validatePaperEdits(tx, exam, [paper], []);
      const [created] = await tx.insert(examSessions).values(paper).returning();
      return created;
    });
  }

  static async updateExamSession(
    id: string,
    data: { subjectId?: string; sessionDate?: string; sessionTime?: string; durationMinutes?: number },
  ) {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended('exam-timetable-edit',0))`,
      );
      const [paper] = await tx
        .select()
        .from(examSessions)
        .where(and(eq(examSessions.id, id), isNull(examSessions.deletedAt)));
      if (!paper) throw new Error('Exam paper session not found');
      const exam = await lockExamSchedule(tx, paper.examId);
      if (exam.status !== 'DRAFT') {
        throw new Error(
          'Paper dates and times cannot be changed after the examination timetable has been published. Only invigilator reassignments are allowed.',
        );
      }
      if (data.subjectId && data.subjectId !== paper.subjectId)
        throw new Error(
          'Change the schedule of this paper without changing its learning area.',
        );
      const nextTime = data.sessionTime ?? paper.sessionTime;
      const range = examTimeRange(nextTime);
      const nextDuration = data.durationMinutes ?? (data.sessionTime ? range.end - range.start : paper.durationMinutes);
      const updated = {
        ...paper,
        sessionDate: data.sessionDate ?? paper.sessionDate,
        sessionTime: nextTime,
        durationMinutes: nextDuration,
      };
      await validatePaperEdits(tx, exam, [updated], [id]);
      const [result] = await tx
        .update(examSessions)
        .set({
          sessionDate: updated.sessionDate,
          sessionTime: updated.sessionTime,
          durationMinutes: updated.durationMinutes,
          updatedAt: new Date(),
        })
        .where(eq(examSessions.id, id))
        .returning();
      return result;
    });
  }

  static async deleteExamSession(id: string) {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended('exam-timetable-edit',0))`,
      );
      const [paper] = await tx
        .select()
        .from(examSessions)
        .where(and(eq(examSessions.id, id), isNull(examSessions.deletedAt)));
      if (!paper) throw new Error('Exam paper session not found');
      const exam = await lockExamSchedule(tx, paper.examId);
      if (exam.status !== 'DRAFT') {
        throw new Error(
          'Papers cannot be removed after the examination timetable has been published.',
        );
      }
      if (paper.classId) {
        const [sub] = await tx
          .select({ id: markSubmissions.id })
          .from(markSubmissions)
          .where(
            and(
              eq(markSubmissions.examId, paper.examId),
              eq(markSubmissions.classId, paper.classId),
              eq(markSubmissions.subjectId, paper.subjectId),
              isNull(markSubmissions.deletedAt),
            ),
          )
          .limit(1);
        if (sub) {
          throw new Error('Cannot remove this paper because a marksheet submission already exists for it.');
        }
      }
      await tx
        .update(invigilatorAllocations)
        .set({ deletedAt: new Date() })
        .where(and(eq(invigilatorAllocations.examSessionId, id), isNull(invigilatorAllocations.deletedAt)));
      const [deleted] = await tx
        .update(examSessions)
        .set({ deletedAt: new Date() })
        .where(eq(examSessions.id, id))
        .returning();
      return deleted;
    });
  }

  static async getExamProgress(examId: string) {
    const [examWithTerm] = await db
      .select({
        exam: examinations,
        term: academicTerms,
      })
      .from(examinations)
      .innerJoin(academicTerms, eq(examinations.termId, academicTerms.id))
      .where(and(eq(examinations.id, examId), isNull(examinations.deletedAt)));

    if (!examWithTerm) {
      throw new Error('Examination not found');
    }

    const academicYear = examWithTerm.term.year;

    // 1. Get participating active classes (excludes Playgroup and any Term 3 excluded national-exam classes)
    const rawClasses = await db
      .select()
      .from(classes)
      .where(isNull(classes.deletedAt))
      .orderBy(classes.numericOrder, classes.name);
    const allClasses = rawClasses.filter((cls) =>
      isClassIncludedInExam(cls, examWithTerm.exam.excludedClassIds),
    );

    const roster = await getExamRoster(examId);
    const classByCandidate = new Map(roster.map((learner) => [learner.id, learner.classId]));
    const studentCountMap = new Map<string, number>();
    for (const { classId } of roster) {
      studentCountMap.set(classId, (studentCountMap.get(classId) ?? 0) + 1);
    }

    // 3. Get all teacherSubjectAllocations for this academic year
    const rawAllocations = await db
      .select({
        classId: teacherSubjectAllocations.classId,
        subjectId: teacherSubjectAllocations.subjectId,
        teacherId: teacherSubjectAllocations.teacherId,
        firstName: users.firstName,
        lastName: users.lastName,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        levelCategory: subjects.levelCategory,
      })
      .from(teacherSubjectAllocations)
      .innerJoin(subjects, eq(teacherSubjectAllocations.subjectId, subjects.id))
      .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
      .where(
        and(
          eq(teacherSubjectAllocations.academicYear, academicYear),
          isNull(teacherSubjectAllocations.deletedAt)
        )
      );

    const allocations = rawAllocations.map((a) => ({
      classId: a.classId,
      subjectId: a.subjectId,
      teacherId: a.teacherId,
      teacherName: `${a.firstName} ${a.lastName}`.trim(),
      subjectName: a.subjectName,
      subjectCode: a.subjectCode,
      levelCategory: a.levelCategory,
    }));

    // Also fetch all subjects to handle classes without explicit allocations (e.g. Lower Primary)
    const allSubjects = await db
      .select()
      .from(subjects)
      .where(isNull(subjects.deletedAt));

    // 4. Get all mark submissions for this exam
    const rawSubmissions = await db
      .select({
        id: markSubmissions.id,
        classId: markSubmissions.classId,
        subjectId: markSubmissions.subjectId,
        teacherId: markSubmissions.teacherId,
        status: markSubmissions.status,
        submittedAt: markSubmissions.submittedAt,
        correctionReason: markSubmissions.correctionReason,
        updatedAt: markSubmissions.updatedAt,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(markSubmissions)
      .innerJoin(users, eq(markSubmissions.teacherId, users.id))
      .where(and(eq(markSubmissions.examId, examId), isNull(markSubmissions.deletedAt)));

    const submissions = rawSubmissions.map((s) => ({
      ...s,
      teacherName: `${s.firstName} ${s.lastName}`.trim(),
    }));

    const submissionMap = new Map<string, (typeof submissions)[0]>();
    submissions.forEach((sub) => {
      submissionMap.set(`${sub.classId}_${sub.subjectId}`, sub);
    });

    const scores = await db.select({ studentId: examScores.studentId, subjectId: examScores.subjectId })
      .from(examScores).where(and(eq(examScores.examId, examId), isNull(examScores.deletedAt)));
    const scoreCountMap = new Map<string, number>();
    for (const { studentId, subjectId } of scores) {
      const classId = classByCandidate.get(studentId);
      if (!classId) continue;
      const key = `${classId}_${subjectId}`;
      scoreCountMap.set(key, (scoreCountMap.get(key) ?? 0) + 1);
    }

    // Build mapping of class allocations
    const classAllocMap = new Map<string, typeof allocations>();
    allocations.forEach((alloc) => {
      const list = classAllocMap.get(alloc.classId) || [];
      list.push(alloc);
      classAllocMap.set(alloc.classId, list);
    });

    let totalExpected = 0;
    let submittedCount = 0;
    let approvedCount = 0;
    let underReviewCount = 0;
    let correctionRequestedCount = 0;
    let notStartedCount = 0;

    const classProgress = allClasses.map((cls) => {
      const totalStudents = studentCountMap.get(cls.id) || 0;
      let expectedSubjectsForClass: Array<{
        subjectId: string;
        subjectName: string;
        subjectCode: string;
        teacherId?: string;
        teacherName?: string;
      }> = [];

      const existingAllocs = classAllocMap.get(cls.id) || [];
      if (existingAllocs.length > 0) {
        expectedSubjectsForClass = existingAllocs.map((a) => ({
          subjectId: a.subjectId,
          subjectName: a.subjectName,
          subjectCode: a.subjectCode,
          teacherId: a.teacherId,
          teacherName: a.teacherName,
        }));
      } else {
        // Fallback: match subjects by class.levelCategory
        const matching = allSubjects.filter(
          (s) => s.levelCategory === cls.levelCategory || s.levelCategory === 'PRIMARY'
        );
        expectedSubjectsForClass = matching.map((s) => ({
          subjectId: s.id,
          subjectName: s.name,
          subjectCode: s.code,
          teacherId: undefined,
          teacherName: undefined,
        }));
      }

      let classSubmitted = 0;
      let classApproved = 0;

      const subjectsDetail = expectedSubjectsForClass.map((subj) => {
        totalExpected++;
        const subKey = `${cls.id}_${subj.subjectId}`;
        const submission = submissionMap.get(subKey);
        const scoresCount = scoreCountMap.get(subKey) || 0;

        let status = submission ? submission.status : 'NOT_STARTED';
        if (!submission && scoresCount > 0) {
          status = 'DRAFT';
        }

        if (['SUBMITTED', 'RESUBMITTED'].includes(status)) {
          submittedCount++;
          classSubmitted++;
        } else if (status === 'UNDER_REVIEW') {
          underReviewCount++;
          submittedCount++;
          classSubmitted++;
        } else if (['APPROVED', 'LOCKED'].includes(status)) {
          approvedCount++;
          submittedCount++;
          classSubmitted++;
          classApproved++;
        } else if (status === 'CORRECTION_REQUESTED') {
          correctionRequestedCount++;
        } else {
          notStartedCount++;
        }

        return {
          subjectId: subj.subjectId,
          subjectName: subj.subjectName,
          subjectCode: subj.subjectCode,
          teacherId: submission?.teacherId || subj.teacherId || null,
          teacherName: submission?.teacherName || subj.teacherName || 'Unassigned',
          scoresCount,
          totalStudents,
          status,
          submittedAt: submission?.submittedAt || null,
          updatedAt: submission?.updatedAt || null,
          correctionReason: submission?.correctionReason || null,
        };
      });

      const totalSubjects = expectedSubjectsForClass.length;
      const classCompletionPercentage =
        totalSubjects > 0 ? Math.round((classSubmitted / totalSubjects) * 100) : 0;

      return {
        classId: cls.id,
        className: cls.name,
        levelCategory: cls.levelCategory,
        numericOrder: cls.numericOrder,
        totalStudents,
        totalSubjects,
        submittedSubjects: classSubmitted,
        approvedSubjects: classApproved,
        classCompletionPercentage,
        subjects: subjectsDetail,
      };
    });

    const completionPercentage =
      totalExpected > 0 ? Math.round((submittedCount / totalExpected) * 100) : 0;

    return {
      exam: {
        id: examWithTerm.exam.id,
        title: examWithTerm.exam.title,
        status: examWithTerm.exam.status,
        termNumber: examWithTerm.term.termNumber,
        year: examWithTerm.term.year,
      },
      summary: {
        totalExpected,
        submittedCount,
        approvedCount,
        underReviewCount,
        correctionRequestedCount,
        notStartedCount,
        pendingCount: totalExpected - submittedCount,
        completionPercentage,
      },
      classes: classProgress,
    };
  }
}



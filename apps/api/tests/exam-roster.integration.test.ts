import assert from 'node:assert/strict';
import { test } from 'node:test';
import postgres from 'postgres';
import * as schema from '@school/shared';
import { db } from '../src/config/db.js';
import { AdmissionsService } from '../src/modules/admissions/admissions.service.js';
import { ClassWorkspaceService } from '../src/modules/exams/class-workspace.service.js';
import { ExamsService } from '../src/modules/exams/exams.service.js';
import { getExamRoster } from '../src/modules/exams/examRoster.js';
import { SchoolwideOverviewService } from '../src/modules/exams/schoolwide-overview.service.js';
import { DosService } from '../src/modules/dos/dos.service.js';
import { MarkSubmissionsService } from '../src/modules/mark-submissions/markSubmissions.service.js';
import { TeacherService } from '../src/modules/teacher/teacher.service.js';
import type { AuthenticatedUser } from '../src/middleware/auth.js';
import { AcademicTermsService } from '../src/modules/academic-terms/academicTerms.service.js';
import { previewYearEndPromotion, runYearEndPromotion } from '../src/modules/academic-terms/yearEndPromotion.js';
import { AllocationsService } from '../src/modules/allocations/allocations.service.js';
import { SettingsService } from '../src/modules/settings/settings.service.js';

test('admissions and later class changes preserve past exam participation and marksheets', {
  skip: !process.env.EXAM_ROSTER_TEST_DATABASE_URL,
}, async () => {
  const client = postgres(process.env.EXAM_ROSTER_TEST_DATABASE_URL!);
  const local = schema.drizzle(client, { schema });
  const methods = ['select', 'selectDistinct', 'insert', 'update', 'delete', 'execute', 'transaction'] as const;
  const originals = methods.map((method) => db[method]);
  const originalQuery = db.query;
  for (const method of methods) Reflect.set(db, method, local[method].bind(local));
  (db as any).query = local.query;

  try {
    const [role] = await db.insert(schema.roles).values({ name: 'SECRETARY' }).returning();
    const [secretary] = await db.insert(schema.users).values({
      roleId: role.id, email: 'exam-roster@example.test', passwordHash: 'fixture-only',
      nationalId: 'AUDIT', phoneNumber: '0700000000', firstName: 'Exam', lastName: 'Roster',
    }).returning();
    const head = { id: secretary.id, roleName: 'HEAD_TEACHER' } as AuthenticatedUser;
    const [grade] = await db.insert(schema.classes).values({
      name: 'Grade 7', numericOrder: 10, levelCategory: 'JUNIOR',
    }).returning();
    const [subject] = await db.insert(schema.subjects).values({
      name: 'Mathematics', code: 'MAT', levelCategory: 'JUNIOR',
    }).returning();
    const [guardian] = await db.insert(schema.guardians).values({
      fullName: 'Test Guardian', idNumber: 'ROSTER-GUARDIAN', phoneNumber: '0700000000',
    }).returning();
    const admit = async (firstName: string, admissionDate: string) => {
      const application = await AdmissionsService.admitStudent({
        firstName, lastName: 'Learner', assessmentNumber: firstName, classId: grade.id,
        gender: 'FEMALE', admissionDate,
      }, { existingGuardianId: guardian.id }, secretary.id, 'secretary');
      assert.equal(application.status, 'PENDING');
      return AdmissionsService.approveAdmission(application.id, head.id);
    };
    const enrolled = await admit('Existing', '2020-01-01');
    const afterFirstPaper = await admit('After first paper', '2020-04-02');
    const [pastTerm, nextTerm] = await db.insert(schema.academicTerms).values([
      { year: 2020, termNumber: 1, startDate: '2020-01-01', endDate: '2020-04-30' },
      { year: 2090, termNumber: 3, startDate: '2090-09-01', endDate: '2090-12-18' },
    ]).returning();
    const [past, next] = await db.insert(schema.examinations).values([
      { termId: pastTerm.id, title: 'Term 1 Exam', status: 'APPROVED', startDate: '2020-04-05' },
      { termId: nextTerm.id, title: 'Term 3 Exam', status: 'APPROVED', startDate: '2090-12-01' },
    ]).returning();
    await db.insert(schema.teacherSubjectAllocations).values([
      { teacherId: secretary.id, classId: grade.id, subjectId: subject.id, academicYear: pastTerm.year },
      { teacherId: secretary.id, classId: grade.id, subjectId: subject.id, academicYear: nextTerm.year },
    ]);
    await db.insert(schema.examSessions).values({
      examId: past.id, classId: grade.id, subjectId: subject.id, sessionDate: '2020-04-01',
      sessionTime: '08:00 - 09:00', durationMinutes: 60,
    });
    await db.insert(schema.examScores).values({
      examId: past.id, studentId: enrolled.id, subjectId: subject.id, marksObtained: '74.00',
      enteredById: secretary.id,
    });
    await db.insert(schema.markSubmissions).values({
      examId: past.id, classId: grade.id, subjectId: subject.id, teacherId: secretary.id,
      status: 'LOCKED', forwardedToDeputyAt: new Date(),
    });

    // This learner's admission freezes the earlier roster before the new row is
    // written, even if nobody has opened the exam since the first paper started.
    const late = await admit('New', '2020-09-01');
    assert.deepEqual((await getExamRoster(past.id, grade.id)).map(({ id }) => id), [enrolled.id]);
    assert.deepEqual(new Set((await getExamRoster(next.id, grade.id)).map(({ id }) => id)), new Set([enrolled.id, late.id, afterFirstPaper.id]));

    const workstation = await TeacherService.getTeacherWorkstation(secretary.id);
    const pastTask = workstation.markEntryTasks.find((task) => task.examId === past.id);
    assert.equal(pastTask?.totalStudents, 1);
    assert.equal(pastTask?.scoredStudents, 1);
    const entry = await MarkSubmissionsService.getMarksheetEntry(past.id, grade.id, subject.id, secretary.id, 'HEAD_TEACHER');
    assert.deepEqual(entry.scores.map(({ studentId, marksObtained }) => ({ studentId, marksObtained })), [
      { studentId: enrolled.id, marksObtained: 74 },
    ]);
    const nextEntry = await MarkSubmissionsService.getMarksheetEntry(next.id, grade.id, subject.id, secretary.id, 'HEAD_TEACHER');
    assert.equal(nextEntry.scores.find(({ studentId }) => studentId === late.id)?.marksObtained, null);
    await local.update(schema.markSubmissions).set({ status: 'DRAFT', forwardedToDeputyAt: null })
      .where(schema.and(schema.eq(schema.markSubmissions.examId, past.id), schema.eq(schema.markSubmissions.classId, grade.id), schema.eq(schema.markSubmissions.subjectId, subject.id)));
    await assert.rejects(
      MarkSubmissionsService.saveMarksheetDraft(past.id, grade.id, subject.id, [
        { studentId: late.id, marksObtained: 70 },
      ], secretary.id, 'HEAD_TEACHER'),
      /outside the examination roster/,
    );
    await local.update(schema.markSubmissions).set({ status: 'LOCKED', forwardedToDeputyAt: new Date() })
      .where(schema.and(schema.eq(schema.markSubmissions.examId, past.id), schema.eq(schema.markSubmissions.classId, grade.id), schema.eq(schema.markSubmissions.subjectId, subject.id)));

    // Results pages only expose deployed (LOCKED) exams; undeployed exams stay hidden.
    const undeployedResults = await DosService.getSubjectPerformance(past.id, subject.id, grade.id, head, 'none');
    assert.equal(undeployedResults.selectedExam, null);

    // Deploy the past exam and verify all results pages expose the frozen roster.
    await local.update(schema.examinations).set({ status: 'LOCKED' }).where(schema.eq(schema.examinations.id, past.id));
    const workspace = await ClassWorkspaceService.getClassWorkspace(grade.id, past.id, 'none', head);
    assert.deepEqual(workspace.learners.map(({ studentId }) => studentId), [enrolled.id]);
    const school = await SchoolwideOverviewService.getSchoolwideOverview(past.id, 'none');
    const summary = school.allGradeRows.find(({ classId }) => classId === grade.id);
    assert.equal(summary?.enrolledCount, 1);
    assert.equal(summary?.satCount, 1);
    const subjectResults = await DosService.getSubjectPerformance(past.id, subject.id, grade.id, head, 'none');
    assert.equal(subjectResults.subjectMetrics?.totalEnrolled, 1);
    assert.equal(subjectResults.subjectMetrics?.totalSat, 1);

    const [captured] = await db.select().from(schema.examCandidateRosters)
      .where(schema.eq(schema.examCandidateRosters.examId, past.id));
    assert.deepEqual(captured.candidates, [{ studentId: enrolled.id, classId: grade.id }]);
    const [nextGrade] = await db.insert(schema.classes).values({
      name: 'Grade 8', numericOrder: 11, levelCategory: 'JUNIOR',
    }).returning();
    await local.update(schema.students).set({ classId: nextGrade.id })
      .where(schema.eq(schema.students.id, enrolled.id));
    assert.deepEqual((await getExamRoster(next.id, nextGrade.id)).map(({ id }) => id), [enrolled.id]);
    assert.deepEqual(await getExamRoster(past.id, nextGrade.id), []);
    const historicalWorkspace = await ClassWorkspaceService.getClassWorkspace(grade.id, past.id, 'none', head);
    assert.deepEqual(historicalWorkspace.learners.map(({ studentId }) => studentId), [enrolled.id]);

    await AdmissionsService.transferStudent(enrolled.id, 'Fixture transfer', secretary.id);
    assert.deepEqual((await getExamRoster(past.id, grade.id)).map(({ id }) => id), [enrolled.id]);
    assert.deepEqual(new Set((await getExamRoster(next.id, grade.id)).map(({ id }) => id)), new Set([late.id, afterFirstPaper.id]));
    const progress = await ExamsService.getExamProgress(past.id);
    assert.equal(progress.classes.find(({ classId }) => classId === grade.id)?.totalStudents, 1);

    const [primarySubject] = await db.insert(schema.subjects).values({
      name: 'Primary Mathematics', code: 'PRIMARY-MAT', levelCategory: 'UPPER_PRIMARY',
    }).returning();
    const [earlier, draft] = await db.insert(schema.examinations).values([
      { termId: pastTerm.id, title: 'Earlier assessment', status: 'LOCKED', startDate: '2020-02-05' },
      { termId: nextTerm.id, title: 'Draft assessment', status: 'DRAFT' },
    ]).returning();
    await db.insert(schema.examScores).values([
      { examId: earlier.id, studentId: enrolled.id, subjectId: primarySubject.id, marksObtained: '15.00', maxMarks: 20, cbcRubricLevel: 'EE', enteredById: secretary.id },
      { examId: draft.id, studentId: enrolled.id, subjectId: subject.id, marksObtained: '60.00', enteredById: secretary.id },
      { examId: next.id, studentId: enrolled.id, subjectId: subject.id, marksObtained: '60.00', enteredById: secretary.id, deletedAt: new Date() },
    ]);
    const performance = await TeacherService.getLearnerPerformance(enrolled.id, head);
    assert.deepEqual(performance.examHistory.map(({ examId }) => examId), [past.id, earlier.id]);
    assert.equal(performance.examHistory[1].averageMark, 75);
    assert.equal(performance.examHistory[1].isJunior, false);
    assert.equal(performance.examHistory[1].scores[0].cbcRubricLevel, 'EE');

    const [terminalGrade] = await db.insert(schema.classes).values({
      name: 'Grade 9', numericOrder: 12, levelCategory: 'JUNIOR',
    }).returning();
    const [leaving] = await db.insert(schema.students).values({
      firstName: 'Completing', lastName: 'Learner', gender: 'FEMALE', classId: terminalGrade.id,
      primaryGuardianId: guardian.id, status: 'ACTIVE', admissionDate: '2020-01-10',
    }).returning();
    await db.insert(schema.systemSettings).values({ currentAcademicYear: 2020 });
    const [term2020T3] = await db.insert(schema.academicTerms).values([
      { year: 2020, termNumber: 3, startDate: '2020-09-01', endDate: '2020-12-01', isCurrent: true },
      { year: 2021, termNumber: 1, startDate: '2021-01-05', endDate: '2021-04-01' },
    ]).returning();
    await db.insert(schema.feeStructures).values({
      termId: term2020T3.id,
      levelCategory: 'JUNIOR',
      totalAmount: '7000.00',
    });
    // Viewing/seeding next-year terms must not mark them active while 2020 Term 3 is current.
    const nextYearTerms = await AcademicTermsService.ensureThreeTerms(2021);
    assert.equal(nextYearTerms.some((term) => term.isCurrent), false);
    // Warm the settings cache before promotion to verify promotion invalidates it.
    assert.equal((await SettingsService.getSettings()).currentAcademicYear, 2020);
    await local.update(schema.examinations).set({ status: 'LOCKED' }).where(schema.eq(schema.examinations.id, past.id));
    await local.insert(schema.userSubjects).values({ userId: secretary.id, subjectId: subject.id });
    await local.update(schema.classes).set({ classTeacherId: secretary.id }).where(schema.eq(schema.classes.id, grade.id));
    const preview = await previewYearEndPromotion();
    assert.deepEqual(preview.blockers, []);
    const request = { fromYear: 2020, token: preview.token };
    await local.update(schema.students).set({ admissionDate: '2021-01-08' }).where(schema.eq(schema.students.id, late.id));
    await assert.rejects(runYearEndPromotion({ ...request, completionStatus: 'GRADUATED' }, secretary.id), /preview changed/);
    await local.update(schema.students).set({ admissionDate: late.admissionDate }).where(schema.eq(schema.students.id, late.id));
    const outcome = await runYearEndPromotion({ ...request, completionStatus: 'GRADUATED' }, secretary.id);
    assert.deepEqual(outcome, { promoted: 2, graduated: 1, pendingGraduation: 0, completed: 1, toYear: 2021 });
    assert.equal((await SettingsService.getSettings()).currentAcademicYear, 2021);
    const activeTermsAfter = await db.select().from(schema.academicTerms)
      .where(schema.eq(schema.academicTerms.isCurrent, true));
    assert.equal(activeTermsAfter.length, 1);
    assert.equal(activeTermsAfter[0].year, 2021);
    assert.equal(activeTermsAfter[0].termNumber, 1);
    const promotionAudits = await db.select().from(schema.auditLogs)
      .where(schema.eq(schema.auditLogs.action, 'ACADEMIC_YEAR_PROMOTED'));
    assert.equal(promotionAudits.length, 1);
    await assert.rejects(runYearEndPromotion(request, secretary.id), /already been promoted/);
    const [promoted] = await db.select().from(schema.students).where(schema.eq(schema.students.id, late.id));
    assert.equal(promoted.classId, nextGrade.id);
    assert.equal(promoted.assessmentNumber, late.assessmentNumber);
    const [graduate] = await db.select().from(schema.students).where(schema.eq(schema.students.id, leaving.id));
    assert.equal(graduate.status, 'GRADUATED');
    const [originAfterPromo] = await db.select().from(schema.classes).where(schema.eq(schema.classes.id, grade.id));
    const [destination] = await db.select().from(schema.classes).where(schema.eq(schema.classes.id, nextGrade.id));
    assert.equal(originAfterPromo.classTeacherId, null);
    assert.equal(destination.classTeacherId, null);
    const allocationsBefore = await AllocationsService.getAllocations(2021);
    const suggested = allocationsBefore.suggestedClassTeachers[nextGrade.id];
    assert.ok(suggested, 'Expected previous-year class teacher suggestion for promoted class');
    assert.equal(suggested.teacherId, secretary.id);
    assert.equal(suggested.previousClassId, grade.id);
    assert.equal(suggested.previousClassName, grade.name);
    assert.equal(suggested.fromYear, 2020);
    await AllocationsService.assignClassTeacher(nextGrade.id, secretary.id, 2021);
    const allocationsAfter = await AllocationsService.getAllocations(2021);
    assert.equal(allocationsAfter.suggestedClassTeachers[nextGrade.id], undefined);
    const [reassigned] = await db.select().from(schema.classes).where(schema.eq(schema.classes.id, nextGrade.id));
    assert.equal(reassigned.classTeacherId, secretary.id);
    const teacher = { ...head, roleName: 'TEACHER' } as AuthenticatedUser;
    const archived = await ClassWorkspaceService.getClassWorkspace(nextGrade.id, past.id, 'none', teacher);
    assert.equal(archived.classInfo.id, grade.id);
    assert.equal(archived.classInfo.classTeacherId, secretary.id);
    assert.deepEqual(archived.learners.map(({ studentId }) => studentId), [enrolled.id]);
  } finally {
    methods.forEach((method, index) => Reflect.set(db, method, originals[index]));
    (db as any).query = originalQuery;
    await client.end({ timeout: 2 });
  }
});

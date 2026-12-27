import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import postgres from 'postgres';
import * as s from '@school/shared';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { db } from '../src/config/db.js';
import { MarkSubmissionsService } from '../src/modules/mark-submissions/markSubmissions.service.js';
import { initializeNotificationSchema } from '../src/modules/notifications/notifications.schema.js';
import { acquireSecurityDbLock, closeHttpServer } from './helpers/securityDbLock.js';

const testDbUrl = process.env.MARKSHEET_TEST_DATABASE_URL || process.env.SECURITY_TEST_DATABASE_URL;

test(
  'marksheet rules: draft deletion, lock/unlock boundaries, year scoping, and HTTP access gates',
  { skip: !testDbUrl, timeout: 60000 },
  async () => {
    const releaseLock = await acquireSecurityDbLock(testDbUrl!);
    const client = postgres(testDbUrl!, {
      max: 4,
      connection: { statement_timeout: 15_000, lock_timeout: 10_000 },
    });
    const local = s.drizzle(client);
    const methods = ['select', 'insert', 'update', 'delete', 'execute', 'transaction'] as const;
    const saved = new Map(methods.map((key) => [key, db[key]]));
    for (const key of methods) (db as any)[key] = (local[key] as Function).bind(local);

    const suffix = Date.now();
    const userIds: string[] = [];
    const classIds: string[] = [];
    const subjectIds: string[] = [];
    const examIds: string[] = [];
    const termIds: string[] = [];
    const studentIds: string[] = [];
    const guardianIds: string[] = [];

    const ensureRole = async (name: string) => {
      const [existing] = await db.select().from(s.roles).where(s.eq(s.roles.name, name)).limit(1);
      if (existing) return existing.id;
      const [created] = await db.insert(s.roles).values({ name }).returning();
      return created.id;
    };

    try {
      await initializeNotificationSchema();
      const teacherRoleId = await ensureRole('TEACHER');
      const dosRoleId = await ensureRole('DOS');

      const [tCurr, tPrev, tCt, dos] = await db
        .insert(s.users)
        .values([
          { roleId: teacherRoleId, email: `ms-curr-${suffix}@test.local`, passwordHash: 'x', nationalId: `MSC${suffix}`.slice(0, 18), phoneNumber: `0721${String(suffix).slice(-6)}`, firstName: 'Current', lastName: 'Teacher', isActive: true },
          { roleId: teacherRoleId, email: `ms-prev-${suffix}@test.local`, passwordHash: 'x', nationalId: `MSP${suffix}`.slice(0, 18), phoneNumber: `0722${String(suffix).slice(-6)}`, firstName: 'Prior', lastName: 'Teacher', isActive: true },
          { roleId: teacherRoleId, email: `ms-ct-${suffix}@test.local`, passwordHash: 'x', nationalId: `MST${suffix}`.slice(0, 18), phoneNumber: `0723${String(suffix).slice(-6)}`, firstName: 'Class', lastName: 'Teacher', isActive: true },
          { roleId: dosRoleId, email: `ms-dos-${suffix}@test.local`, passwordHash: 'x', nationalId: `MSD${suffix}`.slice(0, 18), phoneNumber: `0724${String(suffix).slice(-6)}`, firstName: 'Dos', lastName: 'Lead', isActive: true },
        ])
        .returning();
      userIds.push(tCurr.id, tPrev.id, tCt.id, dos.id);

      const [cls] = await db
        .insert(s.classes)
        .values([{ name: `Grade 5-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 8, classTeacherId: tCt.id }])
        .returning();
      classIds.push(cls.id);

      const [subj] = await db
        .insert(s.subjects)
        .values([{ name: 'Mathematics', code: `MSM-${suffix}`.slice(0, 18), levelCategory: 'UPPER_PRIMARY' }])
        .returning();
      subjectIds.push(subj.id);

      const [guardian] = await db
        .insert(s.guardians)
        .values([{ fullName: 'MS Guardian', phoneNumber: '0700112233', idNumber: `MSG-${suffix}`.slice(0, 18) }])
        .returning();
      guardianIds.push(guardian.id);

      const [learner] = await db
        .insert(s.students)
        .values([{
          admissionNumber: `MS-${suffix}`,
          assessmentNumber: `MSA-${suffix}`,
          firstName: 'Mark',
          lastName: 'Learner',
          gender: 'MALE',
          classId: cls.id,
          primaryGuardianId: guardian.id,
          status: 'ACTIVE',
          admissionDate: '2025-01-01',
        }])
        .returning();
      studentIds.push(learner.id);

      const [term] = await db
        .insert(s.academicTerms)
        .values([{ year: 2095, termNumber: 1, startDate: '2095-01-10', endDate: '2095-04-10', isCurrent: false }])
        .returning();
      termIds.push(term.id);

      const [exam] = await db
        .insert(s.examinations)
        .values([{ title: `MS Exam ${suffix}`, termId: term.id, status: 'APPROVED' }])
        .returning();
      examIds.push(exam.id);

      await db.insert(s.examSessions).values({
        examId: exam.id,
        classId: cls.id,
        subjectId: subj.id,
        sessionDate: '2095-03-01',
        sessionTime: '08:00 - 09:20',
      });

      await db.insert(s.teacherSubjectAllocations).values([
        { teacherId: tCurr.id, classId: cls.id, subjectId: subj.id, academicYear: 2095 },
        { teacherId: tPrev.id, classId: cls.id, subjectId: subj.id, academicYear: 2094 },
      ]);

      // 1. Prior-year teacher CANNOT save marks for a 2095 exam
      await assert.rejects(
        () => MarkSubmissionsService.saveMarksheetDraft(
          exam.id, cls.id, subj.id,
          [{ studentId: learner.id, marksObtained: 50, maxMarks: 100 }],
          tPrev.id, 'TEACHER',
        ),
        /not authorized/i,
      );

      // 2. Saving a draft score then clearing it (null) deletes the row from exam_scores
      await MarkSubmissionsService.saveMarksheetDraft(
        exam.id, cls.id, subj.id,
        [{ studentId: learner.id, marksObtained: 40, maxMarks: 50 }],
        tCurr.id, 'TEACHER',
      );
      let scoreRows = await db.select().from(s.examScores).where(s.and(s.eq(s.examScores.examId, exam.id), s.eq(s.examScores.studentId, learner.id)));
      assert.equal(scoreRows.length, 1);

      await MarkSubmissionsService.saveMarksheetDraft(
        exam.id, cls.id, subj.id,
        [{ studentId: learner.id, marksObtained: null, maxMarks: 50 }],
        tCurr.id, 'TEACHER',
      );
      scoreRows = await db.select().from(s.examScores).where(s.and(s.eq(s.examScores.examId, exam.id), s.eq(s.examScores.studentId, learner.id)));
      assert.equal(scoreRows.length, 0, 'Cleared draft score must be deleted from exam_scores');

      // 3. Reject locking an incomplete DRAFT submission
      const [draftSub] = await db.select().from(s.markSubmissions).where(s.and(s.eq(s.markSubmissions.examId, exam.id), s.eq(s.markSubmissions.classId, cls.id)));
      assert.ok(draftSub);
      await assert.rejects(
        () => MarkSubmissionsService.lockSubmission(draftSub.id, tCt.id, 'TEACHER'),
        /Only completed, submitted marksheets can be locked/i,
      );

      // 4. Reject maxMarks > 999 or non-integer maxMarks
      await assert.rejects(
        () => MarkSubmissionsService.saveMarksheetDraft(
          exam.id, cls.id, subj.id,
          [{ studentId: learner.id, marksObtained: 50, maxMarks: 1000 }],
          tCurr.id, 'TEACHER',
        ),
        /maxMarks must be an integer between 1 and 999/i,
      );

      // 5. Submit complete sheet (40/50 = 80%) and verify summary normalizes percentage
      await MarkSubmissionsService.submitMarksheet(
        exam.id, cls.id, subj.id,
        [{ studentId: learner.id, marksObtained: 40, maxMarks: 50 }],
        tCurr.id, 'TEACHER',
      );
      const entryAfterSubmit = await MarkSubmissionsService.getMarksheetEntry(exam.id, cls.id, subj.id, tCurr.id, 'TEACHER');
      assert.equal(entryAfterSubmit.summary.averageMark, 80, 'averageMark must be normalized percentage for maxMarks !== 100');

      // 6. HTTP gates: regular teacher blocked from /progress; DoS blocked from pre-forward /scores
      const teacherToken = jwt.sign({ id: tCurr.id, email: tCurr.email, roleId: teacherRoleId, roleName: 'TEACHER', tokenVersion: 1, permissions: [] }, env.JWT_SECRET, { expiresIn: '5m' });
      const dosToken = jwt.sign({ id: dos.id, email: dos.email, roleId: dosRoleId, roleName: 'DOS', tokenVersion: 1, permissions: [] }, env.JWT_SECRET, { expiresIn: '5m' });
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const { port } = server.address() as { port: number };
      try {
        const progressRes = await fetch(`http://127.0.0.1:${port}/api/exams/${exam.id}/progress`, {
          headers: { Authorization: `Bearer ${teacherToken}` },
        });
        assert.equal(progressRes.status, 403, 'Regular teacher must be blocked from schoolwide exam progress');

        const preForwardRes = await fetch(`http://127.0.0.1:${port}/api/mark-submissions/${draftSub.id}/scores`, {
          headers: { Authorization: `Bearer ${dosToken}` },
        });
        assert.equal(preForwardRes.status, 403, 'Leadership must be blocked from reading unforwarded marksheet scores');

        // 7. Class Teacher CAN return an unforwarded SUBMITTED paper back to DRAFT
        const returned = await MarkSubmissionsService.unlockSubmission(draftSub.id, tCt.id, 'TEACHER');
        assert.equal(returned.status, 'DRAFT');

        // Re-submit & forward class to Deputy Head
        await MarkSubmissionsService.submitMarksheet(
          exam.id, cls.id, subj.id,
          [{ studentId: learner.id, marksObtained: 45, maxMarks: 50 }],
          tCurr.id, 'TEACHER',
        );
        await MarkSubmissionsService.submitClassToDeputy(cls.id, exam.id, tCt.id, 'TEACHER');

        // 8. After forwarding: nobody (not even CT or DOS) can unlock the LOCKED/forwarded sheet
        await assert.rejects(
          () => MarkSubmissionsService.unlockSubmission(draftSub.id, tCt.id, 'TEACHER'),
          /cannot be unlocked/i,
        );
        await assert.rejects(
          () => MarkSubmissionsService.unlockSubmission(draftSub.id, dos.id, 'DOS'),
          /cannot be unlocked/i,
        );

        // 9. Leadership can now view forwarded scores with normalized summary
        const forwardedRes = await fetch(`http://127.0.0.1:${port}/api/mark-submissions/${draftSub.id}/scores`, {
          headers: { Authorization: `Bearer ${dosToken}` },
        });
        assert.equal(forwardedRes.status, 200);
        const body = (await forwardedRes.json()) as any;
        assert.equal(body.data.summary.averageMark, 90);

        // 10. Per-paper ABS learner support: counts toward completion, excluded from average/rubrics
        const [absentLearner] = await db
          .insert(s.students)
          .values([{
            admissionNumber: `MSABS-${suffix}`,
            assessmentNumber: `MSAABS-${suffix}`,
            firstName: 'Absent',
            lastName: 'Learner',
            gender: 'FEMALE',
            classId: cls.id,
            primaryGuardianId: guardian.id,
            status: 'ACTIVE',
            admissionDate: '2025-01-01',
          }])
          .returning();
        studentIds.push(absentLearner.id);

        const [absExam] = await db
          .insert(s.examinations)
          .values([{ title: `MS ABS Exam ${suffix}`, termId: term.id, status: 'APPROVED' }])
          .returning();
        examIds.push(absExam.id);

        await db.insert(s.examSessions).values({
          examId: absExam.id,
          classId: cls.id,
          subjectId: subj.id,
          sessionDate: '2095-03-05',
          sessionTime: '08:00 - 09:20',
        });

        await MarkSubmissionsService.saveMarksheetDraft(
          absExam.id, cls.id, subj.id,
          [
            { studentId: learner.id, marksObtained: 40, maxMarks: 50, isAbsent: false },
            { studentId: absentLearner.id, marksObtained: null, maxMarks: 50, isAbsent: true },
          ],
          tCurr.id, 'TEACHER',
        );
        await MarkSubmissionsService.submitMarksheet(
          absExam.id, cls.id, subj.id,
          [
            { studentId: learner.id, marksObtained: 40, maxMarks: 50, isAbsent: false },
            { studentId: absentLearner.id, marksObtained: null, maxMarks: 50, isAbsent: true },
          ],
          tCurr.id, 'TEACHER',
        );

        const absEntry = await MarkSubmissionsService.getMarksheetEntry(absExam.id, cls.id, subj.id, tCurr.id, 'TEACHER');
        assert.equal(absEntry.summary.scoredStudents, 1);
        assert.equal(absEntry.summary.absentStudents, 1);
        assert.equal(absEntry.summary.averageMark, 80, 'ABS learner must be excluded from subject mean');
        assert.equal(absEntry.summary.rubricBreakdown?.EE, 1);
        assert.equal(absEntry.summary.rubricBreakdown?.BE, 0, 'ABS learner must not count as BE');
        const absRow = absEntry.scores.find((r) => r.studentId === absentLearner.id);
        assert.equal(absRow?.isAbsent, true);
        assert.equal(absRow?.marksObtained, null);
      } finally {
        await closeHttpServer(server);
      }
    } finally {
      if (examIds.length) {
        await db.delete(s.examScores).where(s.inArray(s.examScores.examId, examIds));
        await db.delete(s.markSubmissions).where(s.inArray(s.markSubmissions.examId, examIds));
        await db.delete(s.examSessions).where(s.inArray(s.examSessions.examId, examIds));
        await db.delete(s.examinations).where(s.inArray(s.examinations.id, examIds));
      }
      if (termIds.length) await db.delete(s.academicTerms).where(s.inArray(s.academicTerms.id, termIds));
      if (studentIds.length) await db.delete(s.students).where(s.inArray(s.students.id, studentIds));
      if (guardianIds.length) await db.delete(s.guardians).where(s.inArray(s.guardians.id, guardianIds));
      if (classIds.length) {
        await db.delete(s.teacherSubjectAllocations).where(s.inArray(s.teacherSubjectAllocations.classId, classIds));
        await db.delete(s.classes).where(s.inArray(s.classes.id, classIds));
      }
      if (subjectIds.length) await db.delete(s.subjects).where(s.inArray(s.subjects.id, subjectIds));
      if (userIds.length) {
        await client`DELETE FROM staff_notifications WHERE recipient_id = ANY(${userIds}::uuid[])`;
        await db.delete(s.users).where(s.inArray(s.users.id, userIds));
      }
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end({ timeout: 2 });
      await releaseLock();
    }
  },
);

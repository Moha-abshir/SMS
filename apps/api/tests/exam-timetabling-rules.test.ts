import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import postgres from 'postgres';
import * as s from '@school/shared';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { db } from '../src/config/db.js';
import { ExamsService } from '../src/modules/exams/exams.service.js';
import { AcademicAllocationsService } from '../src/modules/academic-allocations/academicAllocations.service.js';
import { initializeNotificationSchema } from '../src/modules/notifications/notifications.schema.js';
import { acquireSecurityDbLock, closeHttpServer } from './helpers/securityDbLock.js';

const testDbUrl = process.env.TIMETABLE_TEST_DATABASE_URL || process.env.SECURITY_TEST_DATABASE_URL;

test(
  'exam timetabling rules: approved regeneration/revert guards, invigilator clashes/leave, marking locks, and HTTP auth',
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
      const bursarRoleId = await ensureRole('BURSAR');
      const secretaryRoleId = await ensureRole('SECRETARY');
      const dosRoleId = await ensureRole('DOS');

      const [t1, t2, tLeave, nonTeachBursar, nonTeachSecretary, dos] = await db
        .insert(s.users)
        .values([
          { roleId: teacherRoleId, email: `tt-t1-${suffix}@test.local`, passwordHash: 'x', nationalId: `TT1${suffix}`.slice(0, 18), phoneNumber: `0731${String(suffix).slice(-6)}`, firstName: 'Alpha', lastName: 'Teacher', isActive: true },
          { roleId: teacherRoleId, email: `tt-t2-${suffix}@test.local`, passwordHash: 'x', nationalId: `TT2${suffix}`.slice(0, 18), phoneNumber: `0732${String(suffix).slice(-6)}`, firstName: 'Beta', lastName: 'Teacher', isActive: true },
          { roleId: teacherRoleId, email: `tt-lv-${suffix}@test.local`, passwordHash: 'x', nationalId: `TTL${suffix}`.slice(0, 18), phoneNumber: `0733${String(suffix).slice(-6)}`, firstName: 'Leave', lastName: 'Teacher', isActive: true },
          { roleId: bursarRoleId, email: `tt-br-${suffix}@test.local`, passwordHash: 'x', nationalId: `TTB${suffix}`.slice(0, 18), phoneNumber: `0734${String(suffix).slice(-6)}`, firstName: 'Office', lastName: 'Bursar', isActive: true },
          { roleId: secretaryRoleId, email: `tt-sc-${suffix}@test.local`, passwordHash: 'x', nationalId: `TTS${suffix}`.slice(0, 18), phoneNumber: `0735${String(suffix).slice(-6)}`, firstName: 'Office', lastName: 'Secretary', isActive: true },
          { roleId: dosRoleId, email: `tt-ds-${suffix}@test.local`, passwordHash: 'x', nationalId: `TTD${suffix}`.slice(0, 18), phoneNumber: `0736${String(suffix).slice(-6)}`, firstName: 'Dos', lastName: 'User', isActive: true },
        ])
        .returning();
      userIds.push(t1.id, t2.id, tLeave.id, nonTeachBursar.id, nonTeachSecretary.id, dos.id);

      const [cls4, cls6, cls9] = await db
        .insert(s.classes)
        .values([
          { name: `Grade 4-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 7 },
          { name: `Grade 6-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 9 },
          { name: `Grade 9-${suffix}`, levelCategory: 'JUNIOR', numericOrder: 12 },
        ])
        .returning();
      classIds.push(cls4.id, cls6.id, cls9.id);

      const [subUpper, subJunior] = await db
        .insert(s.subjects)
        .values([
          { name: 'Mathematics', code: `TTM-${suffix}`.slice(0, 18), levelCategory: 'UPPER_PRIMARY' },
          { name: 'Integrated Science', code: `TTI-${suffix}`.slice(0, 18), levelCategory: 'JUNIOR' },
        ])
        .returning();
      subjectIds.push(subUpper.id, subJunior.id);

      await db.insert(s.userSubjects).values([
        { userId: t1.id, subjectId: subUpper.id },
        { userId: t2.id, subjectId: subUpper.id },
        { userId: t1.id, subjectId: subJunior.id },
      ]);

      const [guardian] = await db
        .insert(s.guardians)
        .values([{ fullName: 'TT Guardian', phoneNumber: '0700223344', idNumber: `TTG-${suffix}`.slice(0, 18) }])
        .returning();
      guardianIds.push(guardian.id);

      const [learner] = await db
        .insert(s.students)
        .values([{
          admissionNumber: `TT-${suffix}`,
          assessmentNumber: `TTA-${suffix}`,
          firstName: 'Time',
          lastName: 'Learner',
          gender: 'FEMALE',
          classId: cls4.id,
          primaryGuardianId: guardian.id,
          status: 'ACTIVE',
          admissionDate: '2025-01-01',
        }])
        .returning();
      studentIds.push(learner.id);

      const [term3] = await db
        .insert(s.academicTerms)
        .values([{ year: 2096, termNumber: 3, startDate: '2096-09-01', endDate: '2096-11-30', isCurrent: false }])
        .returning();
      termIds.push(term3.id);

      const [exam] = await db
        .insert(s.examinations)
        .values([{
          title: `TT Term 3 ${suffix}`,
          termId: term3.id,
          status: 'DRAFT',
          excludedClassIds: [cls9.id],
          startDate: '2096-10-05',
          endDate: '2096-10-09',
        }])
        .returning();
      examIds.push(exam.id);

      const baseGenPayload = {
        examId: exam.id,
        startDate: '2096-10-05',
        endDate: '2096-10-09',
        dailyStartTime: '08:00',
        dailyEndTime: '15:00',
        breaks: [{ name: 'Tea Break', startTime: '10:00', endTime: '10:30' }],
        gradeSubjectDurations: {
          [cls4.name]: { [subUpper.id]: 60 },
          [cls6.name]: { [subUpper.id]: 60 },
        },
        classInvigilators: {
          [cls4.id]: t1.id,
          [cls6.id]: t2.id,
        },
      };

      // 1. DRAFT Term 3 exam can generate timetable, then publish (APPROVED)
      await ExamsService.generateExamTimetable({ ...baseGenPayload, excludedClassIds: [cls9.id] });
      await ExamsService.updateExamStatus(exam.id, 'APPROVED');

      // 2. Once APPROVED (even with 0 marks), reverting to DRAFT, regenerating, and updating schedule/dates must all reject
      await assert.rejects(
        () => ExamsService.updateExamStatus(exam.id, 'DRAFT'),
        /published|draft/i,
      );
      await assert.rejects(
        () => ExamsService.generateExamTimetable({ ...baseGenPayload, excludedClassIds: [cls9.id] }),
        /published|regenerate/i,
      );
      await assert.rejects(
        () => ExamsService.updateExam(exam.id, { startDate: '2096-10-06' }),
        /draft|modified/i,
      );
      await assert.rejects(
        () => ExamsService.updateExam(exam.id, { excludedClassIds: [cls6.id, cls9.id] }),
        /draft|modified|excluded/i,
      );

      // 4. Add approved unreturned leave for tLeave covering 2096-10-05
      await db.insert(s.teacherLeaveRequests).values({
        teacherId: tLeave.id,
        leaveType: 'MEDICAL',
        startDate: '2096-10-05',
        endDate: '2096-10-07',
        reason: 'Medical',
        status: 'APPROVED',
        notes: JSON.stringify({ isReturned: false }),
      });

      // Find the two generated sessions (cls4 and cls6 on 2096-10-05)
      const genSessions = await db
        .select()
        .from(s.examSessions)
        .where(s.and(s.eq(s.examSessions.examId, exam.id), s.isNull(s.examSessions.deletedAt)));
      const cls4Session = genSessions.find((x) => x.classId === cls4.id)!;
      const cls6Session = genSessions.find((x) => x.classId === cls6.id)!;
      assert.ok(cls4Session && cls6Session, 'Expected generated sessions for both Grade 4 and Grade 6');

      // 4b. Once APPROVED, all paper schedule mutations (update, create, delete) must reject
      await assert.rejects(
        () => ExamsService.updateExamSession(cls4Session.id, { sessionDate: '2096-10-06' }),
        /published|changed/i,
      );
      await assert.rejects(
        () => ExamsService.createExamSession({
          examId: exam.id,
          classId: cls4.id,
          subjectId: subUpper.id,
          sessionDate: '2096-10-07',
          sessionTime: '08:00 - 09:00',
          durationMinutes: 60,
        }),
        /published|added/i,
      );
      await assert.rejects(
        () => ExamsService.deleteExamSession(cls4Session.id),
        /published|removed/i,
      );

      // 4c. Same-class swap on APPROVED exam also rejects
      const [cls4ExtraSub] = await db
        .insert(s.subjects)
        .values([{ name: 'Swap Guard Sub', code: `SW${suffix}`.slice(0, 18), levelCategory: 'UPPER_PRIMARY' as const }])
        .returning();
      subjectIds.push(cls4ExtraSub.id);
      const [cls4SecondSession] = await db
        .insert(s.examSessions)
        .values([{
          examId: exam.id,
          classId: cls4.id,
          subjectId: cls4ExtraSub.id,
          sessionDate: '2096-10-06',
          sessionTime: '08:00 - 09:00',
          durationMinutes: 60,
        }])
        .returning();
      await assert.rejects(
        () => ExamsService.swapExamSessions(cls4Session.id, cls4SecondSession.id),
        /published|swapped/i,
      );

      // 5. getAvailableInvigilators flags cross-class clash (t2) & approved unreturned leave (tLeave) & excludes non-teaching office staff
      const available = await AcademicAllocationsService.getAvailableInvigilators(cls4Session.id);
      const aT1 = available.find((x) => x.id === t1.id);
      const aT2 = available.find((x) => x.id === t2.id);
      const aLeave = available.find((x) => x.id === tLeave.id);
      assert.equal(available.some((x) => x.id === nonTeachBursar.id), false, 'Non-teaching BURSAR must be excluded');
      assert.equal(available.some((x) => x.id === nonTeachSecretary.id), false, 'Non-teaching SECRETARY must be excluded');
      assert.equal(aT1?.assignedToThisSession, true);
      assert.ok(aT1?.allocationId);
      assert.equal(aT2?.isAvailable, false, 'Teacher assigned to overlapping Grade 6 session must be flagged unavailable');
      assert.match(aT2?.conflictReason || '', /Clashes with/i);
      assert.equal(aLeave?.isAvailable, false, 'Teacher on approved unreturned leave must be flagged unavailable');
      assert.match(aLeave?.conflictReason || '', /leave/i);

      // 6. Assign -> remove -> re-assign the same teacher succeeds (no 23505)
      await AcademicAllocationsService.removeInvigilator(aT1!.allocationId!);
      const reassigned = await AcademicAllocationsService.assignInvigilator({
        examSessionId: cls4Session.id,
        classId: cls4.id,
        teacherId: t1.id,
        replace: true,
      });
      assert.ok(reassigned);

      // 7. Marking allocation assign & reassign works on APPROVED exam
      const markingAlloc = await AcademicAllocationsService.assignMarking({
        examId: exam.id,
        subjectId: subUpper.id,
        classId: cls4.id,
        teacherId: t1.id,
      });
      assert.ok(markingAlloc);

      // 7b. Verify marking & invigilation notifications include the subject name (and marking CTA includes subjectId)
      const t1Notifs = await client`
        SELECT title, message, href
        FROM staff_notifications
        WHERE recipient_id = ${t1.id}::uuid
        ORDER BY created_at DESC
      `;
      const markingNotif = t1Notifs.find((n: any) => n.title === 'Marking assigned');
      assert.ok(markingNotif, 'Expected Marking assigned notification');
      assert.match(markingNotif.message, new RegExp(`\\(${cls4.name} — ${subUpper.name}\\)`));
      assert.ok(String(markingNotif.href).includes(`subjectId=${subUpper.id}`), 'Expected subjectId in marking notification href');
      const invigNotif = t1Notifs.find((n: any) => n.title === 'Invigilation assigned');
      assert.ok(invigNotif, 'Expected Invigilation assigned notification');
      assert.match(invigNotif.message, new RegExp(`\\(${cls4.name} — ${subUpper.name}\\)`));

      // 8. HTTP 403 for regular TEACHER on GET /api/academic-allocations/invigilators/available
      const teacherToken = jwt.sign({ id: t1.id, email: t1.email, roleId: teacherRoleId, roleName: 'TEACHER', tokenVersion: 1, permissions: [] }, env.JWT_SECRET, { expiresIn: '5m' });
      const dosToken = jwt.sign({ id: dos.id, email: dos.email, roleId: dosRoleId, roleName: 'DOS', tokenVersion: 1, permissions: [] }, env.JWT_SECRET, { expiresIn: '5m' });
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const { port } = server.address() as { port: number };
      try {
        const deniedRes = await fetch(`http://127.0.0.1:${port}/api/academic-allocations/invigilators/available?examSessionId=${cls4Session.id}`, {
          headers: { Authorization: `Bearer ${teacherToken}` },
        });
        assert.equal(deniedRes.status, 403, 'Regular teacher must be blocked from invigilator availability endpoint');

        const allowedRes = await fetch(`http://127.0.0.1:${port}/api/academic-allocations/invigilators/available?examSessionId=${cls4Session.id}`, {
          headers: { Authorization: `Bearer ${dosToken}` },
        });
        assert.equal(allowedRes.status, 200);
      } finally {
        await closeHttpServer(server);
      }

      // 9. Once a live mark submission exists, regenerating & reverting APPROVED exam MUST fail
      await db.insert(s.markSubmissions).values({
        examId: exam.id,
        classId: cls4.id,
        subjectId: subUpper.id,
        teacherId: t1.id,
        status: 'DRAFT',
      });
      await assert.rejects(
        () => ExamsService.generateExamTimetable({ ...baseGenPayload, excludedClassIds: [cls9.id] }),
        /published|regenerate|marks|submissions/i,
      );
      await assert.rejects(
        () => ExamsService.updateExamStatus(exam.id, 'DRAFT'),
        /published|draft|marks|submissions/i,
      );

      // 10. On a LOCKED exam, removeInvigilator, assignMarking, removeMarking must ALL reject
      await db.update(s.examinations).set({ status: 'LOCKED' }).where(s.eq(s.examinations.id, exam.id));
      const [currentInvig] = await db
        .select()
        .from(s.invigilatorAllocations)
        .where(s.and(s.eq(s.invigilatorAllocations.examSessionId, cls4Session.id), s.isNull(s.invigilatorAllocations.deletedAt)));
      assert.ok(currentInvig);
      const [currentMarking] = await db
        .select()
        .from(s.markingAllocations)
        .where(s.and(s.eq(s.markingAllocations.examId, exam.id), s.isNull(s.markingAllocations.deletedAt)));
      assert.ok(currentMarking);

      await assert.rejects(() => AcademicAllocationsService.removeInvigilator(currentInvig.id), /concluded|locked/i);
      await assert.rejects(
        () => AcademicAllocationsService.assignMarking({ examId: exam.id, subjectId: subUpper.id, classId: cls4.id, teacherId: t2.id }),
        /concluded|locked/i,
      );
      await assert.rejects(() => AcademicAllocationsService.removeMarking(currentMarking.id), /concluded|locked/i);
      // 11. Balanced pacing: 5 subjects over 5 weekdays land on 5 distinct dates;
      //     6 subjects over 5 weekdays include a same-day pair with >= 15 min turnaround gap.
      const [clsLower] = await db
        .insert(s.classes)
        .values([{ name: `Grade 1-${suffix}`, levelCategory: 'LOWER_PRIMARY', numericOrder: 4 }])
        .returning();
      classIds.push(clsLower.id);

      const pacingSubjects5 = await db
        .insert(s.subjects)
        .values(
          ['P1', 'P2', 'P3', 'P4', 'P5'].map((code, i) => ({
            name: `Pacing Sub ${i + 1}`,
            code: `TP${i}${suffix}`.slice(0, 18),
            levelCategory: 'LOWER_PRIMARY' as const,
          })),
        )
        .returning();
      subjectIds.push(...pacingSubjects5.map((ps) => ps.id));

      const [pacingExam5, pacingExam6] = await db
        .insert(s.examinations)
        .values([
          { title: `TT Pacing5 ${suffix}`, termId: term3.id, status: 'DRAFT', excludedClassIds: [cls4.id, cls6.id, cls9.id], startDate: '2096-10-15', endDate: '2096-10-19' },
          { title: `TT Pacing6 ${suffix}`, termId: term3.id, status: 'DRAFT', excludedClassIds: [cls4.id, cls6.id, cls9.id], startDate: '2096-10-22', endDate: '2096-10-26' },
        ])
        .returning();
      examIds.push(pacingExam5.id, pacingExam6.id);

      await ExamsService.generateExamTimetable({
        examId: pacingExam5.id,
        startDate: '2096-10-15',
        endDate: '2096-10-19',
        dailyStartTime: '08:00',
        dailyEndTime: '15:00',
        breaks: [{ name: 'Tea Break', startTime: '10:00', endTime: '10:30' }],
        gradeSubjectDurations: {
          [clsLower.name]: Object.fromEntries(pacingSubjects5.map((ps) => [ps.id, 60])),
        },
        classInvigilators: { [clsLower.id]: t1.id },
      });
      const sess5 = await db
        .select()
        .from(s.examSessions)
        .where(s.and(s.eq(s.examSessions.examId, pacingExam5.id), s.eq(s.examSessions.classId, clsLower.id), s.isNull(s.examSessions.deletedAt)));
      assert.equal(sess5.length, 5);
      assert.equal(new Set(sess5.map((x) => x.sessionDate)).size, 5, '5 papers over 5 weekdays must spread 1 per day across all 5 dates');

      const [pacingSub6] = await db
        .insert(s.subjects)
        .values([{ name: 'Pacing Sub 6', code: `TP5${suffix}`.slice(0, 18), levelCategory: 'LOWER_PRIMARY' as const }])
        .returning();
      subjectIds.push(pacingSub6.id);

      await ExamsService.generateExamTimetable({
        examId: pacingExam6.id,
        startDate: '2096-10-22',
        endDate: '2096-10-26',
        dailyStartTime: '08:00',
        dailyEndTime: '15:00',
        breaks: [{ name: 'Tea Break', startTime: '10:00', endTime: '10:30' }],
        gradeSubjectDurations: {
          [clsLower.name]: Object.fromEntries([...pacingSubjects5, pacingSub6].map((ps) => [ps.id, 60])),
        },
        classInvigilators: { [clsLower.id]: t1.id },
      });
      const sess6 = await db
        .select()
        .from(s.examSessions)
        .where(s.and(s.eq(s.examSessions.examId, pacingExam6.id), s.eq(s.examSessions.classId, clsLower.id), s.isNull(s.examSessions.deletedAt)));
      assert.equal(sess6.length, 6);
      assert.equal(new Set(sess6.map((x) => x.sessionDate)).size, 5, '6 papers over 5 weekdays must use all 5 days');
      const byDay = new Map<string, typeof sess6>();
      for (const x of sess6) {
        const list = byDay.get(x.sessionDate) || [];
        list.push(x);
        byDay.set(x.sessionDate, list);
      }
      const parseRange = (sessionTime: string) => {
        const [start, end] = sessionTime.split('-').map((p) => p.trim());
        const toMins = (t: string) => {
          const [h, m] = t.split(':').map(Number);
          return h * 60 + m;
        };
        return { start: toMins(start), end: toMins(end) };
      };
      const pairedDay = [...byDay.values()].find((list) => list.length === 2);
      assert.ok(pairedDay, 'Expected exactly one day with 2 papers');
      const ranges = pairedDay.map((p) => parseRange(p.sessionTime)).sort((a, b) => a.start - b.start);
      const turnaround = ranges[1].start - ranges[0].end;
      assert.ok(turnaround >= 15, `Expected at least 15-min turnaround gap, got ${turnaround} min`);

      // 12. Auto-assign subject teachers for marking allocations (Option B overwrite + Option A leave protection)
      await db.insert(s.userSubjects).values([{ userId: tLeave.id, subjectId: subUpper.id }]);
      await db.insert(s.teacherSubjectAllocations).values([
        { academicYear: 2096, classId: cls4.id, subjectId: subUpper.id, teacherId: t2.id },
        { academicYear: 2096, classId: cls6.id, subjectId: subUpper.id, teacherId: tLeave.id },
      ]);

      const [autoExam] = await db
        .insert(s.examinations)
        .values([{
          title: `TT AutoMark ${suffix}`,
          termId: term3.id,
          status: 'APPROVED',
          excludedClassIds: [cls9.id],
          startDate: '2096-10-05',
          endDate: '2096-10-09',
        }])
        .returning();
      examIds.push(autoExam.id);

      // Manual override on cls4 (t1 instead of allocated t2), NO marks yet
      await AcademicAllocationsService.assignMarking({
        examId: autoExam.id,
        classId: cls4.id,
        subjectId: subUpper.id,
        teacherId: t1.id,
      });

      // overwrite: false keeps manual override and skips tLeave (on approved unreturned leave 2096-10-05..07)
      const fillRes = await AcademicAllocationsService.autoAssignMarking({
        examId: autoExam.id,
        overwrite: false,
      });
      assert.ok(fillRes.alreadyAssigned >= 1, 'overwrite:false must keep existing manual allocation');
      assert.equal(fillRes.skippedOnLeave, 1, 'Teacher on approved unreturned leave must be skipped');

      // overwrite: true reassigns cls4 from manual t1 to allocated t2
      const overwriteRes = await AcademicAllocationsService.autoAssignMarking({
        examId: autoExam.id,
        overwrite: true,
      });
      assert.equal(overwriteRes.reassigned, 1, 'overwrite:true must reassign override without marks');
      assert.equal(overwriteRes.skippedOnLeave, 1);

      const [cls4MarkingAfter] = await db
        .select()
        .from(s.markingAllocations)
        .where(
          s.and(
            s.eq(s.markingAllocations.examId, autoExam.id),
            s.eq(s.markingAllocations.classId, cls4.id),
            s.eq(s.markingAllocations.subjectId, subUpper.id),
            s.isNull(s.markingAllocations.deletedAt),
          ),
        );
      assert.equal(cls4MarkingAfter.teacherId, t2.id);

      // Once a live markSubmission exists on cls4, overwrite: true MUST preserve it (skippedHasMarks)
      await db.insert(s.markSubmissions).values({
        examId: autoExam.id,
        classId: cls4.id,
        subjectId: subUpper.id,
        teacherId: t2.id,
        status: 'DRAFT',
      });
      const protectedRes = await AcademicAllocationsService.autoAssignMarking({
        examId: autoExam.id,
        overwrite: true,
      });
      assert.equal(protectedRes.skippedHasMarks, 1, 'Slots with live markSubmissions must never be overwritten');

      // LOCKED exam rejects autoAssignMarking
      await db.update(s.examinations).set({ status: 'LOCKED' }).where(s.eq(s.examinations.id, autoExam.id));
      await assert.rejects(
        () => AcademicAllocationsService.autoAssignMarking({ examId: autoExam.id, overwrite: false }),
        /concluded|locked/i,
      );
    } finally {
      if (examIds.length) {
        await db.delete(s.examScores).where(s.inArray(s.examScores.examId, examIds));
        await db.delete(s.markSubmissions).where(s.inArray(s.markSubmissions.examId, examIds));
        await db.delete(s.markingAllocations).where(s.inArray(s.markingAllocations.examId, examIds));
        const sess = await db.select({ id: s.examSessions.id }).from(s.examSessions).where(s.inArray(s.examSessions.examId, examIds));
        if (sess.length) {
          await db.delete(s.invigilatorAllocations).where(s.inArray(s.invigilatorAllocations.examSessionId, sess.map((x) => x.id)));
        }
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
      if (subjectIds.length) {
        await db.delete(s.userSubjects).where(s.inArray(s.userSubjects.subjectId, subjectIds));
        await db.delete(s.subjects).where(s.inArray(s.subjects.id, subjectIds));
      }
      if (userIds.length) {
        await db.delete(s.teacherLeaveRequests).where(s.inArray(s.teacherLeaveRequests.teacherId, userIds));
        await client`DELETE FROM staff_notifications WHERE recipient_id = ANY(${userIds}::uuid[])`;
        await db.delete(s.users).where(s.inArray(s.users.id, userIds));
      }
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end({ timeout: 2 });
      await releaseLock();
    }
  },
);

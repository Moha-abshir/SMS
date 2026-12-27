import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import postgres from 'postgres';
import * as s from '@school/shared';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { db } from '../src/config/db.js';
import { invalidateUserSessionCache } from '../src/middleware/auth.js';
import { LeaveRequestsService } from '../src/modules/leave-requests/leaveRequests.service.js';
import { TeacherService } from '../src/modules/teacher/teacher.service.js';
import { ClassWorkspaceService } from '../src/modules/exams/class-workspace.service.js';
import { DashboardService } from '../src/modules/dashboard/dashboard.service.js';
import { initializeNotificationSchema } from '../src/modules/notifications/notifications.schema.js';
import { acquireSecurityDbLock, closeHttpServer } from './helpers/securityDbLock.js';

const testDbUrl = process.env.LEAVE_TEST_DATABASE_URL || process.env.SECURITY_TEST_DATABASE_URL;

test(
  'stand-in delegation supports existing class teachers, multi-day endDate, and invigilation conflict reporting',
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
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
    const tomorrowDate = new Date(`${today}T00:00:00.000Z`);
    tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
    const tomorrow = tomorrowDate.toISOString().slice(0, 10);
    const twoDaysLaterDate = new Date(`${today}T00:00:00.000Z`);
    twoDaysLaterDate.setUTCDate(twoDaysLaterDate.getUTCDate() + 2);
    const twoDaysLater = twoDaysLaterDate.toISOString().slice(0, 10);

    const userIds: string[] = [];
    const classIds: string[] = [];
    const subjectIds: string[] = [];
    const examIds: string[] = [];
    const termIds: string[] = [];
    const leaveIds: string[] = [];

    const ensureRole = async (name: string) => {
      const [existing] = await db.select().from(s.roles).where(s.eq(s.roles.name, name)).limit(1);
      if (existing) return existing.id;
      const [created] = await db.insert(s.roles).values({ name }).returning();
      return created.id;
    };

    try {
      await initializeNotificationSchema();

      const teacherRoleId = await ensureRole('TEACHER');
      const headRoleId = await ensureRole('HEAD_TEACHER');
      const deputyRoleId = await ensureRole('DEPUTY_HEAD');
      const dosRoleId = await ensureRole('DOS');
      const bursarRoleId = await ensureRole('BURSAR');
      const secretaryRoleId = await ensureRole('SECRETARY');

      const [tA, tB, tLower, tSub, tUpperOnly, uBursarNoSubj, uSecWithSubj, head, deputy, dos] = await db
        .insert(s.users)
        .values([
          { roleId: teacherRoleId, email: `ld-a-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDA${suffix}`.slice(0, 18), phoneNumber: `0711${String(suffix).slice(-6)}`, firstName: 'Alpha', lastName: 'Cover', tscNumber: 'TSC-LDA', isActive: true },
          { roleId: teacherRoleId, email: `ld-b-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDB${suffix}`.slice(0, 18), phoneNumber: `0712${String(suffix).slice(-6)}`, firstName: 'Bravo', lastName: 'Absent', tscNumber: 'TSC-LDB', isActive: true },
          { roleId: teacherRoleId, email: `ld-l-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDL${suffix}`.slice(0, 18), phoneNumber: `0715${String(suffix).slice(-6)}`, firstName: 'Lower', lastName: 'Primary', tscNumber: 'TSC-LDL', isActive: true },
          { roleId: teacherRoleId, email: `ld-s-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDS${suffix}`.slice(0, 18), phoneNumber: `0716${String(suffix).slice(-6)}`, firstName: 'Sub', lastName: 'Teacher', tscNumber: 'TSC-LDS', isActive: true },
          { roleId: teacherRoleId, email: `ld-u-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDU${suffix}`.slice(0, 18), phoneNumber: `0719${String(suffix).slice(-6)}`, firstName: 'Upper', lastName: 'Specialist', isActive: true },
          { roleId: bursarRoleId, email: `ld-br-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDBR${suffix}`.slice(0, 18), phoneNumber: `0717${String(suffix).slice(-6)}`, firstName: 'NoSubj', lastName: 'Bursar', tscNumber: 'TSC-LDBR', isActive: true },
          { roleId: secretaryRoleId, email: `ld-sc-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDSC${suffix}`.slice(0, 18), phoneNumber: `0718${String(suffix).slice(-6)}`, firstName: 'Teach', lastName: 'Secretary', isActive: true },
          { roleId: headRoleId, email: `ld-h-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDH${suffix}`.slice(0, 18), phoneNumber: `0710${String(suffix).slice(-6)}`, firstName: 'Head', lastName: 'Lead', isActive: true },
          { roleId: deputyRoleId, email: `ld-d-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDD${suffix}`.slice(0, 18), phoneNumber: `0713${String(suffix).slice(-6)}`, firstName: 'Deputy', lastName: 'Lead', tscNumber: 'TSC-LDD', isActive: true },
          { roleId: dosRoleId, email: `ld-o-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDO${suffix}`.slice(0, 18), phoneNumber: `0714${String(suffix).slice(-6)}`, firstName: 'Director', lastName: 'Studies', tscNumber: 'TSC-LDO', isActive: true },
        ])
        .returning();
      userIds.push(tA.id, tB.id, tLower.id, tSub.id, tUpperOnly.id, uBursarNoSubj.id, uSecWithSubj.id, head.id, deputy.id, dos.id);

      const [cPP1, cA, cB] = await db
        .insert(s.classes)
        .values([
          { name: `PP1-${suffix}`, levelCategory: 'PPE', numericOrder: 2, classTeacherId: tLower.id },
          { name: `Grade 4-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 7, classTeacherId: tA.id },
          { name: `Grade 5-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 8, classTeacherId: tB.id },
        ])
        .returning();
      classIds.push(cPP1.id, cA.id, cB.id);

      const [subj] = await db
        .insert(s.subjects)
        .values([{ name: 'Mathematics', code: `LDM-${suffix}`.slice(0, 18), levelCategory: 'UPPER_PRIMARY' }])
        .returning();
      subjectIds.push(subj.id);

      const year = 2099;
      const [term] = await db
        .insert(s.academicTerms)
        .values({ year, termNumber: 1, startDate: today, endDate: tomorrow, isCurrent: false })
        .returning();
      termIds.push(term.id);

      const [exam] = await db
        .insert(s.examinations)
        .values({ title: `LD Exam ${suffix}`, termId: term.id, status: 'APPROVED' })
        .returning();
      examIds.push(exam.id);

      const [session] = await db
        .insert(s.examSessions)
        .values({
          examId: exam.id,
          classId: cB.id,
          subjectId: subj.id,
          sessionDate: tomorrow,
          sessionTime: '09:00 - 10:30',
        })
        .returning();

      await db.insert(s.invigilatorAllocations).values({
        examSessionId: session.id,
        classId: cB.id,
        teacherId: tB.id,
      });

      await db.insert(s.userSubjects).values({
        userId: uSecWithSubj.id,
        subjectId: subj.id,
      });

      const [settingsRow] = await db
        .select({ currentAcademicYear: s.systemSettings.currentAcademicYear })
        .from(s.systemSettings)
        .limit(1);
      const activeYear = settingsRow?.currentAcademicYear ?? new Date().getFullYear();
      await db.insert(s.teacherSubjectAllocations).values([
        {
          teacherId: tA.id,
          classId: cA.id,
          subjectId: subj.id,
          academicYear: activeYear,
        },
        {
          teacherId: tUpperOnly.id,
          classId: cB.id,
          subjectId: subj.id,
          academicYear: activeYear,
        },
      ]);

      // Simplified substitute pool eligibility (no TSC gating)
      const formData = await LeaveRequestsService.getFormData();
      assert.ok(
        formData.upperTeachingTeacherIds.includes(tA.id),
        'Grade 4 class/subject teacher must be included in upperTeachingTeacherIds'
      );
      assert.ok(
        formData.upperTeachingTeacherIds.includes(tUpperOnly.id),
        'Non-CT upper subject teacher must be included in upperTeachingTeacherIds'
      );
      assert.ok(
        formData.upperTeachingTeacherIds.includes(tB.id),
        'Grade 5 class teacher (even with 0 subject allocations) must be included in upperTeachingTeacherIds'
      );
      assert.ok(
        formData.lowerTeachingTeacherIds.includes(tLower.id),
        'PP1 class teacher must be included in lowerTeachingTeacherIds'
      );
      assert.ok(
        formData.nonTeachingStaffIds.includes(uBursarNoSubj.id),
        'Bursar with TSC number but no teaching subjects must still be in nonTeachingStaffIds'
      );
      assert.ok(
        !formData.nonTeachingStaffIds.includes(uSecWithSubj.id),
        'Secretary with teaching subjects (no TSC) must NOT be in nonTeachingStaffIds'
      );

      // Leadership and office roles CANNOT be placed on a teacher leave-out sheet
      for (const [label, user] of [
        ['HEAD_TEACHER', head],
        ['DEPUTY_HEAD', deputy],
        ['DOS', dos],
        ['BURSAR', uBursarNoSubj],
        ['SECRETARY', uSecWithSubj],
      ] as const) {
        await assert.rejects(
          () =>
            LeaveRequestsService.createLeaveRequest(
              {
                teacherId: user.id,
                leaveType: 'PERSONAL',
                startDate: today,
                duration: '1 Day',
                reason: `${label} cannot seek leave-out`,
              },
              deputy.id
            ),
          /cannot be placed on a teacher leave-out sheet/i,
          `${label} must be rejected as leave-out applicant`
        );
      }

      // Existing Class Teacher CANNOT stand in for another class
      await assert.rejects(
        () =>
          LeaveRequestsService.createLeaveRequest(
            {
              teacherId: tB.id,
              leaveType: 'PERSONAL',
              startDate: today,
              duration: '1 Day',
              standingInTeacherId: tA.id,
              reason: 'Existing CT cover rejected',
            },
            deputy.id
          ),
        /already the Class Teacher of/i,
        'Existing Class Teacher must be rejected as substitute'
      );

      // Non-teaching Bursar (even with TSC number) CANNOT stand in as Class Teacher
      await assert.rejects(
        () =>
          LeaveRequestsService.createLeaveRequest(
            {
              teacherId: tB.id,
              leaveType: 'PERSONAL',
              startDate: today,
              duration: '1 Day',
              standingInTeacherId: uBursarNoSubj.id,
              reason: 'Non-teaching bursar rejected',
            },
            deputy.id
          ),
        /no allocated teaching subjects/i,
        'Non-teaching Bursar must be rejected as substitute even with TSC number'
      );

      // Secretary with teaching subjects (no TSC) CAN stand in for PP1 / Lower Primary
      // and gains scoped exam workspace access ONLY during active stand-in cover
      invalidateUserSessionCache(uSecWithSubj.id);
      const secToken = jwt.sign(
        { id: uSecWithSubj.id, email: uSecWithSubj.email, roleId: secretaryRoleId, roleName: 'SECRETARY', tokenVersion: uSecWithSubj.tokenVersion ?? 1, permissions: [] },
        env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      const secServer = app.listen(0);
      await new Promise<void>((resolve) => secServer.once('listening', resolve));
      const { port: secPort } = secServer.address() as { port: number };
      const secHeaders = { Authorization: `Bearer ${secToken}` };
      try {
        // Before stand-in: Secretary with no assigned/covered class or subject allocations is blocked
        assert.equal(
          (await fetch(`http://127.0.0.1:${secPort}/api/examinations/class-workspace/${cPP1.id}/summative-reports`, { headers: secHeaders })).status,
          403,
          'Non-teaching Secretary must be blocked from summative reports'
        );
        assert.equal(
          (await fetch(`http://127.0.0.1:${secPort}/api/mark-submissions/classes-overview?examId=${exam.id}`, { headers: secHeaders })).status,
          403,
          'Non-teaching Secretary must be blocked from mark submissions overview'
        );

        const secCoverLeave = await LeaveRequestsService.createLeaveRequest(
          {
            teacherId: tLower.id,
            leaveType: 'PERSONAL',
            startDate: today,
            duration: '1 Day',
            standingInTeacherId: uSecWithSubj.id,
            reason: 'Secretary with teaching subjects covering PP1',
          },
          deputy.id
        );
        leaveIds.push(secCoverLeave.id);
        assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(uSecWithSubj.id, cPP1.id), true);

        // During active PP1 stand-in: covered class exam pages return 200; uncovered class & schoolwide stay 403
        const secReportsRes = await fetch(`http://127.0.0.1:${secPort}/api/examinations/class-workspace/${cPP1.id}/summative-reports`, { headers: secHeaders });
        assert.equal(secReportsRes.status, 200, 'Stand-in Secretary must access summative reports for covered class');
        const secOverviewRes = await fetch(`http://127.0.0.1:${secPort}/api/mark-submissions/classes-overview?examId=${exam.id}`, { headers: secHeaders });
        assert.equal(secOverviewRes.status, 200, 'Stand-in Secretary must access mark submissions overview for covered class');
        assert.equal(
          (await fetch(`http://127.0.0.1:${secPort}/api/examinations/class-workspace/${cB.id}`, { headers: secHeaders })).status,
          403,
          'Stand-in Secretary must be blocked from uncovered class workspace'
        );
        assert.equal(
          (await fetch(`http://127.0.0.1:${secPort}/api/examinations/schoolwide-overview`, { headers: secHeaders })).status,
          403,
          'Stand-in Secretary must remain blocked from schoolwide exam overview'
        );

        await LeaveRequestsService.markReportedBack(secCoverLeave.id, deputy.id);
        assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tLower.id, cPP1.id), true);

        // After return: access is revoked again
        assert.equal(
          (await fetch(`http://127.0.0.1:${secPort}/api/examinations/class-workspace/${cPP1.id}/summative-reports`, { headers: secHeaders })).status,
          403,
          'Secretary must lose exam workspace access after stand-in ends'
        );
      } finally {
        await closeHttpServer(secServer);
      }

      // Non-CT upper timetable teacher CANNOT stand in for PP1 / lower primary
      await assert.rejects(
        () =>
          LeaveRequestsService.createLeaveRequest(
            {
              teacherId: tLower.id,
              leaveType: 'PERSONAL',
              startDate: today,
              duration: '1 Day',
              standingInTeacherId: tUpperOnly.id,
              reason: 'Lower covered by upper specialist test',
            },
            deputy.id
          ),
        /scheduled on the Grades 4–9 timetable/i,
        'Non-CT upper timetable teacher must be rejected as PP1 substitute'
      );

      // Upper timetable teacher CANNOT stand in for PP1 / lower primary
      await assert.rejects(
        () =>
          LeaveRequestsService.createLeaveRequest(
            {
              teacherId: tLower.id,
              leaveType: 'PERSONAL',
              startDate: today,
              duration: '1 Day',
              standingInTeacherId: tA.id,
              reason: 'Lower covered by upper test',
            },
            deputy.id
          ),
        /already the Class Teacher of|scheduled on the Grades 4–9 timetable/i,
        'Upper timetable teacher must be rejected as PP1 substitute'
      );

      // Lower primary teacher CANNOT stand in for Grade 5 / upper primary
      await assert.rejects(
        () =>
          LeaveRequestsService.createLeaveRequest(
            {
              teacherId: tB.id,
              leaveType: 'PERSONAL',
              startDate: today,
              duration: '1 Day',
              standingInTeacherId: tLower.id,
              reason: 'Upper covered by lower test',
            },
            deputy.id
          ),
        /already the Class Teacher of|Pre-Primary\/Lower Primary/i,
        'Lower primary teacher must be rejected as Grade 5 substitute'
      );

      // Baseline Deputy Dashboard leave count excludes already-returned leave
      const dashBefore = await DashboardService.getDeputyOverview();
      assert.equal(dashBefore.staffOnLeaveToday, 0, 'Returned leave must not be counted in staffOnLeaveToday');

      // tB (Class Teacher of cB) takes a 2-day leave starting today, covered by eligible non-CT tSub
      const createdLeave = await LeaveRequestsService.createLeaveRequest(
        {
          teacherId: tB.id,
          leaveType: 'PERSONAL',
          startDate: today,
          duration: '2 Days',
          standingInTeacherId: tSub.id,
          reason: 'Conference attendance',
        },
        deputy.id
      );
      leaveIds.push(createdLeave.id);

      assert.equal(createdLeave.endDate, twoDaysLater, '2 Days leave should compute endDate as startDate + 2 days');
      assert.equal(createdLeave.invigilationConflicts.length, 1, 'Expected 1 overlapping invigilation conflict');
      assert.equal(createdLeave.invigilationConflicts[0].examId, exam.id);
      assert.equal(createdLeave.invigilationConflicts[0].sessionDate, tomorrow);

      // tSub must have effective Class Teacher authority over cB; tA keeps cA
      assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tA.id, cA.id), true);
      assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tSub.id, cB.id), true);

      // Workstation for tSub returns managedClasses containing covered class cB
      const workstation = await TeacherService.getTeacherWorkstation(tSub.id);
      assert.equal(workstation.managedClasses.length, 1, 'Expected covered class cB for tSub');
      const coverEntry = workstation.managedClasses.find((mc: any) => mc.classId === cB.id);
      assert.equal(coverEntry?.isStandingIn, true);
      assert.equal(coverEntry?.standingInFor, 'Bravo Absent');

      // Class learners endpoint works for tSub on cB
      const actorSub = { id: tSub.id, email: tSub.email, roleName: 'TEACHER', roleId: teacherRoleId, firstName: tSub.firstName, lastName: tSub.lastName };
      const learnersB = await TeacherService.getClassLearners(tSub.id, cB.id, actorSub as any);
      assert.equal(learnersB.class.id, cB.id);
      assert.equal(learnersB.managedClasses.length, 1);

      // ClassWorkspaceService grants full access to tSub for cB
      const accessB = await ClassWorkspaceService.resolveUserScope(actorSub as any, cB.id);
      assert.equal(accessB.isAssignedClassTeacher, true);

      // Verify DoS received invigilation conflict notification via Postgres trigger
      const [dosAlert] = await client`SELECT title, href, action_label FROM staff_notifications
        WHERE recipient_id=${dos.id} AND title='Exam invigilation conflict'`;
      assert.ok(dosAlert, 'Expected DoS invigilation conflict notification');
      assert.equal(dosAlert.href, `/exams?examId=${exam.id}`);
      assert.equal(dosAlert.action_label, 'Reassign invigilator');

      // tB is currently on active approved leave, so tB must NOT retain effective Class Teacher authority
      assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tB.id, cB.id), false);
      const dashDuring = await DashboardService.getDeputyOverview();
      assert.equal(dashDuring.staffOnLeaveToday, 1, 'Unreturned active leave must be counted in staffOnLeaveToday');
      assert.equal(dashDuring.staffOnLeaveTodayCount, 1);

      // HTTP lockdown: tB can only hit /api/auth/me and /api/leave-requests/my-active
      invalidateUserSessionCache(tB.id);
      const tokenB = jwt.sign(
        { id: tB.id, email: tB.email, roleId: teacherRoleId, roleName: 'TEACHER', tokenVersion: tB.tokenVersion ?? 1, permissions: [] },
        env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      const server = app.listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const { port } = server.address() as { port: number };
      const headers = { Authorization: `Bearer ${tokenB}` };

      try {
        const meRes = await fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers });
        assert.equal(meRes.status, 200);
        const meBody = await meRes.json() as any;
        assert.equal(meBody.data?.isOnLeave, true);
        assert.equal(meBody.data?.activeLeaveId, createdLeave.id);

        const activeLeaveRes = await fetch(`http://127.0.0.1:${port}/api/leave-requests/my-active`, { headers });
        assert.equal(activeLeaveRes.status, 200);
        const activeLeaveBody = await activeLeaveRes.json() as any;
        assert.equal(activeLeaveBody.data?.request?.endDate, twoDaysLater);
        assert.equal(activeLeaveBody.data?.standingInTeacher?.id, tSub.id);

        for (const blockedPath of [
          '/api/teacher/workstation',
          `/api/attendance/classes/${cB.id}/register`,
          '/api/notifications',
        ]) {
          const blockedRes = await fetch(`http://127.0.0.1:${port}${blockedPath}`, { headers });
          assert.equal(blockedRes.status, 403, `Expected 403 for on-leave access to ${blockedPath}`);
          const blockedBody = await blockedRes.json() as any;
          assert.equal(blockedBody.code, 'ON_LEAVE_RESTRICTED');
        }

        // Wait briefly for non-blocking audit log inserts to finish
        await new Promise((resolve) => setTimeout(resolve, 150));
        const auditRows = await client`
          SELECT action, entity_id, new_values FROM audit_logs
          WHERE actor_id = ${tB.id} AND action = 'ON_LEAVE_BLOCKED_ACCESS'
        `;
        assert.ok(auditRows.length >= 3, `Expected at least 3 ON_LEAVE_BLOCKED_ACCESS audit rows, got ${auditRows.length}`);

        // Marking tB reported back ends cover for cB, unlocks tB immediately, and keeps cA intact
        await LeaveRequestsService.markReportedBack(createdLeave.id, deputy.id);
        const dashAfter = await DashboardService.getDeputyOverview();
        assert.equal(dashAfter.staffOnLeaveToday, 0, 'staffOnLeaveToday must return to 0 immediately after markReportedBack');
        assert.equal(dashAfter.staffOnLeaveTodayCount, 0);
        assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tA.id, cA.id), true);
        assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tSub.id, cB.id), false);
        assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tB.id, cB.id), true);
        const afterWorkstation = await TeacherService.getTeacherWorkstation(tSub.id);
        assert.equal(afterWorkstation.managedClasses.length, 0);

        const meAfterRes = await fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers });
        assert.equal(meAfterRes.status, 200);
        const meAfterBody = await meAfterRes.json() as any;
        assert.equal(meAfterBody.data?.isOnLeave, false);

        const unlockedRes = await fetch(`http://127.0.0.1:${port}/api/teacher/workstation`, { headers });
        assert.equal(unlockedRes.status, 200, 'Expected workstation access restored immediately after return recorded');
      } finally {
        await closeHttpServer(server);
      }
    } finally {
      if (userIds.length) {
        await client`DELETE FROM audit_logs WHERE actor_id = ANY(${userIds}::uuid[])`;
      }
      if (leaveIds.length) {
        await db.delete(s.teacherLeaveRequests).where(s.inArray(s.teacherLeaveRequests.id, leaveIds));
      }
      if (examIds.length) {
        await db.delete(s.examinations).where(s.inArray(s.examinations.id, examIds));
      }
      if (termIds.length) {
        await db.delete(s.academicTerms).where(s.inArray(s.academicTerms.id, termIds));
      }
      if (classIds.length) {
        await db.delete(s.teacherSubjectAllocations).where(s.inArray(s.teacherSubjectAllocations.classId, classIds));
        await db.delete(s.classes).where(s.inArray(s.classes.id, classIds));
      }
      if (subjectIds.length) {
        await db.delete(s.userSubjects).where(s.inArray(s.userSubjects.subjectId, subjectIds));
        await db.delete(s.subjects).where(s.inArray(s.subjects.id, subjectIds));
      }
      if (userIds.length) {
        await client`DELETE FROM staff_notifications WHERE recipient_id = ANY(${userIds}::uuid[])`;
        await db.delete(s.users).where(s.inArray(s.users.id, userIds));
      }
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end({ timeout: 2 });
      await releaseLock();
    }
  }
);

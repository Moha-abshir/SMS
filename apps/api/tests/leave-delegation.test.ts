import { test } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import * as s from '@school/shared';
import { db } from '../src/config/db.js';
import { LeaveRequestsService } from '../src/modules/leave-requests/leaveRequests.service.js';
import { TeacherService } from '../src/modules/teacher/teacher.service.js';
import { ClassWorkspaceService } from '../src/modules/exams/class-workspace.service.js';
import { initializeNotificationSchema } from '../src/modules/notifications/notifications.schema.js';

const testDbUrl = process.env.LEAVE_TEST_DATABASE_URL || process.env.SECURITY_TEST_DATABASE_URL;

test(
  'stand-in delegation supports existing class teachers, multi-day endDate, and invigilation conflict reporting',
  { skip: !testDbUrl, timeout: 60000 },
  async () => {
    const client = postgres(testDbUrl!, { max: 4 });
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
      const deputyRoleId = await ensureRole('DEPUTY_HEAD');
      const dosRoleId = await ensureRole('DOS');

      const [tA, tB, deputy, dos] = await db
        .insert(s.users)
        .values([
          { roleId: teacherRoleId, email: `ld-a-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDA${suffix}`.slice(0, 18), phoneNumber: `0711${String(suffix).slice(-6)}`, firstName: 'Alpha', lastName: 'Cover', tscNumber: 'TSC-LDA', isActive: true },
          { roleId: teacherRoleId, email: `ld-b-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDB${suffix}`.slice(0, 18), phoneNumber: `0712${String(suffix).slice(-6)}`, firstName: 'Bravo', lastName: 'Absent', tscNumber: 'TSC-LDB', isActive: true },
          { roleId: deputyRoleId, email: `ld-d-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDD${suffix}`.slice(0, 18), phoneNumber: `0713${String(suffix).slice(-6)}`, firstName: 'Deputy', lastName: 'Lead', tscNumber: 'TSC-LDD', isActive: true },
          { roleId: dosRoleId, email: `ld-o-${suffix}@test.local`, passwordHash: 'x', nationalId: `LDO${suffix}`.slice(0, 18), phoneNumber: `0714${String(suffix).slice(-6)}`, firstName: 'Director', lastName: 'Studies', tscNumber: 'TSC-LDO', isActive: true },
        ])
        .returning();
      userIds.push(tA.id, tB.id, deputy.id, dos.id);

      const [cA, cB] = await db
        .insert(s.classes)
        .values([
          { name: `Grade 4-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 7, classTeacherId: tA.id },
          { name: `Grade 5-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 8, classTeacherId: tB.id },
        ])
        .returning();
      classIds.push(cA.id, cB.id);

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

      // tB (Class Teacher of cB) takes a 2-day leave starting today, covered by tA (already Class Teacher of cA)
      const createdLeave = await LeaveRequestsService.createLeaveRequest(
        {
          teacherId: tB.id,
          leaveType: 'PERSONAL',
          startDate: today,
          duration: '2 Days',
          standingInTeacherId: tA.id,
          reason: 'Conference attendance',
        },
        deputy.id
      );
      leaveIds.push(createdLeave.id);

      assert.equal(createdLeave.endDate, twoDaysLater, '2 Days leave should compute endDate as startDate + 2 days');
      assert.equal(createdLeave.invigilationConflicts.length, 1, 'Expected 1 overlapping invigilation conflict');
      assert.equal(createdLeave.invigilationConflicts[0].examId, exam.id);
      assert.equal(createdLeave.invigilationConflicts[0].sessionDate, tomorrow);

      // tA must have effective Class Teacher authority over BOTH cA and cB
      assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tA.id, cA.id), true);
      assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tA.id, cB.id), true);

      // Workstation returns managedClasses with BOTH own class and standing-in class
      const workstation = await TeacherService.getTeacherWorkstation(tA.id);
      assert.equal(workstation.managedClasses.length, 2, 'Expected both own class and covered class');
      const ownEntry = workstation.managedClasses.find((mc: any) => mc.classId === cA.id);
      const coverEntry = workstation.managedClasses.find((mc: any) => mc.classId === cB.id);
      assert.equal(ownEntry?.isStandingIn, false);
      assert.equal(coverEntry?.isStandingIn, true);
      assert.equal(coverEntry?.standingInFor, 'Bravo Absent');

      // Class learners endpoint works for BOTH cA and cB
      const actor = { id: tA.id, email: tA.email, roleName: 'TEACHER', roleId: teacherRoleId, firstName: tA.firstName, lastName: tA.lastName };
      const learnersA = await TeacherService.getClassLearners(tA.id, cA.id, actor as any);
      const learnersB = await TeacherService.getClassLearners(tA.id, cB.id, actor as any);
      assert.equal(learnersA.class.id, cA.id);
      assert.equal(learnersB.class.id, cB.id);
      assert.equal(learnersB.managedClasses.length, 2);

      // ClassWorkspaceService grants full access to BOTH classes
      const accessA = await ClassWorkspaceService.resolveUserScope(actor as any, cA.id);
      const accessB = await ClassWorkspaceService.resolveUserScope(actor as any, cB.id);
      assert.equal(accessA.isAssignedClassTeacher, true);
      assert.equal(accessB.isAssignedClassTeacher, true);

      // Verify DoS received invigilation conflict notification via Postgres trigger
      const [dosAlert] = await client`SELECT title, href, action_label FROM staff_notifications
        WHERE recipient_id=${dos.id} AND title='Exam invigilation conflict'`;
      assert.ok(dosAlert, 'Expected DoS invigilation conflict notification');
      assert.equal(dosAlert.href, `/exams?examId=${exam.id}`);
      assert.equal(dosAlert.action_label, 'Reassign invigilator');

      // Marking tB reported back ends cover for cB while keeping cA intact
      await LeaveRequestsService.markReportedBack(createdLeave.id, deputy.id);
      assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tA.id, cA.id), true);
      assert.equal(await LeaveRequestsService.isEffectiveClassTeacher(tA.id, cB.id), false);
      const afterWorkstation = await TeacherService.getTeacherWorkstation(tA.id);
      assert.equal(afterWorkstation.managedClasses.length, 1);
      assert.equal(afterWorkstation.managedClasses[0].classId, cA.id);
    } finally {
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
        await db.delete(s.classes).where(s.inArray(s.classes.id, classIds));
      }
      if (subjectIds.length) {
        await db.delete(s.subjects).where(s.inArray(s.subjects.id, subjectIds));
      }
      if (userIds.length) {
        await client`DELETE FROM staff_notifications WHERE recipient_id = ANY(${userIds}::uuid[])`;
        await db.delete(s.users).where(s.inArray(s.users.id, userIds));
      }
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end();
    }
  }
);

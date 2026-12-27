import { test } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import * as s from '@school/shared';
import { db } from '../src/config/db.js';
import { TimetableService } from '../src/modules/timetable/timetable.service.js';
import { TimetableController } from '../src/modules/timetable/timetable.controller.js';
import timetableRouter from '../src/modules/timetable/timetable.routes.js';
import { initializeNotificationSchema } from '../src/modules/notifications/notifications.schema.js';
import { acquireSecurityDbLock } from './helpers/securityDbLock.js';

const testDbUrl = process.env.TIMETABLE_TEST_DATABASE_URL || process.env.SECURITY_TEST_DATABASE_URL;

test(
  'timetable manual swaps protect double lessons and detect clock-time overlaps',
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

    const year = 2099;
    const term = 2;
    let roleId = '';
    const userIds: string[] = [];
    const classIds: string[] = [];
    const subjectIds: string[] = [];

    try {
      await initializeNotificationSchema();
      const [existingRole] = await db.select().from(s.roles).where(s.eq(s.roles.name, 'TEACHER')).limit(1);
      if (existingRole) {
        roleId = existingRole.id;
      } else {
        const [createdRole] = await db.insert(s.roles).values({ name: 'TEACHER' }).returning();
        roleId = createdRole.id;
      }

      const [t1, t2, t3] = await db
        .insert(s.users)
        .values([
          {
            roleId,
            email: `tt-swap-1-${Date.now()}@test.local`,
            passwordHash: 'fixture-only',
            nationalId: 'TTSWAP1',
            phoneNumber: '0700000011',
            firstName: 'Swap',
            lastName: 'One',
          },
          {
            roleId,
            email: `tt-swap-2-${Date.now()}@test.local`,
            passwordHash: 'fixture-only',
            nationalId: 'TTSWAP2',
            phoneNumber: '0700000012',
            firstName: 'Swap',
            lastName: 'Two',
          },
          {
            roleId,
            email: `tt-swap-3-${Date.now()}@test.local`,
            passwordHash: 'fixture-only',
            nationalId: 'TTSWAP3',
            phoneNumber: '0700000013',
            firstName: 'Swap',
            lastName: 'Three',
          },
        ])
        .returning();
      userIds.push(t1.id, t2.id, t3.id);

      const [clsA, clsB] = await db
        .insert(s.classes)
        .values([
          { name: `TT Grade A ${Date.now()}`, numericOrder: 901, levelCategory: 'UPPER_PRIMARY' },
          { name: `TT Grade B ${Date.now()}`, numericOrder: 902, levelCategory: 'UPPER_PRIMARY' },
        ])
        .returning();
      classIds.push(clsA.id, clsB.id);

      const [subSci, subMath, subEng] = await db
        .insert(s.subjects)
        .values([
          { name: 'TT Science', code: `TTSCI-${Date.now()}`, levelCategory: 'UPPER_PRIMARY' },
          { name: 'TT Math', code: `TTMAT-${Date.now()}`, levelCategory: 'UPPER_PRIMARY' },
          { name: 'TT English', code: `TTENG-${Date.now()}`, levelCategory: 'UPPER_PRIMARY' },
        ])
        .returning();
      subjectIds.push(subSci.id, subMath.id, subEng.id);

      // Save matching timetable settings for 2099 Term 2 with Morning Tea Break at 10:00–10:30
      await TimetableService.saveConfig({
        academicYear: year,
        term,
        schoolDays: ['MONDAY', 'TUESDAY'],
        startTime: '08:00',
        endTime: '12:30',
        lessonDurationMinutes: 40,
        breaks: [
          { id: 'tea', name: 'Morning Break', startTime: '10:00', endTime: '10:30', days: ['ALL'] },
        ],
        coCurriculars: [],
        subjectRequirements: {},
        teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0, specialStaffLimits: {} },
      });

      // Seed Class A:
      // Mon P1–P2 (08:00–08:40, 08:40–09:20): Double Science (t1)
      // Tue P1–P2 (08:00–08:40, 08:40–09:20): Two single lessons (Math t2, English t3)
      // Tue P3–P4 (09:20–10:00, 10:30–11:10): Separated by Morning Break!
      // Also seed Class B with t2 on Mon P5 at 08:15–08:55 (shifted periodIndex, overlapping clock time with Mon P1!)
      const [dbl1, dbl2, tueP1, tueP2, tueP3, tueP4] = await db
        .insert(s.timetableSlots)
        .values([
          {
            academicYear: year, term, classId: clsA.id, subjectId: subSci.id, teacherId: t1.id,
            dayOfWeek: 'MONDAY', periodIndex: 1, startTime: '08:00', endTime: '08:40',
            isDoubleLesson: true, doubleLessonPart: 1,
          },
          {
            academicYear: year, term, classId: clsA.id, subjectId: subSci.id, teacherId: t1.id,
            dayOfWeek: 'MONDAY', periodIndex: 2, startTime: '08:40', endTime: '09:20',
            isDoubleLesson: true, doubleLessonPart: 2,
          },
          {
            academicYear: year, term, classId: clsA.id, subjectId: subMath.id, teacherId: t2.id,
            dayOfWeek: 'TUESDAY', periodIndex: 1, startTime: '08:00', endTime: '08:40',
            isDoubleLesson: false,
          },
          {
            academicYear: year, term, classId: clsA.id, subjectId: subEng.id, teacherId: t3.id,
            dayOfWeek: 'TUESDAY', periodIndex: 2, startTime: '08:40', endTime: '09:20',
            isDoubleLesson: false,
          },
          {
            academicYear: year, term, classId: clsA.id, subjectId: subMath.id, teacherId: t3.id,
            dayOfWeek: 'TUESDAY', periodIndex: 3, startTime: '09:20', endTime: '10:00',
            isDoubleLesson: false,
          },
          {
            academicYear: year, term, classId: clsA.id, subjectId: subEng.id, teacherId: t3.id,
            dayOfWeek: 'TUESDAY', periodIndex: 4, startTime: '10:30', endTime: '11:10',
            isDoubleLesson: false,
          },
          // Class B overlapping clock time with Mon P1 (08:00–08:40) even though periodIndex=5
          {
            academicYear: year, term, classId: clsB.id, subjectId: subMath.id, teacherId: t2.id,
            dayOfWeek: 'MONDAY', periodIndex: 5, startTime: '08:15', endTime: '08:55',
            isDoubleLesson: false,
          },
        ])
        .returning();

      // 1. Single-into-double swap MUST be rejected even with force=true
      await assert.rejects(
        () => TimetableService.swapSlots(tueP1.id, dbl1.id, true),
        /Cannot split a double lesson/i
      );

      // 2. Double swap onto break-straddling Tue P3/P4 MUST be rejected
      await assert.rejects(
        () => TimetableService.swapSlots(dbl1.id, tueP3.id, false),
        /without crossing a break/i
      );

      // 3. Compatible swaps for single tueP1 should mark double dbl1 as nonOverridable CONFLICT
      const singleCompat = await TimetableService.getCompatibleSwaps(tueP1.id);
      const dblCandidate = singleCompat.candidates.find((c) => c.slotId === dbl1.id);
      assert.equal(dblCandidate?.status, 'CONFLICT');
      assert.equal(dblCandidate?.nonOverridable, true);

      // 4. Compatible swaps for double dbl1 onto Tue P1 should detect t2's overlapping clock time on Mon 08:15–08:55!
      const doubleCompat = await TimetableService.getCompatibleSwaps(dbl1.id);
      const tueP1Cand = doubleCompat.candidates.find((c) => c.slotId === tueP1.id);
      assert.equal(tueP1Cand?.status, 'CONFLICT', 'Clock-time overlap should flag conflict even when periodIndex differs');

      // 5. Remove Class B overlap, then perform paired double swap dbl1 ↔ tueP1/tueP2
      await db.delete(s.timetableSlots).where(s.and(s.eq(s.timetableSlots.classId, clsB.id), s.eq(s.timetableSlots.academicYear, year)));
      const swapRes = await TimetableService.swapSlots(dbl1.id, tueP1.id, false);
      assert.equal(swapRes.success, true);

      const updated = await db
        .select()
        .from(s.timetableSlots)
        .where(s.and(s.eq(s.timetableSlots.classId, clsA.id), s.eq(s.timetableSlots.academicYear, year), s.eq(s.timetableSlots.term, term)));

      const newDbl1 = updated.find((r) => r.id === dbl1.id)!;
      const newDbl2 = updated.find((r) => r.id === dbl2.id)!;
      assert.equal(newDbl1.dayOfWeek, 'TUESDAY');
      assert.equal(newDbl1.periodIndex, 1);
      assert.equal(newDbl2.dayOfWeek, 'TUESDAY');
      assert.equal(newDbl2.periodIndex, 2);
      assert.equal(newDbl1.endTime, newDbl2.startTime);

      const newTueP1 = updated.find((r) => r.id === tueP1.id)!;
      const newTueP2 = updated.find((r) => r.id === tueP2.id)!;
      assert.equal(newTueP1.dayOfWeek, 'MONDAY');
      assert.equal(newTueP1.periodIndex, 1);
      assert.equal(newTueP2.dayOfWeek, 'MONDAY');
      assert.equal(newTueP2.periodIndex, 2);

      // Avoid unused var warning
      assert.ok(tueP4.id);
    } finally {
      await db.delete(s.timetableSlots).where(s.and(s.eq(s.timetableSlots.academicYear, year), s.eq(s.timetableSlots.term, term))).catch(() => {});
      await db.delete(s.timetableSettings).where(s.and(s.eq(s.timetableSettings.academicYear, year), s.eq(s.timetableSettings.term, term))).catch(() => {});
      if (classIds.length > 0) await db.delete(s.classes).where(s.inArray(s.classes.id, classIds)).catch(() => {});
      if (subjectIds.length > 0) await db.delete(s.subjects).where(s.inArray(s.subjects.id, subjectIds)).catch(() => {});
      if (userIds.length > 0) await db.delete(s.users).where(s.inArray(s.users.id, userIds)).catch(() => {});
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end({ timeout: 2 });
      await releaseLock();
    }
  }
);

test(
  'separate-level timetable audit regressions: clock-time swaps, validateMovement, mixed-level breaks, RBAC, and config validation',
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

    const year = 2098;
    const term = 3;
    const userIds: string[] = [];
    const classIds: string[] = [];
    const subjectIds: string[] = [];

    const mockRes = () => {
      const state: { statusCode: number; body: any } = { statusCode: 200, body: null };
      return {
        state,
        status(code: number) {
          state.statusCode = code;
          return this;
        },
        json(payload: any) {
          state.body = payload;
          return this;
        },
      };
    };

    try {
      await initializeNotificationSchema();
      const [existingRole] = await db.select().from(s.roles).where(s.eq(s.roles.name, 'TEACHER')).limit(1);
      const roleId = existingRole
        ? existingRole.id
        : (await db.insert(s.roles).values({ name: 'TEACHER' }).returning())[0].id;

      const stamp = Date.now();
      const [tA, tB] = await db
        .insert(s.users)
        .values([
          {
            roleId,
            email: `tt-audit-a-${stamp}@test.local`,
            passwordHash: 'fixture-only',
            nationalId: `TTA${String(stamp).slice(-6)}`,
            phoneNumber: '0700000021',
            firstName: 'Audit',
            lastName: 'TeacherA',
          },
          {
            roleId,
            email: `tt-audit-b-${stamp}@test.local`,
            passwordHash: 'fixture-only',
            nationalId: `TTB${String(stamp).slice(-6)}`,
            phoneNumber: '0700000022',
            firstName: 'Audit',
            lastName: 'TeacherB',
          },
        ])
        .returning();
      userIds.push(tA.id, tB.id);

      const [clsUp, clsJss] = await db
        .insert(s.classes)
        .values([
          { name: `Audit UP ${stamp}`, numericOrder: 911, levelCategory: 'UPPER_PRIMARY' },
          { name: `Audit JSS ${stamp}`, numericOrder: 912, levelCategory: 'JUNIOR' },
        ])
        .returning();
      classIds.push(clsUp.id, clsJss.id);

      const [subUp, subJss] = await db
        .insert(s.subjects)
        .values([
          { name: 'Audit UP Math', code: `AUPM-${stamp}`, levelCategory: 'UPPER_PRIMARY' },
          { name: 'Audit JSS Math', code: `AJSSM-${stamp}`, levelCategory: 'JUNIOR' },
        ])
        .returning();
      subjectIds.push(subUp.id, subJss.id);

      // 5a. Friday dismissal earlier than afternoon return time MUST be rejected
      await assert.rejects(
        () =>
          TimetableService.saveConfig({
            academicYear: year,
            term,
            schoolDays: ['MONDAY', 'FRIDAY'],
            startTime: '08:00',
            lessonDurationMinutes: 40,
            fridaySchedule: {
              isSpecial: true,
              jummahBreakStart: '12:30',
              afternoonReturnTime: '14:00',
              afternoonDismissalTime: '13:30',
            },
          }),
        /dismissal time/i
      );

      // 5b. Separate-mode 20:00 cap validation when lessonsPerDay and subjectRequirements are omitted
      await assert.rejects(
        () =>
          TimetableService.saveConfig({
            academicYear: year,
            term,
            schoolDays: ['MONDAY'],
            startTime: '08:00',
            lessonDurationMinutes: 40,
            levelSchedules: {
              useLevelSpecificDurations: true,
              UPPER_PRIMARY: { lessonDurationMinutes: 35, endTime: '14:00' },
              JUNIOR: { lessonDurationMinutes: 40, endTime: '20:30' },
            },
          }),
        /20:00/i
      );

      // 5c. First-time insert WITHOUT `breaks` succeeds and defaults breaks to []
      const createdCfg = await TimetableService.saveConfig({
        academicYear: year,
        term,
        schoolDays: ['MONDAY', 'TUESDAY'],
        startTime: '08:00',
        lessonDurationMinutes: 40,
        coCurriculars: [],
        subjectRequirements: {},
        levelSchedules: {
          useLevelSpecificDurations: true,
          UPPER_PRIMARY: { lessonDurationMinutes: 35, lessonsPerDay: 8 },
          JUNIOR: { lessonDurationMinutes: 40, lessonsPerDay: 8 },
        },
        teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0, specialStaffLimits: {} },
      });
      assert.ok(Array.isArray(createdCfg.breaks), 'First-time saveConfig without breaks should persist an array');

      // 1. Mixed-level swap with SAME periodIndex (P2) at NON-overlapping clock times succeeds:
      // In UP (35m): P1=08:00-08:35, P2=08:35-09:10
      // In JSS (40m): P1=08:00-08:40, P2=08:40-09:20
      // Seed tA teaching UP P2 at 08:35-09:10 AND tA moving JSS slot to P2 at 09:15-09:55 (non-overlapping clock time!)
      const [upMonP2, jssMonP1, jssMonP2] = await db
        .insert(s.timetableSlots)
        .values([
          {
            academicYear: year, term, classId: clsUp.id, subjectId: subUp.id, teacherId: tA.id,
            dayOfWeek: 'MONDAY', periodIndex: 2, startTime: '08:35', endTime: '09:10',
            isDoubleLesson: false,
          },
          {
            academicYear: year, term, classId: clsJss.id, subjectId: subJss.id, teacherId: tA.id,
            dayOfWeek: 'MONDAY', periodIndex: 1, startTime: '08:00', endTime: '08:40',
            isDoubleLesson: false,
          },
          {
            academicYear: year, term, classId: clsJss.id, subjectId: subJss.id, teacherId: tB.id,
            dayOfWeek: 'MONDAY', periodIndex: 2, startTime: '09:15', endTime: '09:55',
            isDoubleLesson: false,
          },
        ])
        .returning();

      const samePeriodValidation = await TimetableService.validateMovement(
        jssMonP1.id,
        'MONDAY',
        2,
        jssMonP2.id,
        '09:15',
        '09:55'
      );
      assert.equal(
        samePeriodValidation.hasConflict,
        false,
        'Same periodIndex with non-overlapping clock times must NOT report a teacher clash'
      );

      const compat = await TimetableService.getCompatibleSwaps(jssMonP1.id);
      const candP2 = compat.candidates.find((c) => c.slotId === jssMonP2.id);
      assert.notEqual(
        candP2?.status,
        'CONFLICT',
        'getCompatibleSwaps must allow same periodIndex when clock times do not overlap'
      );

      const swapOk = await TimetableService.swapSlots(jssMonP1.id, jssMonP2.id, false);
      assert.equal(swapOk.success, true);

      // Move jssMonP1 back to Mon P1 (08:00-08:40) so we can test validateMovement without explicit times
      await TimetableService.swapSlots(jssMonP1.id, jssMonP2.id, false);

      // 2. validateMovement WITHOUT explicit targetStartTime/targetEndTime resolves JSS grid times
      // (JSS Mon P2 = 08:40-09:20) and catches overlap with tA's UP Mon P3 (09:10-09:45) even though periodIndex differs!
      await db.delete(s.timetableSlots).where(s.eq(s.timetableSlots.id, upMonP2.id));
      const [upMonP3] = await db
        .insert(s.timetableSlots)
        .values([
          {
            academicYear: year, term, classId: clsUp.id, subjectId: subUp.id, teacherId: tA.id,
            dayOfWeek: 'MONDAY', periodIndex: 3, startTime: '09:10', endTime: '09:45',
            isDoubleLesson: false,
          },
        ])
        .returning();
      assert.ok(upMonP3.id);

      const inferredOverlap = await TimetableService.validateMovement(jssMonP1.id, 'MONDAY', 2);
      assert.equal(
        inferredOverlap.hasConflict,
        true,
        'validateMovement without explicit targetStartTime/EndTime must resolve grid times and catch cross-level overlap'
      );
      assert.match(
        inferredOverlap.message || '',
        /Period 3.*overlaps 08:40–09:20/,
        'Expected conflict message to report cross-level Period 3 overlap with inferred JSS P2 time'
      );

      // 3a. getTeacherTimetable retains isMixedLevelSchedule=true after toggling useLevelSpecificDurations OFF
      await TimetableService.saveConfig({
        academicYear: year,
        term,
        schoolDays: ['MONDAY', 'TUESDAY'],
        startTime: '08:00',
        lessonDurationMinutes: 40,
        breaks: [],
        coCurriculars: [],
        subjectRequirements: {},
        levelSchedules: {
          useLevelSpecificDurations: false,
          lessonsPerDay: 9,
          UPPER_PRIMARY: { lessonDurationMinutes: 40, lessonsPerDay: 9 },
          JUNIOR: { lessonDurationMinutes: 40, lessonsPerDay: 9 },
        },
        teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0, specialStaffLimits: {} },
      });

      const teacherTtToggleOff = await TimetableService.getTeacherTimetable(tA.id, year, term);
      assert.equal(
        teacherTtToggleOff.isMixedLevelSchedule,
        true,
        'Existing mixed-level slots (35m UP + 40m JSS) must keep isMixedLevelSchedule=true even when toggle is off'
      );

      // 3b. When UPPER_PRIMARY ends later than JUNIOR, breaks after JUNIOR dismissal are still merged into periodsGrid
      await TimetableService.saveConfig({
        academicYear: year,
        term,
        schoolDays: ['MONDAY', 'TUESDAY'],
        startTime: '08:00',
        lessonDurationMinutes: 40,
        breaks: [
          { id: 'late-break', name: 'Afternoon Tea', startTime: '13:30', endTime: '13:45', days: ['MONDAY'] },
        ],
        coCurriculars: [],
        subjectRequirements: {},
        levelSchedules: {
          useLevelSpecificDurations: true,
          UPPER_PRIMARY: { lessonDurationMinutes: 45, lessonsPerDay: 9 },
          JUNIOR: { lessonDurationMinutes: 35, lessonsPerDay: 8 }, // ends 12:40 (before Afternoon Tea)
        },
        teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0, specialStaffLimits: {} },
      });

      const teacherTt = await TimetableService.getTeacherTimetable(tA.id, year, term);
      assert.equal(teacherTt.isMixedLevelSchedule, true);
      assert.ok(
        !(teacherTt.periodsGridByLevel.JUNIOR.MONDAY || []).some((s) => s.isBreak && s.breakName === 'Afternoon Tea'),
        'Precondition: JUNIOR grid ends before Afternoon Tea'
      );
      assert.ok(
        (teacherTt.periodsGridByLevel.UPPER_PRIMARY.MONDAY || []).some((s) => s.isBreak && s.breakName === 'Afternoon Tea'),
        'Precondition: UPPER_PRIMARY grid includes Afternoon Tea'
      );
      assert.ok(
        (teacherTt.periodsGrid.MONDAY || []).some((s) => s.isBreak && s.breakName === 'Afternoon Tea'),
        'Expected break present only in UPPER_PRIMARY to be merged into mixed-level teacher timetable periodsGrid'
      );

      // 4. RBAC: DOS is scoped to own timetable; delegated timetable:manage can view another;
      //    non-managers receive 403 on GET /status and GET /teachers.
      const dosReq: any = {
        params: { teacherId: tB.id },
        query: { academicYear: String(year), term: String(term) },
        user: { id: tA.id, roleName: 'DOS', delegatedPermissions: [] },
      };
      const dosRes = mockRes();
      await TimetableController.getTeacherTimetable(dosReq, dosRes as any);
      assert.equal(dosRes.state.statusCode, 200);
      assert.equal(dosRes.state.body?.data?.teacher?.id, tA.id, 'DOS must be scoped to own timetable');

      const delegatedReq: any = {
        params: { teacherId: tB.id },
        query: { academicYear: String(year), term: String(term) },
        user: { id: tA.id, roleName: 'HEAD_TEACHER', delegatedPermissions: ['timetable:manage'] },
      };
      const delegatedRes = mockRes();
      await TimetableController.getTeacherTimetable(delegatedReq, delegatedRes as any);
      assert.equal(delegatedRes.state.statusCode, 200);
      assert.equal(delegatedRes.state.body?.data?.teacher?.id, tB.id, 'Delegated timetable:manage user must view target teacher');

      // getConfig strips teacherConstraints & subjectRequirements for non-managers
      const nonMgrCfgReq: any = {
        query: { academicYear: String(year), term: String(term) },
        user: { id: tA.id, roleName: 'TEACHER', delegatedPermissions: [] },
      };
      const nonMgrCfgRes = mockRes();
      await TimetableController.getConfig(nonMgrCfgReq, nonMgrCfgRes as any);
      assert.equal(nonMgrCfgRes.state.statusCode, 200);
      assert.equal('teacherConstraints' in nonMgrCfgRes.state.body.data, false);
      assert.equal('subjectRequirements' in nonMgrCfgRes.state.body.data, false);

      // Route middleware blocks non-managers on GET /status and GET /teachers
      for (const path of ['/status', '/teachers']) {
        const layer = (timetableRouter.stack as any[]).find((l) => l.route?.path === path);
        assert.ok(layer, `Expected route ${path}`);
        const guard = layer.route.stack[0].handle;
        let nextCalled = false;
        const guardRes = mockRes();
        guard({ user: { id: tA.id, roleName: 'TEACHER', delegatedPermissions: [] } }, guardRes, () => {
          nextCalled = true;
        });
        assert.equal(nextCalled, false, `Expected non-manager to be blocked on GET ${path}`);
        assert.equal(guardRes.state.statusCode, 403, `Expected 403 for non-manager on GET ${path}`);
      }

      assert.ok(upMonP2.id);
    } finally {
      await db.delete(s.timetableSlots).where(s.and(s.eq(s.timetableSlots.academicYear, year), s.eq(s.timetableSlots.term, term))).catch(() => {});
      await db.delete(s.timetableSettings).where(s.and(s.eq(s.timetableSettings.academicYear, year), s.eq(s.timetableSettings.term, term))).catch(() => {});
      if (classIds.length > 0) await db.delete(s.classes).where(s.inArray(s.classes.id, classIds)).catch(() => {});
      if (subjectIds.length > 0) await db.delete(s.subjects).where(s.inArray(s.subjects.id, subjectIds)).catch(() => {});
      if (userIds.length > 0) await db.delete(s.users).where(s.inArray(s.users.id, userIds)).catch(() => {});
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end({ timeout: 2 });
      await releaseLock();
    }
  }
);

import { test } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import * as s from '@school/shared';
import { db } from '../src/config/db.js';
import { TimetableService } from '../src/modules/timetable/timetable.service.js';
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

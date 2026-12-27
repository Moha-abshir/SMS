import { test } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import * as s from '@school/shared';
import { db } from '../src/config/db.js';
import { AllocationsService } from '../src/modules/allocations/allocations.service.js';
import { StaffService, LowerClassTeacherRoleError } from '../src/modules/staff/staff.service.js';
import { LeadershipSeatError } from '../src/modules/staff/leadershipSeats.js';
import { initializeNotificationSchema } from '../src/modules/notifications/notifications.schema.js';
import { acquireSecurityDbLock } from './helpers/securityDbLock.js';

const testDbUrl = process.env.ALLOCATIONS_TEST_DATABASE_URL || process.env.SECURITY_TEST_DATABASE_URL;

test(
  'allocations enforce special-role lower-class restriction and two-way self-contained mutual exclusion',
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
    const suffix = Date.now();
    const roleIds = new Map<string, string>();
    const userIds: string[] = [];
    const classIds: string[] = [];
    const subjectIds: string[] = [];

    const ensureRole = async (name: string) => {
      const [existing] = await db.select().from(s.roles).where(s.eq(s.roles.name, name)).limit(1);
      if (existing) return existing.id;
      const [created] = await db.insert(s.roles).values({ name }).returning();
      return created.id;
    };

    try {
      await initializeNotificationSchema();

      for (const rName of ['TEACHER', 'HEAD_TEACHER', 'DEPUTY_HEAD', 'DOS', 'BURSAR', 'SECRETARY']) {
        roleIds.set(rName, await ensureRole(rName));
      }

      const [tReg1, tReg2, uHead, uDeputy, uDos, uBursar, uBursarNoSubj, uSec] = await db
        .insert(s.users)
        .values([
          { roleId: roleIds.get('TEACHER')!, email: `ar-t1-${suffix}@test.local`, passwordHash: 'x', nationalId: `AR1${suffix}`.slice(0, 18), phoneNumber: `0701${String(suffix).slice(-6)}`, firstName: 'Regular', lastName: 'One', tscNumber: 'TSC-AR1', isActive: true },
          { roleId: roleIds.get('TEACHER')!, email: `ar-t2-${suffix}@test.local`, passwordHash: 'x', nationalId: `AR2${suffix}`.slice(0, 18), phoneNumber: `0702${String(suffix).slice(-6)}`, firstName: 'Regular', lastName: 'Two', tscNumber: 'TSC-AR2', isActive: true },
          { roleId: roleIds.get('HEAD_TEACHER')!, email: `ar-ht-${suffix}@test.local`, passwordHash: 'x', nationalId: `ARH${suffix}`.slice(0, 18), phoneNumber: `0703${String(suffix).slice(-6)}`, firstName: 'Head', lastName: 'Teacher', tscNumber: 'TSC-ARH', isActive: true },
          { roleId: roleIds.get('DEPUTY_HEAD')!, email: `ar-dh-${suffix}@test.local`, passwordHash: 'x', nationalId: `ARD${suffix}`.slice(0, 18), phoneNumber: `0704${String(suffix).slice(-6)}`, firstName: 'Deputy', lastName: 'Head', tscNumber: 'TSC-ARD', isActive: true },
          { roleId: roleIds.get('DOS')!, email: `ar-dos-${suffix}@test.local`, passwordHash: 'x', nationalId: `ARO${suffix}`.slice(0, 18), phoneNumber: `0705${String(suffix).slice(-6)}`, firstName: 'Director', lastName: 'Studies', isActive: true },
          { roleId: roleIds.get('BURSAR')!, email: `ar-bur-${suffix}@test.local`, passwordHash: 'x', nationalId: `ARB${suffix}`.slice(0, 18), phoneNumber: `0706${String(suffix).slice(-6)}`, firstName: 'School', lastName: 'Bursar', tscNumber: 'TSC-ARB', isActive: true },
          { roleId: roleIds.get('BURSAR')!, email: `ar-burn-${suffix}@test.local`, passwordHash: 'x', nationalId: `ARBN${suffix}`.slice(0, 18), phoneNumber: `0708${String(suffix).slice(-6)}`, firstName: 'NoSubj', lastName: 'Bursar', tscNumber: 'TSC-ARBN', isActive: true },
          { roleId: roleIds.get('SECRETARY')!, email: `ar-sec-${suffix}@test.local`, passwordHash: 'x', nationalId: `ARS${suffix}`.slice(0, 18), phoneNumber: `0707${String(suffix).slice(-6)}`, firstName: 'School', lastName: 'Secretary', isActive: true },
        ])
        .returning();
      userIds.push(tReg1.id, tReg2.id, uHead.id, uDeputy.id, uDos.id, uBursar.id, uBursarNoSubj.id, uSec.id);

      const [cPP1, cPP2, cG3, cG4, cG6, cG7] = await db
        .insert(s.classes)
        .values([
          { name: `PP1-${suffix}`, levelCategory: 'PPE', numericOrder: 2 },
          { name: `PP2-${suffix}`, levelCategory: 'PPE', numericOrder: 3 },
          { name: `Grade 3-${suffix}`, levelCategory: 'LOWER_PRIMARY', numericOrder: 6 },
          { name: `Grade 4-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 7 },
          { name: `Grade 6-${suffix}`, levelCategory: 'UPPER_PRIMARY', numericOrder: 9 },
          { name: `Grade 7-${suffix}`, levelCategory: 'JUNIOR', numericOrder: 10 },
        ])
        .returning();
      classIds.push(cPP1.id, cPP2.id, cG3.id, cG4.id, cG6.id, cG7.id);

      const [subG4, subG7] = await db
        .insert(s.subjects)
        .values([
          { name: 'Mathematics', code: `ARMATH4-${suffix}`.slice(0, 18), levelCategory: 'UPPER_PRIMARY' },
          { name: 'Integrated Science', code: `ARSCI7-${suffix}`.slice(0, 18), levelCategory: 'JUNIOR' },
        ])
        .returning();
      subjectIds.push(subG4.id, subG7.id);

      // Qualify both regular teachers for both upper subjects, and bursar/secretary for Grade 4 math
      await db.insert(s.userSubjects).values([
        { userId: tReg1.id, subjectId: subG4.id },
        { userId: tReg1.id, subjectId: subG7.id },
        { userId: tReg2.id, subjectId: subG4.id },
        { userId: tReg2.id, subjectId: subG7.id },
        { userId: uBursar.id, subjectId: subG4.id },
        { userId: uSec.id, subjectId: subG4.id },
      ]);

      // 1. Special/administrative roles CANNOT be Class Teachers of PP1 / Grade 3
      for (const [label, user] of [
        ['HEAD_TEACHER', uHead],
        ['DEPUTY_HEAD', uDeputy],
        ['DOS', uDos],
        ['BURSAR', uBursar],
        ['SECRETARY', uSec],
      ] as const) {
        await assert.rejects(
          () => AllocationsService.assignClassTeacher(cPP1.id, user.id, year),
          /cannot be assigned as Class Teacher/i,
          `${label} must be rejected as PP1 Class Teacher`
        );
        await assert.rejects(
          () => AllocationsService.assignClassTeacher(cG3.id, user.id, year),
          /cannot be assigned as Class Teacher/i,
          `${label} must be rejected as Grade 3 Class Teacher`
        );
      }

      // BURSAR with TSC number but no teaching subjects CANNOT be assigned as Class Teacher
      await assert.rejects(
        () => AllocationsService.assignClassTeacher(cG6.id, uBursarNoSubj.id, year),
        /teaching qualifications/i,
        'Bursar with TSC number but no teaching subjects must be rejected as Grade 6 Class Teacher'
      );

      // SECRETARY with teaching subjects (and no TSC) CAN be assigned as Grade 6 Class Teacher
      await AllocationsService.assignClassTeacher(cG6.id, uSec.id, year);
      const [g6Sec] = await db.select().from(s.classes).where(s.eq(s.classes.id, cG6.id));
      assert.equal(g6Sec.classTeacherId, uSec.id, 'Secretary with teaching subjects (no TSC) must be allowed as Grade 6 Class Teacher');
      await AllocationsService.assignClassTeacher(cG6.id, null, year);

      // Special roles (including DOS with no TSC) CAN still be Class Teachers of Grades 4–9
      await AllocationsService.assignClassTeacher(cG6.id, uDos.id, year);
      const [g6After] = await db.select().from(s.classes).where(s.eq(s.classes.id, cG6.id));
      assert.equal(g6After.classTeacherId, uDos.id, 'DOS must be allowed as Grade 6 Class Teacher');

      // 1b. A teacher CANNOT be Class Teacher of two active classes simultaneously
      await assert.rejects(
        () => AllocationsService.assignClassTeacher(cG7.id, uDos.id, year),
        /already the Class Teacher of/i,
        'Already-assigned Class Teacher must be rejected for a second class'
      );

      // Unassigning from Grade 6 allows reassigning to Grade 7
      await AllocationsService.assignClassTeacher(cG6.id, null, year);
      await AllocationsService.assignClassTeacher(cG7.id, uDos.id, year);
      const [g6Unassigned] = await db.select().from(s.classes).where(s.eq(s.classes.id, cG6.id));
      const [g7Assigned] = await db.select().from(s.classes).where(s.eq(s.classes.id, cG7.id));
      assert.equal(g6Unassigned.classTeacherId, null, 'Grade 6 should be unassigned');
      assert.equal(g7Assigned.classTeacherId, uDos.id, 'DOS should now be Grade 7 Class Teacher');

      // Multiple active classes with NULL class_teacher_id are allowed
      const [pp1StillNull] = await db.select().from(s.classes).where(s.eq(s.classes.id, cPP1.id));
      assert.equal(pp1StillNull.classTeacherId, null, 'PP1 should remain unassigned alongside Grade 6');

      // Database partial unique index rejects duplicate active class_teacher_id even bypassing service
      await assert.rejects(
        () =>
          db
            .update(s.classes)
            .set({ classTeacherId: uDos.id })
            .where(s.eq(s.classes.id, cG6.id)),
        (err: any) => {
          const code = err?.code ?? err?.cause?.code;
          const constraint = String(err?.constraint_name ?? err?.cause?.constraint_name ?? err?.message ?? err?.cause?.message ?? '');
          return code === '23505' && constraint.includes('classes_unique_active_class_teacher_uq');
        },
        'Database partial unique index must reject duplicate active class_teacher_id'
      );

      // Reset uDos from Grade 7 before the remaining subject allocation test
      await AllocationsService.assignClassTeacher(cG7.id, null, year);

      // 2. PP2 Class Teacher -> blocked from Grade 4 subject allocation
      await AllocationsService.assignClassTeacher(cPP2.id, tReg1.id, year);
      await assert.rejects(
        () => AllocationsService.assignSubjectTeacher(cG4.id, subG4.id, tReg1.id, year),
        /self-contained.*cannot teach Grades 4–9/i,
        'PP2 Class Teacher must be blocked from Grade 4 subject allocation'
      );

      // 3. Grade 7 subject teacher -> blocked from Grade 3 Class Teacher until upper subject removed
      const allocG7 = await AllocationsService.assignSubjectTeacher(cG7.id, subG7.id, tReg2.id, year);
      await assert.rejects(
        () => AllocationsService.assignClassTeacher(cG3.id, tReg2.id, year),
        /already teaches subjects in/i,
        'Grade 7 subject teacher must be blocked from Grade 3 Class Teacher'
      );

      // Removing Grade 7 allocation unlocks Grade 3 Class Teacher assignment
      await AllocationsService.removeSubjectAllocation(allocG7.id);
      await AllocationsService.assignClassTeacher(cG3.id, tReg2.id, year);
      const [g3After] = await db.select().from(s.classes).where(s.eq(s.classes.id, cG3.id));
      assert.equal(g3After.classTeacherId, tReg2.id);

      // 4. Changing a self-contained Class Teacher's role to a special/administrative role is blocked
      await assert.rejects(
        () => StaffService.updateStaff(tReg1.id, { roleId: roleIds.get('BURSAR')! }),
        (err: any) =>
          err instanceof LowerClassTeacherRoleError &&
          /cannot assign the Bursar role.*Class Teacher/i.test(err.message),
        'Changing PP2 Class Teacher to BURSAR must be rejected with LowerClassTeacherRoleError'
      );
      const [tReg1After] = await db.select().from(s.users).where(s.eq(s.users.id, tReg1.id));
      assert.equal(tReg1After.roleId, roleIds.get('TEACHER'), 'tReg1 roleId must remain TEACHER');

      await assert.rejects(
        () => StaffService.updateStaff(tReg2.id, { roleId: roleIds.get('SECRETARY')! }),
        (err: any) =>
          err instanceof LowerClassTeacherRoleError &&
          /cannot assign the Secretary role.*Grade 3/i.test(err.message),
        'Changing Grade 3 Class Teacher to SECRETARY must be rejected with LowerClassTeacherRoleError'
      );

      // Once unassigned from PP2, role change proceeds past LowerClassTeacherRoleError to LeadershipSeatError
      await AllocationsService.assignClassTeacher(cPP2.id, null, year);
      await assert.rejects(
        () => StaffService.updateStaff(tReg1.id, { roleId: roleIds.get('BURSAR')! }),
        (err: any) => err instanceof LeadershipSeatError,
        'After unassigning PP2, changing role to BURSAR must reach LeadershipSeatError instead of LowerClassTeacherRoleError'
      );
    } finally {
      if (classIds.length) {
        await db.delete(s.teacherSubjectAllocations).where(s.inArray(s.teacherSubjectAllocations.classId, classIds));
        await db.delete(s.classes).where(s.inArray(s.classes.id, classIds));
      }
      if (subjectIds.length) {
        await db.delete(s.userSubjects).where(s.inArray(s.userSubjects.subjectId, subjectIds));
        await db.delete(s.subjects).where(s.inArray(s.subjects.id, subjectIds));
      }
      if (userIds.length) {
        await db.delete(s.users).where(s.inArray(s.users.id, userIds));
      }
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end({ timeout: 2 });
      await releaseLock();
    }
  }
);

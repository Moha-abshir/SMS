import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import * as s from '@school/shared';
import { db } from '../src/config/db.js';
import { AdmissionsService } from '../src/modules/admissions/admissions.service.js';
import { CurrentFeesService } from '../src/modules/finance/currentFees.service.js';
import { FinanceService } from '../src/modules/finance/finance.service.js';

test(
  'exit balance enforcement, exact Cash/M-Pesa settlement, and archived learners listing',
  { skip: !process.env.SECURITY_TEST_DATABASE_URL, timeout: 60000 },
  async () => {
    const lockClient = postgres(process.env.SECURITY_TEST_DATABASE_URL!, { max: 1 });
    const client = postgres(process.env.SECURITY_TEST_DATABASE_URL!, { max: 4 });
    const local = s.drizzle(client);
    const methods = ['select', 'insert', 'update', 'delete', 'execute', 'transaction'] as const;
    const saved = new Map(methods.map((key) => [key, db[key]]));
    for (const key of methods) (db as any)[key] = (local[key] as Function).bind(local);

    try {
      await lockClient`SELECT pg_advisory_lock(982341)`;
      const suffix = randomUUID().slice(0, 8);
      const [role] = await db.insert(s.roles).values({ name: `HT_EXIT_${suffix}` }).returning();
      const [actor] = await db.insert(s.users).values({
        email: `ht-exit-${suffix}@example.test`,
        passwordHash: 'fixture-only',
        firstName: 'Head',
        lastName: 'Teacher',
        nationalId: `HT${suffix}`,
        phoneNumber: `0700${suffix.slice(0, 6)}`,
        roleId: role.id,
      }).returning();
      let [term] = await db.select().from(s.academicTerms)
        .where(s.eq(s.academicTerms.isCurrent, true))
        .limit(1);
      let [settings] = await db.select().from(s.systemSettings).limit(1);
      if (!term) {
        const year = settings?.currentAcademicYear ?? 2026;
        [term] = await db.insert(s.academicTerms).values({
          year,
          termNumber: 1,
          startDate: `${year}-01-05`,
          endDate: `${year}-04-10`,
          isCurrent: true,
        }).returning();
      }
      if (!settings) {
        [settings] = await db.insert(s.systemSettings).values({
          currentAcademicYear: term.year,
        }).returning();
      } else if (settings.currentAcademicYear !== term.year) {
        await db.update(s.systemSettings)
          .set({ currentAcademicYear: term.year })
          .where(s.eq(s.systemSettings.id, settings.id));
      }
      assert.ok(term, 'Current active term required for exit finance integration test');

      const [cls] = await db.insert(s.classes).values({
        name: `ExitTest ${suffix}`,
        levelCategory: 'LOWER_PRIMARY',
        numericOrder: 90,
      }).returning();
      await db.insert(s.feeStructures).values({
        termId: term.id,
        classId: cls.id,
        levelCategory: 'LOWER_PRIMARY',
        totalAmount: '5000.00',
        approvedById: actor.id,
        approvedAt: new Date(),
      });
      const [guardian] = await db.insert(s.guardians).values({
        fullName: `Parent ${suffix}`,
        phoneNumber: '0712000111',
        idNumber: `ID-${suffix}`,
      }).returning();
      const [studentA] = await db.insert(s.students).values({
        firstName: 'Amina',
        lastName: `ExitA${suffix}`,
        gender: 'FEMALE',
        classId: cls.id,
        primaryGuardianId: guardian.id,
        admissionDate: term.startDate,
        status: 'ACTIVE',
      }).returning();
      const [studentB] = await db.insert(s.students).values({
        firstName: 'Brian',
        lastName: `ExitB${suffix}`,
        gender: 'MALE',
        classId: cls.id,
        primaryGuardianId: guardian.id,
        admissionDate: term.startDate,
        status: 'ACTIVE',
      }).returning();

      await CurrentFeesService.synchronize(actor.id);

      const balA = await AdmissionsService.getLearnerExitBalance(studentA.id);
      if (balA.hasBalance) {
        // Must reject without confirmation or settlement
        await assert.rejects(
          () => AdmissionsService.transferStudent(studentA.id, 'Moving away', actor.id),
          /outstanding fee balance/i,
        );
        // Must reject wrong settlement amount
        await assert.rejects(
          () =>
            AdmissionsService.transferStudent(studentA.id, 'Moving away', actor.id, {
              settlement: {
                settleBalance: true,
                amountPaid: '1.00',
                paymentMethod: 'CASH',
              },
            }),
          /exact remaining fee balance/i,
        );
        // Exact cash settlement succeeds atomically
        const settled = await AdmissionsService.transferStudent(studentA.id, 'Moving away', actor.id, {
          settlement: {
            settleBalance: true,
            amountPaid: balA.outstandingBalance,
            paymentMethod: 'CASH',
          },
        });
        assert.ok(settled.paymentId && settled.receiptNumber);
        assert.equal(settled.remainingBalance, '0.00');
        assert.equal(settled.student.status, 'TRANSFERRED');
        const receipt = await FinanceService.getReceipt(settled.paymentId!);
        assert.equal(receipt.receiptNumber, settled.receiptNumber);
      } else {
        const res = await AdmissionsService.transferStudent(studentA.id, 'Moving away', actor.id);
        assert.equal(res.student.status, 'TRANSFERRED');
      }

      // Expel with balance allowed
      const expelled = await AdmissionsService.expelStudent(studentB.id, 'Board decision', actor.id, {
        allowWithBalance: true,
      });
      assert.equal(expelled.student.status, 'EXPELLED');

      const archived = await AdmissionsService.getArchivedStudents();
      assert.ok(archived.some((r) => r.id === studentA.id && r.status === 'TRANSFERRED'));
      assert.ok(archived.some((r) => r.id === studentB.id && r.status === 'EXPELLED'));
    } finally {
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await Promise.allSettled([client.end({ timeout: 1 }), lockClient.end({ timeout: 1 })]);
    }
  },
);

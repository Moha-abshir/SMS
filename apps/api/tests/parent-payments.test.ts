import { seedReversedReceipt } from "./helpers/legacyFeeHistory.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import postgres from "postgres";
import * as s from "@school/shared";
import { db } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { initializeFeePaymentIntakeSchema } from "../src/config/feePaymentIntakeMigration.js";
import feeIntakeRoutes from "../src/modules/fee-payment-intake/feePaymentIntake.routes.js";
import { ParentPaymentsService as P } from "../src/modules/finance/parentPayments.service.js";
import { FeeDeferralsService as D } from "../src/modules/finance/feeDeferrals.service.js";
import { FinanceService as F } from "../src/modules/finance/finance.service.js";
import { BursarService } from "../src/modules/bursar/bursar.service.js";
import { closeHttpServer } from "./helpers/securityDbLock.js";

test(
  "parent payments allocate oldest debt, reject excess and retain separate child receipts",
  { skip: !process.env.PARENT_PAYMENT_TEST_DATABASE_URL, timeout: 120000 },
  async (t) => {
    const client = postgres(process.env.PARENT_PAYMENT_TEST_DATABASE_URL!, {
      max: 10,
    });
    let queries = 0;
    const local = s.drizzle(client, {
      logger: {
        logQuery() {
          queries++;
        },
      },
    });
    const methods = [
      "select",
      "insert",
      "update",
      "delete",
      "execute",
      "transaction",
    ] as const;
    const originals = new Map(methods.map((k) => [k, db[k]]));
    for (const k of methods)
      (db as any)[k] = (local[k] as Function).bind(local);
    try {
      const suffix = randomUUID().slice(0, 8);
      const [role] = await db
        .insert(s.roles)
        .values({ name: "FAMILY_" + suffix })
        .returning();
      const makeUser = async (label: string) =>
        (
          await db
            .insert(s.users)
            .values({
              roleId: role.id,
              email: label + suffix + "@example.test",
              firstName: label,
              lastName: "Family",
              nationalId: label + suffix,
              phoneNumber: label + suffix,
              passwordHash: "fixture",
            })
            .returning()
        )[0];
      const head = await makeUser("Head"),
        bursar = await makeUser("Bursar");
      await db.insert(s.systemSettings).values({ currentAcademicYear: 2026 });
      const terms = await db
        .insert(s.academicTerms)
        .values([
          {
            year: 2026,
            termNumber: 1,
            startDate: "2026-01-01",
            endDate: "2026-04-01",
          },
          {
            year: 2026,
            termNumber: 2,
            startDate: "2026-05-01",
            endDate: "2026-08-01",
            isCurrent: true,
          },
        ])
        .returning();
      const parents = await db
        .insert(s.guardians)
        .values([
          {
            fullName: "Parent One",
            phoneNumber: suffix + "1",
            idNumber: suffix + "1",
          },
          {
            fullName: "Parent Two",
            phoneNumber: suffix + "2",
            idNumber: suffix + "2",
          },
        ])
        .returning();
      const [cls] = await db
        .insert(s.classes)
        .values({ name: "PP1", numericOrder: 2, levelCategory: "PPE" })
        .returning();
      const children = await db
        .insert(s.students)
        .values(
          ["Aisha", "Ali", "Foreign"].map((name, i) => ({
            firstName: name,
            assessmentNumber: i === 0 ? "ASSESS-" + suffix : null,
            lastName: "Family",
            gender: "FEMALE" as const,
            primaryGuardianId: parents[i === 2 ? 1 : 0].id,
            classId: cls.id,
            admissionDate: "2026-01-01",
            status: "PENDING" as const, // Legacy accounts have posted charges despite their enrollment status.
          })),
        )
        .returning();
      await db.insert(s.feeStructures).values({
        termId: terms[1].id,
        levelCategory: "PPE",
        totalAmount: "7000.00",
      });
      const bill = async (
        index: number,
        term: number,
        amount: string,
        paid = "0.00",
      ) =>
        (
          await db
            .insert(s.studentBills)
            .values({
              studentId: children[index].id,
              termId: terms[term - 1].id,
              title: `Term ${term}`,
              billedAmount: amount,
              netAmount: amount,
              paidAmount: paid,
              balance: (Number(amount) - Number(paid)).toFixed(2),
            })
            .returning()
        )[0];
      const aOld = await bill(0, 1, "6000.00", "2000.00"),
        aCurrent = await bill(0, 2, "7000.00"),
        bOld = await bill(1, 1, "3000.00"),
        bCurrent = await bill(1, 2, "7000.00");
      await bill(2, 2, "7000.00");
      await db.insert(s.feePayments).values({
        studentId: children[0].id,
        billId: aOld.id,
        receiptNumber: "LEGACY-" + suffix,
        amountPaid: "2000.00",
        paymentMethod: "CASH",
        paidBy: "Parent One",
        academicYear: 2026,
        termNumber: 1,
        recordedById: bursar.id,
      });
      const input = (
        entries: { studentId: string; amountPaid: string }[],
        extra: any = {},
      ) => ({
        requestKey: randomUUID(),
        parentId: parents[0].id,
        currentTermId: terms[1].id,
        paymentDate: "2026-12-02T12:00:00+03:00",
        paymentMethod: "CASH",
        entries,
        ...extra,
      });
      const balances = async () =>
        db.select().from(s.studentBills).orderBy(s.studentBills.id);
      let partial: any,
        second: any,
        family: any,
        initialQueries = 0;
      await t.test(
        "parent lookup returns only related children and distinguishes prior/current fees",
        async () => {
          const found = await P.search("Parent One");
          assert.equal(found.length, 1);
          const ctx = await P.context(parents[0].id);
          assert.equal(ctx.children.length, 2);
          const a = ctx.children.find((c: any) => c.id === children[0].id)!;
          assert.equal(a.previousBalance, "4000.00");
          assert.equal(a.currentBalance, "7000.00");
          assert.equal(a.maxPayable, "11000.00");
          const learners = await P.searchLearners("Aisha");
          assert.equal(learners.length, 1);
          assert.equal((learners[0].student as any).id, children[0].id);
          assert.equal((learners[0].guardian as any).id, parents[0].id);
          assert.equal((learners[0].guardian as any).fullName, "Parent One");
          const byAssessment = await P.searchLearners("ASSESS-" + suffix);
          assert.equal((byAssessment[0].student as any).id, children[0].id);
          assert.equal((await P.searchLearners("%_")).length, 0);
        },
      );
      await t.test(
        "carry-forward requires the Head Teacher and permits an omitted reason",
        async () => {
          const request = await D.request(
            children[0].id,
            terms[0].id,
            undefined,
            bursar.id,
            "BURSAR",
          );
          assert.equal(request.status, "PENDING");
          assert.equal(request.reason, null);
          await assert.rejects(
            () =>
              D.decide(
                String(request.id),
                true,
                "4000.00",
                undefined,
                bursar.id,
                "BURSAR",
              ),
            /Only the Head/,
          );
          await D.decide(
            String(request.id),
            true,
            "4000.00",
            undefined,
            head.id,
            "HEAD_TEACHER",
          );
          assert.equal(
            (await balances()).find((b) => b.id === aOld.id)!.balance,
            "4000.00",
          );
        },
      );
      await t.test(
        "partial cash clears prior debt without touching current fees",
        async () => {
          const before = queries;
          const payload = input([{ studentId: children[0].id, amountPaid: "1500.00" }], { paidBy: "Forged payer" });
          partial = await P.record(payload, bursar.id);
          initialQueries = queries - before;
          assert.equal(partial.receipts[0].paidBy, "Parent One");
          assert.equal(partial.receipts[0].balanceAfterPayment, "9500.00");
          assert.equal(partial.receipts[0].allocations.length, 1);
          assert.equal(partial.receipts[0].allocations[0].termNumber, 1);
          const rows = await balances();
          assert.equal(rows.find((b) => b.id === aOld.id)!.balance, "2500.00");
          assert.equal(
            rows.find((b) => b.id === aCurrent.id)!.paidAmount,
            "0.00",
          );
          second = await P.record(
            input([{ studentId: children[0].id, amountPaid: "3500.00" }]),
            bursar.id,
          );
          assert.deepEqual(
            second.receipts[0].allocations.map((a: any) => a.amount),
            ["2500.00", "1000.00"],
          );
          assert.equal(second.receipts[0].balanceAfterPayment, "6000.00");
          const [destination] = await db.insert(s.classes)
            .values({ name: "Grade 1", numericOrder: 4, levelCategory: "LOWER_PRIMARY" }).returning();
          const learner = s.eq(s.students.id, children[0].id);
          await db.update(s.students).set({ classId: destination.id }).where(learner);
          try {
            const reprint = await F.getReceipt(String(partial.receipts[0].id));
            assert.equal(reprint.balanceAfterPayment, "9500.00");
            assert.equal(reprint.className, cls.name);
            assert.equal(reprint.levelCategory, cls.levelCategory);
            const retry = await P.record(payload, bursar.id);
            assert.equal(retry.receipts[0].className, cls.name);
            assert.equal(retry.receipts[0].levelCategory, cls.levelCategory);
          } finally {
            await db.update(s.students).set({ classId: cls.id }).where(learner);
            await db.delete(s.classes).where(s.eq(s.classes.id, destination.id));
          }
        },
      );
      await t.test(
        "one M-Pesa payment creates two child receipts, exactly one cash total and stable retries",
        async () => {
          const payload = input(
            [
              { studentId: children[0].id, amountPaid: "2000.00" },
              { studentId: children[1].id, amountPaid: "5000.00" },
            ],
            {
              paymentMethod: "MANUAL_MPESA",
              mpesaRefCode: " FAMILY" + suffix + " ",
            },
          );
          const attempts = await Promise.all(
            Array.from({ length: 6 }, () => P.record(payload, bursar.id)),
          );
          family = attempts[0];
          assert.equal(new Set(attempts.map((a) => a.id)).size, 1);
          assert.equal(family.receipts.length, 2);
          assert.equal(
            new Set(family.receipts.map((r: any) => r.receiptNumber)).size,
            2,
          );
          assert.equal(family.amount, "7000.00");
          assert.equal(
            new Set(family.receipts.map((r: any) => String(r.paymentDate)))
              .size,
            1,
          );
          const receiptB = family.receipts.find(
            (r: any) => r.studentId === children[1].id,
          )!;
          assert.deepEqual(
            receiptB.allocations.map((a: any) => a.amount),
            ["3000.00", "2000.00"],
          );
          assert.equal(
            (
              await P.record(
                { ...payload, requestKey: randomUUID() },
                bursar.id,
              )
            ).id,
            family.id,
          );
          await assert.rejects(
            () =>
              P.record(
                {
                  ...payload,
                  entries: [{ studentId: children[0].id, amountPaid: "1.00" }],
                },
                bursar.id,
              ),
            /request key/,
          );
          const totals = await F.getFinancialSummary(2026, 2);
          assert.equal(totals.totalCollected, 12000);
          assert.equal(totals.totalOutstanding, 16000);
        },
      );
      await t.test(
        "future date, cross-parent children and stale periods roll back the whole parent payment",
        async () => {
          const before = await balances();
          const count = (await db.select().from(s.feePayments)).length;
          await assert.rejects(
            () =>
              P.record(
                input([{ studentId: children[0].id, amountPaid: "100.00" }], {
                  paymentDate: "2099-01-01T12:00:00+03:00",
                }),
                bursar.id,
              ),
            /future/,
          );
          await assert.rejects(
            () =>
              P.record(
                input([
                  { studentId: children[0].id, amountPaid: "1.00" },
                  { studentId: children[2].id, amountPaid: "1.00" },
                ]),
                bursar.id,
              ),
            /not linked/,
          );
          await assert.rejects(
            () =>
              P.record(
                input([{ studentId: children[0].id, amountPaid: "1.00" }], {
                  currentTermId: terms[0].id,
                }),
                bursar.id,
              ),
            /term changed/,
          );
          assert.deepEqual(await balances(), before);
          assert.equal((await db.select().from(s.feePayments)).length, count);
        },
      );
      await t.test(
        "concurrent payments serialize cleanly without losing updates",
        async () => {
          const results = await Promise.allSettled(
            [1, 2].map(() =>
              P.record(
                input([{ studentId: children[0].id, amountPaid: "1500.00" }]),
                bursar.id,
              ),
            ),
          );
          assert.equal(
            results.filter((r) => r.status === "fulfilled").length,
            2,
          );
          assert.equal(
            (await balances()).find((b) => b.id === aCurrent.id)!.balance,
            "1000.00",
          );
        },
      );
      await t.test(
        "historical reversed receipts preserve allocations and sibling balances",
        async () => {
          const receipt = family.receipts.find(
            (r: any) => r.studentId === children[0].id,
          )!;
          await seedReversedReceipt(receipt.id, bursar.id, head.id);
          await db.update(s.studentBills).set({ paidAmount: "4000.00", balance: "3000.00" })
            .where(s.eq(s.studentBills.id, aCurrent.id));
          assert.equal((await F.getReceipt(receipt.id)).isReversed, true);
          const activePayments = await F.getPayments({ academicYear: 2026, termNumber: 2, limit: 50, offset: 0 });
          assert.equal(activePayments.some((p: any) => p.id === receipt.id), false);
          const rows = await balances();
          assert.equal(
            rows.find((b) => b.id === aCurrent.id)!.balance,
            "3000.00",
          );
          assert.equal(
            rows.find((b) => b.id === bCurrent.id)!.balance,
            "5000.00",
          );
          assert.equal(rows.find((b) => b.id === aOld.id)!.balance, "0.00");
          const statement = await F.getStudentStatement(children[0].id, {
            academicYear: 2026,
            termNumber: 2,
          });
          assert.equal(statement.summary.ledgerReconciles, true);
          assert.equal(statement.summary.totalBalance, 3000);
          assert.ok(statement.ledger.some((r) => r.allocations.length === 2));
          const reconciliation = await F.reconciliation(2026, 2);
          assert.equal(reconciliation.mismatchCount, 0);
          assert.equal(reconciliation.unlinkedPayments, 0);
        },
      );
      await t.test(
        "X + 10 overpayment carries forward as next-term credit and reconciles",
        async () => {
          const [creditStudent] = await db
            .insert(s.students)
            .values({
              firstName: "Credit",
              lastName: suffix,
              gender: "FEMALE" as const,
              primaryGuardianId: parents[0].id,
              classId: cls.id,
              admissionDate: "2026-01-01",
              status: "ACTIVE" as const,
            })
            .returning();
          const [creditBill] = await db
            .insert(s.studentBills)
            .values({
              studentId: creditStudent.id,
              termId: terms[1].id,
              title: "Term 2",
              billedAmount: "500.00",
              netAmount: "500.00",
              paidAmount: "0.00",
              balance: "500.00",
            })
            .returning();
          const res = await P.record(
            input([{ studentId: creditStudent.id, amountPaid: "510.00" }]),
            bursar.id,
          );
          assert.equal(res.receipts[0].balanceAfterPayment, "-10.00");
          const [updatedBill] = await db
            .select()
            .from(s.studentBills)
            .where(s.eq(s.studentBills.id, creditBill.id));
          assert.equal(updatedBill.balance, "-10.00");
          const statement = await F.getStudentStatement(creditStudent.id, {
            academicYear: 2026,
            termNumber: 2,
          });
          assert.equal(statement.account.advanceForNextTerm, "10.00");
          assert.equal(statement.summary.ledgerReconciles, true);
        },
      );
      await t.test(
        "approval is a permission, never a charge/payment, and stale balances require review",
        async () => {
          const request = await D.request(
            children[1].id,
            terms[1].id,
            "",
            bursar.id,
            "BURSAR",
          );
          await assert.rejects(
            () =>
              D.decide(
                String(request.id),
                true,
                "7000.00",
                "",
                head.id,
                "HEAD_TEACHER",
              ),
            /balance changed/,
          );
          const before = (await db.select().from(s.feePayments)).length;
          const completed = await D.request(
            children[1].id,
            terms[1].id,
            "Reviewed at the office",
            head.id,
            "HEAD_TEACHER",
            terms[1].id,
            "5000.00",
          );
          assert.equal(completed.id, request.id);
          assert.equal(completed.requested_by_id, bursar.id);
          assert.equal(completed.decided_by_id, head.id);
          assert.equal(completed.decision_reason, "Reviewed at the office");
          assert.equal(completed.status, "APPROVED");
          assert.equal((await db.select().from(s.feePayments)).length, before);
          const page = await BursarService.balances({
            academicYear: 2026,
            termNumber: 2,
            classId: cls.id,
            search: "",
            limit: 25,
            offset: 0,
          });
          assert.equal(
            page.items.find((r: any) => r.id === children[1].id)?.carryApproved,
            true,
          );
        },
      );
      await t.test(
        "Head Teacher carry-forward is immediate, audited and safe to retry",
        async () => {
          const studentId = children[0].id;
          const sourceTermId = terms[1].id;
          const option = (await D.options(studentId)).find(
            (row) => row.termId === sourceTermId,
          )!;
          assert.equal(option.alreadyCarried, false);
          await assert.rejects(
            () =>
              D.request(
                studentId,
                sourceTermId,
                undefined,
                head.id,
                "HEAD_TEACHER",
                terms[0].id,
                option.amount,
              ),
            /school term changed/,
          );
          await assert.rejects(
            () =>
              D.request(
                studentId,
                sourceTermId,
                undefined,
                head.id,
                "HEAD_TEACHER",
                terms[1].id,
                "1.00",
              ),
            /balance changed/,
          );
          const before = await balances();
          const carry = () =>
            D.request(
              studentId,
              sourceTermId,
              undefined,
              head.id,
              "HEAD_TEACHER",
              terms[1].id,
              option.amount,
            );
          const [approved, retry] = await Promise.all([carry(), carry()]);
          assert.equal(approved.status, "APPROVED");
          assert.equal(approved.approved_amount, option.amount);
          assert.equal(approved.until_year, 2026);
          assert.equal(approved.until_term, 3);
          assert.equal(approved.decided_by_id, head.id);
          assert.equal(retry.id, approved.id);
          assert.equal(
            (await D.options(studentId)).find(
              (row) => row.termId === sourceTermId,
            )?.alreadyCarried,
            true,
          );
          const audit = await db
            .select()
            .from(s.auditLogs)
            .where(s.eq(s.auditLogs.entityId, String(approved.id)));
          assert.deepEqual(
            audit.map((entry) => entry.action),
            ["FEE_CARRY_RECORDED"],
          );
          assert.deepEqual(await balances(), before);
        },
      );
      await t.test(
        "audit failure rolls back group, receipts, allocations and balances together",
        async () => {
          const payload = input([
            { studentId: children[0].id, amountPaid: "100.00" },
          ]);
          const before = await balances();
          const count = (await db.select().from(s.feePayments)).length;
          await client.unsafe(
            "CREATE FUNCTION family_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$",
          );
          await client.unsafe(
            "CREATE TRIGGER family_audit_fail BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION family_audit_failure()",
          );
          try {
            await assert.rejects(() => P.record(payload, bursar.id));
          } finally {
            await client.unsafe("DROP TRIGGER family_audit_fail ON audit_logs");
            await client.unsafe("DROP FUNCTION family_audit_failure()");
          }
          assert.deepEqual(await balances(), before);
          assert.equal((await db.select().from(s.feePayments)).length, count);
          await P.record(payload, bursar.id);
        },
      );
      await t.test(
        "database round trips stay constant when one payment covers multiple children",
        async () => {
          const before = queries;
          await P.record(
            input([
              { studentId: children[0].id, amountPaid: "100.00" },
              { studentId: children[1].id, amountPaid: "100.00" },
            ]),
            bursar.id,
          );
          assert.equal(queries - before, initialQueries);
        },
      );
      await t.test(
        "corrupted allocation totals are detected before another payment is accepted",
        async () => {
          const id = partial.receipts[0].id;
          await db
            .update(s.feePayments)
            .set({ amountPaid: "1501.00" })
            .where(s.eq(s.feePayments.id, id));
          try {
            await assert.rejects(
              () =>
                P.record(
                  input([{ studentId: children[0].id, amountPaid: "100.00" }]),
                  bursar.id,
                ),
              /reconciliation/,
            );
            assert.equal((await F.reconciliation(2026, 2)).unlinkedPayments, 1);
          } finally {
            await db
              .update(s.feePayments)
              .set({ amountPaid: "1500.00" })
              .where(s.eq(s.feePayments.id, id));
          }
        },
      );
      await t.test(
        "historical credit covers oldest debt before new cash and permission requests",
        async () => {
          const [oldTerm] = await db
            .insert(s.academicTerms)
            .values({
              year: 2025,
              termNumber: 3,
              startDate: "2025-09-01",
              endDate: "2025-12-01",
            })
            .returning();
          const [creditBill] = await db
            .insert(s.studentBills)
            .values({
              studentId: children[2].id,
              termId: oldTerm.id,
              title: "Historical credit",
              billedAmount: "6000.00",
              netAmount: "6000.00",
              paidAmount: "8000.00",
              balance: "-2000.00",
            })
            .returning();
          await db.insert(s.feePayments).values({
            studentId: children[2].id,
            billId: creditBill.id,
            receiptNumber: "OLD-CREDIT-" + suffix,
            amountPaid: "8000.00",
            paymentMethod: "CASH",
            paidBy: "Parent Two",
            academicYear: 2025,
            termNumber: 3,
            recordedById: bursar.id,
          });
          const prior = await bill(2, 1, "3000.00");
          const options = await D.options(children[2].id);
          assert.equal(
            options.find((r: any) => r.termId === terms[0].id)?.amount,
            "1000.00",
          );
          const receipt = await P.record(
            input([{ studentId: children[2].id, amountPaid: "2000.00" }], {
              parentId: parents[1].id,
            }),
            bursar.id,
          );
          assert.deepEqual(
            receipt.receipts[0].allocations.map((a: any) => [
              a.termNumber,
              a.amount,
            ]),
            [
              [1, "1000.00"],
              [2, "1000.00"],
            ],
          );
          const ctx = await P.context(parents[1].id);
          assert.equal(ctx.children[0].previousBalance, "0.00");
          assert.equal(ctx.children[0].maxPayable, "6000.00");
          assert.equal(
            (await D.options(children[2].id)).some(
              (r: any) => r.termId === terms[0].id,
            ),
            false,
          );
          assert.equal(
            (
              await db
                .select()
                .from(s.studentBills)
                .where(s.eq(s.studentBills.id, prior.id))
            )[0].balance,
            "2000.00",
          );
        },
      );
      await t.test(
        "statements track the approved amount across terms after later cash settles old debt",
        async () => {
          const statement = await F.getStudentStatement(children[0].id, {
            academicYear: 2026,
            termNumber: 1,
          });
          assert.equal(statement.summary.totalBalance, 4000);
          assert.equal(statement.summary.ledgerReconciles, true);
          const original = statement.ledger.filter(
            (row) => "carryForward" in row,
          );
          assert.equal(original.length, 1);
          assert.deepEqual(original[0].carryForward, {
            amount: "4000.00",
            sourceYear: 2026,
            sourceTerm: 1,
          });
          assert.match(original[0].description, /Carried forward to Term 3/);
          assert.equal(original[0].debit, 0);
          assert.equal(original[0].credit, 0);

          await db.insert(s.academicTerms).values({
            year: 2026,
            termNumber: 3,
            startDate: "2026-09-01",
            endDate: "2026-12-01",
          });
          const destination = await F.getStudentStatement(children[0].id, {
            academicYear: 2026,
            termNumber: 3,
          });
          const carriedIn = destination.ledger.filter(
            (row) => "carryForward" in row,
          );
          assert.equal(carriedIn.length, 2);
          assert.ok(carriedIn.some((row) => row.id === original[0].id));
          for (const row of carriedIn) {
            assert.equal(row.balance, destination.summary.totalBalance);
            assert.equal(row.debit + row.credit, 0);
          }
          assert.equal(destination.summary.totalPaid, 0);
          assert.equal(destination.summary.ledgerReconciles, true);

          const fullYear = await F.getStudentStatement(children[0].id, {
            academicYear: 2026,
          });
          assert.equal(
            fullYear.ledger.filter((row) => row.id === original[0].id).length,
            1,
          );
          assert.equal(fullYear.summary.ledgerReconciles, true);
        },
      );
      await t.test(
        "post-payment carry-forward uses the remaining debt and is safe to retry",
        async () => {
          const payload = input(
            [{ studentId: children[2].id, amountPaid: "1000.00" }],
            { parentId: parents[1].id },
          );
          const paid = await P.record(payload, bursar.id);
          const paymentId = String(paid.id);
          assert.deepEqual(paid.carryForwardOptions, [
            {
              studentId: children[2].id,
              termId: terms[1].id,
              year: 2026,
              termNumber: 2,
              amount: "5000.00",
            },
          ]);
          const selection = {
            studentId: children[2].id,
            termId: terms[1].id,
            expectedAmount: "5000.00",
          };
          await assert.rejects(
            () => D.requestAfterPayment(paymentId, head.id, [selection]),
            /unavailable/,
          );
          await assert.rejects(
            () =>
              D.requestAfterPayment(paymentId, bursar.id, [
                { ...selection, studentId: children[0].id },
              ]),
            /included in this payment/,
          );
          await assert.rejects(
            () =>
              D.requestAfterPayment(paymentId, bursar.id, [
                { ...selection, expectedAmount: "6000.00" },
              ]),
            /balance changed/,
          );
          assert.equal(
            (await D.paymentOptions(paymentId, bursar.id))[0].amount,
            "5000.00",
          );

          const results = await Promise.all([
            D.requestAfterPayment(
              paymentId,
              bursar.id,
              [selection],
              "Family request",
            ),
            D.requestAfterPayment(
              paymentId,
              bursar.id,
              [selection],
              "Family request",
            ),
          ]);
          assert.deepEqual(results.map((row) => row.requested).sort(), [0, 1]);
          assert.deepEqual(await D.paymentOptions(paymentId, bursar.id), []);
          const replay = await P.record(payload, bursar.id);
          assert.equal(replay.receipts[0].id, paid.receipts[0].id);
          assert.deepEqual(replay.carryForwardOptions, []);

          const items = (await D.list()).items.filter(
            (row) => row.studentId === children[2].id,
          );
          assert.equal(items.length, 1);
          assert.equal(items[0].requestedAmount, "5000.00");
          assert.equal(items[0].reason, "Family request");
          assert.equal(items[0].status, "PENDING");

          const finalPayment = await P.record(
            input([{ studentId: children[2].id, amountPaid: "5000.00" }], {
              parentId: parents[1].id,
            }),
            bursar.id,
          );
          assert.deepEqual(finalPayment.carryForwardOptions, []);
        },
      );
      await t.test("secretary intake keeps payments pending until verified by the bursar", async () => {
        await initializeFeePaymentIntakeSchema();
        await initializeFeePaymentIntakeSchema();
        const secretary = await makeUser("Secretary");
        const otherSecretary = await makeUser("OtherOffice");
        const [learner] = await db.insert(s.students).values({
          firstName: "Payment Intake",
          lastName: "Fixture",
          gender: "FEMALE",
          classId: cls.id,
          primaryGuardianId: parents[0].id,
          admissionDate: "2026-05-01",
          status: "ACTIVE",
        }).returning();
        const app = express();
        app.use(express.json());
        app.use(feeIntakeRoutes);
        const server = app.listen(0, "127.0.0.1");
        try {
          await new Promise<void>((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
          });
          const address = server.address();
          assert.ok(address && typeof address === "object");
          const token = (user: typeof secretary, roleName: string) =>
            jwt.sign({ id: user.id, roleName, tokenVersion: user.tokenVersion }, env.JWT_SECRET);
          const officeToken = token(secretary, "SECRETARY");
          const bursarToken = token(bursar, "BURSAR");
          async function call(auth: string, path: string, payload?: unknown, method = "GET") {
            const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
              method,
              headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
              body: payload === undefined ? undefined : JSON.stringify(payload),
            });
            return { code: response.status, body: await response.json() };
          }
          const balancePath = `/learners/${learner.id}/balance`;
          const paymentsPath = `/learners/${learner.id}/payments`;
          await db.insert(s.studentBills).values({
            studentId: learner.id, termId: terms[0].id, title: "Term 1 fees",
            billedAmount: "1200.00", netAmount: "1200.00", balance: "1200.00",
          });
          const before = await call(officeToken, balancePath);
          assert.equal(before.code, 200, JSON.stringify(before.body));
          assert.equal(before.body.data.outstanding, "8200.00");
          assert.equal((await call(officeToken, "/learners?q=Payment%20Intake")).body.data[0].className, cls.name);
          const headToken = token(head, "HEAD_TEACHER");
          assert.equal((await call(headToken, balancePath)).code, 403);
          assert.equal((await call(headToken, paymentsPath)).code, 403);
          // S4: Head Teacher can view intake review queue read-only while Bursar is active, but cannot decide
          assert.equal((await call(headToken, "/review?status=PENDING")).code, 200);
          const directlyPosted = await P.record(input([{ studentId: learner.id, amountPaid: "200.00" }]), bursar.id);
          const beforeIntake = await call(officeToken, paymentsPath);
          assert.equal(beforeIntake.code, 200, JSON.stringify(beforeIntake.body));
          assert.equal(beforeIntake.body.data.length, 1);
          assert.equal(beforeIntake.body.data[0].receiptNumber, directlyPosted.receipts[0].receiptNumber);
          assert.equal(beforeIntake.body.data[0].amountPaid, "200.00");
          assert.deepEqual(beforeIntake.body.data[0].allocations, [{ year: 2026, termNumber: 1, amount: "200.00" }]);
          assert.equal("paidBy" in beforeIntake.body.data[0], false);
          assert.equal("mpesaRefCode" in beforeIntake.body.data[0], false);
          const carryForward = await D.request(learner.id, terms[0].id, undefined, bursar.id, "BURSAR");
          await D.decide(String(carryForward.id), true, "1000.00", undefined, head.id, "HEAD_TEACHER");
          const balanceBeforeIntake = await call(officeToken, balancePath);
          assert.equal(balanceBeforeIntake.body.data.outstanding, "8000.00");
          assert.deepEqual(balanceBeforeIntake.body.data.carryForwards, [{
            id: carryForward.id, amount: "1000.00", sourceYear: 2026, sourceTerm: 1, destinationYear: 2026, destinationTerm: 3,
          }]);
          const payload = {
            requestId: randomUUID(),
            studentId: learner.id,
            termId: terms[1].id,
            paymentDate: "2026-05-02",
            paymentMethod: "MANUAL_MPESA",
            reference: "test" + suffix,
            amount: "2500",
          };
          const submitted = await call(officeToken, "/submissions", payload, "POST");
          assert.equal(submitted.code, 201, JSON.stringify(submitted.body));
          assert.equal(submitted.body.data.status, "PENDING");
          assert.deepEqual((await call(officeToken, "/submissions", payload, "POST")).body, submitted.body);
          assert.equal((await call(officeToken, "/submissions", { ...payload, requestId: randomUUID() }, "POST")).code, 409);
          assert.deepEqual((await call(officeToken, balancePath)).body, balanceBeforeIntake.body);
          assert.deepEqual((await call(officeToken, paymentsPath)).body, beforeIntake.body);
          assert.deepEqual((await call(token(otherSecretary, "SECRETARY"), "/submissions/mine")).body.data, []);
          assert.equal((await call(officeToken, "/review")).code, 403);
          const reviewPath = `/review/${payload.requestId}`;
          const approve = { decision: "POST", verified: true };
          assert.equal((await call(officeToken, reviewPath, approve, "PUT")).code, 403);
          assert.equal((await call(bursarToken, reviewPath, { ...approve, verified: false }, "PUT")).code, 400);
          const results = await Promise.all([
            call(bursarToken, reviewPath, approve, "PUT"),
            call(bursarToken, reviewPath, approve, "PUT"),
          ]);
          assert.equal(results[0].code, 200, JSON.stringify(results[0].body));
          assert.deepEqual(results[0], results[1]);
          assert.ok(results[0].body.data.receiptId);
          const balanceAfterIntake = (await call(officeToken, balancePath)).body.data;
          assert.equal(balanceAfterIntake.outstanding, "5500.00");
          assert.equal(balanceAfterIntake.openingBalance, "1200.00");
          assert.equal(balanceAfterIntake.expectedAmount, "7000.00");
          assert.equal(balanceAfterIntake.paidAmount, "2700.00");
          const history = await call(officeToken, "/submissions/mine");
          assert.equal(history.body.data[0].status, "POSTED");
          assert.ok(history.body.data[0].receiptNumber);
          const payments = await call(officeToken, paymentsPath);
          assert.deepEqual(payments.body.data.map((row: { receiptNumber: string }) => row.receiptNumber), [
            directlyPosted.receipts[0].receiptNumber,
            history.body.data[0].receiptNumber,
          ]);
          assert.deepEqual(payments.body.data[1].allocations, [
            { year: 2026, termNumber: 1, amount: "1000.00" },
            { year: 2026, termNumber: 2, amount: "1500.00" },
          ]);
          assert.deepEqual((await call(officeToken, paymentsPath + "?offset=1")).body.data, [payments.body.data[1]]);
          assert.deepEqual((await call(officeToken, `/learners/${children[0].id}/payments`)).body.data, []);
          const cash = { ...payload, requestId: randomUUID(), amount: "6000", paymentMethod: "CASH", reference: undefined, proofDetails: "Cash handover note" };
          assert.equal((await call(officeToken, "/submissions", cash, "POST")).code, 201);
          const cashReviewPath = `/review/${cash.requestId}`;
          assert.equal((await call(bursarToken, cashReviewPath, { ...approve, verified: false }, "PUT")).code, 400);
          const pending = await call(bursarToken, "/review?status=PENDING");
          assert.deepEqual(pending.body.data.map((row: { id: string }) => row.id), [cash.requestId]);
          // S4: Head Teacher cannot decide intake submission while Bursar is active
          assert.equal((await call(headToken, cashReviewPath, { decision: "DECLINE", reason: "Not allowed while active" }, "PUT")).code, 403);
          const declined = await call(bursarToken, cashReviewPath, { decision: "DECLINE", reason: "Could not verify the cash handover." }, "PUT");
          assert.equal(declined.body.data.status, "DECLINED");
          assert.equal(declined.body.data.receiptId, null);
          const admLearner = await db.insert(s.students).values({
            firstName: "AdmSearch",
            lastName: "Learner",
            gender: "MALE",
            classId: cls.id,
            primaryGuardianId: parents[0].id,
            admissionDate: "2026-05-01",
            admissionNumber: "ADM-998877",
            status: "ACTIVE",
          }).returning();
          const foundByAdm = await P.searchLearners("ADM-998877");
          assert.ok(foundByAdm.some((row: any) => row.student?.id === admLearner[0].id));
          await db.delete(s.students).where(s.eq(s.students.id, admLearner[0].id));
          const receipts = await db.select().from(s.feePayments).where(s.eq(s.feePayments.studentId, learner.id));
          assert.equal(receipts.length, 2);
          await db.update(s.feePayments).set({ isReversed: true }).where(s.eq(s.feePayments.id, String(directlyPosted.receipts[0].id)));
          assert.deepEqual((await call(officeToken, paymentsPath)).body.data, [payments.body.data[1]]);
        } finally {
          await closeHttpServer(server);
        }
      });
      await t.test(
        "Head Teacher permission expires after the following term",
        async () => {
          const requests = await D.list();
          const approved = requests.items.find(
            (r: any) =>
              r.studentId === children[1].id && r.status === "APPROVED",
          );
          assert.equal(approved?.untilYear, 2026);
          assert.equal(approved?.untilTerm, 3);
          await db.update(s.academicTerms).set({ isCurrent: false });
          await db.update(s.systemSettings).set({ currentAcademicYear: 2027 });
          await db.insert(s.academicTerms).values({
            year: 2027,
            termNumber: 1,
            startDate: "2027-01-01",
            endDate: "2027-04-01",
            isCurrent: true,
          });
          const page = await BursarService.balances({
            academicYear: 2027,
            termNumber: 1,
            classId: cls.id,
            search: "",
            limit: 25,
            offset: 0,
          });
          assert.equal(
            page.items.find((r: any) => r.id === children[1].id)?.carryApproved,
            false,
          );
        },
      );
      await t.test("F2 fee waivers, F3 advance payments on zero balance, and F7 fee SMS formatting/preview", async () => {
        const { FeeWaiversService } = await import("../src/modules/finance/feeWaivers.service.js");
        const { FeeSmsService } = await import("../src/modules/finance/feeSms.service.js");
        const [activeTerm] = await db.select().from(s.academicTerms).where(s.eq(s.academicTerms.isCurrent, true)).limit(1);
        const [waiverParent] = await db.insert(s.guardians).values({
          fullName: "Waiver Advance Parent",
          phoneNumber: "0712345678",
          idNumber: `WP-${randomUUID().slice(0, 8)}`,
        }).returning();
        const [waiverLearner] = await db.insert(s.students).values({
          firstName: "Waiver",
          lastName: "Advance",
          gender: "FEMALE",
          classId: cls.id,
          primaryGuardianId: waiverParent.id,
          admissionDate: `${activeTerm.year}-01-01`,
          status: "ACTIVE",
        }).returning();
        await db.insert(s.studentBills).values({
          studentId: waiverLearner.id,
          termId: activeTerm.id,
          title: `Term ${activeTerm.termNumber} fees`,
          billedAmount: "5000.00",
          netAmount: "5000.00",
          balance: "5000.00",
        });

        // F2: exceed billedAmount rejected
        await assert.rejects(
          () => FeeWaiversService.request({
            studentId: waiverLearner.id,
            termId: activeTerm.id,
            category: "ORPHAN_NEEDY",
            amount: "6000.00",
            reason: "Exceeds fee bill",
          }, bursar.id),
          /exceeds/i,
        );
        // F2: Bursar requests waiver, cannot self-approve, Head Teacher approves
        const reqWaiver = await FeeWaiversService.request({
          studentId: waiverLearner.id,
          termId: activeTerm.id,
          category: "SIBLING_DISCOUNT",
          amount: "1000.00",
          reason: "Third sibling attending the school",
        }, bursar.id);
        await assert.rejects(
          () => FeeWaiversService.decide(reqWaiver.id, { approve: true }, bursar.id, "BURSAR"),
          (err: any) => err?.status === 403,
        );
        const approved = await FeeWaiversService.decide(reqWaiver.id, { approve: true }, head.id, "HEAD_TEACHER");
        assert.equal(approved.status, "APPROVED");
        assert.equal(approved.newBalance, "4000.00");
        const [updatedBill] = await db.select().from(s.studentBills).where(s.and(
          s.eq(s.studentBills.studentId, waiverLearner.id),
          s.eq(s.studentBills.termId, activeTerm.id),
        ));
        assert.equal(updatedBill.waiverAmount, "1000.00");
        assert.equal(updatedBill.netAmount, "4000.00");
        assert.equal(updatedBill.balance, "4000.00");

        // F3: settle balance to 0.00 then record advance payment on 0.00 balance
        const nairobiToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
        await P.record({
          requestKey: randomUUID(),
          parentId: waiverParent.id,
          currentTermId: activeTerm.id,
          paymentMethod: "CASH",
          paymentDate: `${nairobiToday}T10:00:00+03:00`,
          entries: [{ studentId: waiverLearner.id, amountPaid: "4000.00" }],
        }, bursar.id);
        const zeroCtx = await P.context(waiverParent.id);
        assert.equal(zeroCtx.children.find((c: any) => c.id === waiverLearner.id)?.outstanding, "0.00");
        // F2: paid-in-full bill has no remaining unpaid balance eligible for waiver
        assert.equal((await FeeWaiversService.options(waiverLearner.id)).length, 0);
        await assert.rejects(
          () => FeeWaiversService.request({
            studentId: waiverLearner.id,
            termId: activeTerm.id,
            category: "ORPHAN_NEEDY",
            amount: "100.00",
            reason: "Cannot waive paid balance",
          }, bursar.id),
          /no remaining unpaid balance/i,
        );
        // Seed Term 2 fee structure for activeTerm.year so fullYearPayable is returned
        const [futureTerm] = await db.insert(s.academicTerms).values({
          year: activeTerm.year,
          termNumber: 2,
          startDate: `${activeTerm.year}-05-01`,
          endDate: `${activeTerm.year}-08-01`,
          isCurrent: false,
        }).onConflictDoNothing().returning();
        const futureTermRow = futureTerm || (await db.select().from(s.academicTerms).where(
          s.and(s.eq(s.academicTerms.year, activeTerm.year), s.eq(s.academicTerms.termNumber, 2)),
        ))[0];
        await db.insert(s.feeStructures).values({
          termId: futureTermRow.id,
          levelCategory: cls.levelCategory,
          totalAmount: "5000.00",
        }).onConflictDoNothing();
        const yearCtx = await P.context(waiverParent.id);
        const yearChild = yearCtx.children.find((c: any) => c.id === waiverLearner.id);
        assert.equal(yearChild?.remainingYearEstimate, "5000.00");
        assert.equal(yearChild?.fullYearPayable, "5000.00");

        const adv = await P.record({
          requestKey: randomUUID(),
          parentId: waiverParent.id,
          currentTermId: activeTerm.id,
          paymentMethod: "CASH",
          paymentDate: `${nairobiToday}T11:00:00+03:00`,
          entries: [{ studentId: waiverLearner.id, amountPaid: "500.00" }],
        }, bursar.id);
        assert.equal(adv.receipts.length, 1);
        const [creditBill] = await db.select().from(s.studentBills).where(s.and(
          s.eq(s.studentBills.studentId, waiverLearner.id),
          s.eq(s.studentBills.termId, activeTerm.id),
        ));
        assert.equal(creditBill.balance, "-500.00");

        // F7: SMS formatting and preview
        const receiptMsg = FeeSmsService.formatFeeReceiptSms({
          schoolName: "Eldoret Muslim Academy",
          receiptNumber: "REC-2026-0001",
          learnerName: "Waiver Advance",
          amountPaid: "500.00",
          balanceAfterPayment: "-500.00",
        });
        assert.ok(receiptMsg.length <= 160);
        assert.match(receiptMsg, /REC-2026-0001/);
        assert.match(receiptMsg, /Credit: KES 500\.00/);
        const reminderMsg = FeeSmsService.formatFeeReminderSms({
          schoolName: "Eldoret Muslim Academy",
          learnerName: "Test Learner",
          className: "Grade 4",
          outstanding: "1200.00",
          termNumber: 1,
          year: 2026,
        });
        assert.match(reminderMsg, /Due: KES 1,200\.00/);
        const preview = await FeeSmsService.previewReminders({
          classId: cls.id,
          excludeCarryApproved: true,
        });
        assert.equal(typeof preview.eligibleCount, "number");
        assert.equal(typeof preview.totalSegments, "number");
      });
    } finally {
      for (const k of methods) (db as any)[k] = originals.get(k);
      await client.end({ timeout: 2 });
    }
  },
);

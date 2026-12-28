import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import * as s from "@school/shared";
import { db } from "../src/config/db.js";
import { CurrentFeesService as C } from "../src/modules/finance/currentFees.service.js";
import { ParentPaymentsService as P } from "../src/modules/finance/parentPayments.service.js";
import { FinanceService as F } from "../src/modules/finance/finance.service.js";
import { AcademicTermsService as T } from "../src/modules/academic-terms/academicTerms.service.js";
import { FeeStructuresService as Rates } from "../src/modules/fee-structures/feeStructures.service.js";
import { AdmissionsService as Admissions } from "../src/modules/admissions/admissions.service.js";
import { SettingsService } from "../src/modules/settings/settings.service.js";

test(
  "term selection automatically applies fees and retains old debt without a billing step",
  { skip: !process.env.AUTOMATIC_FEE_TEST_DATABASE_URL, timeout: 120000 },
  async (t) => {
    const client = postgres(process.env.AUTOMATIC_FEE_TEST_DATABASE_URL!, {
      max: 10,
    });
    const local = s.drizzle(client);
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
        .values({ name: "AUTO_" + suffix })
        .returning();
      const [head] = await db
        .insert(s.users)
        .values({
          roleId: role.id,
          email: suffix + "@example.test",
          firstName: "Head",
          lastName: "Auto",
          passwordHash: "fixture",
          nationalId: suffix,
          phoneNumber: suffix,
        })
        .returning();
      await db.insert(s.systemSettings).values({ currentAcademicYear: 2026 });
      const terms = await db
        .insert(s.academicTerms)
        .values(
          [1, 2, 3].map((n) => ({
            year: 2026,
            termNumber: n,
            startDate: `2026-0${(n - 1) * 4 + 1}-01`,
            endDate:
              n === 1 ? "2026-04-30" : n === 2 ? "2026-08-31" : "2026-12-31",
            isCurrent: n === 1,
          })),
        )
        .returning();
      const [cls] = await db
        .insert(s.classes)
        .values({
          name: "Grade 2",
          numericOrder: 5,
          levelCategory: "LOWER_PRIMARY",
        })
        .returning();
      const [parent] = await db
        .insert(s.guardians)
        .values({
          fullName: "Auto Parent",
          phoneNumber: suffix,
          idNumber: suffix,
        })
        .returning();
      const children = await db
        .insert(s.students)
        .values(
          ["Aisha", "Ali"].map((firstName) => ({
            firstName,
            status: "ACTIVE" as const,
            lastName: "Auto",
            gender: "FEMALE" as const,
            primaryGuardianId: parent.id,
            classId: cls.id,
            admissionDate: "2026-01-01",
          })),
        )
        .returning();
      const rates = await db
        .insert(s.feeStructures)
        .values(
          terms.map((term, i) => ({
            termId: term.id,
            levelCategory: "LOWER_PRIMARY" as const,
            totalAmount: String(7000 + i * 1000),
          })),
        )
        .returning();
      const pay = (amount: string, termId = terms[0].id) =>
        P.record(
          {
            requestKey: randomUUID(),
            parentId: parent.id,
            currentTermId: termId,
            paymentDate: "2026-12-02T12:00:00+03:00",
            paymentMethod: "CASH",
            entries: [{ studentId: children[0].id, amountPaid: amount }],
          },
          head.id,
        );
      const bills = () => db.select().from(s.studentBills);
      await t.test(
        "saved current fees are immediately payable and statement reads do not create charges",
        async () => {
          const ctx = await P.context(parent.id);
          assert.equal(ctx.children[0].maxPayable, "7000.00");
          assert.equal(ctx.children[0].currentBalance, "7000.00");
          const statement = await F.getStudentStatement(children[0].id, {
            academicYear: 2026,
            termNumber: 1,
          });
          assert.equal(statement.summary.totalBalance, 7000);
          assert.equal(statement.summary.ledgerReconciles, true);
          assert.equal((await bills()).length, 0);
          const receipt = await pay("1000");
          assert.equal(receipt.receipts[0].allocations[0].amount, "1000.00");
          assert.equal((await bills()).length, 1);
        },
      );
      await t.test(
        "activating term two retains unpaid term-one fees and applies current fees automatically",
        async () => {
          const review = await T.getTransitionReview(terms[1].id);
          const [openExam] = await db.insert(s.examinations).values({
            termId: terms[0].id,
            title: "Term-one examination",
            status: "APPROVED",
          }).returning();
          await db.insert(s.feeDeferrals).values({
            studentId: children[0].id, termId: terms[0].id, amount: "6000", requestedById: head.id,
          });
          await assert.rejects(
            () => T.updateTerm(terms[1].id, { isCurrent: true }, head.id, { reviewToken: review.reviewToken }),
            /review changed/i,
          );
          const refreshed = await T.getTransitionReview(terms[1].id);
          assert.equal(refreshed.from?.id, terms[0].id);
          assert.equal(refreshed.openExams[0].id, openExam.id);
          assert.equal(refreshed.pendingCarryForwards, 1);
          assert.equal(typeof refreshed.pendingIntakes, "number");
          await assert.rejects(
            () => T.updateTerm(terms[1].id, { isCurrent: true }, head.id, { reviewToken: refreshed.reviewToken }),
            /enter a reason/i,
          );
          assert.equal((await T.getCurrentTerm(2026))?.id, terms[0].id);
          const reason = "The DOS will finish the original term's examination.";
          await T.updateTerm(terms[1].id, { isCurrent: true }, head.id, { reviewToken: refreshed.reviewToken, reason });
          const [audit] = await db.select().from(s.auditLogs)
            .where(s.and(s.eq(s.auditLogs.entityId, terms[1].id), s.eq(s.auditLogs.action, "ACADEMIC_TERM_CHANGED")));
          assert.deepEqual((audit.newValues as { transition: unknown }).transition, { ...refreshed, reason });
          const ctx = await P.context(parent.id);
          const a = ctx.children.find((c: any) => c.id === children[0].id)!;
          assert.equal(a.previousBalance, "6000.00");
          assert.equal(a.currentBalance, "8000.00");
          assert.equal(a.maxPayable, "14000.00");
          assert.equal((await bills()).length, 4);
          const receipt = await pay("6500", terms[1].id);
          assert.deepEqual(
            receipt.receipts[0].allocations.map((a: any) => [
              a.termNumber,
              a.amount,
            ]),
            [
              [1, "6000.00"],
              [2, "500.00"],
            ],
          );
          const statement = await F.getStudentStatement(children[0].id, {
            academicYear: 2026,
            termNumber: 2,
          });
          assert.equal(statement.account.previousBalance, "0.00");
          assert.equal(statement.account.currentBalance, "7500.00");
          assert.equal(statement.summary.ledgerReconciles, true);
          await assert.rejects(
            () =>
              P.record(
                {
                  requestKey: randomUUID(),
                  parentId: parent.id,
                  currentTermId: terms[1].id,
                  paymentDate: "2099-01-01T12:00:00+03:00",
                  paymentMethod: "CASH",
                  entries: [{ studentId: children[0].id, amountPaid: "100" }],
                },
                head.id,
              ),
            /future/,
          );
          // X + 10 overpayment on children[1] carries forward as next-term credit without disturbing children[0]
          const overpaid = await P.record(
            {
              requestKey: randomUUID(),
              parentId: parent.id,
              currentTermId: terms[1].id,
              paymentDate: "2026-12-02T12:00:00+03:00",
              paymentMethod: "CASH",
              entries: [{ studentId: children[1].id, amountPaid: "15010" }],
            },
            head.id,
          );
          assert.equal(overpaid.receipts[0].balanceAfterPayment, "-10.00");
          const child1Term2 = (await bills()).find(
            (b) => b.studentId === children[1].id && b.termId === terms[1].id,
          )!;
          assert.equal(child1Term2.balance, "-10.00");
          const afterOverpay = await P.context(parent.id);
          assert.equal(
            afterOverpay.children.find((c: any) => c.id === children[1].id)?.maxPayable,
            "0.00",
          );
          await assert.rejects(() => pay("1", terms[0].id), /term changed/);
        },
      );
      await t.test(
        "current fee edits update current charges while historical charges and payments stay intact",
        async () => {
          await Rates.batchUpdate(
            [{ id: rates[1].id, totalAmount: "8500" }],
            head.id,
          );
          const all = await bills();
          const current = all.find(
            (b) => b.studentId === children[0].id && b.termId === terms[1].id,
          )!;
          assert.equal(current.billedAmount, "8500.00");
          assert.equal(current.paidAmount, "500.00");
          assert.equal(current.balance, "8000.00");
          assert.equal(
            all.find(
              (b) => b.studentId === children[0].id && b.termId === terms[0].id,
            )?.billedAmount,
            "7000.00",
          );
          // Lowering current-term fee below amount paid converts the excess into next-term credit
          await Rates.batchUpdate(
            [{ id: rates[1].id, totalAmount: "400" }],
            head.id,
          );
          const lowered = (await bills()).find(
            (b) => b.studentId === children[0].id && b.termId === terms[1].id,
          )!;
          assert.equal(lowered.billedAmount, "400.00");
          assert.equal(lowered.paidAmount, "500.00");
          assert.equal(lowered.balance, "-100.00");
          // Restore rate so subsequent subtests continue with 8500.00
          await Rates.batchUpdate(
            [{ id: rates[1].id, totalAmount: "8500" }],
            head.id,
          );
          const restored = (await bills()).find(
            (b) => b.studentId === children[0].id && b.termId === terms[1].id,
          )!;
          assert.equal(restored.balance, "8000.00");
          // Past terms are locked and cannot be edited
          await assert.rejects(
            () =>
              Rates.batchUpdate(
                [{ id: rates[0].id, totalAmount: "7100" }],
                head.id,
              ),
            /past terms are locked/,
          );
          assert.equal(
            (
              await db
                .select()
                .from(s.feeStructures)
                .where(s.eq(s.feeStructures.id, rates[1].id))
            )[0].totalAmount,
            "8500.00",
          );
          await Rates.batchUpdate(
            [{ id: rates[2].id, totalAmount: "9500" }],
            head.id,
          );
          assert.equal(
            (await bills()).some((b) => b.termId === terms[2].id),
            false,
          );
        },
      );
      await t.test(
        "automatic fee synchronization and payment recording use consistent locks",
        async () => {
          await Promise.all([
            C.synchronize(head.id),
            pay("100", terms[1].id),
          ]);
          const ctx = await P.context(parent.id);
          assert.equal(
            ctx.children.find((c: any) => c.id === children[0].id)?.maxPayable,
            "7900.00",
          );
        },
      );
      await t.test(
        "a learner admitted mid-term receives only the active term fee automatically",
        async () => {
          const learner = await Admissions.admitStudent(
            {
              firstName: "Late",
              lastName: "Auto",
              gender: "FEMALE",
              classId: cls.id,
              admissionDate: "2026-06-01",
            },
            { existingGuardianId: parent.id },
            head.id,
            true,
          );
          const own = (await bills()).filter((b) => b.studentId === learner.id);
          assert.equal(own.length, 1);
          assert.equal(own[0].termId, terms[1].id);
          assert.equal(own[0].netAmount, "8500.00");
        },
      );
      await t.test(
        "concurrent repeated term activation and synchronization never duplicate fees",
        async () => {
          await Promise.all([
            T.updateTerm(terms[2].id, { isCurrent: true }, head.id),
            T.updateTerm(terms[2].id, { isCurrent: true }, head.id),
          ]);
          const count = (await bills()).length;
          const audits = (await db.select().from(s.auditLogs)).length;
          await Promise.all([C.synchronize(head.id), C.synchronize(head.id)]);
          assert.equal((await bills()).length, count);
          assert.equal((await db.select().from(s.auditLogs)).length, audits);
          assert.equal(
            (await bills()).filter((b) => b.termId === terms[2].id).length,
            3,
          );
          const ctx = await P.context(parent.id);
          const a = ctx.children.find((c: any) => c.id === children[0].id)!;
          assert.equal(a.previousBalance, "7900.00");
          assert.equal(a.currentBalance, "9500.00");
        },
      );
      await t.test(
        "an audit failure rolls back term selection and automatic charges together",
        async () => {
          const [future] = await db
            .insert(s.academicTerms)
            .values({
              year: 2027,
              termNumber: 1,
              startDate: "2027-01-01",
              endDate: "2027-04-30",
            })
            .returning();
          await client.unsafe(
            "CREATE FUNCTION auto_fee_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$",
          );
          await client.unsafe(
            "CREATE TRIGGER auto_fee_fail BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION auto_fee_fail()",
          );
          try {
            await assert.rejects(() =>
              T.updateTerm(terms[0].id, { isCurrent: true }, head.id),
            );
          } finally {
            await client.unsafe("DROP TRIGGER auto_fee_fail ON audit_logs");
            await client.unsafe("DROP FUNCTION auto_fee_fail()");
          }
          assert.equal((await T.getCurrentTerm(2026))?.id, terms[2].id);
          await assert.rejects(
            () => T.getTransitionReview(terms[0].id),
            /Cannot switch back to an earlier term/,
          );
          await assert.rejects(
            () => T.getTransitionReview(future.id),
            /Select a term within the current academic year/,
          );
          // Future-year admission is not billed during 2026 Term 3
          const [futureAdmission] = await db
            .insert(s.students)
            .values({
              firstName: "NextYear",
              lastName: "NextYearAuto",
              status: "ACTIVE" as const,
              gender: "MALE" as const,
              primaryGuardianId: parent.id,
              classId: cls.id,
              admissionDate: "2027-01-15",
            })
            .returning();
          await C.synchronize(head.id);
          assert.equal(
            (await bills()).some((b) => b.studentId === futureAdmission.id && b.termId === terms[2].id),
            false,
          );
          await db.insert(s.feeStructures).values({
            termId: future.id,
            levelCategory: "LOWER_PRIMARY",
            totalAmount: "10000",
          });
          await T.updateTerm(future.id, { isCurrent: true }, head.id);
          await SettingsService.updateSettings(
            { currentAcademicYear: 2027 },
            head.id,
          );
          assert.equal(
            (await bills()).filter((b) => b.termId === future.id).length,
            4,
          );
          assert.equal(
            (await bills()).find(
              (b) => b.studentId === children[0].id && b.termId === terms[2].id,
            )?.netAmount,
            "9500.00",
          );
        },
      );
      await t.test(
        "active learners admitted after the selected term end remain visible and payable; family counts match",
        async () => {
          const [family] = await db
            .insert(s.guardians)
            .values({
              fullName: "Eligibility " + suffix,
              phoneNumber: "e" + suffix,
              idNumber: "e" + suffix,
            })
            .returning();
          const [late, former, futureOnly, pending] = await db
            .insert(s.students)
            .values(
              [
                {
                  firstName: "AfterEnd",
                  lastName: suffix,
                  status: "ACTIVE" as const,
                  admissionDate: "2027-09-16",
                },
                {
                  firstName: "Former",
                  lastName: suffix,
                  status: "TRANSFERRED" as const,
                  admissionDate: "2026-01-01",
                },
                {
                  firstName: "FutureOnly",
                  lastName: suffix,
                  status: "TRANSFERRED" as const,
                  admissionDate: "2026-01-01",
                },
                {
                  firstName: "Pending",
                  lastName: suffix,
                  status: "PENDING" as const,
                  admissionDate: "2026-01-01",
                },
              ].map((row) => ({
                ...row,
                gender: "FEMALE" as const,
                primaryGuardianId: family.id,
                classId: cls.id,
              })),
            )
            .returning();
          const [term2027] = await db
            .select()
            .from(s.academicTerms)
            .where(
              s.and(
                s.eq(s.academicTerms.year, 2027),
                s.eq(s.academicTerms.termNumber, 1),
              ),
            );
          const [term2028] = await db
            .insert(s.academicTerms)
            .values({
              year: 2028,
              termNumber: 1,
              startDate: "2028-01-01",
              endDate: "2028-04-30",
            })
            .returning();
          await db.insert(s.studentBills).values([
            {
              studentId: former.id,
              termId: terms[2].id,
              title: "Former fees",
              billedAmount: "500",
              netAmount: "500",
              balance: "500",
            },
            {
              studentId: futureOnly.id,
              termId: term2028.id,
              title: "Future record",
              billedAmount: "500",
              netAmount: "500",
              balance: "500",
            },
          ]);
          const found = await P.search("Eligibility " + suffix);
          assert.equal(found[0].childCount, 2);
          let ctx = await P.context(family.id);
          assert.equal(ctx.children.length, 2);
          assert.equal(
            ctx.children.find((r: any) => r.id === late.id)?.maxPayable,
            "10000.00",
          );
          assert.equal(
            ctx.children.some(
              (r: any) => r.id === futureOnly.id || r.id === pending.id,
            ),
            false,
          );
          const matches = await P.searchLearners(suffix);
          assert.equal(matches.length, 2);
          assert.equal(
            matches.some((r: any) => (r.student as any).id === late.id),
            true,
          );
          await assert.rejects(
            () =>
              F.getStudentStatement(late.id, {
                academicYear: 2026,
                termNumber: 3,
              }),
            /No fee account/,
          );
          const payload = {
            requestKey: randomUUID(),
            parentId: family.id,
            currentTermId: term2027.id,
            paymentMethod: "CASH",
            paymentDate: "2026-12-01T12:00:00+03:00",
            entries: [{ studentId: late.id, amountPaid: "1000" }],
          };
          const before = (await bills()).length;
          await assert.rejects(() =>
            P.record({ ...payload, paymentDate: undefined }, head.id),
          );
          await assert.rejects(() =>
            P.record({ ...payload, paymentDate: "not-a-date" }, head.id),
          );
          assert.equal((await bills()).length, before);
          const receipt = await P.record(payload, head.id);
          assert.equal(
            new Date(String(receipt.receipts[0].paymentDate)).toISOString(),
            "2026-12-01T09:00:00.000Z",
          );
          ctx = await P.context(family.id);
          assert.equal(
            ctx.children.find((r: any) => r.id === late.id)?.maxPayable,
            "9000.00",
          );
          const own = (await bills()).filter((b) => b.studentId === late.id);
          assert.equal(own.length, 1);
          assert.equal(own[0].termId, term2027.id);
        },
      );
    } finally {
      for (const k of methods) (db as any)[k] = originals.get(k);
      await client.end({ timeout: 2 });
    }
  },
);

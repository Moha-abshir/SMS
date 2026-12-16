import { seedReversedReceipt } from "./helpers/legacyFeeHistory.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import * as s from "@school/shared";
import { db } from "../src/config/db.js";
import { FinanceService } from "../src/modules/finance/finance.service.js";
import { BursarService } from "../src/modules/bursar/bursar.service.js";
import { FeeStructuresService } from "../src/modules/fee-structures/feeStructures.service.js";
import {
  learnerFeeAccount,
  postedAccountTotals,
} from "../src/modules/finance/feeAccounts.js";

test(
  "term fee accounts carry arrears and advances without manufacturing cash or historical charges",
  { skip: !process.env.FEE_ACCOUNT_TEST_DATABASE_URL, timeout: 60000 },
  async (t) => {
    const client = postgres(process.env.FEE_ACCOUNT_TEST_DATABASE_URL!, {
      max: 6,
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
    const original = new Map(methods.map((k) => [k, db[k]]));
    for (const k of methods)
      (db as any)[k] = (local[k] as Function).bind(local);
    const suffix = randomUUID().slice(0, 8);
    try {
      const [role] = await db
        .insert(s.roles)
        .values({ name: `ACCOUNT_${suffix}` })
        .returning();
      const makeUser = async (label: string) =>
        (
          await db
            .insert(s.users)
            .values({
              email: `${label}${suffix}@example.test`,
              firstName: label,
              lastName: "Account",
              passwordHash: "test",
              roleId: role.id,
              nationalId: label + suffix,
              phoneNumber: label + suffix,
            })
            .returning()
        )[0];
      const head = await makeUser("head"),
        bursar = await makeUser("bursar");
      await db.insert(s.systemSettings).values({ currentAcademicYear: 2026 });
      const [pp1, g4] = await db
        .insert(s.classes)
        .values([
          { name: `PP1 ${suffix}`, numericOrder: 2, levelCategory: "PPE" },
          {
            name: `Grade 4 ${suffix}`,
            numericOrder: 7,
            levelCategory: "UPPER_PRIMARY",
          },
        ])
        .returning();
      const [guardian] = await db
        .insert(s.guardians)
        .values({
          fullName: "Account Parent",
          phoneNumber: suffix,
          idNumber: suffix,
        })
        .returning();
      const learner = async (
        name: string,
        classId: string,
        admissionDate = "2026-01-01",
      ) =>
        (
          await db
            .insert(s.students)
            .values({
              firstName: name,
              lastName: suffix,
              assessmentNumber: name + suffix,
              gender: "FEMALE",
              classId,
              primaryGuardianId: guardian.id,
              admissionDate,
              status: "ACTIVE",
            })
            .returning()
        )[0];
      const a = await learner("Advance", pp1.id),
        b = await learner("Arrears", g4.id);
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
            isCurrent: true,
            startDate: "2026-05-01",
            endDate: "2026-08-01",
          },
          {
            year: 2026,
            termNumber: 3,
            startDate: "2026-09-01",
            endDate: "2026-12-01",
          },
          {
            year: 2027,
            termNumber: 1,
            startDate: "2027-01-01",
            endDate: "2027-04-01",
          },
        ])
        .returning();
      const rates = await db
        .insert(s.feeStructures)
        .values(
          terms.flatMap((term) => [
            {
              termId: term.id,
              levelCategory: "PPE" as const,
              totalAmount: term.year === 2026 ? "6000.00" : "6500.00",
            },
            {
              termId: term.id,
              levelCategory: "UPPER_PRIMARY" as const,
              totalAmount: term.year === 2026 ? "7500.00" : "8000.00",
            },
          ]),
        )
        .returning();
      const period = { academicYear: 2026, termNumber: 2 };
      await t.test(
        "unbilled expected fees use saved rates without approval and grade filters without writing bills",
        async () => {
          const before = queries;
          const result = await BursarService.balances({
            ...period,
            classId: pp1.id,
            search: "",
            limit: 25,
            offset: 0,
          });
          assert.equal(queries - before, 3);
          assert.equal(result.total, 1);
          assert.equal(result.items[0].id, a.id);
          assert.equal(result.items[0].expected, "6000.00");
          assert.equal(result.items[0].outstanding, "6000.00");
          assert.equal(result.items[0].feeFromStructure, true);
          assert.equal((await db.select().from(s.studentBills)).length, 0);
        },
      );
      await db.insert(s.studentBills).values([{studentId:a.id,termId:terms[0].id,title:'Historical term 1',billedAmount:'6000.00',netAmount:'6000.00',balance:'6000.00'},{studentId:b.id,termId:terms[0].id,title:'Historical term 1',billedAmount:'7500.00',netAmount:'7500.00',balance:'7500.00'}]);
      await FinanceService.generateBills(2026, 2, head.id);
      // Historical fixtures intentionally retain pre-policy overpayments; new recording forbids them.
      const pay=async(studentId:string,termNumber:number,amountPaid:string)=>{
        const [bill]=await db.select().from(s.studentBills).where(s.and(s.eq(s.studentBills.studentId,studentId),s.eq(s.studentBills.termId,terms[termNumber-1].id)));
        const [payment]=await db.insert(s.feePayments).values({studentId,billId:bill.id,receiptNumber:`LEGACY-${randomUUID()}`,amountPaid,paymentMethod:'CASH',paidBy:'Account Parent',academicYear:2026,termNumber,recordedById:bursar.id}).returning();
        const paid=Number(bill.paidAmount)+Number(amountPaid);await db.update(s.studentBills).set({paidAmount:paid.toFixed(2),balance:(Number(bill.netAmount)-paid).toFixed(2)}).where(s.eq(s.studentBills.id,bill.id));return payment;
      };
      const overpayment = await pay(a.id, 1, "8000.00");
      await pay(a.id, 2, "1000.00");
      await pay(b.id, 1, "2000.00");
      await pay(b.id, 2, "6000.00");
      await t.test(
        "advances reduce the next term while cash receipts stay distinct",
        async () => {
          const { account, openingSources } = await learnerFeeAccount(
            a.id,
            period,
          );
          assert.equal(account.advanceBroughtForward, "2000.00");
          assert.equal(account.paidAmount, "1000.00");
          assert.equal(account.outstanding, "3000.00");
          assert.equal(account.appliedToTerm, "3000.00");
          assert.equal(account.advanceForNextTerm, "0");
          assert.equal(openingSources[0].closingBalance, "-2000.00");
          const statement = await FinanceService.getStudentStatement(
            a.id,
            period,
          );
          assert.equal(
            statement.ledger[0].description,
            "Advance brought forward",
          );
          assert.equal(statement.ledger[0].credit, 2000);
          assert.equal(statement.ledger.at(-1)?.balance, 3000);
          assert.equal(statement.summary.ledgerReconciles, true);
        },
      );
      await t.test(
        "arrears are settled before current fees and reports net each learner separately",
        async () => {
          const { account } = await learnerFeeAccount(b.id, period);
          assert.equal(account.arrearsBroughtForward, "5500.00");
          assert.equal(account.paidToArrears, "5500.00");
          assert.equal(account.appliedToTerm, "500.00");
          assert.equal(account.outstanding, "7000.00");
          const totals = await postedAccountTotals(period);
          assert.equal(totals.outstanding, "10000.00");
          assert.equal(totals.credits, "0");
          const summary = await FinanceService.getFinancialSummary(2026, 2);
          assert.equal(summary.totalOutstanding, 10000);
          assert.equal(summary.totalCredits, 0);
          assert.equal(summary.totalCollected, 7000);
          const report = await BursarService.report(period);
          assert.equal(report.outstanding.outstanding, "10000.00");
          assert.equal(report.collections, "7000.00");
          const before = (await db.select().from(s.feePayments)).length;
          await learnerFeeAccount(a.id, period);
          await learnerFeeAccount(a.id, period);
          assert.equal((await db.select().from(s.feePayments)).length, before);
        },
      );
      await t.test(
        "current fee edits apply automatically while previous charges remain intact",
        async () => {
          const rate = rates.find(
            (r) => r.termId === terms[1].id && r.levelCategory === "PPE",
          )!;
          await FeeStructuresService.batchUpdate(
            [{ id: rate.id, totalAmount: "7000.00" }],
            head.id,
          );
          assert.equal(
            (await learnerFeeAccount(a.id, period)).account.expectedAmount,
            "7000.00",
          );
          const late = await learner("Late", pp1.id, "2026-05-02");
          assert.equal(
            (await learnerFeeAccount(late.id, period)).account.expectedAmount,
            "7000.00",
          );
        },
      );
      await t.test(
        "legacy class overrides need no approval; missing rates remain unknown",
        async () => {
          await db.update(s.academicTerms).set({isCurrent:false});
          await db.update(s.academicTerms).set({isCurrent:true}).where(s.eq(s.academicTerms.id,terms[2].id));
          const [override] = await db
            .insert(s.feeStructures)
            .values({
              termId: terms[2].id,
              classId: pp1.id,
              levelCategory: "PPE",
              totalAmount: "9000.00",
            })
            .returning();
          assert.equal(
            (
              await learnerFeeAccount(a.id, {
                academicYear: 2026,
                termNumber: 3,
              })
            ).account.expectedAmount,
            "9000.00",
          );
          await db
            .update(s.feeStructures)
            .set({ approvedAt: null, approvedById: null })
            .where(s.eq(s.feeStructures.id, override.id));
          const { account } = await learnerFeeAccount(a.id, {
            academicYear: 2026,
            termNumber: 3,
          });
          assert.equal(account.expectedAmount, "9000.00");
          assert.equal(account.balanceComplete, true);
          // Truly missing rates still block billing and cannot invent zero fees.
          await db
            .update(s.feeStructures)
            .set({ deletedAt: new Date() })
            .where(
              s.and(
                s.eq(s.feeStructures.termId, terms[2].id),
                s.eq(s.feeStructures.levelCategory, "PPE"),
              ),
            );
          const missing = await learnerFeeAccount(a.id, {
            academicYear: 2026,
            termNumber: 3,
          });
          assert.equal(missing.account.expectedAmount, null);
          assert.equal(missing.account.balanceComplete, false);
          assert.equal(missing.account.advanceForNextTerm, null);
          await db.update(s.academicTerms).set({isCurrent:false});
          await db.update(s.academicTerms).set({isCurrent:true}).where(s.eq(s.academicTerms.id,terms[1].id));
        },
      );
      await t.test(
        "historically reversed receipts are excluded from carry-forward",
        async () => {
          await seedReversedReceipt(overpayment.id, bursar.id, head.id);
          await db.update(s.studentBills).set({ paidAmount: "0.00", balance: "6000.00" })
            .where(s.eq(s.studentBills.id, overpayment.billId!));
          const before = (await db.select().from(s.feePayments)).length;
          for (let i = 0; i < 2; i++) {
            const statement = await FinanceService.getStudentStatement(
              a.id,
              period,
            );
            assert.equal(statement.account.arrearsBroughtForward, "6000.00");
            assert.equal(statement.account.outstanding, "12000.00");
            assert.equal(statement.ledger.at(-1)?.balance, 12000);
            assert.equal(statement.summary.ledgerReconciles, true);
          }
          assert.equal((await db.select().from(s.feePayments)).length, before);
        },
      );
      await t.test(
        "carry-forward crosses academic years using posted history, not guessed historical grades",
        async () => {
          await db.update(s.systemSettings).set({ currentAcademicYear: 2027 });
          await db.update(s.academicTerms).set({isCurrent:false});
          await db.update(s.academicTerms).set({isCurrent:true}).where(s.eq(s.academicTerms.id,terms[3].id));
          await FinanceService.generateBills(2027, 1, head.id);
          const account = (
            await learnerFeeAccount(a.id, { academicYear: 2027, termNumber: 1 })
          ).account;
          assert.equal(account.arrearsBroughtForward, "12000.00");
          assert.equal(account.expectedAmount, "6500.00");
          assert.equal(account.outstanding, "18500.00");
        },
      );
    } finally {
      for (const k of methods) (db as any)[k] = original.get(k);
      await client.end({ timeout: 1 });
    }
  },
);

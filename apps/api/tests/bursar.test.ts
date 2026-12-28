import { seedReversedReceipt } from "./helpers/legacyFeeHistory.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import postgres from "postgres";
import jwt from "jsonwebtoken";
import * as schema from "@school/shared";
import { db } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import app from "../src/app.js";
import { initializeBursarSchema } from "../src/config/bursarMigration.js";
import { closeHttpServer } from "./helpers/securityDbLock.js";
import { BursarService as S } from "../src/modules/bursar/bursar.service.js";
import {
  entryInput,
  expenseInput,
  periodFilters,
  validateAttachment,
} from "../src/modules/bursar/bursar.rules.js";
import { FinanceService } from "../src/modules/finance/finance.service.js";
import { FeeDeferralsService } from "../src/modules/finance/feeDeferrals.service.js";
import { setUserSessionCache } from "../src/middleware/auth.js";
import { SettingsService } from "../src/modules/settings/settings.service.js";

test("bursar validation rejects invalid dates, money, missing references and disguised files", () => {
  assert.equal(
    periodFilters.safeParse({ academicYear: 2026, from: "2026-02-30" }).success,
    false,
  );
  assert.equal(
    periodFilters.safeParse({
      academicYear: 2026,
      from: "2026-12-01",
      to: "2026-01-01",
    }).success,
    false,
  );
  const entry = {
    requestKey: randomUUID(),
    title: "Stationery",
    amount: "100.01",
    party: "Test shop",
    entryDate: "2026-01-01",
    academicYear: 2026,
    termNumber: 1,
    paymentMethod: "CASH",
  };
  assert.equal(entryInput.safeParse(entry).success, true);
  const { party, ...withoutParty } = entry;
  assert.equal(expenseInput.parse(withoutParty).party, "");
  assert.equal(expenseInput.parse({ ...withoutParty, party: "  " }).party, "");
  assert.equal(entryInput.safeParse(withoutParty).success, false);
  for (const amount of ["0", "-1", "0.001", "Infinity"])
    assert.equal(entryInput.safeParse({ ...entry, amount }).success, false);
  assert.equal(
    entryInput.safeParse({ ...entry, paymentMethod: "MANUAL_MPESA" }).success,
    false,
  );
  assert.throws(() =>
    validateAttachment({
      buffer: Buffer.from("<svg>"),
      mimetype: "image/png",
      originalname: "fake.png",
    }),
  );
  assert.equal(
    validateAttachment({
      buffer: Buffer.from("%PDF-1.7\ntest"),
      mimetype: "application/pdf",
      originalname: "invoice.pdf",
    })?.type,
    "application/pdf",
  );
});

test(
  "bursar finance integrity, reports, history and role boundaries",
  { skip: !process.env.BURSAR_TEST_DATABASE_URL, timeout: 60000 },
  async (t) => {
    const r2Config = {
      CLOUDFLARE_R2_ACCOUNT_ID: "test",
      CLOUDFLARE_R2_ACCESS_KEY_ID: "test",
      CLOUDFLARE_R2_SECRET_ACCESS_KEY: "test",
      CLOUDFLARE_R2_BUCKET_NAME: "test-expense-attachments",
    };
    const priorR2Config = Object.keys(r2Config).map((name) => [name, process.env[name]] as const);
    Object.assign(process.env, r2Config);
    t.after(() => {
      for (const [name, value] of priorR2Config) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    const documents = new Map<string, { data: Buffer; encryptionKey: string }>();
    let puts = 0;
    let failUpload = false;
    t.mock.method(S3Client.prototype, "send", async (command: PutObjectCommand | GetObjectCommand | DeleteObjectCommand) => {
      const input = command.input;
      assert.equal(input.Bucket, r2Config.CLOUDFLARE_R2_BUCKET_NAME);
      assert.match(input.Key ?? "", /^(expense|income)-attachments\/[a-f\d-]{36}$/);
      const key = input.Key!;
      if (command instanceof DeleteObjectCommand) {
        documents.delete(key);
        return {};
      }
      const { SSECustomerKey, SSECustomerAlgorithm, SSECustomerKeyMD5 } = command.input;
      assert.ok(SSECustomerKey);
      const keyBytes = Buffer.from(SSECustomerKey, "base64");
      assert.equal(keyBytes.length, 32);
      assert.equal(SSECustomerAlgorithm, "AES256");
      assert.equal(SSECustomerKeyMD5, createHash("md5").update(keyBytes).digest("base64"));
      if (command instanceof PutObjectCommand) {
        puts++;
        documents.set(key, { data: Buffer.from(command.input.Body as Buffer), encryptionKey: SSECustomerKey });
        if (failUpload) throw new Error("Simulated R2 upload timeout");
        return {};
      }
      const object = documents.get(key);
      assert.ok(object);
      assert.equal(SSECustomerKey, object.encryptionKey);
      return { Body: { transformToByteArray: async () => object.data } };
    });
    const client = postgres(process.env.BURSAR_TEST_DATABASE_URL!, {
      max: 6,
      connection: { statement_timeout: 10000, lock_timeout: 10000 },
    });
    let queries = 0;
    const local = schema.drizzle(client, {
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
    const saved = new Map(methods.map((k) => [k, db[k]]));
    for (const k of methods)
      (db as any)[k] = (local[k] as Function).bind(local);
    const suffix = randomUUID().slice(0, 8);
    let server: ReturnType<typeof app.listen> | undefined;
    try {
      await initializeBursarSchema();
      await initializeBursarSchema();
      const auditYear = Number(new Intl.DateTimeFormat("en-KE", { year: "numeric", timeZone: "Africa/Nairobi" }).format(new Date()));
      const [role] = await db
        .insert(schema.roles)
        .values({ name: `BURSAR_TEST_${suffix}` })
        .returning();
      const [user] = await db
        .insert(schema.users)
        .values({
          firstName: "Bursar",
          lastName: suffix,
          email: `${suffix}@example.test`,
          nationalId: suffix,
          phoneNumber: suffix,
          passwordHash: "test",
          roleId: role.id,
        })
        .returning();
      const [{ year }] = await db
        .select({ year: schema.sql<number>`coalesce(max(year),2000)::int+1` })
        .from(schema.academicTerms);
      await db.insert(schema.academicTerms).values({
        year,
        termNumber: 1,
        isCurrent:true,
        startDate: "2026-01-01",
        endDate: "2026-04-01",
      });
      await db.insert(schema.systemSettings).values({currentAcademicYear:year});
      const f = { academicYear: year, termNumber: 1 };
      const category = await S.category(`Category ${suffix}`, "Test", user.id);
      const entry = entryInput.parse({
        requestKey: randomUUID(),
        title: "Paper supplies",
        amount: "123.45",
        party: "Test supplier",
        entryDate: "2026-01-15",
        academicYear: year,
        termNumber: 1,
        paymentMethod: "CASH",
        categoryId: category.id,
      });
      const invoice = Buffer.from("%PDF-1.7\ninvoice");
      const attachment = validateAttachment({
        buffer: invoice,
        mimetype: "application/pdf",
        originalname: "invoice.pdf",
      });
      await t.test(
        "concurrent expense retries create one voucher and one audited debit",
        async () => {
          const [a, b] = await Promise.all([
            S.record("expense", entry, user.id, attachment),
            S.record("expense", entry, user.id, attachment),
          ]);
          assert.equal(a.id, b.id);
          assert.notEqual(a.alreadyRecorded, b.alreadyRecorded);
          assert.equal(puts, 1);
          const [stored] = await client`SELECT attachment_data,attachment_object_key,attachment_encryption_key
            FROM expenses WHERE id=${a.id}`;
          assert.equal(stored.attachment_data, null);
          assert.ok(documents.has(stored.attachment_object_key));
          await assert.rejects(
            () =>
              S.record(
                "expense",
                { ...entry, amount: "234.56" },
                user.id,
                attachment,
              ),
            /already used/,
          );
          assert.deepEqual(await S.attachment("expense", String(a.id)), { data: invoice, type: "application/pdf", name: "invoice.pdf" });
          await client`UPDATE expenses SET attachment_data=${invoice.toString("base64")}, attachment_object_key=NULL,
            attachment_encryption_key=NULL WHERE id=${a.id}`;
          try {
            assert.deepEqual(await S.attachment("expense", String(a.id)), { data: invoice, type: "application/pdf", name: "invoice.pdf" });
          } finally {
            await client`UPDATE expenses SET attachment_data=NULL, attachment_object_key=${stored.attachment_object_key},
              attachment_encryption_key=${stored.attachment_encryption_key} WHERE id=${a.id}`;
          }
          const listing = await S.entries("expense", {
            ...f,
            limit: 25,
            offset: 0,
            search: "",
          });
          assert.equal(listing.total, 1);
          assert.equal("attachment_data" in listing.items[0], false);
          assert.equal(listing.items[0].hasAttachment, true);
          assert.equal((await S.report(f)).totalExpenses, "123.45");
          const audits = await db
            .select()
            .from(schema.auditLogs)
            .where(schema.eq(schema.auditLogs.entityId, String(a.id)));
          assert.equal(audits.length, 1);
          assert.equal(JSON.stringify(audits).includes("JVBER"), false);
          assert.equal(JSON.stringify(audits).includes(stored.attachment_encryption_key), false);
        },
      );
      await t.test("audit failure rolls back the financial entry", async () => {
        await client.unsafe(
          `CREATE OR REPLACE FUNCTION bursar_test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='EXPENSE_RECORDED' AND NEW.new_values->>'title'='Audit rollback test' THEN RAISE EXCEPTION 'test audit failure'; END IF; RETURN NEW; END $$`,
        );
        await client.unsafe(
          `CREATE TRIGGER bursar_test_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION bursar_test_audit_failure()`,
        );
        const failed = {
          ...entry,
          title: "Audit rollback test",
          requestKey: randomUUID(),
        };
        try {
          await assert.rejects(() =>
            S.record("expense", failed, user.id, attachment),
          );
          assert.equal(
            (
              await client`SELECT count(*)::int count FROM expenses WHERE request_key=${failed.requestKey}`
            )[0].count,
            0,
          );
          assert.equal(documents.size, 1);
        } finally {
          await client.unsafe(
            "DROP TRIGGER bursar_test_audit_failure ON audit_logs",
          );
          await client.unsafe("DROP FUNCTION bursar_test_audit_failure()");
        }
      });
      await t.test("an interrupted R2 upload leaves no expense or attachment", async () => {
        const requestKey = randomUUID();
        failUpload = true;
        try {
          await assert.rejects(
            () => S.record("expense", { ...entry, requestKey }, user.id, attachment),
            /Simulated R2 upload timeout/,
          );
        } finally {
          failUpload = false;
        }
        const [row] = await client`SELECT count(*)::int AS count FROM expenses WHERE request_key=${requestKey}`;
        assert.equal(row.count, 0);
        assert.equal(documents.size, 1);
      });
      await t.test(
        "non-fee income and voids reconcile without deleting original transactions",
        async () => {
          await S.record(
            "income",
            { ...entry, requestKey: randomUUID(), amount: "200.10" },
            user.id,
            null,
          );
          const incomeActivity = await S.audit({
            academicYear: auditYear, area: "income", limit: 25, offset: 0, search: "Recorded non-fee income",
          });
          assert.equal(incomeActivity.items[0]?.action, "Recorded non-fee income");
          assert.equal(incomeActivity.items[0]?.subject, "Non-fee income");
          let report = await S.report(f);
          assert.equal(report.netPosition, "76.65");
          assert.deepEqual([...(await S.reportTransactions("expenses", f)).items], [{
            date: entry.entryDate, category: category.name, description: entry.title, amount: entry.amount,
          }]);
          assert.equal((await S.reportTransactions("expenses", { ...f, from: "2026-02-01" })).items.length, 0);
          const expense = await S.entries("expense", {
            ...f,
            limit: 25,
            offset: 0,
            search: "",
          });
          await S.voidEntry(
            "expense",
            String(expense.items[0].id),
            "Duplicate supplier invoice",
            user.id,
          );
          await assert.rejects(
            () =>
              S.voidEntry(
                "expense",
                String(expense.items[0].id),
                "Duplicate supplier invoice",
                user.id,
              ),
            /already voided/,
          );
          report = await S.report(f);
          assert.equal(report.totalExpenses, "0.00");
          assert.equal(report.netPosition, "200.10");
          assert.equal((await S.reportTransactions("expenses", f)).items.length, 0);
          const activity = await S.audit({
            academicYear: auditYear, area: "expenses", limit: 25, offset: 0, search: user.lastName,
          });
          const voided = activity.items.find((event) => event.action === "Voided an expense")!;
          assert.equal(voided.actor, `${user.firstName} ${user.lastName}`);
          assert.equal(voided.target, entry.title);
          assert.equal(voided.reference, expense.items[0].number);
          assert.ok(voided.details.some(({ label, value }) => label === "Reason" && value === "Duplicate supplier invoice"));
          assert.ok(new Date(voided.date).getTime() > 0);
          assert.ok(!("newValues" in voided));
          const byVoucher = await S.audit({
            academicYear: auditYear, limit: 25, offset: 0, search: String(expense.items[0].number),
          });
          assert.ok(byVoucher.items.some((event) => event.id === voided.id));
          assert.equal(
            (
              await S.entries("expense", {
                ...f,
                limit: 25,
                offset: 0,
                search: "",
              })
            ).items.length,
            1,
          );
          assert.equal(
            (await S.report({ ...f, from: "2026-02-01" })).totalIncome,
            "0.00",
          );
          assert.ok((await S.dashboard(f)).recentExpenses.length);
        },
      );
      await t.test(
        "learner balances aggregate credits separately in a constant number of queries",
        async () => {
          const [cls] = await db
            .insert(schema.classes)
            .values({
              name: `Finance ${suffix}`,
              numericOrder: 5,
              levelCategory: "UPPER_PRIMARY",
            })
            .returning();
          const [g] = await db
            .insert(schema.guardians)
            .values({
              fullName: "Finance Parent",
              idNumber: suffix,
              phoneNumber: suffix,
            })
            .returning();
          const [learner] = await db
            .insert(schema.students)
            .values({
              firstName: "Finance",
              lastName: "Learner",
              assessmentNumber: suffix,
              gender: "MALE",
              classId: cls.id,
              primaryGuardianId: g.id,
              admissionDate: "2026-01-01",
              status: "TRANSFERRED",
            })
            .returning();
          const [term] = await db
            .select()
            .from(schema.academicTerms)
            .where(schema.eq(schema.academicTerms.year, year));
          await db.insert(schema.studentBills).values({
            studentId: learner.id,
            termId: term.id,
            title: "Fees",
            billedAmount: "100.00",
            netAmount: "100.00",
            paidAmount: "120.00",
            balance: "-20.00",
          });
          const [auditPayment] = await db.insert(schema.feePayments).values({
            studentId: learner.id,
            billId: (
              await db
                .select()
                .from(schema.studentBills)
                .where(schema.eq(schema.studentBills.studentId, learner.id))
            )[0].id,
            receiptNumber: `REC-${suffix}`,
            amountPaid: "120.00",
            paymentMethod: "CASH",
            paidBy: "Test parent",
            paymentDate: new Date("2026-01-15T22:30:00Z"),
            academicYear: year,
            termNumber: 1,
            recordedById: user.id,
          }).returning();
          await db.insert(schema.auditLogs).values({
            userIdentifier: user.email,
            action: "PAYMENT_RECORDED",
            entityName: "fee_payments",
            entityId: auditPayment.id,
            newValues: { amount_paid: "120.00", payment_method: "CASH", requestFingerprint: "internal-test-data" },
          });
          const paymentAudit = await S.audit({
            academicYear: auditYear, area: "payments", limit: 25, offset: 0, search: user.email,
          });
          const event = paymentAudit.items[0];
          assert.equal(event.actorId, user.id);
          assert.equal(event.actor, `${user.firstName} ${user.lastName}`);
          assert.equal(event.reference, auditPayment.receiptNumber);
          assert.equal(event.target, `${learner.firstName} ${learner.lastName}`);
          assert.equal(event.amount, "KES 120.00");
          assert.ok(event.details.some(({ label, value }) => label === "Paid by" && value === "Test parent"));
          assert.ok(!JSON.stringify(event).includes("internal-test-data"));
          const collection = await S.reportTransactions("collections", { ...f, from: "2026-01-16", to: "2026-01-16" });
          assert.deepEqual([...collection.items], [{
            date: "2026-01-16", payer: "Test parent",
            learner: `${learner.firstName} ${learner.lastName}`, method: "CASH", amount: "120.00",
          }]);
          assert.equal((await S.reportTransactions("collections", { ...f, to: "2026-01-15" })).items.length, 0);
          const before = queries;
          const result = await S.balances({
            ...f,
            search: "",
            limit: 25,
            offset: 0,
            classId: cls.id,
          });
          assert.equal(queries - before, 3);
          assert.equal(result.total, 1);
          assert.equal(result.items[0].outstanding, "0");
          assert.equal(result.items[0].credit, "20.00");
          assert.equal(
            (
              await S.balances({
                ...f,
                search: "",
                limit: 25,
                offset: 0,
                classId: cls.id,
                outstanding: "true",
              })
            ).total,
            0,
          );
          const statement = await FinanceService.getStudentStatement(
            learner.id,
            f,
          );
          assert.equal(statement.ledger.at(-1)?.balance, -20);
          assert.equal(statement.summary.totalBalance, -20);
          const report = await S.report(f);
          assert.equal(report.collections, "120.00");
          assert.equal(report.outstanding.credits, "20.00");
          const [head] = await db
            .insert(schema.users)
            .values({
              firstName: "Head",
              lastName: suffix,
              email: `head-${suffix}@example.test`,
              nationalId: `head${suffix}`,
              phoneNumber: `head${suffix}`,
              passwordHash: "test",
              roleId: role.id,
            })
            .returning();
          const [payment] = await db
            .select()
            .from(schema.feePayments)
            .where(schema.eq(schema.feePayments.studentId, learner.id));
          await seedReversedReceipt(payment.id, user.id, head.id);
          await db.update(schema.studentBills).set({ paidAmount: "0.00", balance: "100.00" })
            .where(schema.eq(schema.studentBills.id, payment.billId!));
          assert.equal((await FinanceService.getReceipt(payment.id)).isReversed, true);
          assert.equal((await S.report(f)).collections, "0.00");
          const corrected = await FinanceService.getStudentStatement(
            learner.id,
            f,
          );
          assert.equal(corrected.ledger.length, 1);
          assert.equal(corrected.ledger.at(-1)?.balance, 100);
          assert.equal(corrected.summary.totalBalance, 100);
          assert.equal(corrected.summary.ledgerReconciles, true);
        },
      );
      await t.test(
        "archived categories preserve history and reject new spending",
        async () => {
          await assert.rejects(
            () => S.category(`category ${suffix}`, "Duplicate case", user.id),
            /already exists/,
          );
          await S.updateCategory(
            String(category.id),
            { name: `Updated category ${suffix}` },
            user.id,
          );
          await S.updateCategory(
            String(category.id),
            { archived: true },
            user.id,
          );
          const options = await S.options();
          assert.equal(
            options.categories.some((c) => c.id === category.id),
            false,
          );
          assert.equal(
            (
              await S.entries("expense", {
                ...f,
                limit: 25,
                offset: 0,
                search: "",
              })
            ).total,
            1,
          );
          await assert.rejects(
            () =>
              S.record(
                "expense",
                { ...entry, requestKey: randomUUID() },
                user.id,
                null,
              ),
            /unavailable/,
          );
        },
      );
      await t.test(
        "outstanding fees count active learners and filter by settlement and current payments",
        async () => {
          const [grade, emptyGrade] = await db.insert(schema.classes).values([
            { name: `Outstanding ${suffix}`, numericOrder: 21, levelCategory: "UPPER_PRIMARY" },
            { name: `Empty ${suffix}`, numericOrder: 22, levelCategory: "UPPER_PRIMARY" },
          ]).returning();
          const [guardian] = await db.insert(schema.guardians).values({
            fullName: "Payments parent", idNumber: `${suffix}fees`, phoneNumber: `${suffix}fees`,
          }).returning();
          const [currentTerm] = await db.select().from(schema.academicTerms)
            .where(schema.eq(schema.academicTerms.year, year));
          const [priorTerm] = await db.insert(schema.academicTerms).values({
            year: year - 1, termNumber: 3, startDate: "2025-09-01", endDate: "2025-12-01",
          }).returning();
          const learners = await db.insert(schema.students).values(
            ["Full", "Partial", "Unpaid", "Review", "Former", "Waived"].map((firstName) => ({
              firstName, lastName: "Learner", gender: "FEMALE" as const,
              classId: grade.id, primaryGuardianId: guardian.id, admissionDate: "2025-01-01",
              status: firstName === "Former" ? "TRANSFERRED" as const : "ACTIVE" as const,
            })),
          ).returning();
          const amounts = ["100.00", "100.00", "0.00", "0.00", "100.00", "0.00"];
          const bills = await db.insert(schema.studentBills).values(learners.map((learner, i) => ({
            studentId: learner.id, termId: currentTerm.id, title: "Term fees",
            billedAmount: "100.00", netAmount: i === 5 ? "0.00" : "100.00",
            waiverAmount: i === 5 ? "100.00" : "0.00", paidAmount: amounts[i],
            balance: i === 3 ? "90.00" : String(Math.max((i === 5 ? 0 : 100) - Number(amounts[i]), 0)),
          }))).returning();
          await db.insert(schema.studentBills).values({
            studentId: learners[1].id, termId: priorTerm.id, title: "Earlier fees",
            billedAmount: "45.00", netAmount: "45.00", balance: "45.00",
          });
          await db.insert(schema.feePayments).values([0, 1, 2, 4].map((i) => ({
            studentId: learners[i].id, billId: bills[i].id, receiptNumber: `OUT-${suffix}-${i}`,
            amountPaid: i === 2 ? "100.00" : amounts[i], paymentMethod: "CASH" as const,
            paidBy: guardian.fullName, academicYear: year, termNumber: 1, recordedById: user.id,
            isReversed: i === 2,
          })));

          const queryStart = queries;
          const overview = await S.outstandingClasses(f);
          assert.equal(queries - queryStart, 2);
          assert.deepEqual(overview.classes.find(({ id }) => id === grade.id), {
            id: grade.id, name: grade.name, learners: 5, withPayment: 2,
            full: 2, partial: 1, unpaid: 1, review: 1, collected: "200.00",
            outstanding: "245.00", arrears: "45.00", appliedToTerm: "155.00",
          });
          assert.equal(overview.classes.find(({ id }) => id === emptyGrade.id)?.learners, 0);
          assert.equal(overview.collected, "200.00");
          assert.equal(overview.expected, "400.00");
          assert.equal(overview.missingRates, 0);

          const request = { ...f, classId: grade.id, search: "", offset: 0, limit: 25 };
          for (const [paymentStatus, expected] of [
            ["full", ["Full Learner", "Waived Learner"]],
            ["partial", ["Partial Learner"]],
            ["unpaid", ["Unpaid Learner"]],
            ["review", ["Review Learner"]],
          ] as const) {
            const result = await S.balances({ ...request, paymentStatus });
            assert.equal(result.total, expected.length);
            assert.deepEqual(result.items.map((row) => row.learnerName), expected);
            assert.ok(result.items.every((row) => row.paymentStatus === paymentStatus));
            const printList = await S.outstandingLearnerPrintList(f, grade.id, paymentStatus, db);
            assert.deepEqual([...printList], result.items.map(({ id, learnerName, outstanding }) => ({
              id, learnerName, outstanding, needsReview: paymentStatus === "review",
            })));
            if (paymentStatus === "partial") assert.equal(result.items[0].outstanding, "45.00");
          }
          const paged = await S.balances({ ...request, paymentStatus: "all", limit: 2, offset: 2 });
          assert.equal(paged.total, 5);
          assert.equal(paged.items.length, 2);
          const allNames = await S.outstandingLearnerPrintList(f, grade.id, "all", db);
          assert.deepEqual(allNames.map(({ learnerName }) => learnerName), [
            "Full Learner", "Partial Learner", "Review Learner", "Unpaid Learner", "Waived Learner",
          ]);

          const [second, third] = await db.insert(schema.academicTerms).values([
            { year, termNumber: 2, startDate: "2026-05-01", endDate: "2026-08-01" },
            { year, termNumber: 3, startDate: "2026-09-01", endDate: "2026-12-01" },
          ]).returning();
          await db.insert(schema.feeStructures).values([
            { termId: second.id, classId: grade.id, levelCategory: grade.levelCategory, totalAmount: "200.00" },
            { termId: third.id, levelCategory: grade.levelCategory, totalAmount: "300.00" },
          ]);
          await db.insert(schema.students).values({
            firstName: "Missing rate", lastName: "Learner", gender: "FEMALE", status: "ACTIVE",
            classId: emptyGrade.id, primaryGuardianId: guardian.id, admissionDate: "2025-01-01",
          });
          await db.insert(schema.studentBills).values({
            studentId: learners[0].id, termId: second.id, title: "Term 2 fees",
            billedAmount: "200.00", waiverAmount: "60.00", netAmount: "140.00", balance: "140.00",
          });
          const approval = {
            amount: "100.00", approvedAmount: "100.00", requestedById: user.id,
            untilYear: year, untilTerm: 2, status: "APPROVED",
          };
          await db.insert(schema.feeDeferrals).values([
            { ...approval, studentId: learners[2].id, termId: currentTerm.id },
            { ...approval, studentId: learners[2].id, termId: currentTerm.id, approvedAmount: "75.00" },
            { ...approval, studentId: learners[3].id, termId: currentTerm.id, status: "PENDING" },
            { ...approval, studentId: learners[0].id, termId: currentTerm.id },
            { ...approval, studentId: learners[1].id, termId: priorTerm.id },
            { ...approval, studentId: learners[0].id, termId: second.id, untilTerm: 3 },
          ]);
          const term1Incoming = await FeeDeferralsService.incoming(currentTerm, 25, 0);
          assert.deepEqual(term1Incoming, { items: [], total: 0 });

          await db.update(schema.academicTerms).set({ isCurrent: false }).where(schema.eq(schema.academicTerms.id, currentTerm.id));
          await db.update(schema.academicTerms).set({ isCurrent: true }).where(schema.eq(schema.academicTerms.id, second.id));
          await db.insert(schema.feePayments).values({
            studentId: learners[2].id, billId: bills[2].id, receiptNumber: `OUT-T2-${suffix}`,
            amountPaid: "40.00", paymentMethod: "CASH", paidBy: guardian.fullName,
            academicYear: year, termNumber: 2, recordedById: user.id,
          });
          await db.update(schema.studentBills).set({ paidAmount: "40.00", balance: "60.00" })
            .where(schema.eq(schema.studentBills.id, bills[2].id));
          const term2Overview = await S.outstandingClasses({ academicYear: year, termNumber: 2 });
          assert.equal(term2Overview.expected, "940.00");
          assert.equal(term2Overview.collected, "40.00");
          assert.equal(term2Overview.missingRates, 1);
          assert.deepEqual(await FeeDeferralsService.incoming(second, 25, 0), {
            total: 2,
            items: [
              {
                id: learners[1].id, learnerName: "Partial Learner", className: grade.name,
                sourceYear: year - 1, sourceTerm: 3,
                approvedAmount: "100.00", remainingAmount: "45.00",
              },
              {
                id: learners[2].id, learnerName: "Unpaid Learner", className: grade.name,
                sourceYear: year, sourceTerm: 1,
                approvedAmount: "100.00", remainingAmount: "60.00",
              },
            ],
          });
          assert.deepEqual(await FeeDeferralsService.incoming(second, 25, 25), { total: 2, items: [] });

          await db.update(schema.academicTerms).set({ isCurrent: false }).where(schema.eq(schema.academicTerms.id, second.id));
          await db.update(schema.academicTerms).set({ isCurrent: true }).where(schema.eq(schema.academicTerms.id, third.id));
          const term3Overview = await S.outstandingClasses({ academicYear: year, termNumber: 3 });
          assert.equal(term3Overview.expected, "1800.00");
          assert.equal(term3Overview.missingRates, 0);
          const term3Incoming = await FeeDeferralsService.incoming(third, 25, 0);
          assert.equal(term3Incoming.total, 1);
          assert.deepEqual(term3Incoming.items, [{
            id: learners[0].id, learnerName: "Full Learner", className: grade.name,
            sourceYear: year, sourceTerm: 2,
            approvedAmount: "100.00", remainingAmount: "100.00",
          }]);
          // Term 3 -> Term 1 incoming carry-forward across academic years (B2)
          const [nextTerm1] = await db.insert(schema.academicTerms).values({
            year: year + 1, termNumber: 1, startDate: "2027-01-01", endDate: "2027-04-01",
          }).returning();
          await db.insert(schema.feeDeferrals).values({
            studentId: learners[2].id, termId: third.id,
            amount: "50.00", approvedAmount: "50.00", requestedById: user.id,
            untilYear: year + 1, untilTerm: 1, status: "APPROVED",
          });
          await db.insert(schema.studentBills).values({
            studentId: learners[2].id, termId: third.id, title: "Term 3 fees",
            billedAmount: "300.00", netAmount: "300.00", balance: "300.00",
          });
          const crossYearIncoming = await FeeDeferralsService.incoming(nextTerm1, 25, 0);
          assert.equal(crossYearIncoming.total, 1);
          assert.deepEqual(crossYearIncoming.items, [{
            id: learners[2].id, learnerName: "Unpaid Learner", className: grade.name,
            sourceYear: year, sourceTerm: 3,
            approvedAmount: "50.00", remainingAmount: "50.00",
          }]);
        },
      );
      await t.test(
        "Finance and Reporting is bursar-only while Head Teacher fee access remains",
        async () => {
          server = app.listen(0);
          await new Promise<void>((resolve) =>
            server!.once("listening", resolve),
          );
          const port = (server.address() as any).port;
          setUserSessionCache(user.id, {
            tokenVersion: user.tokenVersion,
            isActive: true,
          });
          const token = (roleName: string) =>
            jwt.sign(
              {
                id: user.id,
                email: user.email,
                roleId: role.id,
                roleName,
                tokenVersion: user.tokenVersion,
                permissions: ["*"],
              },
              env.JWT_SECRET,
            );
          const baseUrl = `http://127.0.0.1:${port}/api/bursar`;
          const headTeacherHeaders = { Authorization: `Bearer ${token("HEAD_TEACHER")}` };
          const bursarHeaders = { Authorization: `Bearer ${token("BURSAR")}` };
          const periodQuery = `academicYear=${year}&termNumber=1`;
          for (const endpoint of [
            "/expenses",
            "/income",
            `/reports?${periodQuery}`,
            `/reports/collections?${periodQuery}`,
            `/reports/expenses?${periodQuery}`,
            `/audit?academicYear=${auditYear}`,
          ]) {
            const headRead = await fetch(baseUrl + endpoint, { headers: headTeacherHeaders });
            assert.equal(headRead.status, 200, endpoint);
            const allowed = await fetch(baseUrl + endpoint, { headers: bursarHeaders });
            assert.equal(allowed.status, 200, endpoint);
          }
          assert.equal((await fetch(baseUrl + `/dashboard?${periodQuery}`, { headers: headTeacherHeaders })).status, 200);
          assert.equal((await fetch(baseUrl + `/dashboard?${periodQuery}`, { headers: bursarHeaders })).status, 200);
          let res = await fetch(baseUrl + "/options", { headers: headTeacherHeaders });
          assert.equal(res.status, 200);
          const { data: feeOptions } = await res.json() as any;
          assert.ok(Array.isArray(feeOptions.categories) && feeOptions.categories.length > 0);
          assert.ok(feeOptions.classes.length > 0);
          assert.ok(feeOptions.terms.length > 0);
          const [savedReceipt] = await client`SELECT id FROM expenses WHERE request_key=${entry.requestKey}`;
          const attachmentUrl = `${baseUrl}/expenses/${savedReceipt.id}/attachment`;
          res = await fetch(attachmentUrl, { headers: { Authorization: `Bearer ${token("TEACHER")}` } });
          assert.equal(res.status, 403);
          res = await fetch(attachmentUrl, { headers: headTeacherHeaders });
          assert.equal(res.status, 200);
          res = await fetch(attachmentUrl, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          assert.equal(res.headers.get("content-type"), "application/pdf");
          assert.equal(res.headers.get("content-disposition"), 'attachment; filename="invoice.pdf"');
          assert.equal(res.headers.get("cache-control"), "private, no-store");
          assert.deepEqual(Buffer.from(await res.arrayBuffer()), invoice);

          res = await fetch(`http://127.0.0.1:${port}/api/bursar/income`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token("HEAD_TEACHER")}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(entry),
          });
          assert.equal(res.status, 403);
          res = await fetch(`http://127.0.0.1:${port}/api/bursar/expenses`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token("HEAD_TEACHER")}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(entry),
          });
          assert.equal(res.status, 403);
          res = await fetch(
            `http://127.0.0.1:${port}/api/bursar/reports/collections?academicYear=${year}&termNumber=1`,
            { headers: { Authorization: `Bearer ${token("TEACHER")}` } },
          );
          assert.equal(res.status, 403);
          res = await fetch(
            `http://127.0.0.1:${port}/api/bursar/dashboard?academicYear=${year}`,
            { headers: { Authorization: `Bearer ${token("TEACHER")}` } },
          );
          assert.equal(res.status, 403);
          res = await fetch(
            `http://127.0.0.1:${port}/api/bursar/dashboard?academicYear=abc`,
            { headers: { Authorization: `Bearer ${token("BURSAR")}` } },
          );
          assert.equal(res.status, 400);
          const classesUrl = `http://127.0.0.1:${port}/api/bursar/outstanding-fees/classes`;
          let gradeId: string | undefined;
          let currentTermId: string | undefined;
          for (const [roleName, expected] of [["BURSAR", 200], ["HEAD_TEACHER", 200], ["TEACHER", 403]] as const) {
            res = await fetch(`${classesUrl}?termNumber=1`, { headers: { Authorization: `Bearer ${token(roleName)}` } });
            assert.equal(res.status, expected);
            if (res.ok) {
              const { data } = await res.json() as any;
              assert.equal(data.period.termNumber, 3);
              assert.equal(data.expected, "1800.00");
              gradeId = data.classes.find((grade: any) => grade.name === `Outstanding ${suffix}`)?.id;
              currentTermId = data.period.id;
            }
          }
          const carryUrl = `http://127.0.0.1:${port}/api/bursar/outstanding-fees/carry-forward`;
          assert.ok(gradeId && currentTermId);
          const printUrl = `${classesUrl}/${gradeId}/print-list`;
          res = await fetch(`${printUrl}?paymentStatus=unpaid&currentTermId=${currentTermId}&limit=1&offset=2`, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          const { data: printList } = await res.json() as any;
          assert.equal(printList.period.id, currentTermId);
          assert.equal(printList.paymentStatus, "unpaid");
          assert.equal(printList.items.length, 4);
          assert.ok(printList.items.every((item: any) =>
            Object.keys(item).sort().join(",") === "id,learnerName,needsReview,outstanding" &&
            !item.needsReview && Number(item.outstanding) > 0
          ));
          res = await fetch(`${printUrl}?paymentStatus=invalid`, { headers: bursarHeaders });
          assert.equal(res.status, 400);
          res = await fetch(`${printUrl}?currentTermId=${randomUUID()}`, { headers: bursarHeaders });
          assert.equal(res.status, 400);
          res = await fetch(printUrl, { headers: { Authorization: `Bearer ${token("TEACHER")}` } });
          assert.equal(res.status, 403);
          res = await fetch(carryUrl, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          assert.equal((await res.json() as any).data.total, 1);
          res = await fetch(`${carryUrl}?currentTermId=${randomUUID()}`, { headers: bursarHeaders });
          assert.equal(res.status, 400);
          res = await fetch(`${classesUrl}/${randomUUID()}?paymentStatus=invalid`, {
            headers: { Authorization: `Bearer ${token("BURSAR")}` },
          });
          assert.equal(res.status, 400);

          const expenseUrl = `http://127.0.0.1:${port}/api/bursar/expenses`;
          const miscellaneous = (await S.options()).categories.find((c) => c.name === "Miscellaneous");
          assert.ok(miscellaneous, "The fallback category is seeded.");
          await assert.rejects(() =>
            S.updateCategory(String(miscellaneous.id), { archived: true }, user.id),
            /always available/,
          );
          const expense = {
            requestKey: randomUUID(),
            title: "Miscellaneous supplies",
            amount: "10.00",
            paymentMethod: "CASH",
            entryDate: "2026-01-15",
            currentTermId,
            categoryId: miscellaneous.id,
          };
          const attachmentForm = (body: Record<string, unknown>) => {
            const form = new FormData();
            for (const [name, value] of Object.entries(body)) form.set(name, String(value));
            form.set("attachment", new Blob([invoice], { type: "application/pdf" }), "invoice.pdf");
            return form;
          };
          const postExpense = (body: Record<string, unknown>) => fetch(expenseUrl, {
            method: "POST", headers: bursarHeaders, body: attachmentForm(body),
          });
          res = await postExpense({ ...expense, currentTermId: randomUUID() });
          assert.equal(res.status, 400);
          res = await postExpense({ ...expense, academicYear: year, termNumber: 1 });
          assert.equal(res.status, 400);
          res = await postExpense(expense);
          assert.equal(res.status, 201);
          const { data: voucher } = await res.json() as any;
          res = await fetch(`${expenseUrl}?academicYear=${year}&termNumber=1`, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          const { data: expenses } = await res.json() as any;
          assert.equal(expenses.period.termNumber, 3);
          assert.equal(expenses.total, 1);
          assert.equal(expenses.items[0].id, voucher.id);
          assert.equal(expenses.items[0].academicYear, year);
          assert.equal(expenses.items[0].termNumber, 3);
          assert.equal(expenses.items[0].date, expense.entryDate);
          assert.equal(expenses.items[0].party, null);
          assert.equal(expenses.items[0].hasAttachment, true);
          // Duplicate M-Pesa expense reference check (case-insensitive trim, B9)
          const mpesaExpense = {
            ...expense, requestKey: randomUUID(), title: "M-Pesa supplies",
            paymentMethod: "MANUAL_MPESA", reference: "QK99EXPN01",
          };
          res = await postExpense(mpesaExpense);
          assert.equal(res.status, 201);
          res = await postExpense({
            ...mpesaExpense, requestKey: randomUUID(), reference: "  qk99expn01  ",
          });
          assert.equal(res.status, 400);
          assert.match((await res.json() as any).message, /already been recorded/);
          res = await fetch(`${expenseUrl}/${voucher.id}/attachment`, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          assert.deepEqual(Buffer.from(await res.arrayBuffer()), invoice);

          const incomeUrl = `http://127.0.0.1:${port}/api/bursar/income`;
          const income = {
            requestKey: randomUUID(),
            title: "Hall hire",
            party: "Community group",
            amount: "85.00",
            paymentMethod: "CASH",
            entryDate: "2026-01-15",
            currentTermId,
          };
          const postIncome = (body: typeof income & { reference?: string }) => fetch(incomeUrl, {
            method: "POST",
            headers: { ...bursarHeaders, "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          for (const paymentMethod of ["BANK_DEPOSIT", "CHEQUE", "OTHER"]) {
            res = await postIncome({ ...income, paymentMethod, reference: "LEGACY-REFERENCE" });
            assert.equal(res.status, 400);
            assert.match((await res.json() as any).message, /Choose Cash or M-Pesa/);
          }
          res = await postIncome({ ...income, reference: "REF-FOR-CASH" });
          assert.equal(res.status, 400);
          assert.match((await res.json() as any).message, /only to M-Pesa/);
          res = await postIncome({ ...income, paymentMethod: "MANUAL_MPESA", reference: " " });
          assert.equal(res.status, 400);
          assert.match((await res.json() as any).message, /Enter the M-Pesa reference/);
          const putsBeforeIncome = puts;
          res = await postIncome(income);
          assert.equal(res.status, 201);
          assert.equal(puts, putsBeforeIncome);
          const { data: receipt } = await res.json() as any;
          res = await fetch(`${incomeUrl}?academicYear=${year}&termNumber=1`, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          const { data: incomeHistory } = await res.json() as any;
          assert.equal(incomeHistory.period.termNumber, 3);
          assert.equal(incomeHistory.total, 1);
          assert.equal(incomeHistory.items[0].number, receipt.number);
          assert.equal(incomeHistory.items[0].academicYear, year);
          assert.equal(incomeHistory.items[0].termNumber, 3);
          assert.equal(incomeHistory.items[0].date, income.entryDate);
          assert.equal(incomeHistory.items[0].hasAttachment, false);

          const attachedIncome = {
            ...income, requestKey: randomUUID(), title: "Hall hire with receipt",
            paymentMethod: "MANUAL_MPESA", reference: "QK12TEST89",
          };
          res = await fetch(incomeUrl, { method: "POST", headers: bursarHeaders, body: attachmentForm(attachedIncome) });
          assert.equal(res.status, 201);
          const { data: attachedReceipt } = await res.json() as any;
          res = await fetch(`${incomeUrl}?search=Hall%20hire%20with%20receipt`, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          const { data: attachedHistory } = await res.json() as any;
          assert.equal(attachedHistory.items[0].hasAttachment, true);
          assert.equal(attachedHistory.items[0].reference, attachedIncome.reference);
          res = await fetch(`${incomeUrl}/${attachedReceipt.id}/attachment`, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          assert.equal(res.headers.get("content-disposition"), 'attachment; filename="invoice.pdf"');
          assert.deepEqual(Buffer.from(await res.arrayBuffer()), invoice);
          res = await fetch(`${incomeUrl}/${attachedReceipt.id}/attachment`, {
            headers: { Authorization: `Bearer ${token("TEACHER")}` },
          });
          assert.equal(res.status, 403);
          res = await fetch(`${incomeUrl}/${attachedReceipt.id}/attachment`, { headers: headTeacherHeaders });
          assert.equal(res.status, 200);

          await client`UPDATE academic_terms SET is_current=false WHERE year=${year} AND term_number<>2`;
          await client`UPDATE academic_terms SET is_current=true WHERE year=${year} AND term_number=2`;
          res = await postIncome({ ...income, requestKey: randomUUID() });
          assert.equal(res.status, 400);
          res = await postIncome(income);
          assert.equal(res.status, 200);
          assert.equal((await res.json() as any).data.number, receipt.number);
          res = await fetch(incomeUrl, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          const { data: nextIncome } = await res.json() as any;
          assert.equal(nextIncome.period.termNumber, 2);
          assert.equal(nextIncome.total, 0);

          res = await postExpense(expense);
          assert.equal(res.status, 200);
          assert.equal((await res.json() as any).data.number, voucher.number);
          res = await fetch(expenseUrl, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          const { data: nextExpenses } = await res.json() as any;
          assert.equal(nextExpenses.period.termNumber, 2);
          assert.equal(nextExpenses.total, 0);
          // Closed-term expense cannot be voided (B9)
          await assert.rejects(
            () => S.voidEntry("expense", String(voucher.id), "Closed term void test", user.id),
            /closed terms cannot be voided/,
          );
          // Audit termNumber filter (B12)
          const term3Audit = await S.audit({
            academicYear: auditYear, termNumber: 3, limit: 25, offset: 0,
          });
          assert.ok(term3Audit.items.every((item: any) => item.id));

          // S2: finance:reports_read alone cannot read learner balances or outstanding fees
          setUserSessionCache(user.id, {
            tokenVersion: user.tokenVersion,
            isActive: true,
            delegatedPermissions: ["finance:reports_read"],
          });
          const reportsOnlyHeaders = { Authorization: `Bearer ${token("TEACHER")}` };
          assert.equal((await fetch(`${baseUrl}/balances`, { headers: reportsOnlyHeaders })).status, 403);
          assert.equal((await fetch(`${baseUrl}/balances/export`, { headers: reportsOnlyHeaders })).status, 403);
          assert.equal((await fetch(`${baseUrl}/outstanding-fees/classes`, { headers: reportsOnlyHeaders })).status, 403);
          assert.equal((await fetch(`${baseUrl}/reports?${periodQuery}`, { headers: reportsOnlyHeaders })).status, 200);
          setUserSessionCache(user.id, { tokenVersion: user.tokenVersion, isActive: true });

          // U3: sequential voucher/receipt numbering, /reports/income, and historical=true browse
          assert.match(String(voucher.number), new RegExp(`^VCH-${year}-\\d{4}$`));
          assert.match(String(receipt.number), new RegExp(`^INC-${year}-\\d{4}$`));
          const incomeReportRes = await fetch(`${baseUrl}/reports/income?academicYear=${year}&termNumber=3`, { headers: bursarHeaders });
          assert.equal(incomeReportRes.status, 200);
          const incomeReportJson = await incomeReportRes.json() as any;
          assert.ok(Array.isArray(incomeReportJson.data.items));
          assert.ok(incomeReportJson.data.items.some((r: any) => r.number === receipt.number));
          const histExpensesRes = await fetch(`${expenseUrl}?historical=true&academicYear=${year}&termNumber=3`, { headers: bursarHeaders });
          assert.equal(histExpensesRes.status, 200);
          const histExpensesJson = await histExpensesRes.json() as any;
          assert.equal(histExpensesJson.data.historical, true);
          assert.equal(histExpensesJson.data.items.some((r: any) => r.id === voucher.id), true);

          // S4: Bursar on approved unreturned leave enables Head Teacher continuity writes
          const [bursarRole] = await client`SELECT id FROM roles WHERE name='BURSAR' LIMIT 1`;
          const createdRoleId = bursarRole ? null : (await client`INSERT INTO roles(name) VALUES ('BURSAR') RETURNING id`)[0].id;
          const activeBursarRoleId = bursarRole?.id || createdRoleId;
          const tempBursarEmail = `temp-bursar-${suffix}@example.test`;
          const [tempBursar] = await client`
            INSERT INTO users(email, password_hash, first_name, last_name, national_id, phone_number, role_id, is_active)
            VALUES (${tempBursarEmail}, 'x', 'Temp', 'Bursar', ${`TB${suffix}`}, ${`070${suffix.slice(0, 7)}`}, ${activeBursarRoleId}, true)
            RETURNING id
          `;
          const [tempLeave] = await client`
            INSERT INTO teacher_leave_requests(teacher_id, leave_type, start_date, end_date, reason, status, notes)
            VALUES (${tempBursar.id}, 'PERSONAL', '2020-01-01', '2099-12-31', 'Leave continuity test', 'APPROVED', '{}')
            RETURNING id
          `;
          try {
            const optsLeaveRes = await fetch(`${baseUrl}/options`, { headers: headTeacherHeaders });
            assert.equal(optsLeaveRes.status, 200);
            assert.equal((await optsLeaveRes.json() as any).data.bursarOnLeave, true);
            const [term2Row] = await client`SELECT id FROM academic_terms WHERE year=${year} AND term_number=2 LIMIT 1`;
            const headWriteRes = await fetch(expenseUrl, {
              method: "POST",
              headers: headTeacherHeaders,
              body: attachmentForm({
                requestKey: randomUUID(),
                title: "Continuity expense",
                amount: "15.00",
                paymentMethod: "CASH",
                entryDate: "2026-01-15",
                currentTermId: term2Row.id,
                categoryId: miscellaneous.id,
              }),
            });
            assert.equal(headWriteRes.status, 201);
          } finally {
            await client`DELETE FROM teacher_leave_requests WHERE id=${tempLeave.id}`;
            await client`DELETE FROM users WHERE id=${tempBursar.id}`;
            if (createdRoleId) await client`DELETE FROM roles WHERE id=${createdRoleId}`;
          }

          // F5: expense approval threshold workflow
          await client`UPDATE system_settings SET expense_approval_threshold = 50.00 WHERE deleted_at IS NULL`;
          try {
            const baselineReport = await S.report({ academicYear: year, termNumber: 2 });
            const baselineCents = Math.round(Number(baselineReport.totalExpenses) * 100);
            const [term2Row] = await client`SELECT id FROM academic_terms WHERE year=${year} AND term_number=2 LIMIT 1`;
            const belowRes = await postExpense({
              requestKey: randomUUID(),
              title: "Below threshold expense",
              amount: "30.00",
              paymentMethod: "CASH",
              entryDate: "2026-01-15",
              currentTermId: term2Row.id,
              categoryId: miscellaneous.id,
            });
            assert.equal(belowRes.status, 201);
            const belowData = (await belowRes.json() as any).data;
            assert.equal(belowData.approvalStatus, "APPROVED");

            const aboveRes = await postExpense({
              requestKey: randomUUID(),
              title: "Above threshold expense",
              amount: "100.00",
              paymentMethod: "CASH",
              entryDate: "2026-01-15",
              currentTermId: term2Row.id,
              categoryId: miscellaneous.id,
            });
            assert.equal(aboveRes.status, 201);
            const aboveData = (await aboveRes.json() as any).data;
            assert.equal(aboveData.approvalStatus, "PENDING_APPROVAL");

            const reportBefore = await S.report({ academicYear: year, termNumber: 2 });
            assert.equal(Math.round(Number(reportBefore.totalExpenses) * 100) - baselineCents, 3000);

            const bursarDecideRes = await fetch(`${expenseUrl}/${aboveData.id}/decision`, {
              method: "PUT",
              headers: { ...bursarHeaders, "Content-Type": "application/json" },
              body: JSON.stringify({ decision: "APPROVE" }),
            });
            assert.equal(bursarDecideRes.status, 403);

            const headApproveRes = await fetch(`${expenseUrl}/${aboveData.id}/decision`, {
              method: "PUT",
              headers: { ...headTeacherHeaders, "Content-Type": "application/json" },
              body: JSON.stringify({ decision: "APPROVE" }),
            });
            assert.equal(headApproveRes.status, 200);
            const reportAfter = await S.report({ academicYear: year, termNumber: 2 });
            assert.equal(Math.round(Number(reportAfter.totalExpenses) * 100) - baselineCents, 13000);

            const declineTargetRes = await postExpense({
              requestKey: randomUUID(),
              title: "Declined expense",
              amount: "120.00",
              paymentMethod: "CASH",
              entryDate: "2026-01-15",
              currentTermId: term2Row.id,
              categoryId: miscellaneous.id,
            });
            assert.equal(declineTargetRes.status, 201);
            const declineTarget = (await declineTargetRes.json() as any).data;
            const headDeclineRes = await fetch(`${expenseUrl}/${declineTarget.id}/decision`, {
              method: "PUT",
              headers: { ...headTeacherHeaders, "Content-Type": "application/json" },
              body: JSON.stringify({ decision: "DECLINE", reason: "Not budgeted this term" }),
            });
            assert.equal(headDeclineRes.status, 200);
            const reportFinal = await S.report({ academicYear: year, termNumber: 2 });
            assert.equal(Math.round(Number(reportFinal.totalExpenses) * 100) - baselineCents, 13000);
          } finally {
            await client`UPDATE system_settings SET expense_approval_threshold = NULL WHERE deleted_at IS NULL`;
          }

          await SettingsService.updateSettings({ currentAcademicYear: year + 1 }, user.id);
          const auditUrl = `http://127.0.0.1:${port}/api/bursar/audit?academicYear=${auditYear}&area=periods`;
          res = await fetch(auditUrl, { headers: bursarHeaders });
          assert.equal(res.status, 200);
          const { data: periods } = await res.json() as any;
          assert.equal(periods.items[0].action, "Changed the school’s academic year");
          assert.equal(periods.items[0].actorId, user.id);
          assert.deepEqual(periods.items[0].changes, [{
            label: "Current academic year", before: String(year), after: String(year + 1),
          }]);
          res = await fetch(auditUrl, { headers: { Authorization: `Bearer ${token("TEACHER")}` } });
          assert.equal(res.status, 403);
        },
      );
    } finally {
      if (server) await closeHttpServer(server);
      for (const k of methods) (db as any)[k] = saved.get(k);
      await client.end({ timeout: 1 });
    }
  },
);

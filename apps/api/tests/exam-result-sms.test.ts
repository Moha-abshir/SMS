import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import postgres from 'postgres';
import {
  academicTerms, classes, drizzle, eq, examCandidateRosters, examResultSmsItems, examResultSmsJobs, examScores,
  examinations, guardians, inArray, roles, students, subjects, users,
} from '@school/shared';
import { measureSms } from '@school/shared/types';
import app from '../src/app.js';
import { db } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { initializeExamResultSmsSchema } from '../src/config/examResultSmsMigration.js';
import { processExamResultSms } from '../src/modules/exams/examResultSms.service.js';
import { formatExamResultSms } from '../src/modules/exams/examResultSmsFormat.js';
import { HostPinnacleService } from '../src/services/hostpinnacle.service.js';
import { acquireSecurityDbLock, closeHttpServer } from './helpers/securityDbLock.js';

test('SMS accounting honors GSM extensions and Unicode boundaries', () => {
  assert.deepEqual(measureSms('A'.repeat(160)), { encoding: 'text', units: 160, singleLimit: 160, segments: 1 });
  assert.equal(measureSms('A'.repeat(159) + '^').segments, 2);
  assert.equal(measureSms('A'.repeat(306)).segments, 2);
  assert.equal(measureSms('A'.repeat(307)).segments, 3);
  assert.equal(measureSms('字'.repeat(70)).segments, 1);
  assert.equal(measureSms('字'.repeat(135)).segments, 3);
  assert.equal(measureSms('😀'.repeat(67)).segments, 3);
});

test('exam results prefer one SMS, preserve every score in two and reject overflow', () => {
  const base = { name: 'Sample Learner', className: 'Grade 8', total: 620, max: 1000, rank: 2, rankedCount: 30 };
  const subjects = Array.from({ length: 10 }, (_, i) => ({
    name: `Long classroom subject name ${i}`, code: `JSS-SUB${i}`, marks: 62 + i, grade: '6p',
  }));
  const compact = formatExamResultSms({ ...base, subjects })!;
  assert.equal(measureSms(compact).segments, 1);
  assert.match(compact, /Sample Learner 620\/1000\nGrade 8 Pos 2\/30/);
  for (let i = 0; i < subjects.length; i++) assert.ok(compact.includes(`SUB${i} ${62 + i} 6p`));
  const longer = subjects.map((subject) => ({ ...subject, code: `LONGERPAPER${subject.code}` }));
  assert.equal(measureSms(formatExamResultSms({ ...base, subjects: longer })!).segments, 2);
  assert.equal(formatExamResultSms({ ...base, subjects: subjects.map((subject) => ({
    ...subject, name: 'Long name '.repeat(30) + subject.name, code: 'CODE'.repeat(60) + subject.code,
  })) }), null);
});

test('exam SMS uses the concluded roster and dispatches each grade once in order', {
  skip: !process.env.SECURITY_TEST_DATABASE_URL, timeout: 30_000,
}, async (ctx) => {
  const releaseLock = await acquireSecurityDbLock(process.env.SECURITY_TEST_DATABASE_URL!);
  const client = postgres(process.env.SECURITY_TEST_DATABASE_URL!, {
    max: 4,
    connection: { statement_timeout: 15_000, lock_timeout: 10_000 },
  });
  const local = drizzle(client);
  const original = { select: db.select, insert: db.insert, update: db.update, execute: db.execute, transaction: db.transaction };
  Object.assign(db, {
    select: local.select.bind(local), insert: local.insert.bind(local), update: local.update.bind(local),
    execute: local.execute.bind(local), transaction: local.transaction.bind(local),
  });
  const previousKey = env.HOSTPINNACLE_API_KEY;
  const previousSender = env.HOSTPINNACLE_SENDER_ID;
  env.HOSTPINNACLE_API_KEY = 'fixture-key';
  env.HOSTPINNACLE_SENDER_ID = 'TESTSCHOOL';
  const createdExamIds: string[] = [];
  const server = app.listen(0, '127.0.0.1');
  ctx.after(async () => {
    await closeHttpServer(server);
    if (createdExamIds.length) {
      await local.delete(examResultSmsItems).where(inArray(examResultSmsItems.examId, createdExamIds)).catch(() => {});
      await local.delete(examResultSmsJobs).where(inArray(examResultSmsJobs.examId, createdExamIds)).catch(() => {});
    }
    Object.assign(db, original);
    env.HOSTPINNACLE_API_KEY = previousKey;
    env.HOSTPINNACLE_SENDER_ID = previousSender;
    await client.end({ timeout: 2 });
    await releaseLock();
  });
  await once(server, 'listening');
  await initializeExamResultSmsSchema();
  await initializeExamResultSmsSchema();
  const suffix = randomUUID().slice(0, 8);
  const [role] = await local.insert(roles).values({ name: `exam-sms-${suffix}` }).returning();
  const [head] = await local.insert(users).values({
    email: `exam-sms-${suffix}@example.test`, passwordHash: 'fixture', firstName: 'Head', lastName: 'Teacher',
    nationalId: suffix, phoneNumber: suffix, roleId: role.id,
  }).returning();
  const [term] = await local.insert(academicTerms).values({
    year: 2068, termNumber: 2, startDate: '2068-05-01', endDate: '2068-08-01',
  }).onConflictDoNothing().returning();
  const termId = term?.id ?? (await local.select().from(academicTerms).where(eq(academicTerms.year, 2068)))[0].id;
  const [closed, open] = await local.insert(examinations).values([
    { title: 'Fixture concluded', termId, status: 'LOCKED' }, { title: 'Fixture open', termId, status: 'APPROVED' },
  ]).returning();
  createdExamIds.push(closed.id, open.id);
  const [pp2, pp1] = await local.insert(classes).values([
    { name: `PP2 ${suffix}`, levelCategory: 'PPE', numericOrder: 3 },
    { name: `PP1 ${suffix}`, levelCategory: 'PPE', numericOrder: 2 },
  ]).returning();
  const phones = ['0712345671', '0712345672', '0712345673'];
  const people = await local.insert(guardians).values(phones.map((phoneNumber, i) => ({
    fullName: `Fixture Guardian ${i}`, phoneNumber, idNumber: `${suffix}-guardian-${i}`,
  }))).returning();
  const [first, second, interrupted, absent, overpriced, late] = await local.insert(students).values(
    ['First', 'Second', 'Interrupted', 'Absent', 'Overpriced', 'Late'].map((name, i) => ({
      firstName: name, lastName: 'Learner', gender: 'MALE' as const, classId: pp2.id, status: 'ACTIVE' as const,
      primaryGuardianId: people[i % people.length].id, admissionDate: i === 5 ? '2068-06-01' : '2068-05-01',
    })),
  ).returning();
  await local.insert(examCandidateRosters).values({ examId: closed.id, candidates: [
    { studentId: first.id, classId: pp1.id }, { studentId: second.id, classId: pp2.id },
    { studentId: interrupted.id, classId: pp2.id }, { studentId: absent.id, classId: pp1.id },
    { studentId: overpriced.id, classId: pp2.id },
  ] });
  const [math] = await local.insert(subjects).values({ name: 'Mathematics', code: `SMS-${suffix}`, levelCategory: 'PPE' }).returning();
  await local.insert(examScores).values([first, second, interrupted, overpriced, late].map((learner, i) => ({
    examId: closed.id, studentId: learner.id, subjectId: math.id, marksObtained: String(48 - i), maxMarks: 50, enteredById: head.id,
  })));

  ctx.mock.method(HostPinnacleService, 'estimateMessageCredits', async (message: string) => message.includes('Overpriced') ? 3 : 1);
  let finishFirst!: () => void;
  let notifyFirst!: () => void;
  const firstStarted = new Promise<void>((resolve) => { notifyFirst = resolve; });
  const firstRelease = new Promise<void>((resolve) => { finishFirst = resolve; });
  const send = ctx.mock.method(HostPinnacleService, 'send', async (phone: string) => {
    if (phone === '+254712345671') {
      notifyFirst();
      await firstRelease;
    }
    return { transactionId: '12345' };
  });
  const port = (server.address() as { port: number }).port;
  const request = (roleName: string, examId: string, method: 'POST' | 'GET') => fetch(
    `http://127.0.0.1:${port}/api/examinations/schoolwide-overview/exams/${examId}/result-sms`,
    { method, headers: { authorization: `Bearer ${jwt.sign({ id: head.id, roleName, tokenVersion: head.tokenVersion, permissions: ['*'] }, env.JWT_SECRET)}` } },
  );
  for (const roleName of ['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'BURSAR', 'SECRETARY', 'TEACHER', 'DOS']) {
    assert.equal((await request(roleName, closed.id, 'POST')).status, 403);
    assert.equal((await request(roleName, closed.id, 'GET')).status, 403);
  }
  assert.equal((await request('HEAD_TEACHER', open.id, 'POST')).status, 409);
  const queued = await Promise.all([request('HEAD_TEACHER', closed.id, 'POST'), request('HEAD_TEACHER', closed.id, 'POST')]);
  assert.deepEqual(queued.map((res) => res.status), [202, 202]);
  assert.equal(send.mock.callCount(), 0);
  await processExamResultSms();
  assert.equal(send.mock.callCount(), 0);
  await local.update(examResultSmsItems).set({ state: 'SENDING' }).where(eq(examResultSmsItems.studentId, interrupted.id));
  const firstDispatch = processExamResultSms();
  await Promise.race([firstStarted, firstDispatch.then(() => assert.fail('First message never reached the provider'))]);
  try {
    await processExamResultSms();
    assert.equal(send.mock.callCount(), 1);
  } finally {
    finishFirst();
    await firstDispatch;
  }
  const interim = (await (await request('HEAD_TEACHER', closed.id, 'GET')).json()).data;
  assert.deepEqual(interim.grades.map(({ classId }: { classId: string }) => classId), [pp1.id, pp2.id]);
  assert.equal(interim.grades[0].submitted, 1);
  assert.equal(interim.grades[0].skipped, 1);
  assert.equal(interim.activeClassId, pp2.id);
  assert.equal(interim.grades[1].unconfirmed, 1);
  await processExamResultSms();
  await processExamResultSms();
  await processExamResultSms();
  const final = (await (await request('HEAD_TEACHER', closed.id, 'GET')).json()).data;
  assert.equal(final.state, 'COMPLETED');
  assert.equal(final.grades.reduce((sum: number, grade: { total: number }) => sum + grade.total, 0), 5);
  assert.equal(final.grades[1].skipped, 1);
  assert.deepEqual(send.mock.calls.map((call) => call.arguments[0]), ['+254712345671', '+254712345672']);
  assert.match(send.mock.calls[0].arguments[1], /First Learner 48\/50\nPP1 .*Pos 1\/1\nMathematics 48 EE/);
  assert.match(send.mock.calls[1].arguments[1], /Second Learner 47\/50\nPP2 .*Pos 1\/3\nMathematics 47 EE/);
  await request('HEAD_TEACHER', closed.id, 'POST');
  await processExamResultSms();
  assert.equal(send.mock.callCount(), 2);
});

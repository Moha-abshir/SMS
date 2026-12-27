import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import postgres from 'postgres';
import { classes, drizzle, eq, guardians, parentSmsMessages, roles, students, users } from '@school/shared';
import app from '../src/app.js';
import { db } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { initializeParentCommunicationSchema } from '../src/config/parentCommunicationMigration.js';
import { HostPinnacleService } from '../src/services/hostpinnacle.service.js';
import { acquireSecurityDbLock, closeHttpServer } from './helpers/securityDbLock.js';

test('parent SMS role limits, recipient validation, delivery and duplicate protection', { skip: !process.env.SECURITY_TEST_DATABASE_URL, timeout: 30_000 }, async (ctx) => {
  const releaseLock = await acquireSecurityDbLock(process.env.SECURITY_TEST_DATABASE_URL!);
  const connection = postgres(process.env.SECURITY_TEST_DATABASE_URL!, {
    max: 4,
    connection: { statement_timeout: 15_000, lock_timeout: 10_000 },
  });
  const local = drizzle(connection);
  const original = { select: db.select, insert: db.insert, update: db.update, execute: db.execute };
  Object.assign(db, { select: local.select.bind(local), insert: local.insert.bind(local), update: local.update.bind(local), execute: local.execute.bind(local) });
  const server = app.listen(0, '127.0.0.1');
  ctx.after(async () => {
    await closeHttpServer(server);
    Object.assign(db, original);
    await connection.end({ timeout: 2 });
    await releaseLock();
  });
  await once(server, 'listening');
  await initializeParentCommunicationSchema();
  await initializeParentCommunicationSchema();
  const suffix = randomUUID().slice(0, 8);
  const [role] = await local.insert(roles).values({ name: `parent-sms-${suffix}` }).returning();
  const [staff] = await local.insert(users).values({
    email: `parent-sms-${suffix}@example.test`, passwordHash: 'test-only', firstName: 'Office', lastName: 'Staff',
    nationalId: suffix, phoneNumber: suffix, roleId: role.id,
  }).returning();
  const [classroom] = await local.insert(classes).values({ name: `Test Grade ${suffix}`, levelCategory: 'JUNIOR', numericOrder: 12, classTeacherId: staff.id }).returning();
  const [guardian] = await local.insert(guardians).values({ fullName: `Guardian ${suffix}`, phoneNumber: '0712345678', idNumber: `test-id-${suffix}` }).returning();
  const studentFields = { firstName: `Learner ${suffix}`, lastName: 'Test', gender: 'MALE' as const, classId: classroom.id, primaryGuardianId: guardian.id, admissionDate: '2026-01-01' };
  const [learner, pending] = await local.insert(students).values([
    { ...studentFields, status: 'ACTIVE' }, { ...studentFields, status: 'PENDING' },
  ]).returning();
  const port = (server.address() as { port: number }).port;
  const request = (roleName: string, path: string, body?: unknown) => {
    const token = jwt.sign({ id: staff.id, roleName, tokenVersion: staff.tokenVersion, permissions: ['*'] }, env.JWT_SECRET);
    return fetch(`http://127.0.0.1:${port}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const search = `/parent-communication/learners?q=${suffix}&reason=`;
  const send = '/parent-communication/messages';
  const history = `/parent-communication/learners/${learner.id}/messages`;
  const input = { requestId: randomUUID(), studentId: learner.id, guardianId: guardian.id, phoneNumber: guardian.phoneNumber, reason: 'FEES', message: 'Please call the school office.' };
  const transactionId = '6305583318236810379';
  const dispatch = ctx.mock.method(HostPinnacleService, 'send', async (phone: string, message: string) => {
    assert.equal(phone, '+254712345678');
    assert.equal(message, input.message);
    return { transactionId };
  });
  ctx.mock.method(HostPinnacleService, 'getDeliveryStatuses', async (id: string) => {
    assert.equal(id, transactionId);
    return ['DELIVERED'];
  });

  for (const blocked of ['TEACHER', 'BURSAR', 'DOS', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER']) {
    assert.equal((await request(blocked, search + 'FEES')).status, 403);
    assert.equal((await request(blocked, history)).status, 403);
    assert.equal((await request(blocked, send, input)).status, 403);
    assert.equal((await request(blocked, `${send}/${input.requestId}/check-delivery`, {})).status, 403);
    assert.equal((await request(blocked, `/attendance/notify-parent`, { studentId: learner.id })).status, 403);
    assert.equal((await request(blocked, `/attendance/notify-all-absent`, {})).status, 403);
  }
  assert.equal((await request('TEACHER', '/teacher/send-learner-sms', { studentId: learner.id })).status, 404);
  for (const allowed of ['HEAD_TEACHER', 'SECRETARY']) {
    const response = await request(allowed, search + 'FEES');
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.deepEqual(data.learners.map((row: { studentId: string }) => row.studentId), [learner.id]);
    assert.equal(data.learners[0].className, classroom.name);
    assert.equal('idNumber' in data.learners[0], false);
  }
  const admissions = await (await request('SECRETARY', search + 'ADMISSIONS')).json();
  assert.equal(admissions.data.learners.length, 2);
  assert.equal((await request('SECRETARY', send, { ...input, studentId: pending.id })).status, 404);
  assert.equal((await request('SECRETARY', send, { ...input, guardianId: randomUUID() })).status, 409);
  assert.equal((await request('SECRETARY', send, { ...input, phoneNumber: '0712345679' })).status, 409);
  assert.equal((await request('SECRETARY', send, { ...input, message: 'A'.repeat(161) })).status, 400);
  assert.equal(dispatch.mock.callCount(), 0);
  const results = await Promise.all([request('SECRETARY', send, input), request('SECRETARY', send, input)]);
  assert.deepEqual(results.map((response) => response.status), [200, 200]);
  assert.equal(dispatch.mock.callCount(), 1);
  assert.equal((await request('SECRETARY', send, { ...input, message: 'Different message' })).status, 409);
  const [stored] = await local.select().from(parentSmsMessages).where(eq(parentSmsMessages.id, input.requestId));
  assert.equal(stored.transactionId, transactionId);
  assert.equal(stored.status, 'SENT');
  assert.equal((await request('HEAD_TEACHER', `${send}/${input.requestId}/check-delivery`, {})).status, 200);
  const messages = await (await request('HEAD_TEACHER', history)).json();
  assert.equal(messages.data[0].deliveryStatus, 'DELIVERED');
  assert.equal(messages.data[0].reason, 'FEES');
  assert.equal(messages.data[0].sentByName, 'Office Staff');
});

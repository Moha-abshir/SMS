import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import postgres from 'postgres';
import { classes, drizzle, eq, guardians, roles, schoolEventMessages, students, users } from '@school/shared';
import app from '../src/app.js';
import { db } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { initializeSchoolEventSchema } from '../src/config/schoolEventSmsMigration.js';
import { processSchoolEventSms } from '../src/modules/school-events/schoolEventSms.worker.js';
import { HostPinnacleService } from '../src/services/hostpinnacle.service.js';

test('Secretary creates an event and queues personalized notices for staff, parents and external contacts', {
  skip: !process.env.SECURITY_TEST_DATABASE_URL, timeout: 30_000,
}, async (context) => {
  const client = postgres(process.env.SECURITY_TEST_DATABASE_URL!, { max: 4 });
  const local = drizzle(client);
  const saved = { select: db.select, insert: db.insert, update: db.update, execute: db.execute, transaction: db.transaction };
  for (const method of Object.keys(saved) as (keyof typeof saved)[]) Reflect.set(db, method, local[method].bind(local));
  const credentials = { HOSTPINNACLE_API_KEY: env.HOSTPINNACLE_API_KEY, HOSTPINNACLE_SENDER_ID: env.HOSTPINNACLE_SENDER_ID };
  Object.assign(env, { HOSTPINNACLE_API_KEY: 'fixture-key', HOSTPINNACLE_SENDER_ID: 'FIXTURE' });

  const server = app.listen(0, '127.0.0.1');
  context.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db, saved);
    Object.assign(env, credentials);
    await client.end();
  });
  await once(server, 'listening');
  await initializeSchoolEventSchema();
  await initializeSchoolEventSchema();

  const suffix = randomUUID().slice(0, 8);
  const [role] = await local.insert(roles).values({ name: `EVENT_STAFF_${suffix}` }).returning();
  const makeUser = async (label: string, phoneNumber: string, isActive = true) => (await local.insert(users).values({
    email: `${label}-${suffix}@example.test`, passwordHash: 'fixture', firstName: label, lastName: suffix,
    nationalId: `${label}-${suffix}`, phoneNumber, isActive, roleId: role.id,
  }).returning())[0];
  const secretary = await makeUser('Office', `test-${suffix}`);
  const staff = await makeUser('Teacher', '0712398761');
  await makeUser('Inactive', '0712398769', false);
  const [parent] = await local.insert(guardians).values({ fullName: `Parent ${suffix}`, idNumber: `parent-${suffix}`, phoneNumber: '0712398762' }).returning();
  const [grade] = await local.insert(classes).values({ name: `Event Grade ${suffix}`, numericOrder: 9, levelCategory: 'UPPER_PRIMARY' }).returning();
  await local.insert(students).values({
    firstName: `Learner ${suffix}`, lastName: 'Example', gender: 'FEMALE', classId: grade.id, admissionDate: '2026-01-01',
    primaryGuardianId: parent.id, status: 'ACTIVE',
  });

  const port = (server.address() as { port: number }).port;
  const call = (path = '', body?: unknown, roleName = 'SECRETARY') => fetch(`http://127.0.0.1:${port}/api/school-events${path}`, {
    headers: { authorization: `Bearer ${jwt.sign({ id: secretary.id, roleName, tokenVersion: secretary.tokenVersion }, env.JWT_SECRET)}`, 'content-type': 'application/json' },
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const event = { id: randomUUID(), title: 'School meeting', eventType: 'SCHOOL_EVENT', eventDate: '2026-12-18',
    startTime: '09:00', endTime: '10:30', location: 'Hall', description: null };
  assert.equal((await call('', event, 'TEACHER')).status, 403);
  assert.equal((await call('', event, 'HEAD_TEACHER')).status, 403);
  assert.equal((await call('', { ...event, endTime: '08:00' })).status, 400);
  assert.equal((await call('', event)).status, 201);
  assert.equal((await call('', event)).status, 201);
  assert.equal((await (await call()).json()).data.filter((row: { id: string }) => row.id === event.id).length, 1);

  const staffContacts = (await (await call(`/contacts?kind=STAFF&q=${suffix}`)).json()).data;
  assert.ok(staffContacts.some(({ id }: { id: string }) => id === staff.id));
  assert.ok(!staffContacts.some(({ name }: { name: string }) => name.startsWith('Inactive')));
  const parents = (await (await call(`/contacts?kind=PARENT&q=Learner%20${suffix}`)).json()).data;
  assert.deepEqual(parents.map(({ id }: { id: string }) => id), [parent.id]);

  const external = (await (await call('/external-staff', { name: 'Visitor Staff', phone: '0712398763' })).json()).data;
  assert.equal(external.phone, '+254712398763');
  assert.equal((await call('/external-staff', { name: 'Visitor Staff', phone: '+254712398763' })).status, 201);
  assert.equal((await call('/external-staff', { name: 'Duplicate', phone: '0712398763' })).status, 409);
  assert.equal((await (await call('/contacts?kind=EXTERNAL_STAFF&q=Visitor')).json()).data.find((row: { id: string }) => row.id === external.id).name, 'Visitor Staff');

  const template = 'Hello {name}, please come to the meeting at 9 am.';
  const contacts = [staffContacts.find((row: { id: string }) => row.id === staff.id), parents[0], external];
  const sendInput = { requestId: randomUUID(), template, contacts };
  const notices = `/${event.id}/notices`;
  const send = context.mock.method(HostPinnacleService, 'send', async (_phone: string, _message: string) => ({ transactionId: '123456789' }));
  context.mock.method(HostPinnacleService, 'getDeliveryStatuses', async () => ['DELIVERED']);

  assert.equal((await call(notices, { ...sendInput, template: 'A'.repeat(161) })).status, 400);
  assert.equal((await call(notices, { ...sendInput, contacts: [external, external] })).status, 400);
  assert.equal((await call(notices, { ...sendInput, contacts: [{ ...external, phone: '+254712398766' }] })).status, 409);
  const duplicate = await Promise.all([call(notices, sendInput), call(notices, sendInput)]);
  assert.deepEqual(duplicate.map((response) => response.status), [202, 202]);
  assert.equal((await call(notices, { ...sendInput, template: 'New message' })).status, 409);
  assert.equal(send.mock.callCount(), 0);

  await Promise.all([processSchoolEventSms(), processSchoolEventSms(), processSchoolEventSms()]);
  await processSchoolEventSms();
  assert.equal(send.mock.callCount(), 3);
  for (const contact of contacts) {
    assert.ok(send.mock.calls.some((call) => call.arguments[0] === contact.phone && call.arguments[1] === template.replace('{name}', contact.name)));
  }
  const archive = (await (await call(notices)).json()).data;
  assert.deepEqual(archive.map(({ total, submitted, pending }: { total: number; submitted: number; pending: number }) => [total, submitted, pending]), [[3, 3, 0]]);
  const history = `/notices/${sendInput.requestId}/messages`;
  const [message] = (await (await call(history)).json()).data;
  await call(`/messages/${message.id}/check-delivery`, {});
  const [delivered] = await local.select().from(schoolEventMessages).where(eq(schoolEventMessages.id, message.id));
  assert.equal(delivered.deliveryStatus, 'DELIVERED');
});

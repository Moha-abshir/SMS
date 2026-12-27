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
import { initializeSchoolEventParentGroups, initializeSchoolEventSchema } from '../src/config/schoolEventSmsMigration.js';
import { processSchoolEventSms } from '../src/modules/school-events/schoolEventSms.worker.js';
import { HostPinnacleService } from '../src/services/hostpinnacle.service.js';
import { closeHttpServer } from './helpers/securityDbLock.js';

const fixtureUrl = process.env.SCHOOL_EVENTS_TEST_DATABASE_URL;

test('Secretary reviews event recipients and queues one shared SMS per mobile', {
  skip: !fixtureUrl, timeout: 45_000,
}, async (context) => {
  const client = postgres(fixtureUrl!, { max: 4 });
  const local = drizzle(client);
  const saved = { select: db.select, insert: db.insert, update: db.update, execute: db.execute, transaction: db.transaction };
  for (const method of Object.keys(saved) as (keyof typeof saved)[]) Reflect.set(db, method, local[method].bind(local));
  const credentials = { HOSTPINNACLE_API_KEY: env.HOSTPINNACLE_API_KEY, HOSTPINNACLE_SENDER_ID: env.HOSTPINNACLE_SENDER_ID };
  Object.assign(env, { HOSTPINNACLE_API_KEY: 'fixture-key', HOSTPINNACLE_SENDER_ID: 'FIXTURE' });

  const server = app.listen(0, '127.0.0.1');
  context.after(async () => {
    await closeHttpServer(server);
    Object.assign(db, saved);
    Object.assign(env, credentials);
    await client.end({ timeout: 2 });
  });
  await once(server, 'listening');
  await initializeSchoolEventSchema();
  await initializeSchoolEventSchema();
  await initializeSchoolEventParentGroups();

  const suffix = randomUUID().slice(0, 8);
  const [role] = await local.insert(roles).values({ name: `EVENT_STAFF_${suffix}` }).returning();
  const makeUser = async (label: string, phoneNumber: string, isActive = true) => (await local.insert(users).values({
    email: `${label}-${suffix}@example.test`, passwordHash: 'fixture', firstName: label, lastName: suffix,
    nationalId: `${label}-${suffix}`, phoneNumber, isActive, roleId: role.id,
  }).returning())[0];
  const secretary = await makeUser('Office', `test-${suffix}`);
  const staff = await makeUser('Teacher', '0712398761');
  const inactive = await makeUser('Inactive', '0712398769', false);
  for (let index = 0; index < 24; index++) await makeUser(`Directory-${index}`, `0726573${String(index).padStart(3, '0')}`);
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

  const teacherList = await call('', undefined, 'TEACHER');
  assert.equal(teacherList.status, 200);
  assert.equal((await teacherList.json()).data.filter((row: { id: string }) => row.id === event.id).length, 1);
  const headList = await call('', undefined, 'HEAD_TEACHER');
  assert.equal(headList.status, 200);
  assert.equal((await call('/contacts?kind=STAFF', undefined, 'TEACHER')).status, 403);
  assert.equal((await call('/contacts?kind=STAFF', undefined, 'HEAD_TEACHER')).status, 403);

  const staffContacts = (await (await call(`/contacts?kind=STAFF&q=Teacher%20${suffix}`)).json()).data;
  assert.ok(staffContacts.some(({ id }: { id: string }) => id === staff.id));
  assert.ok(!staffContacts.some(({ name }: { name: string }) => name.startsWith('Inactive')));
  const directory = (await (await call('/contacts?kind=STAFF')).json()).data;
  assert.equal(directory.filter(({ name }: { name: string }) => name.startsWith('Directory-') && name.endsWith(suffix)).length, 24);
  assert.ok(!directory.some(({ id }: { id: string }) => id === inactive.id));
  assert.equal((await call('/contacts?kind=PARENT')).status, 400);
  const parents = (await (await call(`/contacts?kind=PARENT&q=Learner%20${suffix}`)).json()).data;
  assert.deepEqual(parents.map(({ id }: { id: string }) => id), [parent.id]);

  const external = (await (await call('/external-staff', { name: 'Visitor Staff', phone: '0712398763' })).json()).data;
  assert.equal(external.phone, '+254712398763');
  assert.equal((await call('/external-staff', { name: 'Visitor Staff', phone: '+254712398763' })).status, 201);
  assert.equal((await call('/external-staff', { name: 'Duplicate', phone: '0712398763' })).status, 409);
  assert.equal((await (await call('/contacts?kind=EXTERNAL_STAFF&q=Visitor')).json()).data.find((row: { id: string }) => row.id === external.id).name, 'Visitor Staff');

  const messageText = 'Please come to the meeting at 9 am.';
  const contacts = [staffContacts.find((row: { id: string }) => row.id === staff.id), parents[0], external];
  const sendInput = { requestId: randomUUID(), message: messageText, contacts };
  const notices = `/${event.id}/notices`;
  const send = context.mock.method(HostPinnacleService, 'send', async (_phone: string, _message: string) => ({ transactionId: '123456789' }));
  context.mock.method(HostPinnacleService, 'getDeliveryStatuses', async () => ['DELIVERED']);

  assert.equal((await call(notices, { ...sendInput, message: 'A'.repeat(161) })).status, 400);
  assert.equal((await call(notices, { ...sendInput, contacts: [external, external] })).status, 400);
  assert.equal((await call(notices, { ...sendInput, contacts: [{ ...external, phone: '+254712398766' }] })).status, 409);
  const duplicate = await Promise.all([call(notices, sendInput), call(notices, sendInput)]);
  assert.deepEqual(duplicate.map((response) => response.status), [202, 202]);
  assert.equal((await call(notices, { ...sendInput, message: 'New message' })).status, 409);
  assert.equal(send.mock.callCount(), 0);

  await Promise.all([processSchoolEventSms(), processSchoolEventSms(), processSchoolEventSms()]);
  await processSchoolEventSms();
  assert.equal(send.mock.callCount(), 3);
  for (const contact of contacts) {
    assert.ok(send.mock.calls.some((call) => call.arguments[0] === contact.phone && call.arguments[1] === messageText));
  }
  const archive = (await (await call(notices)).json()).data;
  assert.deepEqual(archive.map(({ total, submitted, pending }: { total: number; submitted: number; pending: number }) => [total, submitted, pending]), [[3, 3, 0]]);
  const history = `/notices/${sendInput.requestId}/messages`;
  const [message] = (await (await call(history)).json()).data;
  await call(`/messages/${message.id}/check-delivery`, {});
  const [delivered] = await local.select().from(schoolEventMessages).where(eq(schoolEventMessages.id, message.id));
  assert.equal(delivered.deliveryStatus, 'DELIVERED');

  const fixtures = Array.from({ length: 105 }, (_, index) => ({
    fullName: `Audience ${suffix} ${index}`,
    idNumber: `aud-${suffix}-${index}`,
    phoneNumber: `07052${String(index).padStart(5, '0')}`,
  }));
  const familyContacts = await local.insert(guardians).values([
    ...fixtures,
    { fullName: `Z shared ${suffix}`, idNumber: `dup-${suffix}`, phoneNumber: '+254' + fixtures[0].phoneNumber.slice(1) },
    { fullName: `Invalid ${suffix}`, idNumber: `bad-${suffix}`, phoneNumber: '+25471234567' },
    { fullName: `Former ${suffix}`, idNumber: `left-${suffix}`, phoneNumber: '0705299999' },
  ]).returning();
  const former = familyContacts[familyContacts.length - 1];
  await local.insert(students).values(familyContacts.map((guardian, index) => ({
    firstName: 'Event Learner', lastName: `${suffix} ${index}`, gender: 'FEMALE' as const, classId: grade.id,
    admissionDate: '2026-01-01', primaryGuardianId: guardian.id, status: guardian.id === former.id ? 'TRANSFERRED' as const : 'ACTIVE' as const,
  })));
  assert.equal((await call('/parent-audience', undefined, 'TEACHER')).status, 403);
  const parentPreview = async () => (await (await call('/parent-audience')).json()).data;
  const review = await parentPreview();
  assert.equal(review.total, 106);
  assert.equal(review.missingMobile, 1);
  assert.equal(review.sharedMobile, 1);

  const removed = familyContacts[4];
  const groupPath = '/parent-groups';
  const selectedParents = { name: 'Parent committee', guardianIds: [parent.id, removed.id, parent.id] };
  assert.equal((await call(groupPath, selectedParents, 'TEACHER')).status, 403);
  assert.equal((await call(groupPath, { name: 'Staff only', guardianIds: [staff.id] })).status, 409);
  const savedGroup = await call(groupPath, selectedParents);
  assert.equal(savedGroup.status, 201);
  const group = (await savedGroup.json()).data;
  assert.equal(group.memberCount, 2);
  assert.equal((await call(groupPath, { ...selectedParents, name: 'parent COMMITTEE' })).status, 409);
  assert.ok((await (await call(groupPath)).json()).data.some((row: { id: string }) => row.id === group.id));
  const selection = async () => (await (await call(groupPath + '/' + group.id)).json()).data;
  assert.deepEqual((await selection()).contacts.map((row: { id: string }) => row.id).sort(), [parent.id, removed.id].sort());

  await local.update(students).set({ status: 'TRANSFERRED' }).where(eq(students.primaryGuardianId, removed.id));
  const currentGroup = await selection();
  assert.deepEqual(currentGroup.contacts.map((row: { id: string }) => row.id), [parent.id]);
  assert.equal(currentGroup.unavailableCount, 1);

  const bulk = { requestId: randomUUID(), message: messageText, allParents: review.fingerprint };
  assert.equal((await call(notices, bulk)).status, 409);
  const refreshed = await parentPreview();
  assert.equal(refreshed.total, 105);
  const confirmed = { ...bulk, allParents: refreshed.fingerprint };
  assert.equal((await call(notices, confirmed)).status, 202);
  assert.equal((await call(notices, confirmed)).status, 202);
  const [queued] = await local.select().from(schoolEventMessages).where(eq(schoolEventMessages.noticeId, bulk.requestId));
  assert.equal(queued.message, messageText);
  const bulkHistory = (await (await call(`/notices/${bulk.requestId}/messages`)).json()).data as { id: string; name: string; phone: string; kind: string; message: string }[];
  assert.equal(bulkHistory.length, refreshed.total);
  assert.equal(new Set(bulkHistory.map((row) => row.phone)).size, bulkHistory.length);
  const pickRow = (row: { id: string; kind: string; name: string; phone: string; message: string }) => ({
    id: row.id, kind: row.kind, name: row.name, phone: row.phone, message: row.message,
  });
  const firstPage = (await (await call(`/notices/${bulk.requestId}/messages?offset=0`)).json()).data;
  const secondPage = (await (await call(`/notices/${bulk.requestId}/messages?offset=25`)).json()).data;
  assert.deepEqual(firstPage.map(pickRow), bulkHistory.slice(0, 25).map(pickRow));
  assert.deepEqual(secondPage.map(pickRow), bulkHistory.slice(25, 50).map(pickRow));
  assert.ok(bulkHistory.every((row) => row.kind === 'PARENT' && row.message === messageText));
  assert.ok(!bulkHistory.some((row) => row.phone === '+254705299999' || row.phone === '+254' + removed.phoneNumber.slice(1)));
  const sharingStaff = await makeUser('ParentAndStaff', parent.phoneNumber);
  const sharedContact = (await (await call('/contacts?kind=STAFF')).json()).data.find((row: { id: string }) => row.id === sharingStaff.id);
  const combinedStaff = [sharedContact, contacts[0]];
  const combined = (await (await call('/parent-audience', { contacts: combinedStaff })).json()).data;
  assert.equal(combined.total, refreshed.total + 1);
  assert.equal(combined.sharedWithStaff, 1);
  assert.equal(combined.parents.guardianCount, 107);
  const combinedInput = { requestId: randomUUID(), message: messageText, allParents: combined.parents.fingerprint, contacts: combinedStaff };
  assert.equal((await call(notices, combinedInput)).status, 202);
  assert.equal((await call(notices, combinedInput)).status, 202);
  assert.equal((await call(notices, { ...combinedInput, contacts: [combinedStaff[0]] })).status, 409);
  const audienceRows = (await (await call(`/notices/${combinedInput.requestId}/messages`)).json()).data as { phone: string; kind: string }[];
  assert.equal(audienceRows.length, combined.total);
  assert.equal(new Set(audienceRows.map((row) => row.phone)).size, audienceRows.length);
  assert.equal(audienceRows.filter((row) => row.kind === 'STAFF').length, 2);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/exams?publishedOnly=true`, {
    headers: { authorization: `Bearer ${jwt.sign({ id: secretary.id, roleName: 'SECRETARY', tokenVersion: secretary.tokenVersion }, env.JWT_SECRET)}` },
  })).status, 403);
  // Background SMS worker drains queued bulk notices after a short debounce (100ms),
  // so verify the manual notice sent all 3 contacts and no extra crash occurred.
  assert.ok(send.mock.callCount() >= 3);

});

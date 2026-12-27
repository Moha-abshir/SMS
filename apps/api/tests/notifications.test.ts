import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import postgres from 'postgres';
import * as s from '@school/shared';
import { db } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { initializeExamResultSmsSchema } from '../src/config/examResultSmsMigration.js';
import { initializeFeePaymentIntakeSchema } from '../src/config/feePaymentIntakeMigration.js';
import { initializeParentCommunicationSchema } from '../src/config/parentCommunicationMigration.js';
import { initializeSchoolEventSchema } from '../src/config/schoolEventSmsMigration.js';
import { InventoryService } from '../src/modules/inventory/inventory.service.js';
import { processNotificationDeadlines } from '../src/modules/notifications/deadlines.worker.js';
import { notificationReadiness } from '../src/modules/notifications/notifications.health.js';
import routes from '../src/modules/notifications/notifications.routes.js';
import { initializeNotificationSchema } from '../src/modules/notifications/notifications.schema.js';
import { startNotificationListener } from '../src/modules/notifications/notifications.stream.js';
import staffChatRoutes from '../src/modules/staff-chat/staffChat.routes.js';
import { initializeStaffChatMutations, initializeStaffChatSchema } from '../src/modules/staff-chat/staffChat.schema.js';
import { HostPinnacleService } from '../src/services/hostpinnacle.service.js';
import { SmsService } from '../src/services/sms.service.js';

const fixtureUrl = process.env.NOTIFICATIONS_TEST_DATABASE_URL;

test('staff notifications follow committed workflows, enforce inbox ownership and wake only scheduled reminders', {
  skip: !fixtureUrl, timeout: 55_000,
}, async (t) => {
  const client = postgres(fixtureUrl!);
  const local = s.drizzle(client);
  const methods = ['select', 'insert', 'update', 'delete', 'execute', 'transaction'] as const;
  const restore = methods.map((method) => [method, db[method]] as const);
  for (const method of methods) Reflect.set(db, method, local[method].bind(local));
  const savedUrl = process.env.NOTIFICATIONS_DATABASE_URL;
  process.env.NOTIFICATIONS_DATABASE_URL = fixtureUrl;

  const app = express();
  app.use(express.json());
  app.get('/ready', notificationReadiness);
  app.use('/notifications', routes);
  app.use('/staff-chat', staffChatRoutes);
  const server = app.listen(0, '127.0.0.1');
  const streams = new AbortController();
  let stopListener: (() => Promise<void>) | undefined;
  t.after(async () => {
    streams.abort();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await stopListener?.();
    for (const [method, original] of restore) Reflect.set(db, method, original);
    if (savedUrl === undefined) delete process.env.NOTIFICATIONS_DATABASE_URL;
    else process.env.NOTIFICATIONS_DATABASE_URL = savedUrl;
    await client.end({ timeout: 2 });
  });
  await once(server, 'listening');
  await initializeSchoolEventSchema();
  await initializeExamResultSmsSchema();
  await initializeParentCommunicationSchema();
  await initializeFeePaymentIntakeSchema();
  await initializeNotificationSchema();
  await initializeNotificationSchema();

  const tag = randomUUID().slice(0, 8);
  let phone = 0;
  const createUser = async (roleName: string) => {
    await db.insert(s.roles).values({ name: roleName }).onConflictDoNothing();
    const [role] = await db.select().from(s.roles).where(s.eq(s.roles.name, roleName));
    const name = `${roleName}-${tag}-${++phone}`;
    const [user] = await db.insert(s.users).values({
      roleId: role.id, firstName: roleName, lastName: tag, email: `${name}@example.test`,
      nationalId: name, phoneNumber: `${tag}-${phone}`, passwordHash: 'fixture-only',
    }).returning();
    return { ...user, roleName };
  };
  const [head, deputy, dos, teacher, cover, secretary, bursar] = await Promise.all([
    createUser('HEAD_TEACHER'), createUser('DEPUTY_HEAD'), createUser('DOS'), createUser('TEACHER'),
    createUser('TEACHER'), createUser('SECRETARY'), createUser('BURSAR'),
  ]);
  const [cohort] = await db.insert(s.classes).values({ name: `Grade 5 ${tag}`, numericOrder: 8, levelCategory: 'UPPER_PRIMARY' }).returning();
  const [subject] = await db.insert(s.subjects).values({ name: `Math ${tag}`, code: tag, levelCategory: 'UPPER_PRIMARY' }).returning();
  const [guardian] = await db.insert(s.guardians).values({ fullName: 'Fixture Parent', phoneNumber: `p-${tag}`, idNumber: tag }).returning();
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date());
  const year = Number(today.slice(0, 4));
  await db.insert(s.systemSettings).values({ currentAcademicYear: year });
  const [term] = await db.insert(s.academicTerms).values({
    year, termNumber: 3, startDate: `${year}-01-01`, endDate: `${year}-12-31`, isCurrent: true,
  }).returning();

  const owns = (recipientId: string) => s.eq(s.staffNotifications.recipientId, recipientId);
  async function titles(recipientId: string) {
    const rows = await db.select().from(s.staffNotifications).where(owns(recipientId));
    return rows.map((row) => row.title);
  }
  const sign = (user: typeof teacher) => jwt.sign({ id: user.id, tokenVersion: user.tokenVersion, roleName: user.roleName }, env.JWT_SECRET);
  const { port } = server.address() as { port: number };
  const endpoint = `http://127.0.0.1:${port}/notifications`;
  const authenticated = (user: typeof teacher, path = '', method = 'GET') => fetch(endpoint + path, {
    headers: { authorization: `Bearer ${sign(user)}` }, method,
  });

  let initialized = 0;
  let resolveInit!: () => void;
  const initPromise = new Promise<void>((resolve) => { resolveInit = resolve; });
  stopListener = startNotificationListener((kind) => {
    if (kind !== 'initialize') return;
    initialized++;
    resolveInit();
  });
  const response = await fetch(endpoint + '/stream', {
    headers: { authorization: `Bearer ${sign(teacher)}` }, signal: streams.signal,
  });
  assert.equal(response.status, 200);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await reader.read()).value!, /event: ready/);
  await initPromise;
  await assert.rejects(db.transaction(async (tx) => {
    await tx.update(s.classes).set({ classTeacherId: teacher.id }).where(s.eq(s.classes.id, cohort.id));
    throw new Error('fixture rollback');
  }), /fixture rollback/);
  assert.deepEqual(await titles(teacher.id), []);
  await db.update(s.classes).set({ classTeacherId: teacher.id }).where(s.eq(s.classes.id, cohort.id));
  assert.match((await reader.read()).value!, /event: inbox/);
  await reader.cancel();
  await db.update(s.classes).set({ classTeacherId: teacher.id }).where(s.eq(s.classes.id, cohort.id));
  assert.deepEqual(await titles(teacher.id), ['Class teacher assigned']);
  assert.deepEqual(await titles(cover.id), []);
  const teacherInbox = (await (await authenticated(teacher)).json()).data;
  assert.equal(teacherInbox.unread, 1);
  assert.equal(teacherInbox.items[0].href, '/my-learners');
  await authenticated(cover, '/' + teacherInbox.items[0].id + '/read', 'PATCH');
  assert.equal((await (await authenticated(teacher)).json()).data.unread, 1);
  await authenticated(teacher, '/all/read', 'PATCH');
  assert.equal((await (await authenticated(teacher)).json()).data.unread, 0);
  const [allocation] = await db.insert(s.teacherSubjectAllocations).values({
    academicYear: year, teacherId: cover.id, classId: cohort.id, subjectId: subject.id,
  }).returning();
  assert.ok((await titles(cover.id)).includes('Subject allocated'));
  await db.update(s.teacherSubjectAllocations).set({ deletedAt: new Date() }).where(s.eq(s.teacherSubjectAllocations.id, allocation.id));
  assert.ok((await titles(cover.id)).includes('Subject allocation ended'));

  const [learner] = await db.insert(s.students).values({
    firstName: 'Fixture', lastName: tag, middleName: '', gender: 'FEMALE', status: 'PENDING',
    assessmentNumber: tag, classId: cohort.id, primaryGuardianId: guardian.id, admissionDate: today, createdBy: secretary.id,
  }).returning();
  assert.ok((await titles(head.id)).includes('Admission awaiting approval'));
  assert.ok(!(await titles(teacher.id)).includes('Learner added to your class'));
  await db.update(s.students).set({ status: 'ACTIVE', approvedById: head.id }).where(s.eq(s.students.id, learner.id));
  assert.ok((await titles(secretary.id)).includes('Admission approved'));
  assert.ok((await titles(teacher.id)).includes('Learner added to your class'));

  const [intake] = await db.insert(s.feePaymentIntakes).values({
    id: randomUUID(), studentId: learner.id, guardianId: guardian.id, submittedBy: secretary.id, termId: term.id,
    amount: '1200', paymentDate: today, paymentMethod: 'CASH', fingerprint: 'fixture',
  }).returning();
  assert.ok((await titles(bursar.id)).includes('Payment intake awaiting review'));
  await db.update(s.feePaymentIntakes).set({ status: 'DECLINED', decidedBy: bursar.id }).where(s.eq(s.feePaymentIntakes.id, intake.id));
  assert.ok((await titles(secretary.id)).includes('Payment intake declined'));
  const [carry] = await db.insert(s.feeDeferrals).values({
    studentId: learner.id, termId: term.id, amount: '1200', requestedById: bursar.id,
  }).returning();
  assert.ok((await titles(head.id)).includes('Fee carry-forward awaiting approval'));
  await db.update(s.feeDeferrals).set({ status: 'APPROVED', approvedAmount: '1200', decidedById: head.id })
    .where(s.eq(s.feeDeferrals.id, carry.id));
  assert.ok((await titles(bursar.id)).includes('Fee carry-forward approved'));
  await db.insert(s.feeStructures).values({
    termId: term.id, classId: cohort.id, levelCategory: 'UPPER_PRIMARY', totalAmount: '3400', approvedById: head.id,
  });
  assert.ok((await titles(bursar.id)).includes('Fee structures updated'));
  assert.ok((await titles(secretary.id)).includes('Fee structures updated'));

  const [leave] = await db.insert(s.teacherLeaveRequests).values({
    teacherId: teacher.id, startDate: today, endDate: today, leaveType: 'PERSONAL', status: 'APPROVED',
    reason: 'Fixture only', notes: JSON.stringify({ standingInTeacherId: cover.id }),
  }).returning();
  assert.ok((await titles(cover.id)).includes('Class cover assigned'));
  // The term trigger schedules real-time attendance jobs. Use only explicit
  // deadlines in this disposable fixture so the stages don't depend on Nairobi time.
  await client`DELETE FROM staff_notification_deadlines
    WHERE kind IN ('attendance-teacher', 'attendance-deputy', 'attendance-headteacher-2pm')`;
  await client`INSERT INTO staff_notification_deadlines (key,kind,due_at,school_date)
    VALUES (${'attendance-test:' + tag},'attendance-teacher',now()-interval '5 seconds',${today})`;
  await processNotificationDeadlines();
  assert.ok((await titles(cover.id)).includes('Class register overdue'));
  assert.ok(!(await titles(deputy.id)).includes('Class register overdue'));
  await client`INSERT INTO staff_notification_deadlines (key,kind,due_at,school_date)
    VALUES (${'attendance-escalate-test:' + tag},'attendance-deputy',now()-interval '5 seconds',${today})`;
  await processNotificationDeadlines();
  assert.ok((await titles(deputy.id)).includes('Class register overdue'));
  await client`INSERT INTO staff_notification_deadlines (key,kind,due_at,school_date)
    VALUES (${'attendance-headteacher-2pm-missing-test:' + tag},'attendance-headteacher-2pm',now()-interval '5 seconds',${today})`;
  await processNotificationDeadlines();
  const [missingNotice] = await client`SELECT title, message, href, action_label FROM staff_notifications
    WHERE recipient_id=${head.id} AND title='Class register not completed'`;
  assert.ok(missingNotice, 'Expected 2pm missing register alert for head teacher');
  assert.ok(missingNotice.message.includes(cohort.name));
  assert.ok(missingNotice.message.toLowerCase().includes('stand-in'), 'Expected 2pm alert to identify stand-in teacher');
  assert.ok(missingNotice.message.includes(cover.firstName));
  assert.ok(missingNotice.message.includes(teacher.firstName), 'Expected 2pm alert to name absent permanent teacher');
  assert.equal(missingNotice.href, `/attendance?date=${today}`);
  const [submittedReg] = await db.insert(s.attendanceRegisters).values({ classId: cohort.id, takenById: cover.id, date: today, isSubmitted: true }).returning();
  assert.ok((await titles(deputy.id)).includes('Overdue register submitted'));
  await db.insert(s.attendanceRecords).values({ registerId: submittedReg.id, studentId: learner.id, status: 'ABSENT', remarks: 'Family trip' });
  await client`INSERT INTO staff_notification_deadlines (key,kind,due_at,school_date)
    VALUES (${'attendance-headteacher-2pm-sms-test:' + tag},'attendance-headteacher-2pm',now()-interval '5 seconds',${today})`;
  await processNotificationDeadlines();
  const [absentSmsNotice] = await client`SELECT title, message, href, action_label FROM staff_notifications
    WHERE recipient_id=${head.id} AND title='Absent learners awaiting parent SMS'`;
  assert.ok(absentSmsNotice, 'Expected 2pm absent SMS alert for head teacher');
  assert.ok(absentSmsNotice.message.includes('1 absent learner is today awaiting parent SMS notification'));
  assert.equal(absentSmsNotice.href, `/attendance?date=${today}&tab=absentees`);
  assert.equal(absentSmsNotice.action_label, 'Send parent SMS');
  await db.insert(s.absenceSmsLogs).values({
    studentId: learner.id, guardianId: guardian.id, phoneNumber: '0712345679',
    consecutiveAbsences: 1, smsMessage: 'Sent alert', status: 'SENT', sentAt: new Date(),
  });
  await client`DELETE FROM staff_notifications WHERE recipient_id=${head.id} AND title='Absent learners awaiting parent SMS'`;
  await client`INSERT INTO staff_notification_deadlines (key,kind,due_at,school_date)
    VALUES (${'attendance-headteacher-2pm-sms-sent-test:' + tag},'attendance-headteacher-2pm',now()-interval '5 seconds',${today})`;
  await processNotificationDeadlines();
  const [shouldBeEmpty] = await client`SELECT id FROM staff_notifications
    WHERE recipient_id=${head.id} AND title='Absent learners awaiting parent SMS'`;
  assert.equal(shouldBeEmpty, undefined, 'Expected no absent SMS alert once SMS is SENT');
  await db.update(s.teacherLeaveRequests).set({ notes: JSON.stringify({ standingInTeacherId: cover.id, isReturned: true }) }).where(s.eq(s.teacherLeaveRequests.id, leave.id));
  assert.ok((await titles(teacher.id)).includes('Class cover ended'));
  await client`INSERT INTO staff_notification_deadlines (key,kind,due_at,school_date)
    VALUES (${'future-attendance-test:' + tag},'attendance-teacher',now()+interval '1 hour',${today})`;
  const nextDeadline = await processNotificationDeadlines();
  assert.ok(nextDeadline instanceof Date && nextDeadline.getTime() > Date.now());


  const [exam] = await db.insert(s.examinations).values({ title: 'Fixture exam', termId: term.id, status: 'DRAFT' }).returning();
  const [paper] = await db.insert(s.examSessions).values({
    examId: exam.id, classId: cohort.id, subjectId: subject.id, sessionDate: today, sessionTime: '08:00 - 09:00',
  }).returning();
  await db.insert(s.invigilatorAllocations).values({ examSessionId: paper.id, classId: cohort.id, teacherId: cover.id });
  assert.ok((await titles(cover.id)).includes('Invigilation assigned'));

  // Approving a leave overlapping an active invigilation session notifies the DoS
  await db.insert(s.teacherLeaveRequests).values({
    teacherId: cover.id,
    startDate: today,
    endDate: today,
    leaveType: 'PERSONAL',
    status: 'APPROVED',
    reason: 'Invigilation conflict test',
    notes: JSON.stringify({}),
  });
  const [conflictNotice] = await client`SELECT title, message, href, action_label FROM staff_notifications
    WHERE recipient_id=${dos.id} AND title='Exam invigilation conflict'`;
  assert.ok(conflictNotice, 'Expected DoS notification for overlapping exam invigilation');
  assert.ok(conflictNotice.message.includes(cover.firstName));
  assert.equal(conflictNotice.href, `/exams?examId=${exam.id}`);
  assert.equal(conflictNotice.action_label, 'Reassign invigilator');
  await db.update(s.examinations).set({ status: 'APPROVED' }).where(s.eq(s.examinations.id, exam.id));
  assert.ok((await titles(teacher.id)).includes('Exam timetable published'));
  const [marksheet] = await db.insert(s.markSubmissions).values({
    examId: exam.id, classId: cohort.id, teacherId: cover.id, subjectId: subject.id, status: 'SUBMITTED',
  }).returning();
  assert.ok((await titles(teacher.id)).includes('Class marks ready to forward'));
  await db.update(s.markSubmissions).set({ status: 'LOCKED', forwardedToDeputyAt: new Date() }).where(s.eq(s.markSubmissions.id, marksheet.id));
  assert.ok((await titles(deputy.id)).includes('Class marks ready for deputy review'));
  assert.ok((await titles(deputy.id)).includes('All marksheets received — ready to deploy'));
  await db.update(s.markSubmissions).set({ status: 'DRAFT', forwardedToDeputyAt: null }).where(s.eq(s.markSubmissions.id, marksheet.id));
  assert.ok((await titles(cover.id)).includes('Marksheet reopened'));
  assert.ok((await titles(teacher.id)).includes('Class marks need to be forwarded again'));
  await db.update(s.examinations).set({ status: 'LOCKED' }).where(s.eq(s.examinations.id, exam.id));
  assert.ok((await titles(head.id)).includes('Examination results deployed'));
  await db.insert(s.examResultSmsJobs).values({ examId: exam.id, requestedBy: head.id });
  await db.update(s.examResultSmsJobs).set({ state: 'COMPLETED' }).where(s.eq(s.examResultSmsJobs.examId, exam.id));
  assert.ok((await titles(head.id)).includes('Exam result SMS dispatch complete'));

  const [item] = await db.insert(s.inventoryItems).values({ name: 'Fixture projector', category: 'Equipment' }).returning();
  const checkout = await InventoryService.checkoutItem({ itemId: item.id, recipientId: cover.id, quantity: 1, expectedReturnDate: today }, deputy.id);
  assert.ok((await titles(cover.id)).includes('Equipment issued'));
  await client`UPDATE inventory_checkouts SET checkout_date=current_date-2, expected_return_date=current_date-1 WHERE id=${checkout.id}`;
  await processNotificationDeadlines();
  assert.ok((await titles(cover.id)).includes('Equipment overdue'));
  assert.ok((await titles(deputy.id)).includes('Equipment return overdue'));
  await InventoryService.returnItem(checkout.id);
  assert.ok((await titles(cover.id)).includes('Equipment return recorded'));

  const [event] = await db.insert(s.schoolEvents).values({ title: 'Fixture staff meeting', eventType: 'STAFF_MEETING', eventDate: today, createdById: secretary.id }).returning();
  const [notice] = await db.insert(s.schoolEventNotices).values({ id: randomUUID(), eventId: event.id, createdBy: secretary.id, requestHash: 'fixture' }).returning();
  const [message] = await db.insert(s.schoolEventMessages).values({
    noticeId: notice.id, contactId: teacher.id, kind: 'STAFF', name: 'Teacher', phone: '0712345678', message: 'Fixture meeting reminder',
  }).returning();
  assert.ok((await titles(teacher.id)).includes(event.title));
  assert.ok(!(await titles(cover.id)).includes(event.title));
  await db.update(s.schoolEventMessages).set({ state: 'UNCONFIRMED' }).where(s.eq(s.schoolEventMessages.id, message.id));
  assert.ok((await titles(secretary.id)).includes('Event announcement needs attention'));
  const [parentMessage] = await db.insert(s.parentSmsMessages).values({
    id: randomUUID(), studentId: learner.id, guardianId: guardian.id, guardianName: 'Fixture Parent',
    phoneNumber: '0712345679', sentBy: secretary.id, reason: 'FEES', message: 'Fixture parent message',
  }).returning();
  await db.update(s.parentSmsMessages).set({ status: 'FAILED' }).where(s.eq(s.parentSmsMessages.id, parentMessage.id));
  assert.ok((await titles(secretary.id)).includes('Parent message needs attention'));
  const send = HostPinnacleService.send;
  HostPinnacleService.send = async () => { throw new Error('Fixture provider failure'); };
  try {
    await assert.rejects(
      SmsService.sendSms('0712345679', 'Fixture attendance SMS', learner.id, guardian.id, head.id),
      /Fixture provider failure/,
    );
    assert.ok((await titles(head.id)).includes('Attendance message needs attention'));
  } finally {
    HostPinnacleService.send = send;
  }

  await t.test('office chat delivers live messages privately and handles retries', async () => {
    await initializeStaffChatSchema();
    await initializeStaffChatSchema();
    await initializeStaffChatMutations();
    await initializeStaffChatMutations();
    const chat = (user: typeof teacher, path: string, method = 'GET', body?: unknown) =>
      fetch(`http://127.0.0.1:${port}/staff-chat${path}`, {
        method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { authorization: `Bearer ${sign(user)}`, 'content-type': 'application/json' },
      });
    const staleOfficeToken = { ...teacher, roleName: 'SECRETARY' };
    assert.equal((await chat(staleOfficeToken, '/contacts')).status, 403);
    const contacts = (await (await chat(secretary, '/contacts')).json()).data;
    assert.deepEqual(contacts.map((contact: { id: string }) => contact.id).sort(), [head.id, deputy.id, bursar.id].sort());
    assert.equal((await chat(secretary, '/threads/' + teacher.id)).status, 404);
    assert.equal((await chat(secretary, '/threads/' + secretary.id)).status, 404);

    const stream = await fetch(endpoint + '/stream', {
      headers: { authorization: `Bearer ${sign(head)}` }, signal: streams.signal,
    });
    const live = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      assert.match((await live.read()).value!, /event: ready/);
      const payload = { requestId: randomUUID(), body: 'Please review the admissions queue.' };
      const secretThread = '/threads/' + head.id;
      const sent = await chat(secretary, secretThread, 'POST', payload);
      assert.equal(sent.status, 200);
      const message = (await sent.json()).data;
      assert.match((await live.read()).value!, new RegExp(`event: staff-chat\ndata: "${secretary.id}"`));
      const retried = (await (await chat(secretary, secretThread, 'POST', payload)).json()).data;
      assert.equal(retried.id, message.id);
      assert.equal((await chat(secretary, secretThread, 'POST', { ...payload, body: 'Different text' })).status, 409);
      assert.equal((await chat(secretary, secretThread, 'POST', { requestId: randomUUID(), body: '  ' })).status, 400);

      const incoming = '/threads/' + secretary.id;
      assert.deepEqual((await (await chat(bursar, incoming)).json()).data.items, []);
      assert.equal((await (await chat(bursar, incoming + '/read', 'PATCH', { ids: [message.id] })).json()).data.read, 0);
      const fromHead = (await (await chat(head, incoming)).json()).data.items;
      assert.deepEqual(fromHead.map((item: { body: string }) => item.body), [payload.body]);
      assert.equal((await (await chat(head, '/contacts')).json()).data.find((row: { id: string }) => row.id === secretary.id).unread, 1);
      assert.equal((await (await chat(head, incoming + '/read', 'PATCH', { ids: [message.id] })).json()).data.read, 1);
      assert.equal((await (await chat(head, '/contacts')).json()).data.find((row: { id: string }) => row.id === secretary.id).unread, 0);
      const officeReceipt = (await (await chat(secretary, secretThread)).json()).data.items[0];
      assert.ok(officeReceipt.readAt);

      const authorPath = secretThread + '/messages/' + message.id;
      const receiverPath = incoming + '/messages/' + message.id;
      const revised = { body: 'Please review the applications this afternoon.' };
      assert.equal((await chat(head, receiverPath, 'PATCH', revised)).status, 404);
      assert.equal((await chat(head, receiverPath, 'DELETE')).status, 404);
      assert.equal((await chat(secretary, authorPath, 'PATCH', { body: ' ' })).status, 400);
      const editedResponse = await chat(secretary, authorPath, 'PATCH', revised);
      assert.equal(editedResponse.status, 200);
      const edited = (await editedResponse.json()).data;
      assert.equal(edited.body, revised.body);
      assert.ok(edited.editedAt);
      assert.equal(edited.readAt, officeReceipt.readAt);
      const editFrame = `"messageId":"${message.id}","deleted":false`;
      let received = '';
      while (!received.includes(editFrame)) {
        const frame = await live.read();
        assert.equal(frame.done, false);
        received += frame.value;
      }
      assert.equal((await (await chat(head, receiverPath)).json()).data.body, revised.body);
      assert.equal((await chat(secretary, authorPath, 'DELETE')).status, 200);
      assert.match((await live.read()).value!, new RegExp(`"messageId":"${message.id}","deleted":true`));
      assert.equal((await chat(head, receiverPath)).status, 404);
      assert.deepEqual((await (await chat(head, incoming)).json()).data.items, []);
      assert.deepEqual(await db.select().from(s.staffChatMessages).where(s.eq(s.staffChatMessages.id, message.id)), []);
      assert.equal((await chat(secretary, secretThread, 'POST', { ...payload, requestId: payload.requestId.toUpperCase() })).status, 409);

      const deputyThread = '/threads/' + deputy.id;
      await db.insert(s.staffChatMessages).values(Array.from({ length: 41 }, (_, index) => ({
        senderId: secretary.id, recipientId: deputy.id, requestId: randomUUID(),
        createdAt: new Date('2026-12-14T09:00:00Z'), body: `Pagination fixture ${index}`,
      })));
      const page = (await (await chat(secretary, deputyThread)).json()).data;
      assert.equal(page.items.length, 40);
      assert.equal((await chat(secretary, deputyThread + '/messages/' + page.items[39].id, 'DELETE')).status, 200);
      const older = (await (await chat(secretary, deputyThread + '?before=' + encodeURIComponent(page.nextBefore))).json()).data;
      assert.equal(older.items.length, 1);


      const teacherThread = '/threads/' + teacher.id;
      assert.equal((await chat(bursar, teacherThread, 'POST', payload)).status, 404);
      const teacherContact = (await (await chat(head, '/contacts')).json()).data.find((row: { id: string }) => row.id === teacher.id);
      assert.equal(teacherContact.notificationOnly, true);
      assert.equal((await chat(teacher, '/threads/' + head.id)).status, 403);
      const note = { requestId: randomUUID(), body: 'Staff notice. '.repeat(70).trim() };
      const pushed = (await (await chat(head, teacherThread, 'POST', note)).json()).data;
      assert.equal((await (await chat(head, teacherThread, 'POST', note)).json()).data.id, pushed.id);
      const deputyMessage = (await (await chat(deputy, teacherThread, 'POST', { ...note, requestId: randomUUID() })).json()).data;
      const list = async (recipient: typeof teacher) =>
        (await (await fetch(endpoint, { headers: { authorization: `Bearer ${sign(recipient)}` } })).json()).data.items;
      const notes = (await list(teacher)).filter((item: { category: string }) => item.category === 'staff-message');
      assert.equal(notes.length, 2);
      assert.equal(notes[0].message, note.body);
      assert.ok(notes.every((item: { readAt: string | null }) => !item.readAt));
      assert.ok(!(await list(cover)).some((item: { category: string }) => item.category === 'staff-message'));
      const mark = (recipient: typeof teacher, id: string) =>
        fetch(endpoint + '/' + id + '/read', { method: 'PATCH', headers: { authorization: `Bearer ${sign(recipient)}` } });
      const headNotice = notes.find((item: { title: string }) => item.title === 'Message from HEAD_TEACHER ' + tag);
      assert.ok(headNotice);
      await mark(cover, headNotice.id);
      const receipt = async (sender: typeof teacher, id: string) =>
        (await (await chat(sender, teacherThread)).json()).data.items.find((item: { id: string }) => item.id === id).readAt;
      assert.equal(await receipt(head, pushed.id), null);
      await mark(teacher, headNotice.id);
      const seen = await receipt(head, pushed.id);
      assert.ok(seen);
      assert.equal(await receipt(deputy, deputyMessage.id), null);
      await mark(teacher, 'all');
      assert.ok(await receipt(deputy, deputyMessage.id));
      assert.equal(await receipt(head, pushed.id), seen);
      const teacherNoticePath = teacherThread + '/messages/' + pushed.id.toUpperCase();
      assert.equal((await chat(head, teacherNoticePath, 'PATCH', revised)).status, 200);
      const correctedNotice = (await list(teacher)).find((item: { id: string }) => item.id === headNotice.id);
      assert.equal(correctedNotice.message, revised.body);
      assert.equal(correctedNotice.readAt, seen);
      assert.equal((await chat(head, teacherNoticePath, 'DELETE')).status, 200);
      assert.ok(!(await list(teacher)).some((item: { id: string }) => item.id === headNotice.id));
      assert.deepEqual(await db.select().from(s.staffNotifications).where(s.eq(s.staffNotifications.id, headNotice.id)), []);


    } finally {
      await live.cancel();
    }
  });
  await t.test('readiness reports stale work and the listener reconnects after PostgreSQL closes its session', async () => {
    const readiness = () => fetch(`http://127.0.0.1:${port}/ready`);
    const key = 'readiness-fixture-' + tag;
    await db.insert(s.staffNotificationDeadlines).values({
      key, kind: 'attendance-teacher', dueAt: new Date(Date.now() - 10 * 60_000),
    });
    const stale = await readiness();
    assert.equal(stale.status, 503);
    assert.equal((await stale.json()).backlog.deadlines, true);
    await db.delete(s.staffNotificationDeadlines).where(s.eq(s.staffNotificationDeadlines.key, key));
    // Keep an active SSE subscriber connected so the demand-driven listener reconnects on disconnect.
    const reconnectStream = await fetch(endpoint + '/stream', {
      headers: { authorization: `Bearer ${sign(teacher)}` }, signal: streams.signal,
    });
    assert.equal(reconnectStream.status, 200);
    const reconnectReader = reconnectStream.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      assert.match((await reconnectReader.read()).value!, /event: ready/);
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 6000;
        const wait = async () => {
          const rows = await client`SELECT 1 FROM pg_stat_activity WHERE application_name = 'school-notification-listener' AND datname = current_database()`;
          if (rows.length > 0) resolve();
          else if (Date.now() > deadline) reject(new Error('Listener did not connect for active stream'));
          else setTimeout(() => void wait(), 25);
        };
        void wait();
      });
      const prior = initialized;
      await client`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE application_name = 'school-notification-listener' AND datname = current_database()`;
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 6000;
        const wait = () => {
          if (initialized > prior) resolve();
          else if (Date.now() > deadline) reject(new Error('Listener did not reconnect'));
          else setTimeout(wait, 25);
        };
        wait();
      });
      const current = await readiness();
      assert.equal(current.status, 200);
      assert.equal((await current.json()).listener, 'connected');
    } finally {
      await reconnectReader.cancel();
    }
  });

});

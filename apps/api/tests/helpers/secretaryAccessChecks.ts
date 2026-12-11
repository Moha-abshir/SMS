import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { auditLogs, classes, eq, invitations, officialLetters, roles, secretaryActivitySettings, students, users, userSubjects, subjects } from '@school/shared';
import { db } from '../../src/config/db.js';
import { env } from '../../src/config/env.js';
import { initializeSecretarySchema } from '../../src/config/secretaryMigration.js';
import { StaffService } from '../../src/modules/staff/staff.service.js';
import { InvitationsService } from '../../src/modules/staff/invitations.service.js';
import { EmailService } from '../../src/services/email.service.js';
import { AllocationsService } from '../../src/modules/allocations/allocations.service.js';
import { TeacherService } from '../../src/modules/teacher/teacher.service.js';

export async function secretaryAccessChecks({ port, suffix, headId, classId, className, guardianId, guardianIdentity }: {
  port: number; suffix: string; headId: string; classId: string; className: string; guardianId: string; guardianIdentity: string;
}) {
  await initializeSecretarySchema();
  await initializeSecretarySchema();
  const [role] = await db.select().from(roles).where(eq(roles.name, 'SECRETARY'));
  const prefix = 'office';
  const [secretary] = await db.insert(users).values({
    email: `${prefix}-${suffix}@example.test`, passwordHash: 'test-only',
    firstName: prefix, lastName: 'Test', nationalId: prefix + suffix, phoneNumber: prefix + suffix,
    roleId: role.id,
  }).returning();
  const token = (id: string, roleName: string) =>
    jwt.sign({ id, roleName, tokenVersion: 1, permissions: ['*'] }, env.JWT_SECRET, { expiresIn: '5m' });
  const head = token(headId, 'HEAD_TEACHER');
  const staff = token(secretary.id, 'SECRETARY');
  const request = (credential: string, path: string, method = 'GET', body?: unknown) =>
    fetch(`http://127.0.0.1:${port}/api${path}`, {
      method, headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const policyPath = `/secretary-access/${secretary.id}`;
  const admission = (tag: string) => ({
    student: { assessmentNumber: `${tag}-${suffix}`, firstName: 'Secretary', lastName: 'Applicant',
      classId, gender: 'FEMALE', admissionDate: '2080-01-01' },
    guardian: { existingGuardianId: guardianId },
  });

  const defaults = await (await request(staff, '/secretary-access/mine')).json();
  assert.deepEqual(defaults.data.selections, { 'admissions.view': 'direct' });
  // A previously saved empty policy still gets the read-only default.
  await db.insert(secretaryActivitySettings).values({ userId: secretary.id, version: 1, grants: {} });
  await initializeSecretarySchema();
  const legacy = await (await request(staff, '/secretary-access/mine')).json();
  assert.deepEqual(legacy.data, { ...defaults.data, version: 1 });
  assert.equal((await request(staff, '/admissions/students')).status, 200);
  const deniedAdmission = await request(staff, '/admissions/students', 'POST', admission('OFF'));
  assert.equal(deniedAdmission.status, 403);
  assert.equal((await deniedAdmission.json()).message, 'You are not allowed to submit individual admissions.');
  const deniedImport = await request(staff, '/admissions/bulk-import', 'POST', []);
  assert.equal(deniedImport.status, 403);
  assert.equal((await deniedImport.json()).message, 'You are not allowed to submit admissions by CSV.');
  await db.delete(secretaryActivitySettings).where(eq(secretaryActivitySettings.userId, secretary.id));
  assert.equal((await request(staff, '/admissions/guardians/search?q=test')).status, 403);
  assert.equal((await request(staff, '/dashboard/head-teacher')).status, 403);
  assert.equal((await request(staff, '/official-letters')).status, 403);
  assert.equal((await request(staff, policyPath, 'PUT', { version: 0, selections: {} })).status, 403);
  assert.equal((await request(head, policyPath, 'PUT', { version: 0, selections: { 'admissions.submit': 'direct' } })).status, 400);
  assert.equal((await request(head, policyPath, 'PUT', { version: 0, selections: { 'unknown.activity': 'automatic' } })).status, 400);

  const selections = {
    'admissions.submit': 'review',
    'admissions.import': 'automatic',
    'letters.print': 'direct',
    'announcements.schoolwide': 'automatic',
  };
  const saved = await request(head, policyPath, 'PUT', { version: 0, selections });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await saved.json()).data.version, 1);
  assert.equal((await request(head, policyPath, 'PUT', { version: 0, selections: {} })).status, 409);
  const ownPolicy = await request(staff, '/secretary-access/mine');
  assert.equal(ownPolicy.status, 200);
  const live = (await ownPolicy.json()).data;
  assert.equal(live.selections['admissions.submit'], 'review');
  assert.equal(live.selections['announcements.schoolwide'], undefined);
  assert.ok(!live.activities.some(({ id }: { id: string }) => id === 'announcements.schoolwide'));
  const directory = (await (await request(head, '/secretary-access')).json()).data;
  assert.equal(directory.secretary.id, secretary.id);
  assert.equal((await request(head, `/staff/${headId}`, 'PUT', { roleId: role.id })).status, 409);
  assert.equal((await request(staff, '/admissions/students')).status, 403);
  // Simulate a revocation written before the explicit marker existed.
  const [revocation] = await db.select().from(secretaryActivitySettings).where(eq(secretaryActivitySettings.userId, secretary.id));
  assert.equal(revocation.grants.admissionsRosterRevoked, true);
  const { admissionsRosterRevoked, ...legacyGrants } = revocation.grants;
  await db.update(secretaryActivitySettings).set({ grants: legacyGrants }).where(eq(secretaryActivitySettings.userId, secretary.id));
  await initializeSecretarySchema();
  assert.equal((await request(staff, '/admissions/students')).status, 403);

  const pending = await request(staff, '/admissions/students', 'POST', admission('MANUAL'));
  assert.equal(pending.status, 201, await pending.clone().text());
  const pendingStudent = (await pending.json()).data;
  assert.equal(pendingStudent.status, 'PENDING');
  assert.equal(pendingStudent.approvedById, null);
  assert.equal((await request(head, policyPath, 'PUT', {
    version: 1, selections: { ...selections, 'admissions.view': 'direct' },
  })).status, 200);
  const roster = (await (await request(staff, '/admissions/students')).json()).data;
  assert.ok(roster.length > 0);
  assert.ok(roster.every(({ student, guardian }: { student: { status: string }; guardian: object }) =>
    student.status === 'ACTIVE' && !('idNumber' in guardian)));
  const approvePath = `/admissions/students/${pendingStudent.id}/approve`;
  assert.equal((await request(staff, approvePath, 'PUT')).status, 403);
  const pendingHistory = await (await request(staff, '/admissions/my-submissions')).json();
  assert.deepEqual(pendingHistory.data.map(({ id, status }: { id: string; status: string }) => ({ id, status })), [
    { id: pendingStudent.id, status: 'PENDING' },
  ]);
  const rejected = await request(staff, '/admissions/students', 'POST', admission('RETURNED'));
  assert.equal(rejected.status, 201);
  const rejectedStudent = (await rejected.json()).data;
  assert.equal((await request(head, `/admissions/students/${rejectedStudent.id}/reject`, 'PUT', { reason: 'Guardian document incomplete' })).status, 200);

  const imported = await request(staff, '/admissions/bulk-import', 'POST', [{
    ...admission('BATCH').student, className,
    guardianIdNumber: guardianIdentity, guardianPhoneNumber: '0712345678', guardianFullName: 'Guardian Test',
  }]);
  assert.equal(imported.status, 200, await imported.clone().text());
  assert.equal((await imported.json()).data.insertedCount, 1);
  const [importedStudent] = await db.select().from(students).where(eq(students.assessmentNumber, `BATCH-${suffix}`));
  assert.equal(importedStudent.status, 'ACTIVE');
  assert.equal(importedStudent.approvedById, headId);

  const policyChange = await request(head, policyPath, 'PUT', {
    version: 2, selections: { ...selections, 'admissions.submit': 'automatic' },
  });
  assert.equal(policyChange.status, 200);
  const automatic = await request(staff, '/admissions/students', 'POST', admission('AUTO'));
  assert.equal(automatic.status, 201, await automatic.clone().text());
  const automaticStudent = (await automatic.json()).data;
  assert.equal(automaticStudent.status, 'ACTIVE');
  assert.equal(automaticStudent.approvedById, headId);
  const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.entityId, automaticStudent.id));
  assert.equal(audit.actorId, secretary.id);
  assert.equal(audit.action, 'ADMISSION_AUTOMATICALLY_APPROVED');
  assert.equal((audit.newValues as { approvedById: string }).approvedById, headId);
  const [stillPending] = await db.select().from(students).where(eq(students.id, pendingStudent.id));
  assert.equal(stillPending.status, 'PENDING');
  assert.equal((await request(head, approvePath, 'PUT')).status, 200);
  assert.equal((await request(head, approvePath, 'PUT')).status, 400);

  const [finalized, draft] = await db.insert(officialLetters).values([
    { title: 'Finalized test letter', body: 'Approved letter', status: 'FINALIZED', createdById: headId },
    { title: 'Unapproved test letter', body: 'Draft only', status: 'DRAFT', createdById: headId },
  ]).returning();
  assert.equal((await request(staff, `/official-letters/${finalized.id}/print`)).status, 200);
  assert.equal((await request(staff, `/official-letters/${draft.id}/print`)).status, 404);
  assert.equal((await request(staff, '/official-letters', 'POST', { title: 'Not delegated' })).status, 403);
  assert.equal((await request(head, policyPath, 'PUT', { version: 3, selections: { 'admissions.view': 'direct' } })).status, 200);
  assert.equal((await request(staff, `/official-letters/${finalized.id}/print`)).status, 403);
  assert.equal((await request(staff, '/admissions/students', 'POST', admission('REVOKED'))).status, 403);
  assert.equal((await request(staff, '/admissions/students')).status, 200);
  const history = (await (await request(staff, '/admissions/my-submissions')).json()).data;
  const entryFor = (id: string) => history.find((row: { id: string }) => row.id === id);
  assert.equal(history.length, 4);
  assert.equal(entryFor(pendingStudent.id).status, 'APPROVED');
  assert.equal(entryFor(importedStudent.id).status, 'APPROVED');
  assert.equal(entryFor(rejectedStudent.id).status, 'REJECTED');
  assert.equal(entryFor(rejectedStudent.id).rejectionReason, 'Guardian document incomplete');

  const [teacherRole] = await db.insert(roles).values({ name: 'TEACHER' }).onConflictDoNothing().returning();
  const teacherRoleId = teacherRole?.id ?? (await db.select().from(roles).where(eq(roles.name, 'TEACHER')))[0].id;
  const [subject] = await db.select().from(subjects).where(eq(subjects.code, suffix));
  const [teachingClass] = await db.insert(classes).values({
    name: `Secretary class ${suffix}`, levelCategory: 'JUNIOR', numericOrder: 12,
  }).returning();
  await StaffService.updateStaff(secretary.id, { tscNumber: ` TSC-${suffix} `, subjectIds: [subject.id] });
  const originalAllocation = await AllocationsService.assignSubjectTeacher(teachingClass.id, subject.id, secretary.id);
  assert.ok(originalAllocation);
  const secretaryActor = { id: secretary.id, roleName: 'SECRETARY' } as Parameters<typeof TeacherService.assertClassAccess>[0];
  await assert.rejects(() => TeacherService.assertClassAccess(secretaryActor, teachingClass.id), /access denied/);
  await AllocationsService.assignClassTeacher(teachingClass.id, secretary.id);
  await TeacherService.assertClassAccess(secretaryActor, teachingClass.id);
  assert.equal((await request(head, `/staff/${secretary.id}`, 'PUT', { roleId: teacherRoleId })).status, 200);
  const [formerSecretary] = await db.select().from(users).where(eq(users.id, secretary.id));
  assert.equal(formerSecretary.roleId, teacherRoleId);
  assert.equal(formerSecretary.tscNumber, `TSC-${suffix}`);
  assert.equal((await db.select().from(userSubjects).where(eq(userSubjects.userId, secretary.id))).length, 1);
  assert.equal((await request(staff, '/secretary-access/mine')).status, 401);
  await TeacherService.assertClassAccess({ ...secretaryActor, roleName: 'TEACHER' }, teachingClass.id);

  const send = EmailService.sendInvitationEmail;
  let link = '';
  EmailService.sendInvitationEmail = async () => false;
  try {
    const invitationData = (prefix: string) => ({
      firstName: prefix, lastName: 'Office', email: `${prefix}-${suffix}@example.test`,
      phoneNumber: prefix + suffix, nationalId: prefix + suffix, roleId: role.id,
      subjectIds: [subject.id], tscNumber: ' ', salaryPaymentDay: 31,
    });
    const invalidInvitation = await request(head, '/staff/invitations', 'POST', {
      ...invitationData('invalid'), salaryPaymentDay: 32,
    });
    assert.equal(invalidInvitation.status, 400);
    assert.match((await invalidInvitation.json()).message, /whole number from 1 to 31/);

    const outcomes = await Promise.allSettled(['first', 'second'].map((prefix) =>
      InvitationsService.createInvitation(invitationData(prefix), headId, 'http://127.0.0.1:5173')));
    assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1);
    const success = outcomes.find((outcome) => outcome.status === 'fulfilled')!;
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected')!;
    assert.match(rejected.reason.message, /Cancel that invitation/);
    const invite = success.value.invitation;
    assert.equal(invite.tscNumber, null);
    assert.equal(success.value.emailSent, false);
    const pendingInvitations = (await (await request(head, '/staff')).json()).data;
    assert.equal(pendingInvitations.find((row: { id: string }) => row.id === invite.id)?.emailDeliveryStatus, 'UNCONFIRMED');

    EmailService.sendInvitationEmail = async (_email, _name, _role, url) => { link = url; return true; };
    const resent = await InvitationsService.resendInvitation(invite.id, 'http://127.0.0.1:5173');
    assert.equal(resent.emailSent, true);
    const savedInvitations = await db.select().from(invitations).where(eq(invitations.email, invite.email));
    assert.deepEqual(savedInvitations.map(({ id, emailDeliveryStatus }) => ({ id, emailDeliveryStatus })), [
      { id: invite.id, emailDeliveryStatus: 'SENT' },
    ]);

    const accepted = await InvitationsService.acceptInvitation(invite.email, new URL(link).searchParams.get('token')!, 'local-test-password');
    assert.equal(accepted.roleId, role.id);
    assert.equal(accepted.tscNumber, null);
    assert.equal(accepted.salaryPaymentDay, 31);
    assert.equal((await db.select().from(userSubjects).where(eq(userSubjects.userId, accepted.id))).length, 1);
    const staffPath = `/staff/${accepted.id}`;
    const updated = await request(head, staffPath, 'PUT', { salaryPaymentDay: '1' });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).data.salaryPaymentDay, 1);
    for (const invalidDay of [0, 32, '1.5', '20abc']) {
      const response = await request(head, staffPath, 'PUT', { salaryPaymentDay: invalidDay });
      assert.equal(response.status, 400);
      assert.match((await response.json()).message, /whole number from 1 to 31/);
    }
    await assert.rejects(
      () => InvitationsService.createInvitation(invitationData('third'), headId, 'http://127.0.0.1:5173'),
      /Revoke their role/,
    );
  } finally {
    EmailService.sendInvitationEmail = send;
  }
}

import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { auditLogs, classes, eq, guardians, invitations, officialLetters, roles, secretaryActivitySettings, studentBills, students, users, userSubjects, subjects } from '@school/shared';
import { db } from '../../src/config/db.js';
import { env } from '../../src/config/env.js';
import { initializeSecretarySchema } from '../../src/config/secretaryMigration.js';
import { AdmissionsService } from '../../src/modules/admissions/admissions.service.js';
import { StaffService } from '../../src/modules/staff/staff.service.js';
import { InvitationsService } from '../../src/modules/staff/invitations.service.js';
import { EmailService } from '../../src/services/email.service.js';
import { AllocationsService } from '../../src/modules/allocations/allocations.service.js';
import { TeacherService } from '../../src/modules/teacher/teacher.service.js';

export async function secretaryAccessChecks({ port, suffix, headId, classId, guardianId, academicYear = 2080 }: {
  port: number; suffix: string; headId: string; classId: string; guardianId: string; academicYear?: number;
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
  const admission = (tag: string) => ({
    student: { assessmentNumber: `${tag}-${suffix}`, firstName: 'Secretary', lastName: 'Applicant',
      classId, gender: 'FEMALE' as const, admissionDate: '2080-01-01' },
    guardian: { existingGuardianId: guardianId },
  });

  const previous = admission('LEGACY');
  const pendingStudent = await AdmissionsService.admitStudent(
    previous.student,
    previous.guardian, secretary.id, false,
  );
  const [finalized, draft] = await db.insert(officialLetters).values([
    { title: 'Finalized test letter', body: 'Approved letter', status: 'FINALIZED', createdById: headId },
    { title: 'Unapproved test letter', body: 'Draft only', status: 'DRAFT', createdById: headId },
  ]).returning();

  assert.equal((await request(staff, '/admissions/classes')).status, 200);
  assert.equal((await request(staff, '/admissions/guardians/search?q=test')).status, 200);
  assert.equal((await request(staff, '/admissions/students')).status, 200);

  const completed = await request(staff, '/admissions/students', 'POST', admission('OFFICE'));
  assert.equal(completed.status, 201, await completed.clone().text());
  const admitted = (await completed.json()).data;
  assert.equal(admitted.status, 'PENDING');
  assert.equal(admitted.createdBy, secretary.id);
  assert.equal(admitted.approvedById, null);
  assert.equal((await db.select().from(studentBills).where(eq(studentBills.studentId, admitted.id))).length, 0);
  const statementPath = `/finance/students/${admitted.id}/statement?academicYear=${academicYear}&termNumber=1`;
  assert.equal((await request(head, statementPath)).status, 404);
  for (const account of [staff, head]) {
    const roster = (await (await request(account, '/admissions/students')).json()).data;
    assert.ok(!roster.some(({ student }: { student: { id: string } }) => student.id === admitted.id));
  }
  const submitted = (await (await request(staff, '/admissions/my-submissions')).json()).data;
  assert.equal(submitted.find(({ id }: { id: string }) => id === admitted.id).status, 'PENDING');
  const pending = (await (await request(head, '/admissions/pending')).json()).data;
  assert.ok(pending.some(({ student }: { student: { id: string } }) => student.id === admitted.id));
  assert.equal((await request(head, `/teacher/learners/${admitted.id}/performance`)).status, 404);
  const approvalPath = `/admissions/students/${admitted.id}/approve`;
  assert.equal((await request(staff, approvalPath, 'PUT')).status, 403);
  const approval = await request(head, approvalPath, 'PUT');
  assert.equal(approval.status, 200, await approval.clone().text());
  const { data: approved } = await approval.json();
  assert.equal(approved.status, 'ACTIVE');
  assert.equal(approved.approvedById, headId);
  assert.equal((await request(head, approvalPath, 'PUT')).status, 400);
  const bills = await db.select().from(studentBills).where(eq(studentBills.studentId, admitted.id));
  assert.equal(bills.length, 1);
  assert.equal((await request(head, statementPath)).status, 200);
  const audit = await db.select().from(auditLogs).where(eq(auditLogs.entityId, admitted.id));
  assert.equal(audit.find(({ action }) => action === 'ADMISSION_SUBMITTED')?.actorId, secretary.id);
  assert.equal(audit.find(({ action }) => action === 'ADMISSION_APPROVED')?.actorId, headId);

  const detailsPath = `/admissions/students/${admitted.id}/details`;
  const currentDetails = (await (await request(staff, detailsPath)).json()).data;
  assert.equal('idNumber' in currentDetails.guardian, false);
  assert.equal(currentDetails.canManageGuardianIdentity, false);
  const edits = {
    studentUpdatedAt: currentDetails.student.updatedAt,
    guardianUpdatedAt: currentDetails.guardian.updatedAt,
    student: { firstName: 'Corrected', middleName: '', lastName: admitted.lastName },
    guardian: {
      fullName: 'Corrected Guardian', phoneNumber: '0712345678',
      relationship: 'Parent', address: 'Office test address', emergencyContact: '',
    },
  };
  const outsider = token(headId, 'TEACHER');
  assert.equal((await request(outsider, detailsPath)).status, 403);
  assert.equal((await request(outsider, detailsPath, 'PATCH', edits)).status, 403);
  assert.equal((await request(staff, `/admissions/students/${pendingStudent.id}/details`)).status, 404);
  assert.equal((await request(staff, detailsPath, 'PATCH', { ...edits, student: { ...edits.student, status: 'PENDING' } })).status, 400);
  // Secretary cannot update guardian ID numbers or re-link learners
  assert.equal((await request(staff, detailsPath, 'PATCH', { ...edits, guardian: { ...edits.guardian, idNumber: `SEC-${suffix}` } })).status, 403);
  assert.equal((await request(staff, detailsPath, 'PATCH', { ...edits, relinkGuardianId: guardianId })).status, 403);
  const saved = await request(staff, detailsPath, 'PATCH', edits);
  assert.equal(saved.status, 200, await saved.text());
  assert.equal((await request(head, detailsPath, 'PATCH', edits)).status, 409);
  const editedDetails = (await (await request(head, detailsPath)).json()).data;
  assert.equal(editedDetails.student.firstName, 'Corrected');
  assert.equal(editedDetails.canManageGuardianIdentity, true);
  assert.ok(editedDetails.guardian.idNumber);
  const sibling = (await (await request(head, `/admissions/students/${pendingStudent.id}/details`)).json()).data;
  assert.equal(sibling.guardian.phoneNumber, edits.guardian.phoneNumber);
  assert.equal(sibling.guardian.fullName, edits.guardian.fullName);
  const headUpdatedRes = await request(head, detailsPath, 'PATCH', {
    ...edits, studentUpdatedAt: editedDetails.student.updatedAt, guardianUpdatedAt: editedDetails.guardian.updatedAt,
    student: { ...edits.student, middleName: 'Updated by Head Teacher' },
  });
  assert.equal(headUpdatedRes.status, 200);

  // Head Teacher can correct guardian ID number, gets 409 on collision, and can re-link a learner
  const [otherGuardian] = await db.insert(guardians).values({
    fullName: 'Existing Sibling Guardian',
    phoneNumber: '0799888777',
    idNumber: `ALT-${suffix}`,
  }).returning();
  const afterMiddle = (await (await request(head, detailsPath)).json()).data;
  // Colliding ID must return 409
  assert.equal((await request(head, detailsPath, 'PATCH', {
    studentUpdatedAt: afterMiddle.student.updatedAt,
    guardianUpdatedAt: afterMiddle.guardian.updatedAt,
    student: { firstName: afterMiddle.student.firstName, middleName: afterMiddle.student.middleName ?? '', lastName: afterMiddle.student.lastName },
    guardian: { ...edits.guardian, idNumber: `ALT-${suffix}` },
  })).status, 409);
  // Updating to a unique ID succeeds
  const fixedId = `FIX-${suffix}`;
  assert.equal((await request(head, detailsPath, 'PATCH', {
    studentUpdatedAt: afterMiddle.student.updatedAt,
    guardianUpdatedAt: afterMiddle.guardian.updatedAt,
    student: { firstName: afterMiddle.student.firstName, middleName: afterMiddle.student.middleName ?? '', lastName: afterMiddle.student.lastName },
    guardian: { ...edits.guardian, idNumber: fixedId },
  })).status, 200);
  const afterIdFix = (await (await request(head, detailsPath)).json()).data;
  assert.equal(afterIdFix.guardian.idNumber, fixedId);
  // Re-linking learner to another existing guardian updates primaryGuardianId & logs audit
  assert.equal((await request(head, detailsPath, 'PATCH', {
    studentUpdatedAt: afterIdFix.student.updatedAt,
    guardianUpdatedAt: afterIdFix.guardian.updatedAt,
    student: { firstName: afterIdFix.student.firstName, middleName: afterIdFix.student.middleName ?? '', lastName: afterIdFix.student.lastName },
    guardian: { ...edits.guardian },
    relinkGuardianId: otherGuardian.id,
  })).status, 200);
  const [relinkedStudent] = await db.select().from(students).where(eq(students.id, admitted.id));
  assert.equal(relinkedStudent.primaryGuardianId, otherGuardian.id);
  const relinkAudits = await db.select().from(auditLogs).where(eq(auditLogs.entityId, admitted.id));
  assert.ok(relinkAudits.some(({ action }) => action === 'LEARNER_GUARDIAN_RELINKED'));

  // A saved legacy policy cannot alter the new role's access.
  await db.insert(secretaryActivitySettings).values({
    userId: secretary.id, version: 1,
    grants: { admissionsRosterRevoked: true, 'admissions.import': { mode: 'automatic', grantedById: headId } },
  });
  const roster = await (await request(staff, '/admissions/students')).json();
  assert.ok(roster.data.some(({ student }: { student: { id: string } }) => student.id === admitted.id));
  assert.ok(roster.data.every(({ student, guardian }: { student: { status: string }; guardian: object }) =>
    student.status === 'ACTIVE' && !('idNumber' in guardian)));
  assert.equal((await request(staff, '/admissions/template.xlsx')).status, 200);
  assert.equal((await request(staff, '/admissions/bulk-import', 'POST', [])).status, 400);
  const singleBulk = await request(staff, '/admissions/bulk-import', 'POST', [{
    assessmentNumber: `ONE-${suffix}`,
    firstName: 'Single',
    lastName: 'Attempt',
    gender: 'FEMALE',
    classId,
    guardianFullName: 'Test Guardian',
    guardianPhoneNumber: '0700000000',
    guardianIdNumber: `ID-${suffix}`,
  }]);
  assert.equal(singleBulk.status, 400);
  assert.match((await singleBulk.json()).message, /at least 20/i);
  assert.equal((await request(staff, '/admissions/pending')).status, 403);
  assert.equal((await request(staff, '/dashboard/head-teacher')).status, 403);
  assert.equal((await request(staff, '/finance/parents?search=test')).status, 403);
  for (const action of ['approve', 'reject', 'expel', 'transfer']) {
    assert.equal((await request(staff, `/admissions/students/${pendingStudent.id}/${action}`, 'PUT')).status, 403);
  }
  assert.equal((await request(head, '/secretary-access')).status, 404);

  const headLetters = await request(head, '/official-letters');
  assert.equal(headLetters.status, 200);
  const listedLetters = (await headLetters.json()).data;
  assert.equal((await request(staff, '/official-letters')).status, 403);
  for (const letter of [finalized, draft]) {
    assert.ok(listedLetters.some(({ id }: { id: string }) => id === letter.id));
    const path = `/official-letters/${letter.id}/print`;
    assert.equal((await request(head, path)).status, 200);
    assert.equal((await request(staff, path)).status, 403);
  }
  assert.equal((await request(staff, '/official-letters', 'POST', { title: 'Restricted' })).status, 403);
  assert.equal((await request(staff, `/official-letters/${finalized.id}`, 'DELETE')).status, 403);

  const history = (await (await request(staff, '/admissions/my-submissions')).json()).data;
  const entryFor = (id: string) => history.find((row: { id: string }) => row.id === id);
  assert.equal(entryFor(admitted.id).status, 'APPROVED');
  assert.equal(entryFor(pendingStudent.id).status, 'PENDING');
  const [stillPending] = await db.select().from(students).where(eq(students.id, pendingStudent.id));
  assert.equal(stillPending.status, 'PENDING');
  assert.equal(stillPending.approvedById, null);
  const approvePath = `/admissions/students/${pendingStudent.id}/approve`;
  assert.equal((await request(head, approvePath, 'PUT')).status, 200);
  assert.equal((await request(head, approvePath, 'PUT')).status, 400);

  const [teacherRole] = await db.insert(roles).values({ name: 'TEACHER' }).onConflictDoNothing().returning();
  const teacherRoleId = teacherRole?.id ?? (await db.select().from(roles).where(eq(roles.name, 'TEACHER')))[0].id;
  const [subject] = await db.select().from(subjects).where(eq(subjects.code, suffix));

  // Secretary can manage subjects and invite teaching staff directly without Head Teacher approval,
  // while privileged roles, existing staff mutations, and salary fields remain protected.
  const createdSubjectRes = await request(staff, '/subjects', 'POST', {
    name: `Secretary Subject ${suffix}`, code: `SS-${suffix.slice(0, 6)}`, levelCategory: 'UPPER_PRIMARY',
  });
  assert.equal(createdSubjectRes.status, 201, await createdSubjectRes.clone().text());
  const createdSubject = (await createdSubjectRes.json()).data;
  assert.equal((await request(staff, `/subjects/${createdSubject.id}`, 'PUT', {
    name: `Updated Subject ${suffix}`, code: `SS-${suffix.slice(0, 6)}`, levelCategory: 'JUNIOR',
  })).status, 200);
  assert.equal((await request(staff, `/subjects/${createdSubject.id}`, 'DELETE')).status, 200);

  const secRolesRes = await request(staff, '/staff/roles');
  assert.equal(secRolesRes.status, 200);
  const secRoles = (await secRolesRes.json()).data as Array<{ id: string; name: string }>;
  assert.ok(secRoles.some((r) => r.name === 'TEACHER'));
  assert.ok(!secRoles.some((r) => ['HEAD_TEACHER', 'SECRETARY', 'DEPUTY_HEAD', 'BURSAR'].includes(r.name)));

  const secDirectoryRes = await request(staff, '/staff');
  assert.equal(secDirectoryRes.status, 200);
  const secDirectory = (await secDirectoryRes.json()).data as Array<Record<string, unknown>>;
  assert.ok(secDirectory.every((row) => !('salaryAmount' in row) && !('nationalId' in row)));

  const sendBeforeSecretaryInvite = EmailService.sendInvitationEmail;
  EmailService.sendInvitationEmail = async () => true;
  try {
    const secInviteRes = await request(staff, '/staff/invitations', 'POST', {
      firstName: 'Direct',
      lastName: 'Teacher',
      email: `direct-teacher-${suffix}@example.test`,
      phoneNumber: `0711${suffix.slice(0, 6)}`,
      nationalId: `DT-${suffix}`,
      roleId: teacherRoleId,
      subjectIds: [subject.id],
      salaryAmount: 99999,
      salaryPaymentDay: 15,
    });
    assert.equal(secInviteRes.status, 201, await secInviteRes.clone().text());
    const secInvite = (await secInviteRes.json()).data;
    assert.equal(secInvite.salaryAmount, null);
    assert.equal(secInvite.salaryPaymentDay, null);
    assert.equal(secInvite.status, 'PENDING');
    const refreshedDir = (await (await request(staff, '/staff')).json()).data as Array<{ id: string; isInvitation?: boolean }>;
    assert.ok(refreshedDir.some((row) => row.id === secInvite.id && row.isInvitation));
    assert.equal((await request(staff, `/staff/invitations/${secInvite.id}/cancel`, 'POST')).status, 200);
    assert.equal((await request(staff, `/staff/invitations/${secInvite.id}`, 'DELETE')).status, 200);
  } finally {
    EmailService.sendInvitationEmail = sendBeforeSecretaryInvite;
  }

  assert.equal((await request(staff, `/staff/${secretary.id}`, 'PUT', { firstName: 'Blocked' })).status, 403);
  assert.equal((await request(staff, `/staff/${secretary.id}/status`, 'PATCH', { isActive: false })).status, 403);
  assert.equal((await request(staff, '/staff/invitations', 'POST', {
    firstName: 'Nope', lastName: 'Role', email: `nope-${suffix}@example.test`,
    phoneNumber: `0799${suffix.slice(0, 6)}`, nationalId: `NR-${suffix}`, roleId: role.id,
  })).status, 403);
  assert.equal((await request(staff, '/staff/invitations', 'POST', {
    firstName: 'No', lastName: 'Role', email: `norole-${suffix}@example.test`,
    phoneNumber: `0788${suffix.slice(0, 6)}`, nationalId: `NX-${suffix}`,
  })).status, 403);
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
  assert.equal((await request(staff, '/admissions/students')).status, 401);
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

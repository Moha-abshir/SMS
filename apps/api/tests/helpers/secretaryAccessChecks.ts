import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { auditLogs, eq, officialLetters, roles, students, users } from '@school/shared';
import { db } from '../../src/config/db.js';
import { env } from '../../src/config/env.js';
import { initializeSecretarySchema } from '../../src/config/secretaryMigration.js';

export async function secretaryAccessChecks({ port, suffix, headId, classId, className, guardianId, guardianIdentity }: {
  port: number; suffix: string; headId: string; classId: string; className: string; guardianId: string; guardianIdentity: string;
}) {
  await initializeSecretarySchema();
  await initializeSecretarySchema();
  const [role] = await db.select().from(roles).where(eq(roles.name, 'SECRETARY'));
  const [secretary, second] = await db.insert(users).values(['office', 'other-office'].map((prefix) => ({
    email: `${prefix}-${suffix}@example.test`, passwordHash: 'test-only',
    firstName: prefix, lastName: 'Test', nationalId: prefix + suffix, phoneNumber: prefix + suffix,
    roleId: role.id,
  }))).returning();
  const token = (id: string, roleName: string) =>
    jwt.sign({ id, roleName, tokenVersion: 1, permissions: ['*'] }, env.JWT_SECRET, { expiresIn: '5m' });
  const head = token(headId, 'HEAD_TEACHER');
  const staff = token(secretary.id, 'SECRETARY');
  const other = token(second.id, 'SECRETARY');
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

  assert.equal((await request(staff, '/admissions/students', 'POST', admission('OFF'))).status, 403);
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
  assert.deepEqual((await (await request(other, '/secretary-access/mine')).json()).data.selections, {});
  assert.equal((await request(other, '/admissions/students', 'POST', admission('OTHER'))).status, 403);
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
  assert.equal((await request(head, policyPath, 'PUT', { version: 3, selections: {} })).status, 200);
  assert.equal((await request(staff, `/official-letters/${finalized.id}/print`)).status, 403);
  assert.equal((await request(staff, '/admissions/students', 'POST', admission('REVOKED'))).status, 403);
}

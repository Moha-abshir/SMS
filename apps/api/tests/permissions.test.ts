import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hasDelegatedOrRoleAccess,
  normalizeDelegatedPermissions,
  roleHasDefaultDelegablePermission,
} from '@school/shared';

test('normalizeDelegatedPermissions deduplicates valid codes and rejects non-delegable or unknown codes', () => {
  assert.deepEqual(
    normalizeDelegatedPermissions(['visitors:read', ' inventory:manage ', 'visitors:read']),
    ['visitors:read', 'inventory:manage'],
  );

  assert.throws(() => normalizeDelegatedPermissions('visitors:read'), /must be provided as an array/);
  assert.throws(() => normalizeDelegatedPermissions(['staff:manage']), /cannot be delegated/);
  assert.throws(() => normalizeDelegatedPermissions(['settings:manage']), /cannot be delegated/);
  assert.throws(() => normalizeDelegatedPermissions(['letters:manage']), /cannot be delegated/);
  assert.throws(() => normalizeDelegatedPermissions(['*']), /cannot be delegated/);
});

test('roleHasDefaultDelegablePermission keeps Deputy modules off Head Teacher defaults', () => {
  assert.equal(roleHasDefaultDelegablePermission('HEAD_TEACHER', 'allocations:manage'), false);
  assert.equal(roleHasDefaultDelegablePermission('HEAD_TEACHER', 'timetable:manage'), false);
  assert.equal(roleHasDefaultDelegablePermission('HEAD_TEACHER', 'inventory:manage'), false);
  assert.equal(roleHasDefaultDelegablePermission('HEAD_TEACHER', 'leave:manage'), false);

  assert.equal(roleHasDefaultDelegablePermission('DEPUTY_HEAD', 'allocations:manage'), true);
  assert.equal(roleHasDefaultDelegablePermission('DEPUTY_HEAD', 'inventory:manage'), true);
  assert.equal(roleHasDefaultDelegablePermission('DEPUTY_HEAD', 'visitors:read'), false);

  assert.equal(roleHasDefaultDelegablePermission('HEAD_TEACHER', 'finance:reports_read'), true);
  assert.equal(roleHasDefaultDelegablePermission('HEAD_TEACHER', 'visitors:read'), true);
  assert.equal(roleHasDefaultDelegablePermission('SECRETARY', 'visitors:read'), true);
});

test('hasDelegatedOrRoleAccess grants access via role defaults or explicit delegated permissions', () => {
  const headTeacher = { roleName: 'HEAD_TEACHER', delegatedPermissions: [] };
  assert.equal(hasDelegatedOrRoleAccess(headTeacher, ['DEPUTY_HEAD'], 'inventory:manage'), false);

  const headWithInventory = { roleName: 'HEAD_TEACHER', delegatedPermissions: ['inventory:manage'] };
  assert.equal(hasDelegatedOrRoleAccess(headWithInventory, ['DEPUTY_HEAD'], 'inventory:manage'), true);

  const deputy = { roleName: 'DEPUTY_HEAD', delegatedPermissions: [] };
  assert.equal(hasDelegatedOrRoleAccess(deputy, ['SECRETARY', 'HEAD_TEACHER'], 'visitors:read'), false);

  const secretaryWithReview = { roleName: 'SECRETARY', delegatedPermissions: ['admissions:review'] };
  assert.equal(hasDelegatedOrRoleAccess(secretaryWithReview, ['HEAD_TEACHER'], 'admissions:review'), true);
  assert.equal(hasDelegatedOrRoleAccess(secretaryWithReview, ['HEAD_TEACHER']), false);

  const teacherWithCreate = { roleName: 'TEACHER', delegatedPermissions: ['students:create'] };
  assert.equal(
    hasDelegatedOrRoleAccess(teacherWithCreate, ['HEAD_TEACHER', 'SECRETARY'], ['admissions:review', 'students:create']),
    true,
  );
  assert.equal(
    hasDelegatedOrRoleAccess({ roleName: 'TEACHER', delegatedPermissions: [] }, ['HEAD_TEACHER', 'SECRETARY'], ['admissions:review', 'students:create']),
    false,
  );
});

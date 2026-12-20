import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  validateChangePasswordInput,
  validateSelf2FaResetInput,
  validateSelfEmailChangeInput,
} from '../src/modules/auth/accountValidation.js';

test('validateChangePasswordInput accepts valid passwords and rejects weak or mismatched inputs', () => {
  assert.deepEqual(
    validateChangePasswordInput({
      currentPassword: 'OldPassword123!',
      newPassword: 'NewPassword456!',
      confirmPassword: 'NewPassword456!',
    }),
    { currentPassword: 'OldPassword123!', newPassword: 'NewPassword456!' }
  );

  assert.throws(() => validateChangePasswordInput({ newPassword: 'NewPassword456!' }), /Current password is required/);
  assert.throws(() => validateChangePasswordInput({ currentPassword: 'OldPassword123!', newPassword: 'short' }), /at least 8 characters/);
  assert.throws(
    () => validateChangePasswordInput({ currentPassword: 'OldPassword123!', newPassword: 'a'.repeat(129) }),
    /must not exceed 128/
  );
  assert.throws(
    () => validateChangePasswordInput({ currentPassword: 'OldPassword123!', newPassword: 'NewPassword456!', confirmPassword: 'DifferentPassword!' }),
    /do not match/
  );
  assert.throws(
    () => validateChangePasswordInput({ currentPassword: 'SamePassword123!', newPassword: 'SamePassword123!' }),
    /must be different/
  );
});

test('validateSelfEmailChangeInput normalizes email and requires current password', () => {
  assert.deepEqual(
    validateSelfEmailChangeInput({
      newEmail: '  Staff.Member@School.Org ',
      currentPassword: 'Password123!',
    }),
    { newEmail: 'staff.member@school.org', currentPassword: 'Password123!' }
  );

  assert.throws(() => validateSelfEmailChangeInput({ newEmail: 'not-an-email', currentPassword: 'Password123!' }), /valid email/);
  assert.throws(() => validateSelfEmailChangeInput({ newEmail: 'user@school.org', currentPassword: '' }), /current password is required/);
});

test('validateSelf2FaResetInput requires current password', () => {
  assert.deepEqual(validateSelf2FaResetInput({ currentPassword: 'Password123!' }), { currentPassword: 'Password123!' });
  assert.throws(() => validateSelf2FaResetInput({}), /current password is required/);
  assert.throws(() => validateSelf2FaResetInput({ currentPassword: '' }), /current password is required/);
});

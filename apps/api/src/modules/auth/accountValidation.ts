const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateChangePasswordInput(body: unknown): {
  currentPassword: string;
  newPassword: string;
} {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : '';
  const newPassword = typeof input.newPassword === 'string' ? input.newPassword : '';
  const confirmPassword = input.confirmPassword;

  if (!currentPassword) {
    throw new Error('Current password is required.');
  }

  if (newPassword.length < 8) {
    throw new Error('New password must be at least 8 characters long.');
  }

  if (newPassword.length > 128) {
    throw new Error('New password must not exceed 128 characters.');
  }

  if (confirmPassword !== undefined && confirmPassword !== newPassword) {
    throw new Error('New password and confirmation do not match.');
  }

  if (newPassword === currentPassword) {
    throw new Error('New password must be different from your current password.');
  }

  return { currentPassword, newPassword };
}

export function validateSelfEmailChangeInput(body: unknown): {
  newEmail: string;
  currentPassword: string;
} {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const rawEmail = typeof input.newEmail === 'string' ? input.newEmail.trim().toLowerCase() : '';
  const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : '';

  if (!rawEmail || !EMAIL_REGEX.test(rawEmail)) {
    throw new Error('Please enter a valid email address.');
  }

  if (!currentPassword) {
    throw new Error('Your current password is required to authorize an email change.');
  }

  return { newEmail: rawEmail, currentPassword };
}

export function validateSelf2FaResetInput(body: unknown): {
  currentPassword: string;
} {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : '';

  if (!currentPassword) {
    throw new Error('Your current password is required to reset 2FA.');
  }

  return { currentPassword };
}

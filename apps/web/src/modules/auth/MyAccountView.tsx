import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
  UserCog,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';

interface AccountProfile {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phoneNumber: string | null;
  isActive: boolean;
  twoFactorResetRequired: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  roleName: string | null;
}

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  minLength?: number;
  maxLength?: number;
  placeholder?: string;
  required?: boolean;
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  minLength,
  maxLength,
  placeholder,
  required = true,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          minLength={minLength}
          maxLength={maxLength}
          placeholder={placeholder}
          required={required}
          className="workspace-input w-full pr-10"
        />
        <button
          type="button"
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          onClick={() => setVisible((prev) => !prev)}
          className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:text-slate-400 dark:hover:text-slate-200"
        >
          {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

function formatRoleLabel(roleName: string | null) {
  if (!roleName) return 'Staff Member';
  return roleName
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function formatDateTime(value: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function MyAccountView({ onLogout }: { onLogout: () => void }) {
  const profile = useApiResource<AccountProfile>(
    '/api/auth/me',
    (data): data is AccountProfile => Boolean(data && typeof data === 'object' && 'email' in data),
    true
  );

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwSuccess, setPwSuccess] = useState('');

  // Change email (2FA verification link) state
  const [newEmail, setNewEmail] = useState('');
  const [emailConfirmPassword, setEmailConfirmPassword] = useState('');
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [emailSuccess, setEmailSuccess] = useState('');

  // Reset 2FA / Sign out all devices state
  const [show2FaResetForm, setShow2FaResetForm] = useState(false);
  const [reset2FaPassword, setReset2FaPassword] = useState('');
  const [reset2FaSaving, setReset2FaSaving] = useState(false);
  const [reset2FaError, setReset2FaError] = useState('');

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pwSaving) return;
    setPwError('');
    setPwSuccess('');

    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setPwError('New password must be different from your current password.');
      return;
    }

    setPwSaving(true);
    try {
      const res = await apiClient.post('/api/auth/change-password', {
        currentPassword,
        newPassword,
        confirmPassword,
      });
      if (res.data?.token) {
        localStorage.setItem('auth_token', res.data.token);
      }
      const message =
        res.data?.message || 'Password changed successfully. All other active sessions have been signed out.';
      setPwSuccess(message);
      toast.success(message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      const message = err.response?.data?.message || 'Failed to change password.';
      setPwError(message);
    } finally {
      setPwSaving(false);
    }
  }

  async function handleEmailChangeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (emailSaving) return;
    setEmailError('');
    setEmailSuccess('');

    const trimmedEmail = newEmail.trim().toLowerCase();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEmailError('Please enter a valid email address.');
      return;
    }
    if (!emailConfirmPassword) {
      setEmailError('Your current password is required to authorize an email change.');
      return;
    }

    setEmailSaving(true);
    try {
      const res = await apiClient.post('/api/auth/email-change/request', {
        newEmail: trimmedEmail,
        currentPassword: emailConfirmPassword,
      });
      const message =
        res.data?.message ||
        `Verification link sent to '${trimmedEmail}'. Open your new inbox and click the link within 60 minutes to complete the update.`;
      setEmailSuccess(message);
      toast.success(`Verification link sent to ${trimmedEmail}.`);
      setNewEmail('');
      setEmailConfirmPassword('');
    } catch (err: any) {
      const message = err.response?.data?.message || 'Failed to initiate email change.';
      setEmailError(message);
    } finally {
      setEmailSaving(false);
    }
  }

  async function handleSelf2FaReset(e: React.FormEvent) {
    e.preventDefault();
    if (reset2FaSaving) return;
    setReset2FaError('');

    if (!reset2FaPassword) {
      setReset2FaError('Your current password is required to reset 2FA.');
      return;
    }

    setReset2FaSaving(true);
    try {
      const res = await apiClient.post('/api/auth/2fa-reset/self', {
        currentPassword: reset2FaPassword,
      });
      toast.success(
        res.data?.message ||
          'Two-factor authentication has been reset. Please sign in again to verify your account.'
      );
      onLogout();
    } catch (err: any) {
      const message = err.response?.data?.message || 'Failed to reset two-factor authentication.';
      setReset2FaError(message);
    } finally {
      setReset2FaSaving(false);
    }
  }

  const user = profile.data;

  return (
    <div className="workspace-page">
      <WorkspaceHeader
        icon={UserCog}
        title="My Account"
        description="Manage your sign-in password, verified email address, and two-factor authentication security."
      />

      {profile.loading && <ContentSkeleton layout="cards" rows={2} />}
      {profile.error && <RequestError message={profile.error} onRetry={profile.refresh} />}

      {user && (
        <div className="space-y-4">
          {/* Account Profile Overview */}
          <section className="workspace-panel space-y-4" aria-labelledby="account-profile-heading">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="min-w-0">
                <h2 id="account-profile-heading" className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {user.firstName} {user.lastName}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Your current sign-in profile and contact details.
                </p>
              </div>
              <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                {formatRoleLabel(user.roleName)}
              </span>
            </div>

            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="min-w-0 space-y-1">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Verified Email
                </dt>
                <dd className="break-all text-sm font-medium text-slate-900 dark:text-slate-100">{user.email}</dd>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Used for sign-in and receiving 2FA OTP verification codes.
                </p>
              </div>
              <div className="min-w-0 space-y-1">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Phone Number
                </dt>
                <dd className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {user.phoneNumber || 'Not provided'}
                </dd>
              </div>
              <div className="min-w-0 space-y-1">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Last Sign-In
                </dt>
                <dd className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {formatDateTime(user.lastLoginAt)}
                </dd>
              </div>
            </dl>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Change Password */}
            <section className="workspace-panel space-y-4" aria-labelledby="change-password-heading">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300">
                  <KeyRound size={18} aria-hidden="true" />
                </span>
                <div>
                  <h2 id="change-password-heading" className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Change Password
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Use at least 8 characters. Changing your password signs out all other active devices while keeping this session signed in.
                  </p>
                </div>
              </div>

              <form onSubmit={handlePasswordSubmit} className="space-y-3">
                <PasswordField
                  id="account-current-password"
                  label="Current password"
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  autoComplete="current-password"
                  placeholder="Enter your current password"
                />
                <PasswordField
                  id="account-new-password"
                  label="New password"
                  value={newPassword}
                  onChange={setNewPassword}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  placeholder="Minimum 8 characters"
                />
                <PasswordField
                  id="account-confirm-password"
                  label="Confirm new password"
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  placeholder="Re-enter your new password"
                />

                {pwError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    {pwError}
                  </p>
                )}
                {pwSuccess && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                  >
                    <CheckCircle2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{pwSuccess}</span>
                  </p>
                )}

                <div className="pt-1">
                  <button type="submit" disabled={pwSaving} className="workspace-button-primary">
                    {pwSaving ? (
                      <>
                        <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                        Updating password…
                      </>
                    ) : (
                      'Update password'
                    )}
                  </button>
                </div>
              </form>
            </section>

            {/* Change Email Address (2FA Verification Link) */}
            <section className="workspace-panel space-y-4" aria-labelledby="change-email-heading">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300">
                  <Mail size={18} aria-hidden="true" />
                </span>
                <div>
                  <h2 id="change-email-heading" className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Change Email Address
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Protected by 2-step email verification.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-lg border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                <p className="leading-relaxed">
                  Changing your email updates both your sign-in address and where your 2FA OTP codes are sent.
                  We will send a verification link to your new inbox (valid for 60 minutes). Your email only changes
                  after you click that link, which will then sign out all active sessions for security.
                </p>
              </div>

              <form onSubmit={handleEmailChangeSubmit} className="space-y-3">
                <div className="space-y-1.5">
                  <label htmlFor="account-new-email" className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                    New email address
                  </label>
                  <input
                    id="account-new-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="workspace-input w-full"
                  />
                </div>

                <PasswordField
                  id="account-email-confirm-password"
                  label="Current password confirmation"
                  value={emailConfirmPassword}
                  onChange={setEmailConfirmPassword}
                  autoComplete="current-password"
                  placeholder="Confirm with your current password"
                />

                {emailError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    {emailError}
                  </p>
                )}
                {emailSuccess && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                  >
                    <CheckCircle2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{emailSuccess}</span>
                  </p>
                )}

                <div className="pt-1">
                  <button type="submit" disabled={emailSaving} className="workspace-button-primary">
                    {emailSaving ? (
                      <>
                        <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                        Sending verification link…
                      </>
                    ) : (
                      'Send verification link'
                    )}
                  </button>
                </div>
              </form>
            </section>
          </div>

          {/* Reset 2FA & Sign Out All Devices */}
          <section
            className="workspace-panel space-y-3 border-amber-200/80 dark:border-amber-900/50"
            aria-labelledby="reset-2fa-heading"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300">
                  <ShieldAlert size={18} aria-hidden="true" />
                </span>
                <div className="max-w-2xl">
                  <h2 id="reset-2fa-heading" className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Reset Two-Factor Authentication (2FA) &amp; Sign Out All Devices
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    Immediately revokes all active sessions across every browser and device and requires fresh email
                    2FA verification the next time you sign in.
                  </p>
                </div>
              </div>
              {!show2FaResetForm && (
                <button
                  type="button"
                  onClick={() => {
                    setReset2FaError('');
                    setReset2FaPassword('');
                    setShow2FaResetForm(true);
                  }}
                  className="workspace-button-secondary text-amber-800 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40"
                >
                  <LogOut size={15} aria-hidden="true" />
                  Reset 2FA &amp; sign out everywhere
                </button>
              )}
            </div>

            {show2FaResetForm && (
              <form
                onSubmit={handleSelf2FaReset}
                className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900/60 dark:bg-amber-950/20"
              >
                <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
                  Enter your current password to confirm. You will be signed out right away and redirected to the login page.
                </p>
                <div className="max-w-md">
                  <PasswordField
                    id="account-2fa-reset-password"
                    label="Current password"
                    value={reset2FaPassword}
                    onChange={setReset2FaPassword}
                    autoComplete="current-password"
                    placeholder="Enter your current password"
                  />
                </div>
                {reset2FaError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    {reset2FaError}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={reset2FaSaving}
                    className="workspace-button-primary bg-amber-600 hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500"
                  >
                    {reset2FaSaving ? (
                      <>
                        <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                        Resetting 2FA…
                      </>
                    ) : (
                      'Confirm & reset 2FA'
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={reset2FaSaving}
                    onClick={() => {
                      setShow2FaResetForm(false);
                      setReset2FaError('');
                      setReset2FaPassword('');
                    }}
                    className="workspace-button-secondary"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

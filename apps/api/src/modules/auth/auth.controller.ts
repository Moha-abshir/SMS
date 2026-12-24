import { publicErrorMessage, logServerError } from '../../utils/publicError.js';
import { randomInt } from 'node:crypto';
import { Request, Response } from 'express';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { users, roles, userDelegatedPermissions, loginSchema, verifyOtpSchema, eq, and, sql } from '@school/shared';
import { EmailService } from '../../services/email.service.js';
import { AuditService } from '../../services/audit.service.js';
import { ROLE_DEFAULT_PERMISSIONS, invalidateUserSessionCache, setUserSessionCache } from '../../middleware/auth.js';
import { LeaveRequestsService } from '../leave-requests/leaveRequests.service.js';
import { validateChangePasswordInput } from './accountValidation.js';

export class AuthController {
  static async login(req: Request, res: Response) {
    try {
      const parsed = loginSchema.parse(req.body);

      // Find user
      const userList = await db.select().from(users).where(eq(users.email, parsed.email.toLowerCase()));
      if (userList.length === 0) {
        return res.status(401).json({ success: false, message: 'Invalid email address or password' });
      }

      const user = userList[0];
      if (!user.isActive) {
        return res.status(403).json({ success: false, message: 'Account is deactivated. Contact Head Teacher.' });
      }

      // Verify argon2 password hash
      const isValidPassword = await argon2.verify(user.passwordHash, parsed.password);
      if (!isValidPassword) {
        return res.status(401).json({ success: false, message: 'Invalid email address or password' });
      }

      // Generate 6-digit 2FA OTP code
      const otp = randomInt(100000, 1000000).toString();
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 mins

      await db.update(users)
        .set({ twoFactorOtp: otp, twoFactorExpiresAt: expiresAt })
        .where(eq(users.id, user.id));

      // Send Brevo OTP Email
      const emailSent = await EmailService.sendOtpEmail(user.email, `${user.firstName} ${user.lastName}`, otp);
      if (!emailSent) return res.status(503).json({ success: false, message: 'Verification email could not be delivered. Please try again later.' });

      return res.status(200).json({
        success: true,
        message: 'Credentials verified. 2FA OTP code has been sent to your email.',
        requires2FA: true,
        email: user.email,
        emailSent,

      });
    } catch (error: any) {
      if (error.name === 'ZodError') {
        return res.status(400).json({ success: false, message: 'Validation failed', errors: error.issues });
      }
      logServerError('Login error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error' });
    }
  }

  static async verify2FA(req: Request, res: Response) {
    try {
      const parsed = verifyOtpSchema.parse(req.body);

      const userList = await db.select().from(users).where(eq(users.email, parsed.email.toLowerCase()));
      if (userList.length === 0) {
        return res.status(401).json({ success: false, message: 'User not found' });
      }

      const user = userList[0];
      if (!user.isActive) {
        return res.status(403).json({ success: false, message: 'Account is deactivated. Contact Head Teacher.' });
      }

      if (!user.twoFactorOtp || !user.twoFactorExpiresAt) {
        return res.status(400).json({ success: false, message: 'No pending 2FA session. Please log in again.' });
      }

      if (new Date() > new Date(user.twoFactorExpiresAt)) {
        await db.update(users)
          .set({ twoFactorOtp: null, twoFactorExpiresAt: null })
          .where(eq(users.id, user.id));
        return res.status(400).json({ success: false, message: '2FA verification code has expired (5-minute limit). Please request a new code.' });
      }

      if (user.twoFactorOtp !== parsed.otp) {
        return res.status(401).json({ success: false, message: 'Incorrect 2FA verification code' });
      }

      // Fetch user's role
      const roleList = await db.select().from(roles).where(eq(roles.id, user.roleId));
      const roleName = roleList[0]?.name || 'STAFF';

      // Clear OTP, reset twoFactorResetRequired flag & update lastLoginAt
      const [consumed] = await db.update(users)
        .set({ twoFactorOtp: null, twoFactorExpiresAt: null, twoFactorResetRequired: false, lastLoginAt: new Date() })
        .where(and(eq(users.id, user.id), eq(users.twoFactorOtp, parsed.otp),
          eq(users.tokenVersion, user.tokenVersion), eq(users.roleId, user.roleId), eq(users.isActive, true),
          sql`${users.twoFactorExpiresAt} > now()`)).returning({ id: users.id });
      if (!consumed) return res.status(401).json({ success: false, message: 'Verification code has expired or already been used. Please sign in again.' });

      const tokenVersion = user.tokenVersion ?? 1;
      const payload = {
        id: user.id,
        email: user.email,
        roleId: user.roleId,
        roleName: roleName,
        tokenVersion,
        permissions: ROLE_DEFAULT_PERMISSIONS[roleName] || [],
      };

      const token = jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as any });

      const [delegatedRows, activeLeaveId] = await Promise.all([
        db
          .select({ permissionCode: userDelegatedPermissions.permissionCode })
          .from(userDelegatedPermissions)
          .where(eq(userDelegatedPermissions.userId, user.id))
          .catch(() => []),
        LeaveRequestsService.getActiveLeaveIdForTeacher(user.id).catch(() => null),
      ]);
      const delegatedPermissions = delegatedRows.map((row) => row.permissionCode).sort();

      // Pre-seed session cache so initial requests immediately pass authentication without DB latency
      setUserSessionCache(user.id, {
        tokenVersion,
        isActive: true,
        delegatedPermissions,
        activeLeaveId,
      });

      return res.status(200).json({
        success: true,
        message: 'Login successful',
        token,
        tokens: { accessToken: token },
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: roleName,
          delegatedPermissions,
          isOnLeave: Boolean(activeLeaveId),
          activeLeaveId,
        },
      });
    } catch (error: any) {
      if (error.name === 'ZodError') {
        return res.status(400).json({ success: false, message: 'Validation failed', errors: error.issues });
      }
      logServerError('Verify 2FA error:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Internal server error') });
    }
  }

  static async resendOtp(req: Request, res: Response) {
    try {
      const email = req.body.email;
      if (!email) {
        return res.status(400).json({ success: false, message: 'Email is required' });
      }

      const userList = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
      if (userList.length === 0) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }

      const user = userList[0];
      if (!user.isActive) {
        return res.status(403).json({ success: false, message: 'Account is deactivated' });
      }

      // Generate 6-digit 2FA OTP code
      const otp = randomInt(100000, 1000000).toString();
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 mins

      await db.update(users)
        .set({ twoFactorOtp: otp, twoFactorExpiresAt: expiresAt })
        .where(eq(users.id, user.id));

      // Send Brevo OTP Email
      const emailSent = await EmailService.sendOtpEmail(user.email, `${user.firstName} ${user.lastName}`, otp);
      if (!emailSent) return res.status(503).json({ success: false, message: 'Verification email could not be delivered. Please try again later.' });

      return res.status(200).json({
        success: true,
        message: 'A new 2FA OTP code has been sent to your email.',
        emailSent,

      });
    } catch (error: any) {
      logServerError('Resend OTP error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error' });
    }
  }

  static async getMe(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
      }

      const [profile] = await db
        .select({
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          phoneNumber: users.phoneNumber,
          isActive: users.isActive,
          tokenVersion: users.tokenVersion,
          twoFactorResetRequired: users.twoFactorResetRequired,
          lastLoginAt: users.lastLoginAt,
          createdAt: users.createdAt,
          roleName: roles.name,
        })
        .from(users)
        .leftJoin(roles, eq(users.roleId, roles.id))
        .where(eq(users.id, userId));

      if (!profile) {
        return res.status(404).json({ success: false, message: 'User account not found.' });
      }

      const [delegatedRows, activeLeaveId] = await Promise.all([
        db
          .select({ permissionCode: userDelegatedPermissions.permissionCode })
          .from(userDelegatedPermissions)
          .where(eq(userDelegatedPermissions.userId, userId))
          .catch(() => []),
        LeaveRequestsService.getActiveLeaveIdForTeacher(userId).catch(() => null),
      ]);
      const delegatedPermissions = delegatedRows.map((row) => row.permissionCode).sort();

      setUserSessionCache(userId, {
        tokenVersion: profile.tokenVersion,
        isActive: profile.isActive,
        delegatedPermissions,
        activeLeaveId,
      });

      const { tokenVersion: _tokenVersion, ...publicProfile } = profile;
      return res.status(200).json({
        success: true,
        data: {
          ...publicProfile,
          delegatedPermissions,
          isOnLeave: Boolean(activeLeaveId),
          activeLeaveId,
        },
      });
    } catch (error: any) {
      logServerError('Get profile error:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Could not load account profile.') });
    }
  }

  static async changePassword(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
      }

      let parsed: { currentPassword: string; newPassword: string };
      try {
        parsed = validateChangePasswordInput(req.body);
      } catch (validationError: any) {
        return res.status(400).json({ success: false, message: validationError.message });
      }

      const [user] = await db.select().from(users).where(eq(users.id, userId));
      if (!user) {
        return res.status(404).json({ success: false, message: 'User account not found.' });
      }
      if (!user.isActive) {
        return res.status(403).json({ success: false, message: 'Account is deactivated. Contact Head Teacher.' });
      }

      const isValidCurrent = await argon2.verify(user.passwordHash, parsed.currentPassword);
      if (!isValidCurrent) {
        return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
      }

      const newPasswordHash = await argon2.hash(parsed.newPassword);
      const nextTokenVersion = (user.tokenVersion ?? 1) + 1;

      await db.update(users)
        .set({
          passwordHash: newPasswordHash,
          tokenVersion: nextTokenVersion,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));

      const delegatedRows = await db
        .select({ permissionCode: userDelegatedPermissions.permissionCode })
        .from(userDelegatedPermissions)
        .where(eq(userDelegatedPermissions.userId, user.id))
        .catch(() => []);
      const delegatedPermissions = delegatedRows.map((row) => row.permissionCode).sort();

      invalidateUserSessionCache(user.id);
      setUserSessionCache(user.id, {
        tokenVersion: nextTokenVersion,
        isActive: true,
        delegatedPermissions,
      });

      const [roleRecord] = await db.select({ name: roles.name }).from(roles).where(eq(roles.id, user.roleId));
      const roleName = roleRecord?.name || req.user?.roleName || 'STAFF';
      const payload = {
        id: user.id,
        email: user.email,
        roleId: user.roleId,
        roleName,
        tokenVersion: nextTokenVersion,
        permissions: ROLE_DEFAULT_PERMISSIONS[roleName] || [],
      };
      const freshToken = jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as any });

      await AuditService.log({
        actorId: user.id,
        action: 'SELF_PASSWORD_CHANGED',
        entityName: 'users',
        entityId: user.id,
        userIdentifier: user.email,
      });

      await EmailService.sendPasswordResetConfirmationEmail(
        user.email,
        `${user.firstName} ${user.lastName}`
      ).catch(() => {});

      return res.status(200).json({
        success: true,
        message: 'Password changed successfully. All other active sessions have been signed out.',
        token: freshToken,
      });
    } catch (error: any) {
      logServerError('Change password error:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to change password.') });
    }
  }
}

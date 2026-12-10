import crypto from 'crypto';
import argon2 from 'argon2';
import { db } from '../../config/db.js';
import { users, invitations, roles, invitationSubjects, userSubjects, eq, or, and, ne, inArray, desc, isNull, requiresTeacherRegistration } from '@school/shared';
import { assertLeadershipSeatAvailable, lockStaffRoleChanges } from './leadershipSeats.js';
import { EmailService } from '../../services/email.service.js';
import { logServerError } from '../../utils/publicError.js';

type Invitation = typeof invitations.$inferSelect;

export function invitationDeliveryStatus(invitation: Pick<Invitation, 'emailDeliveryStatus' | 'updatedAt'>) {
  if (invitation.emailDeliveryStatus === 'SENDING' && Date.now() - invitation.updatedAt.getTime() >= 60_000)
    return 'UNCONFIRMED';
  return invitation.emailDeliveryStatus;
}

export type InvitationErrorCode =
  | 'INVITATION_NOT_FOUND'
  | 'INVITATION_INVALID'
  | 'INVITATION_EXPIRED'
  | 'INVITATION_CANCELLED'
  | 'INVITATION_SENDING'
  | 'INVITATION_ACCEPTED';

export class InvitationError extends Error {
  code: InvitationErrorCode;
  details?: any;

  constructor(code: InvitationErrorCode, message: string, details?: any) {
    super(message);
    this.name = 'InvitationError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Formats a Date in East Africa Time (Africa/Nairobi, UTC+3) for Kenyan institutional correspondence
 */
export function formatKenyanDateTime(date: Date): string {
  return `${date.toLocaleString('en-US', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  })} EAT`;
}

export class InvitationsService {
  /**
   * Generates a 32-byte secure random hex token
   */
  static generateToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Hashes a token using Argon2 for secure storage
   */
  static async hashToken(token: string): Promise<string> {
    return await argon2.hash(token);
  }

  /**
   * Compares a raw token with a hash
   */
  static async verifyToken(token: string, hash: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, token);
    } catch {
      return false;
    }
  }

  /**
   * Checks if email, phone, or nationalId are already in use by active users or pending invitations
   */
  static async checkUniqueness(email: string, phone: string, nationalId: string, tscNumber?: string, reader: Pick<typeof db, 'select'> = db) {
    const normalizedEmail = email.toLowerCase();
    const [existingUser] = await reader.select({
      email: users.email, phoneNumber: users.phoneNumber, nationalId: users.nationalId, tscNumber: users.tscNumber,
    }).from(users).where(or(
      eq(users.email, normalizedEmail), eq(users.phoneNumber, phone), eq(users.nationalId, nationalId),
      tscNumber ? eq(users.tscNumber, tscNumber) : undefined,
    )).limit(1);
    if (existingUser) {
      if (existingUser.email === normalizedEmail) throw new Error('Email is already registered.');
      if (existingUser.phoneNumber === phone) throw new Error('Phone number is already registered.');
      if (existingUser.nationalId === nationalId) throw new Error('National ID is already registered.');
      throw new Error('TSC Number is already registered.');
    }

    const [existingInvitation] = await reader.select({
      email: invitations.email, phoneNumber: invitations.phoneNumber, nationalId: invitations.nationalId,
    }).from(invitations).where(and(
      inArray(invitations.status, ['PENDING', 'ACCEPTED']),
      or(eq(invitations.email, normalizedEmail), eq(invitations.phoneNumber, phone),
        eq(invitations.nationalId, nationalId), tscNumber ? eq(invitations.tscNumber, tscNumber) : undefined),
    )).limit(1);
    if (existingInvitation) {
      if (existingInvitation.email === normalizedEmail) throw new Error('An active invitation with this email already exists.');
      if (existingInvitation.phoneNumber === phone) throw new Error('An active invitation with this phone number already exists.');
      if (existingInvitation.nationalId === nationalId) throw new Error('An active invitation with this National ID already exists.');
      throw new Error('An active invitation with this TSC Number already exists.');
    }
  }

  /**
   * Creates a new staff invitation
   */
  static async createInvitation(data: any, invitedById: string, frontendUrl: string) {
    // 1. Validate TSC Number if role is teaching-related
    const [roleRecord] = await db.select({ id: roles.id, name: roles.name }).from(roles)
      .where(and(eq(roles.id, data.roleId), isNull(roles.deletedAt))).limit(1);
    if (!roleRecord) throw new Error('Invalid Role ID');

    if ((requiresTeacherRegistration(roleRecord.name) || data.subjectIds?.length > 0) && !data.tscNumber?.trim()) {
      throw new Error('TSC Number is strictly required for teaching roles.');
    }

    // 3. Generate token and hash
    const rawToken = this.generateToken();
    const tokenHash = await this.hashToken(rawToken);

    // 4. Calculate expiry (strictly 60 minutes from now)
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    // 5. Insert Invitation
    const newInvitation = await db.transaction(async (tx) => {
      await lockStaffRoleChanges(tx);
      await assertLeadershipSeatAvailable(tx, roleRecord);
      await this.checkUniqueness(data.email, data.phoneNumber, data.nationalId, data.tscNumber, tx);
      const [newInvitation] = await tx.insert(invitations).values({
        firstName: data.firstName,
        lastName: data.lastName,
        middleName: data.middleName || null,
        email: data.email.toLowerCase(),
        phoneNumber: data.phoneNumber,
        nationalId: data.nationalId,
        tscNumber: data.tscNumber || null,
        address: data.address || null,
        salaryAmount: data.salaryAmount ? data.salaryAmount.toString() : null,
        salaryPaymentDay: data.salaryPaymentDay || null,
        roleId: data.roleId,
        invitedBy: invitedById,
        invitationTokenHash: tokenHash,
        expiresAt,
        status: 'PENDING',
        emailDeliveryStatus: 'SENDING',
      }).returning();

      // 5.1 Insert assigned subjects if provided
      if (Array.isArray(data.subjectIds) && data.subjectIds.length > 0) {
        await tx.insert(invitationSubjects).values(
          [...new Set<string>(data.subjectIds)].map((subId) => ({
            invitationId: newInvitation.id,
            subjectId: subId,
          }))
        );
      }
      return newInvitation;
    });

    const emailSent = await this.dispatchInvitation(newInvitation, roleRecord.name, frontendUrl, rawToken);
    return { invitation: { ...newInvitation, emailDeliveryStatus: emailSent ? 'SENT' : 'UNCONFIRMED' }, emailSent };
  }

  /**
   * Resends an invitation (generates new token, strictly 60 minutes expiry)
   */
  static async resendInvitation(invitationId: string, frontendUrl: string) {
    const rawToken = this.generateToken();
    const tokenHash = await this.hashToken(rawToken);
    const { invitation, roleName } = await db.transaction(async (tx) => {
      await lockStaffRoleChanges(tx);
      const [current] = await tx.select().from(invitations).where(eq(invitations.id, invitationId)).for('update');
      if (!current) throw new InvitationError('INVITATION_NOT_FOUND', 'Invitation not found');
      if (current.status === 'ACCEPTED') throw new InvitationError('INVITATION_ACCEPTED', 'Invitation has already been accepted');
      if (current.status === 'CANCELLED') throw new InvitationError('INVITATION_CANCELLED', 'Cannot resend a cancelled invitation');
      if (invitationDeliveryStatus(current) === 'SENDING')
        throw new InvitationError('INVITATION_SENDING', 'The current email attempt is still running. Refresh Invitations before resending.');
      const [roleRecord] = await tx.select({ id: roles.id, name: roles.name }).from(roles)
        .where(and(eq(roles.id, current.roleId), isNull(roles.deletedAt)));
      if (!roleRecord) throw new InvitationError('INVITATION_INVALID', 'The invitation role no longer exists.');
      await assertLeadershipSeatAvailable(tx, roleRecord, { invitationId });
      const now = new Date();
      const [invitation] = await tx.update(invitations)
        .set({
          invitationTokenHash: tokenHash,
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
          status: 'PENDING',
          emailDeliveryStatus: 'SENDING',
          updatedAt: now,
        })
        .where(eq(invitations.id, invitationId)).returning();
      return { invitation, roleName: roleRecord.name };
    });

    const emailSent = await this.dispatchInvitation(invitation, roleName, frontendUrl, rawToken);
    return { success: true, emailSent };
  }

  private static async dispatchInvitation(invitation: Invitation, roleName: string, frontendUrl: string, rawToken: string) {
    const inviteUrl = `${frontendUrl}/accept-invitation?email=${encodeURIComponent(invitation.email)}&token=${rawToken}`;
    let sent = false;
    try {
      sent = await EmailService.sendInvitationEmail(
        invitation.email, invitation.firstName, roleName, inviteUrl, formatKenyanDateTime(invitation.expiresAt),
      );
    } catch (error) {
      logServerError('Invitation email attempt failed', error);
    }

    try {
      // A late result must not overwrite a newer attempt or an accepted/cancelled invitation.
      await db.update(invitations).set({
        emailDeliveryStatus: sent ? 'SENT' : 'UNCONFIRMED',
        updatedAt: new Date(),
      }).where(and(
        eq(invitations.id, invitation.id), eq(invitations.invitationTokenHash, invitation.invitationTokenHash),
        eq(invitations.status, 'PENDING'),
      ));
    } catch (error) {
      logServerError('Unable to save invitation email outcome', error);
    }
    return sent;
  }

  /**
   * Cancels an invitation
   */
  static async cancelInvitation(invitationId: string) {
    const inv = await db.query.invitations.findFirst({ where: eq(invitations.id, invitationId) });
    if (!inv) throw new InvitationError('INVITATION_NOT_FOUND', 'Invitation not found');
    if (inv.status === 'ACCEPTED') throw new InvitationError('INVITATION_ACCEPTED', 'Cannot cancel an accepted invitation');

    const cancelled = await db.update(invitations)
      .set({
        status: 'CANCELLED',
        cancelledAt: new Date(),
        updatedAt: new Date()
      })
      .where(eq(invitations.id, invitationId));

    return { success: true };
  }

  /**
   * Permanently deletes an unaccepted staff invitation (e.g. expired or cancelled)
   */
  static async deleteInvitation(invitationId: string) {
    return db.transaction(async (tx) => {
      const [inv] = await tx.select().from(invitations).where(eq(invitations.id, invitationId)).for('update');
      if (!inv) throw new InvitationError('INVITATION_NOT_FOUND', 'Invitation not found');
      if (inv.status === 'ACCEPTED') {
        throw new InvitationError('INVITATION_ACCEPTED', 'Cannot delete an accepted invitation with an active user account');
      }

      // Delete related invitation subjects first (also cascade-protected)
      await tx.delete(invitationSubjects).where(eq(invitationSubjects.invitationId, invitationId));

      // Permanently remove the invitation record
      await tx.delete(invitations).where(eq(invitations.id, invitationId));

      return { success: true, deletedEmail: inv.email, id: invitationId };
    });
  }

  /**
   * Validates an invitation token (Readonly Check)
   */
  static async validateInvitation(email: string, rawToken: string) {
    const normalizedEmail = email.toLowerCase().trim();

    // 1. Check if an active user account already exists
    const existingUser = await db.query.users.findFirst({
      where: eq(users.email, normalizedEmail),
    });

    // 2. Fetch all invitations for this email (most recent first)
    const userInvs = await db.query.invitations.findMany({
      where: eq(invitations.email, normalizedEmail),
      orderBy: [desc(invitations.createdAt)],
    });

    if (userInvs.length === 0) {
      if (existingUser) {
        throw new InvitationError(
          'INVITATION_ACCEPTED',
          'An active staff account is already registered for this email address. Please proceed to sign in.',
          { email: normalizedEmail }
        );
      }
      throw new InvitationError(
        'INVITATION_NOT_FOUND',
        'No invitation was found for this email address. Please check the link or contact your school administration.',
        { email: normalizedEmail }
      );
    }

    // 3. Find matching invitation by verifying token against hashes
    let matchedInv: typeof userInvs[0] | null = null;
    for (const inv of userInvs) {
      if (inv.invitationTokenHash === 'CONSUMED') continue;
      const isMatch = await this.verifyToken(rawToken, inv.invitationTokenHash);
      if (isMatch) {
        matchedInv = inv;
        break;
      }
    }

    if (!matchedInv) {
      // Check if user already exists or if any invitation was accepted
      const acceptedInv = userInvs.find(i => i.status === 'ACCEPTED');
      if (existingUser || acceptedInv) {
        throw new InvitationError(
          'INVITATION_ACCEPTED',
          'This invitation has already been accepted and your staff account is active. Please proceed to sign in.',
          { email: normalizedEmail, acceptedAt: acceptedInv?.acceptedAt || null }
        );
      }

      // Check if there is a cancelled invitation
      const cancelledInv = userInvs.find(i => i.status === 'CANCELLED');
      if (cancelledInv) {
        throw new InvitationError(
          'INVITATION_CANCELLED',
          'This invitation was cancelled by the Headteacher / School Administration. Please contact your administrator if this is an error.',
          { email: normalizedEmail, cancelledAt: cancelledInv.cancelledAt }
        );
      }

      // Check if there is an expired invitation
      const expiredInv = userInvs.find(i => i.status === 'EXPIRED' || new Date() > new Date(i.expiresAt));
      if (expiredInv) {
        throw new InvitationError(
          'INVITATION_EXPIRED',
          'This invitation link has expired. Invitation links are strictly valid for 60 minutes.',
          { email: normalizedEmail, expiresAt: expiredInv.expiresAt }
        );
      }

      throw new InvitationError(
        'INVITATION_INVALID',
        'Invalid or corrupted invitation link. Please ensure you clicked the complete URL sent to your email.',
        { email: normalizedEmail }
      );
    }

    // 4. Validate status and expiry of the matched invitation
    if (matchedInv.status === 'CANCELLED') {
      throw new InvitationError(
        'INVITATION_CANCELLED',
        'This invitation was cancelled by the Headteacher / School Administration. Please contact your administrator if this is an error.',
        {
          email: normalizedEmail,
          cancelledAt: matchedInv.cancelledAt,
          firstName: matchedInv.firstName,
          lastName: matchedInv.lastName
        }
      );
    }

    if (matchedInv.status === 'ACCEPTED' || existingUser) {
      throw new InvitationError(
        'INVITATION_ACCEPTED',
        'This invitation has already been accepted and your staff account is active. Please proceed to sign in.',
        {
          email: normalizedEmail,
          acceptedAt: matchedInv.acceptedAt,
          firstName: matchedInv.firstName,
          lastName: matchedInv.lastName
        }
      );
    }

    if (matchedInv.status === 'EXPIRED' || new Date() > new Date(matchedInv.expiresAt)) {
      if (matchedInv.status !== 'EXPIRED') {
        await db.update(invitations).set({ status: 'EXPIRED', updatedAt: new Date() }).where(
          and(eq(invitations.id, matchedInv.id), eq(invitations.invitationTokenHash, matchedInv.invitationTokenHash), eq(invitations.status, 'PENDING')),
        );
      }
      throw new InvitationError(
        'INVITATION_EXPIRED',
        'This invitation link expired after 60 minutes. Please request a new invitation from your Headteacher.',
        {
          email: normalizedEmail,
          expiresAt: matchedInv.expiresAt,
          firstName: matchedInv.firstName,
          lastName: matchedInv.lastName
        }
      );
    }

    const roleRecord = await db.query.roles.findFirst({ where: eq(roles.id, matchedInv.roleId) });

    return {
      firstName: matchedInv.firstName,
      lastName: matchedInv.lastName,
      email: matchedInv.email,
      roleName: roleRecord?.name || 'Staff Member',
      expiresAt: matchedInv.expiresAt,
    };
  }

  /**
   * Accepts an invitation and creates the user account
   */
  static async acceptInvitation(email: string, rawToken: string, passwordPlain: string) {
    const normalizedEmail = email.toLowerCase().trim();

    // 1. Fetch invitations
    const userInvs = await db.select().from(invitations).where(eq(invitations.email, normalizedEmail))
      .orderBy(desc(invitations.createdAt));

    if (userInvs.length === 0) {
      throw new InvitationError('INVITATION_NOT_FOUND', 'No invitation found for this email address.');
    }

    let inv: typeof userInvs[0] | null = null;
    for (const candidate of userInvs) {
      if (candidate.invitationTokenHash === 'CONSUMED') continue;
      const isMatch = await this.verifyToken(rawToken, candidate.invitationTokenHash);
      if (isMatch) {
        inv = candidate;
        break;
      }
    }

    if (!inv) {
      const [existingUser] = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail)).limit(1);
      if (existingUser) {
        throw new InvitationError(
          'INVITATION_ACCEPTED',
          'This invitation has already been accepted and your staff account is active. Please proceed to sign in.'
        );
      }
      throw new InvitationError('INVITATION_INVALID', 'Invalid or corrupted invitation link.');
    }

    if (inv.status === 'CANCELLED') {
      throw new InvitationError(
        'INVITATION_CANCELLED',
        'This invitation was cancelled by the Headteacher / School Administration. You cannot activate an account using a cancelled invitation.',
        { cancelledAt: inv.cancelledAt }
      );
    }

    if (inv.status === 'ACCEPTED') {
      throw new InvitationError(
        'INVITATION_ACCEPTED',
        'This invitation has already been accepted and your staff account is active. Please proceed to sign in.',
        { acceptedAt: inv.acceptedAt }
      );
    }

    if (inv.status === 'EXPIRED' || new Date() > new Date(inv.expiresAt)) {
      if (inv.status !== 'EXPIRED') {
        await db.update(invitations).set({ status: 'EXPIRED', updatedAt: new Date() }).where(and(eq(invitations.id, inv.id), eq(invitations.invitationTokenHash, inv.invitationTokenHash), eq(invitations.status, 'PENDING')));
      }
      throw new InvitationError(
        'INVITATION_EXPIRED',
        'This invitation link has expired. Invitation links are strictly valid for 60 minutes.',
        { expiresAt: inv.expiresAt }
      );
    }

    // 2. Hash Password
    const passwordHash = await argon2.hash(passwordPlain);

    const acceptedInvitation = inv;
    return db.transaction(async (tx) => {
      await lockStaffRoleChanges(tx);
      const [current] = await tx.select().from(invitations)
        .where(eq(invitations.id, acceptedInvitation.id)).for('update');
      if (!current || current.status !== 'PENDING' || current.invitationTokenHash !== acceptedInvitation.invitationTokenHash ||
          current.expiresAt <= new Date()) {
        throw new InvitationError('INVITATION_INVALID', 'This invitation is no longer valid. Ask the school for a new link.');
      }
      const [role] = await tx.select({ id: roles.id, name: roles.name }).from(roles)
        .where(and(eq(roles.id, current.roleId), isNull(roles.deletedAt)));
      if (!role) throw new InvitationError('INVITATION_INVALID', 'The invitation role no longer exists.');
      await assertLeadershipSeatAvailable(tx, role, { invitationId: current.id });
      // 3. Create User record
      const [newUser] = await tx.insert(users).values({
        firstName: current.firstName,
        lastName: current.lastName,
        middleName: current.middleName,
        email: current.email,
        phoneNumber: current.phoneNumber,
        nationalId: current.nationalId,
        tscNumber: current.tscNumber,
        address: current.address,
        salaryAmount: current.salaryAmount,
        salaryPaymentDay: current.salaryPaymentDay,
        roleId: current.roleId,
        passwordHash,
        isActive: true, // User is active upon acceptance
        dateOfEmployment: new Date(), // Set employment date to today
      }).returning();

      // 3.1 Copy invitation subjects to user subjects
      const invSubjectsList = await db
        .select({ subjectId: invitationSubjects.subjectId })
        .from(invitationSubjects)
        .where(eq(invitationSubjects.invitationId, current.id));

      if (invSubjectsList.length > 0) {
        await tx.insert(userSubjects).values(
          invSubjectsList.map(s => ({
            userId: newUser.id,
            subjectId: s.subjectId,
          }))
        );
      }

      // 4. Mark Invitation as Accepted & Consume Hash
      await tx.update(invitations).set({
        status: 'ACCEPTED',
        acceptedAt: new Date(),
        invitationTokenHash: 'CONSUMED', // Destroy the hash
        updatedAt: new Date()
      }).where(eq(invitations.id, current.id));

      return newUser;
    });
  }
}

import {
  DELEGABLE_PERMISSIONS,
  NON_DELEGABLE_HEAD_TEACHER_AREAS,
  and,
  asc,
  eq,
  isDelegablePermissionRestrictedForRole,
  isNull,
  normalizeDelegatedPermissions,
  roleHasDefaultDelegablePermission,
  roles,
  sql,
  userDelegatedPermissions,
  users,
} from '@school/shared';
import { db } from '../../config/db.js';
import { invalidateUserSessionCache } from '../../middleware/auth.js';
import { AuditService } from '../../services/audit.service.js';

export class PermissionsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export class PermissionsService {
  static async listStaffPermissions() {
    const [staffRows, grantRows] = await Promise.all([
      db
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          roleName: roles.name,
        })
        .from(users)
        .innerJoin(roles, eq(users.roleId, roles.id))
        .where(and(eq(users.isActive, true), isNull(users.deletedAt)))
        .orderBy(asc(roles.name), asc(users.firstName), asc(users.lastName)),
      db
        .select({
          userId: userDelegatedPermissions.userId,
          permissionCode: userDelegatedPermissions.permissionCode,
        })
        .from(userDelegatedPermissions),
    ]);

    const grantsByUser = new Map<string, string[]>();
    for (const row of grantRows) {
      const existing = grantsByUser.get(row.userId) ?? [];
      existing.push(row.permissionCode);
      grantsByUser.set(row.userId, existing);
    }

    const staff = staffRows.map((member) => {
      const defaultPermissions = DELEGABLE_PERMISSIONS.filter((perm) =>
        roleHasDefaultDelegablePermission(member.roleName, perm.code),
      ).map((perm) => perm.code);
      const rawDelegated = grantsByUser.get(member.id) ?? [];
      const delegatedPermissions = rawDelegated.filter(
        (code) => !defaultPermissions.includes(code as (typeof defaultPermissions)[number]),
      );

      return {
        id: member.id,
        firstName: member.firstName,
        lastName: member.lastName,
        email: member.email,
        roleName: member.roleName,
        defaultPermissions,
        delegatedPermissions: delegatedPermissions.sort(),
      };
    });

    return {
      catalog: DELEGABLE_PERMISSIONS,
      nonDelegableAreas: NON_DELEGABLE_HEAD_TEACHER_AREAS,
      staff,
    };
  }

  static async updateStaffPermissions(
    targetUserId: string,
    rawCodes: unknown,
    actorUserId: string,
    actorEmail: string,
  ) {
    let normalized;
    try {
      normalized = normalizeDelegatedPermissions(rawCodes);
    } catch (error: any) {
      throw new PermissionsError(error?.message || 'Invalid permissions list.', 400);
    }

    const [target] = await db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        isActive: users.isActive,
        deletedAt: users.deletedAt,
        roleName: roles.name,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.id, targetUserId));

    if (!target || target.deletedAt) {
      throw new PermissionsError('Staff member not found.', 404);
    }
    if (!target.isActive) {
      throw new PermissionsError('Cannot modify permissions for a deactivated staff member.', 400);
    }

    for (const code of normalized) {
      if (isDelegablePermissionRestrictedForRole(target.roleName, code)) {
        throw new PermissionsError(
          'Direct fee payment recording cannot be delegated to the Secretary. Office payments must go through the Fee Intake Queue for Bursar verification.',
          400,
        );
      }
    }

    // Store only genuinely extra permissions beyond the user's role defaults.
    const next = normalized
      .filter((code) => !roleHasDefaultDelegablePermission(target.roleName, code))
      .sort();

    const { previous } = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select({ permissionCode: userDelegatedPermissions.permissionCode })
        .from(userDelegatedPermissions)
        .where(eq(userDelegatedPermissions.userId, targetUserId));
      const prev = existingRows.map((row) => row.permissionCode).sort();

      await tx
        .delete(userDelegatedPermissions)
        .where(eq(userDelegatedPermissions.userId, targetUserId));

      if (next.length > 0) {
        await tx.insert(userDelegatedPermissions).values(
          next.map((permissionCode) => ({
            userId: targetUserId,
            permissionCode,
            grantedById: actorUserId,
          })),
        );
      }

      return { previous: prev };
    });

    invalidateUserSessionCache(targetUserId);

    const changed = JSON.stringify(previous) !== JSON.stringify(next);
    if (changed) {
      await AuditService.log({
        actorId: actorUserId,
        action: 'STAFF_PERMISSIONS_UPDATED',
        entityName: 'users',
        entityId: targetUserId,
        oldValues: { delegatedPermissions: previous },
        newValues: { delegatedPermissions: next },
        userIdentifier: actorEmail,
      });

      if (targetUserId !== actorUserId) {
        try {
          const message =
            next.length > 0
              ? `The Head Teacher updated your delegated access (${next.length} extra permission${next.length === 1 ? '' : 's'}). Refresh the portal if needed to see updated sections.`
              : 'The Head Teacher removed your extra delegated permissions. Your account now uses your default role access.';
          await db.execute(sql`
            SELECT notify_staff(
              ARRAY[${targetUserId}::uuid],
              ${`permissions_updated:${targetUserId}:${Date.now()}`},
              'administration',
              'Your Account Permissions Were Updated',
              ${message},
              '/overview',
              'Open Dashboard'
            )
          `);
        } catch (err) {
          console.error('[Permissions] Failed to notify user of permission update:', err);
        }
      }
    }

    return { userId: targetUserId, delegatedPermissions: next };
  }
}

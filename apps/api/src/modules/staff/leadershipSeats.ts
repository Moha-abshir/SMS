import { and, eq, inArray, invitations, isNull, leadershipSeat, ne, roles, sql, users } from '@school/shared';
import type { db } from '../../config/db.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class LeadershipSeatError extends Error {
  readonly code = 'LEADERSHIP_SEAT_OCCUPIED';
}

export async function lockStaffRoleChanges(tx: Transaction) {
  // Share the lock across invitations and staff updates, including Deputy role aliases.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('staff-leadership-seats', 0))`);
}

export async function assertLeadershipSeatAvailable(
  tx: Transaction, role: { id: string; name: string }, except: { userId?: string; invitationId?: string } = {},
) {
  const seat = leadershipSeat(role.name);
  if (!seat) return;
  const roleIds = seat === 'Deputy Head Teacher'
    ? (await tx.select({ id: roles.id }).from(roles).where(inArray(roles.name, ['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER']))).map(({ id }) => id)
    : [role.id];
  const [holder] = await tx.select({ firstName: users.firstName, lastName: users.lastName }).from(users)
    .where(and(inArray(users.roleId, roleIds), isNull(users.deletedAt), except.userId ? ne(users.id, except.userId) : undefined))
    .limit(1);
  if (holder)
    throw new LeadershipSeatError(`${holder.firstName} ${holder.lastName} already holds the ${seat} role. Revoke their role before assigning another person.`);
  const [pending] = await tx.select({ firstName: invitations.firstName, lastName: invitations.lastName }).from(invitations)
    .where(and(inArray(invitations.roleId, roleIds), eq(invitations.status, 'PENDING'),
      sql`${invitations.expiresAt} > now()`,
      except.invitationId ? ne(invitations.id, except.invitationId) : undefined))
    .limit(1);
  if (pending)
    throw new LeadershipSeatError(`A ${seat} invitation is pending for ${pending.firstName} ${pending.lastName}. Cancel that invitation before assigning another person.`);
}

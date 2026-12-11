import {
  and, auditLogs, eq, isNull, roles, secretaryActivities, secretaryActivityDenial,
  secretaryActivitySettings, users, type SecretaryActivityGrants,
  type SecretaryActivityId, type SecretarySelections,
} from '@school/shared';
import type { RequestHandler } from 'express';
import { db } from '../../config/db.js';
import { logServerError } from '../../utils/publicError.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const activeSecretary = and(
  eq(roles.name, 'SECRETARY'),
  isNull(roles.deletedAt),
  eq(users.isActive, true),
  isNull(users.deletedAt),
);
const rosterActivity = 'admissions.view';

function canViewAdmissionsRoster(grants: SecretaryActivityGrants | null) {
  return grants?.admissionsRosterRevoked !== true;
}

export class SecretaryAccessError extends Error {
  constructor(message: string, readonly status: 403 | 404 | 409) {
    super(message);
  }
}

function secretaryAccount(userId: string, reader: Pick<typeof db, 'select'>) {
  return reader.select({ id: users.id }).from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(users.id, userId), activeSecretary));
}

export async function getSecretary() {
  const [secretary, duplicate] = await db.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
    .from(users).innerJoin(roles, eq(roles.id, users.roleId))
    .where(activeSecretary).limit(2);
  if (duplicate) throw new SecretaryAccessError('More than one active account holds the Secretary role. Resolve the duplicate role in Staff Management.', 409);
  return secretary ?? null;
}

async function readGrants(userId: string, reader: Pick<typeof db, 'select'> = db) {
  const [settings] = await reader.select({
    version: secretaryActivitySettings.version,
    grants: secretaryActivitySettings.grants,
  }).from(users).innerJoin(roles, eq(roles.id, users.roleId))
    .leftJoin(secretaryActivitySettings, eq(secretaryActivitySettings.userId, users.id))
    .where(and(eq(users.id, userId), activeSecretary));
  return settings;
}

function presentSettings(settings: { version: number | null; grants: SecretaryActivityGrants | null }) {
  const selections: SecretarySelections = {};
  for (const activity of secretaryActivities) {
    if (activity.id === rosterActivity) continue;
    const grant = settings.grants?.[activity.id];
    if (grant) selections[activity.id] = grant.mode;
  }
  if (canViewAdmissionsRoster(settings.grants)) selections[rosterActivity] = 'direct';
  return { version: settings.version ?? 0, selections };
}

export async function readSecretarySettings(userId: string) {
  const settings = await readGrants(userId);
  if (!settings) throw new SecretaryAccessError('Active Secretary account not found.', 404);
  return presentSettings(settings);
}

export async function saveSecretarySettings(
  userId: string,
  actorId: string,
  expectedVersion: number,
  selections: SecretarySelections,
) {
  return db.transaction(async (tx) => {
    const [account] = await secretaryAccount(userId, tx).for('update', { of: users });
    const current = account && await readGrants(userId, tx);
    if (!current) throw new SecretaryAccessError('Active Secretary account not found.', 404);
    const before = presentSettings(current);
    if (expectedVersion !== before.version)
      throw new SecretaryAccessError('These settings changed. Reload the current settings before saving.', 409);

    const grants: SecretaryActivityGrants = {};
    let changed = false;
    for (const activity of secretaryActivities) {
      const mode = selections[activity.id];
      const previous = current.grants?.[activity.id];
      if (mode !== before.selections[activity.id]) changed = true;
      if (mode) grants[activity.id] = previous?.mode === mode ? previous : { mode, grantedById: actorId };
    }
    if (!selections[rosterActivity]) grants.admissionsRosterRevoked = true;
    if (!changed) return before;

    const version = before.version + 1;
    await tx.insert(secretaryActivitySettings).values({ userId, version, grants })
      .onConflictDoUpdate({ target: secretaryActivitySettings.userId, set: { version, grants } });
    const after = presentSettings({ version, grants });
    await tx.insert(auditLogs).values({
      actorId, userIdentifier: actorId, action: 'SECRETARY_ACTIVITIES_UPDATED',
      entityName: 'secretary_activity_settings', entityId: userId,
      oldValues: before, newValues: after,
    });
    return after;
  });
}

function grantFor(activityId: SecretaryActivityId, settings: Awaited<ReturnType<typeof readGrants>>) {
  const activity = secretaryActivities.find(({ id }) => id === activityId);
  return activity?.available ? settings?.grants?.[activityId] : undefined;
}

export async function secretaryActionGrant(tx: Transaction, userId: string, activityId: SecretaryActivityId) {
  // Serialize the business write with policy changes, including the first grant.
  const [account] = await secretaryAccount(userId, tx).for('update', { of: users });
  const grant = account && grantFor(activityId, await readGrants(userId, tx));
  if (!grant) throw new SecretaryAccessError(secretaryActivityDenial(activityId), 403);
  return grant;
}

export function secretaryOnlyActivities(...activityIds: SecretaryActivityId[]): RequestHandler {
  return async (req, res, next) => {
    try {
      const settings = await readGrants(req.user!.id);
      if (!settings || !activityIds.some((id) =>
        id === rosterActivity ? canViewAdmissionsRoster(settings.grants) : grantFor(id, settings))) {
        const message = activityIds.length === 1
          ? secretaryActivityDenial(activityIds[0])
          : 'You are not allowed to access this workspace.';
        res.status(403).json({ success: false, message });
        return;
      }
      next();
    } catch (error) {
      logServerError('Secretary activity check failed', error);
      res.status(503).json({ success: false, message: 'Secretary access is temporarily unavailable. Try again.' });
    }
  };
}

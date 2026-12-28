import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env.js';
import { db } from '../config/db.js';
import { users, userDelegatedPermissions, teacherLeaveRequests, eq, and, isNull, desc, sql } from '@school/shared';
import { AuditService } from '../services/audit.service.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  roleId: string;
  roleName: string;
  tokenVersion: number;
  permissions: string[];
  delegatedPermissions?: string[];
  isOnLeave?: boolean;
  activeLeaveId?: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export const userRateLimiter = rateLimit({
  windowMs: 60 * 2000, // 2 minute
  max: 10, // Limit each user to 10 requests per `window`
  message: {
    success: false,
    message: 'Too many attempts for this user account. Please try again after 1 minute.',
  },
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : req.user?.email;
    return email ? `email:${email}` : ipKeyGenerator(req.ip || '127.0.0.1');
  },
});

// In-memory session validation cache (60 seconds TTL) to eliminate DB latency on every API request
interface CachedSession {
  tokenVersion: number;
  isActive: boolean;
  delegatedPermissions: string[];
  activeLeaveId: string | null;
  cachedAt: number;
}
const userSessionCache = new Map<string, CachedSession>();

const ON_LEAVE_ALLOWED_ENDPOINTS: ReadonlyArray<{ method: string; path: string }> = [
  { method: 'GET', path: '/api/auth/me' },
  { method: 'GET', path: '/api/leave-requests/my-active' },
];

export function invalidateUserSessionCache(userId: string) {
  userSessionCache.delete(userId);
}

export function setUserSessionCache(
  userId: string,
  session: {
    tokenVersion: number;
    isActive: boolean;
    delegatedPermissions?: string[];
    activeLeaveId?: string | null;
  }
) {
  if (userSessionCache.size >= 1000) userSessionCache.delete(userSessionCache.keys().next().value!);
  userSessionCache.set(userId, {
    tokenVersion: session.tokenVersion,
    isActive: session.isActive,
    delegatedPermissions: session.delegatedPermissions ?? [],
    activeLeaveId: session.activeLeaveId ?? null,
    cachedAt: Date.now(),
  });
}

export function hasDelegatedPermission(req: Request, code: string): boolean {
  return Boolean(req.user?.delegatedPermissions?.includes(code));
}

async function fetchDelegatedPermissions(userId: string): Promise<string[]> {
  try {
    const rows = await db
      .select({ permissionCode: userDelegatedPermissions.permissionCode })
      .from(userDelegatedPermissions)
      .where(eq(userDelegatedPermissions.userId, userId));
    return rows
      .map((row) => row.permissionCode)
      .filter((code): code is string => typeof code === 'string');
  } catch (err: any) {
    const pgCode = err?.code || err?.cause?.code;
    if (pgCode === '42P01') return [];
    throw err;
  }
}

async function fetchActiveLeaveId(userId: string): Promise<string | null> {
  try {
    const rows = await db
      .select({ id: teacherLeaveRequests.id, notes: teacherLeaveRequests.notes })
      .from(teacherLeaveRequests)
      .where(
        and(
          eq(teacherLeaveRequests.teacherId, userId),
          eq(teacherLeaveRequests.status, 'APPROVED'),
          sql`${teacherLeaveRequests.startDate} <= (now() AT TIME ZONE 'Africa/Nairobi')::date`,
          isNull(teacherLeaveRequests.deletedAt),
        )
      )
      .orderBy(desc(teacherLeaveRequests.createdAt));

    for (const row of rows) {
      let parsedNotes: any = {};
      try {
        if (row.notes && row.notes.startsWith('{')) parsedNotes = JSON.parse(row.notes);
      } catch {
        parsedNotes = {};
      }
      if (!parsedNotes || parsedNotes.isReturned !== true) {
        return row.id;
      }
    }
    return null;
  } catch (err: any) {
    const pgCode = err?.code || err?.cause?.code;
    if (pgCode === '42P01') return null;
    throw err;
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Authentication token missing or invalid' });
  }

  const token = authHeader.split(' ')[1];
  let decoded: AuthenticatedUser;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as AuthenticatedUser;
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Invalid or expired session token' });
  }

  if (!decoded || typeof decoded.id !== 'string' || !Number.isInteger(decoded.tokenVersion)) {
    return res.status(401).json({ success: false, message: 'Invalid session claims' });
  }

  // Check in-memory cache before hitting database
  const now = Date.now();
  const cached = userSessionCache.get(decoded.id);
  let userRecord = cached && (now - cached.cachedAt < 60000) ? cached : null;

  if (!userRecord) {
    try {
      const [dbUser] = await db.select({ tokenVersion: users.tokenVersion, isActive: users.isActive }).from(users).where(eq(users.id, decoded.id));
      if (!dbUser) {
        return res.status(401).json({ success: false, message: 'User account not found' });
      }
      const [delegatedPermissions, activeLeaveId] = await Promise.all([
        fetchDelegatedPermissions(decoded.id),
        fetchActiveLeaveId(decoded.id),
      ]);
      userRecord = {
        tokenVersion: dbUser.tokenVersion,
        isActive: dbUser.isActive,
        delegatedPermissions,
        activeLeaveId,
        cachedAt: now,
      };
      setUserSessionCache(decoded.id, userRecord);
    } catch (dbError) {
      return res.status(503).json({ success: false, message: 'Session validation temporarily unavailable. Please retry.' });
    }
  }

  if (!userRecord.isActive || decoded.tokenVersion !== userRecord.tokenVersion) {
    userSessionCache.delete(decoded.id);
    return res.status(401).json({ success: false, message: 'Session revoked or expired. Please log in again.' });
  }

  req.user = {
    ...decoded,
    delegatedPermissions: userRecord.delegatedPermissions,
    permissions: [...new Set([...(decoded.permissions || []), ...userRecord.delegatedPermissions])],
    isOnLeave: Boolean(userRecord.activeLeaveId),
    activeLeaveId: userRecord.activeLeaveId,
  };

  if (userRecord.activeLeaveId) {
    const normalizedPath = req.originalUrl.split('?')[0].replace(/\/+$/, '');
    const method = req.method.toUpperCase();
    const isAllowed = ON_LEAVE_ALLOWED_ENDPOINTS.some(
      (endpoint) => endpoint.method === method && endpoint.path === normalizedPath
    );
    if (!isAllowed) {
      void AuditService.log({
        actorId: decoded.id,
        action: 'ON_LEAVE_BLOCKED_ACCESS',
        entityName: 'teacher_leave_requests',
        entityId: userRecord.activeLeaveId,
        userIdentifier: decoded.email,
        newValues: {
          method,
          path: req.originalUrl,
          role: decoded.roleName,
          ip: req.ip || null,
          userAgent: req.get('user-agent') || null,
          attemptedAt: new Date().toISOString(),
        },
      });
      return res.status(403).json({
        success: false,
        code: 'ON_LEAVE_RESTRICTED',
        message: 'Your account is currently on approved leave. School workspace access is paused until your return is recorded.',
      });
    }
  }

  next();
}

export const ROLE_DEFAULT_PERMISSIONS: Record<string, string[]> = {
  HEAD_TEACHER: ['*'],
  DEPUTY_HEAD: [
    'inventory:manage',
    'leave:manage',
    'allocations:manage',
    'timetable:manage',
    'attendance:oversight',
    'attendance:manage',
    'marks:approve',
    'marks:review',
    'marks:entry',
    'results:schoolwide',
  ],
  DEPUTY_HEAD_TEACHER: [
    'inventory:manage',
    'leave:manage',
    'allocations:manage',
    'timetable:manage',
    'attendance:oversight',
    'attendance:manage',
    'marks:approve',
    'marks:review',
    'marks:entry',
    'results:schoolwide',
  ],
  DOS: [
    'exams:manage',
    'reports:lock',
    'marks:approve',
    'marks:review',
    'marks:entry',
    'attendance:manage',
    'results:schoolwide',
  ],
  BURSAR: [
    'finance:view',
    'finance:record_payment',
    'finance:bill',
    'finance:reports_read',
  ],
  TEACHER: [
    'attendance:manage',
    'marks:entry',
  ],
};

export function hasEffectivePermission(req: Request, permissionCode: string | string[]): boolean {
  if (!req.user) return false;
  const roleName = req.user.roleName;

  // HEAD_TEACHER has master access override
  if (roleName === 'HEAD_TEACHER') {
    return true;
  }

  const defaultRolePerms = ROLE_DEFAULT_PERMISSIONS[roleName] || [];
  const delegatedPerms = req.user.delegatedPermissions || [];
  // Never trust stale JWT req.user.permissions claims; compute strictly from current role defaults + live DB delegations.
  const userPerms =
    roleName === 'SECRETARY'
      ? delegatedPerms
      : [...defaultRolePerms, ...delegatedPerms];

  if (userPerms.includes('*')) {
    return true;
  }

  const requiredPerms = Array.isArray(permissionCode) ? permissionCode : [permissionCode];
  return requiredPerms.some((perm) => userPerms.includes(perm));
}

export function authorizePermission(permissionCode: string | string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    if (hasEffectivePermission(req, permissionCode)) {
      return next();
    }

    const displayCode = Array.isArray(permissionCode) ? permissionCode.join(' or ') : permissionCode;
    return res.status(403).json({
      success: false,
      message: `Access denied. Requires '${displayCode}' permission.`,
    });
  };
}

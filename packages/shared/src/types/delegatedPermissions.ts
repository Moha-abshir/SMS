export type DelegablePermissionCategory =
  | 'Students & Admissions'
  | 'School Operations (Deputy Modules)'
  | 'Finance Oversight & Payments'
  | 'Communication & Front Office'
  | 'Exams & Academic Oversight';

export type DelegablePermissionCode =
  | 'admissions:review'
  | 'students:create'
  | 'attendance:oversight'
  | 'allocations:manage'
  | 'timetable:manage'
  | 'inventory:manage'
  | 'leave:manage'
  | 'finance:view'
  | 'finance:record_payment'
  | 'finance:reports_read'
  | 'parent_sms:send'
  | 'visitors:read'
  | 'marks:review'
  | 'results:schoolwide';

export interface DelegablePermissionDefinition {
  code: DelegablePermissionCode;
  label: string;
  description: string;
  category: DelegablePermissionCategory;
  defaultRoles: readonly string[];
  restrictedRoles?: readonly string[];
}

export const DELEGABLE_PERMISSIONS: readonly DelegablePermissionDefinition[] = [
  // Students & Admissions
  {
    code: 'admissions:review',
    label: 'Review Admissions & Transfers',
    description: 'Approve or reject pending learner admissions and secretary transfer requests.',
    category: 'Students & Admissions',
    defaultRoles: ['HEAD_TEACHER'],
  },
  {
    code: 'students:create',
    label: 'Admit & Import Learners',
    description: 'Register new learners, edit learner profiles, and run Excel bulk imports.',
    category: 'Students & Admissions',
    defaultRoles: ['HEAD_TEACHER', 'SECRETARY'],
  },
  {
    code: 'attendance:oversight',
    label: 'Attendance Oversight',
    description: 'Monitor schoolwide daily attendance registers and class compliance.',
    category: 'Students & Admissions',
    defaultRoles: ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'],
  },

  // School Operations (Deputy Modules) — hidden from Head Teacher by default to keep sidebar clean
  {
    code: 'allocations:manage',
    label: 'Class & Teacher Allocations',
    description: 'Assign class teachers, subject teachers, and manage subjects.',
    category: 'School Operations (Deputy Modules)',
    defaultRoles: ['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'],
  },
  {
    code: 'timetable:manage',
    label: 'School Timetable Management',
    description: 'Configure timetable rules, generate schedules, and swap lesson slots.',
    category: 'School Operations (Deputy Modules)',
    defaultRoles: ['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'],
  },
  {
    code: 'inventory:manage',
    label: 'School Inventory',
    description: 'Track school assets, supplies, checkouts, and returns.',
    category: 'School Operations (Deputy Modules)',
    defaultRoles: ['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'],
  },
  {
    code: 'leave:manage',
    label: 'Teacher Leave-Outs',
    description: 'Record, review, and track teacher leave-out requests and returns.',
    category: 'School Operations (Deputy Modules)',
    defaultRoles: ['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'],
  },

  // Finance Oversight & Payments
  {
    code: 'finance:view',
    label: 'Fee Balances & Structures',
    description: 'View learner balances, outstanding fees, financial management, and fee structures.',
    category: 'Finance Oversight & Payments',
    defaultRoles: ['HEAD_TEACHER', 'BURSAR'],
  },
  {
    code: 'finance:record_payment',
    label: 'Record Fee Payments',
    description: 'Record learner fee payments and issue receipts (non-reversible).',
    category: 'Finance Oversight & Payments',
    defaultRoles: ['HEAD_TEACHER', 'BURSAR'],
    restrictedRoles: ['SECRETARY'],
  },
  {
    code: 'finance:reports_read',
    label: 'Finance Reports & Audit (Read-Only)',
    description: 'View expenses, non-fee income, financial reports, and the finance audit trail without editing.',
    category: 'Finance Oversight & Payments',
    defaultRoles: ['HEAD_TEACHER', 'BURSAR'],
  },

  // Communication & Front Office
  {
    code: 'parent_sms:send',
    label: 'Parent Communication (SMS)',
    description: 'Send SMS messages to parents and check SMS delivery status.',
    category: 'Communication & Front Office',
    defaultRoles: ['HEAD_TEACHER', 'SECRETARY'],
  },
  {
    code: 'visitors:read',
    label: 'Visitor Logbook (Read-Only)',
    description: 'View recorded school visitors, contact details, and sign-in/out history.',
    category: 'Communication & Front Office',
    defaultRoles: ['HEAD_TEACHER', 'SECRETARY'],
  },

  // Exams & Academic Oversight
  {
    code: 'marks:review',
    label: 'Exam Mark Review',
    description: 'Review submitted examination marks across classes and subjects.',
    category: 'Exams & Academic Oversight',
    defaultRoles: ['DOS', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'],
  },
  {
    code: 'results:schoolwide',
    label: 'Schoolwide Results',
    description: 'View schoolwide examination performance summaries and grade rankings.',
    category: 'Exams & Academic Oversight',
    defaultRoles: ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'],
  },
] as const;

export const DELEGABLE_PERMISSION_CODE_SET: ReadonlySet<string> = new Set(
  DELEGABLE_PERMISSIONS.map((p) => p.code),
);

export const NON_DELEGABLE_HEAD_TEACHER_AREAS: readonly string[] = [
  'School Settings & Academic Terms',
  'Staff Management (Invitations, Roles & Account Recovery)',
  'Staff Permissions (This Page)',
  'Year-End Promotion & Grade 9 Graduation',
  'Official Letters',
] as const;

export function isValidDelegablePermission(code: string): code is DelegablePermissionCode {
  return DELEGABLE_PERMISSION_CODE_SET.has(code);
}

export function normalizeDelegatedPermissions(codes: unknown): DelegablePermissionCode[] {
  if (!Array.isArray(codes)) {
    throw new Error('Permissions must be provided as an array of permission codes.');
  }

  const seen = new Set<DelegablePermissionCode>();
  for (const raw of codes) {
    if (typeof raw !== 'string') {
      throw new Error('Each permission code must be a string.');
    }
    const trimmed = raw.trim();
    if (!isValidDelegablePermission(trimmed)) {
      throw new Error(`Permission '${trimmed}' cannot be delegated.`);
    }
    seen.add(trimmed);
  }
  return [...seen];
}

export function roleHasDefaultDelegablePermission(
  roleName: string | undefined | null,
  code: DelegablePermissionCode,
): boolean {
  if (!roleName) return false;
  const def = DELEGABLE_PERMISSIONS.find((p) => p.code === code);
  if (!def) return false;
  return def.defaultRoles.includes(roleName);
}

export function isDelegablePermissionRestrictedForRole(
  roleName: string | undefined | null,
  code: DelegablePermissionCode,
): boolean {
  if (!roleName) return false;
  const def = DELEGABLE_PERMISSIONS.find((p) => p.code === code);
  if (!def?.restrictedRoles) return false;
  return def.restrictedRoles.includes(roleName);
}

export function hasDelegatedOrRoleAccess(
  user: { roleName?: string; role?: string; delegatedPermissions?: string[] } | null | undefined,
  allowedRoles: readonly string[],
  permissionCode?: DelegablePermissionCode | readonly DelegablePermissionCode[],
): boolean {
  if (!user) return false;
  const userRole = user.roleName || user.role || '';

  const roleMatches = allowedRoles.some((role) => {
    if (role === 'DEPUTY_HEAD') {
      return userRole === 'DEPUTY_HEAD' || userRole === 'DEPUTY_HEAD_TEACHER';
    }
    return userRole === role;
  });
  if (roleMatches) return true;

  if (permissionCode && Array.isArray(user.delegatedPermissions)) {
    const required = Array.isArray(permissionCode) ? permissionCode : [permissionCode];
    return required.some((code) => user.delegatedPermissions!.includes(code));
  }

  return false;
}

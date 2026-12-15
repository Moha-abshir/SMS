import { isAssignedTeachingRole, isNationalExamClass } from '@school/shared';
import type { AuthenticatedUser } from '../../middleware/auth.js';
import { teachingScope } from '../academic-access/teachingScope.js';

export async function catPerformanceScope(
  actor: Pick<AuthenticatedUser, 'id' | 'roleName'>,
) {
  if (actor.roleName === 'DOS')
    return {
      kind: 'SCHOOL' as const,
      classIds: new Set<string>(),
      pairs: new Set<string>(),
      allows: (_classId: string, _subjectId?: string) => true,
    };
  const leadership = ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'].includes(actor.roleName);
  if (!leadership && !isAssignedTeachingRole(actor.roleName))
    throw Object.assign(
      new Error(
        'CAT performance is available to the DoS and assigned class or subject teachers.',
      ),
      { status: 403 },
    );
  const scope = await teachingScope(actor.id);
  if (['BURSAR', 'SECRETARY'].includes(actor.roleName) && !scope.managedClasses.length && !scope.allocations.length)
    throw Object.assign(new Error('CAT performance access denied. An active teaching assignment is required.'), { status: 403 });
  const classIds = new Set(scope.managedClasses.filter(isNationalExamClass).map((c) => c.id));
  const pairs = new Set(
    scope.allocations.map((a) => `${a.classId}:${a.subjectId}`),
  );
  const subjectClassIds = new Set(scope.allocations.map((a) => a.classId));
  return {
    leadership,
    kind: classIds.size
      ? ('CLASS_TEACHER' as const)
      : ('SUBJECT_TEACHER' as const),
    classIds,
    pairs,
    allows: (classId: string, subjectId?: string) =>
      classIds.has(classId) ||
      (subjectId
        ? pairs.has(`${classId}:${subjectId}`)
        : subjectClassIds.has(classId)),
  };
}

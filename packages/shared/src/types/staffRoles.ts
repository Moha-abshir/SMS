export const DEPUTY_ROLES = ['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'] as const;

const leadershipSeats: Record<string, string> = {
  HEAD_TEACHER: 'Head Teacher',
  DEPUTY_HEAD: 'Deputy Head Teacher',
  DEPUTY_HEAD_TEACHER: 'Deputy Head Teacher',
  DOS: 'Director of Studies',
  BURSAR: 'Bursar',
  SECRETARY: 'Secretary',
};

export function leadershipSeat(role?: string | null) {
  return role && Object.prototype.hasOwnProperty.call(leadershipSeats, role) ? leadershipSeats[role] : undefined;
}

/** These office holders can use individual teaching workflows when assigned. */
export function isAssignedTeachingRole(role?: string | null) {
  return ['TEACHER', 'CLASS_TEACHER', 'SUBJECT_TEACHER', 'BURSAR', 'SECRETARY'].includes(role ?? '');
}

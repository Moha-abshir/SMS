export const parentSmsRoles = ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'SECRETARY'] as const;

export function canSendParentSms(role: string | undefined) {
  return parentSmsRoles.some((allowed) => allowed === role);
}

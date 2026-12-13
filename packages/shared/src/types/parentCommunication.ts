export const parentSmsRoles = ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'SECRETARY'] as const;

export function canSendParentSms(role: string | undefined) {
  return parentSmsRoles.some((allowed) => allowed === role);
}

export const parentSmsReasons = ['ACADEMIC', 'FEES', 'ATTENDANCE', 'MEETING', 'ADMISSIONS'] as const;
export type ParentSmsReason = typeof parentSmsReasons[number];
export const parentSmsMaxLength = 480;

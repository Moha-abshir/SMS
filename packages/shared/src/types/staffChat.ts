export const staffChatRoles = ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'BURSAR', 'SECRETARY'] as const;
export const notificationMessageRoles = ['TEACHER', 'CLASS_TEACHER', 'SUBJECT_TEACHER', 'DOS'] as const;
export type StaffChatRole = (typeof staffChatRoles)[number] | (typeof notificationMessageRoles)[number];

export function canMessageTeachingStaff(role: string) {
  return role === 'HEAD_TEACHER' || staffChatOffice(role) === 'DEPUTY_HEAD';
}

export function staffChatOffice(role: string) {
  return role === 'DEPUTY_HEAD_TEACHER' ? 'DEPUTY_HEAD' : role;
}

export interface StaffChatMessage {
  id: string;
  senderId: string;
  body: string;
  createdAt: string;
  readAt: string | null;
}

export interface StaffChatContact {
  id: string;
  name: string;
  role: StaffChatRole;
  notificationOnly: boolean;
  unread: number;
  lastMessage: string | null;
}

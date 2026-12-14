export const staffChatRoles = ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'BURSAR', 'SECRETARY'] as const;
export type StaffChatRole = (typeof staffChatRoles)[number];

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
  unread: number;
  lastMessage: string | null;
}

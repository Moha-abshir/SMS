export interface StaffNotification {
  id: string;
  category: string;
  title: string;
  message: string;
  href: string | null;
  actionLabel: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationInbox {
  items: StaffNotification[];
  unread: number;
  nextBefore: string | null;
}

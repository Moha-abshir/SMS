export const schoolEventTypes = ['PARENT_MEETING', 'STAFF_MEETING', 'ACADEMIC_MEETING', 'SCHOOL_EVENT', 'DEADLINE'] as const;
export type SchoolEventType = typeof schoolEventTypes[number];
export const schoolEventRecipientKinds = ['STAFF', 'PARENT', 'EXTERNAL_STAFF'] as const;
export type SchoolEventRecipientKind = typeof schoolEventRecipientKinds[number];

export interface SchoolEvent {
  id: string;
  title: string;
  eventType: SchoolEventType;
  eventDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  description: string | null;
}

export interface SchoolEventContact {
  id: string;
  kind: SchoolEventRecipientKind;
  name: string;
  phone: string;
  context?: string | null;
}

export interface SchoolEventNotice {
  id: string;
  createdAt: string;
  total: number;
  pending: number;
  submitted: number;
  issues: number;
}

export interface SchoolEventMessage extends SchoolEventContact {
  state: 'PENDING' | 'SENDING' | 'SUBMITTED' | 'SKIPPED' | 'UNCONFIRMED';
  deliveryStatus: string | null;
  issue: string | null;
}

export interface SchoolEventParentGroup {
  id: string;
  name: string;
  memberCount: number;
}

export interface SchoolEventParentGroupSelection {
  contacts: SchoolEventContact[];
  unavailableCount: number;
  sharedMobileCount: number;
}

export interface SchoolEventParentAudience {
  fingerprint: string;
  guardianCount: number;
  total: number;
  missingMobile: number;
  sharedMobile: number;
}

export interface SchoolEventCombinedAudience {
  parents: SchoolEventParentAudience;
  sharedWithStaff: number;
  total: number;
}

export const schoolEventHistoryPageSize = 25;
export const schoolEventAudienceLimit = 100;

export function personalizeEventSms(template: string, name: string) {
  return template.replace(/\{name\}/g, () => name).trim();
}

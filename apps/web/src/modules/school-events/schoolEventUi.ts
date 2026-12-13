import type { SchoolEventRecipientKind, SchoolEventType } from '@school/shared/types';

export const eventLabels: Record<SchoolEventType, string> = {
  PARENT_MEETING: 'Parent meeting',
  STAFF_MEETING: 'Staff meeting',
  ACADEMIC_MEETING: 'Academic meeting',
  SCHOOL_EVENT: 'School event',
  DEADLINE: 'Deadline',
};

export const contactLabels: Record<SchoolEventRecipientKind, string> = {
  STAFF: 'Staff',
  PARENT: 'Parents',
  EXTERNAL_STAFF: 'External staff',
};

const eventDateFormat = new Intl.DateTimeFormat('en-KE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const displayEventDate = (value: string) => eventDateFormat.format(new Date(`${value}T12:00:00Z`));

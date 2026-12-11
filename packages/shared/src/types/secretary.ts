export const secretaryActivities = [
  { id: 'admissions.view', group: 'Admissions', label: 'View learner rosters', approval: false, available: true },
  { id: 'admissions.submit', group: 'Admissions', label: 'Submit individual admissions', approval: true, available: true },
  { id: 'admissions.import', group: 'Admissions', label: 'Submit admissions by CSV', approval: true, available: true },
  { id: 'transfers.submit', group: 'Admissions and transfers', label: 'Prepare learner transfers', approval: true, available: false },
  { id: 'guardians.view', group: 'Guardian records', label: 'View the guardian directory and linked learners', approval: false, available: false },
  { id: 'guardians.edit_contact', group: 'Guardian records', label: 'Update routine guardian contact details', approval: false, available: false },
  { id: 'guardians.change_phone', group: 'Guardian records', label: 'Change a guardian’s primary SMS number', approval: true, available: false },
  { id: 'guardians.change_identity', group: 'Guardian records', label: 'Correct a guardian’s identity or change a learner’s guardian', approval: true, available: false },
  { id: 'letters.print', group: 'Official letters', label: 'Print and reprint finalized letters', approval: false, available: true },
  { id: 'letters.issue', group: 'Official letters', label: 'Draft and issue new or revised letters', approval: true, available: false },
  { id: 'calendar.internal', group: 'Calendar and meetings', label: 'Organize internal events and meetings', approval: false, available: false },
  { id: 'calendar.notify_staff', group: 'Calendar and meetings', label: 'Send event notices to selected staff', approval: false, available: false },
  { id: 'calendar.publish', group: 'Calendar and meetings', label: 'Publish parent-facing events', approval: true, available: false },
  { id: 'calendar.school_dates', group: 'Calendar and meetings', label: 'Publish changes to school dates and deadlines', approval: true, available: false },
  { id: 'minutes.manage', group: 'Calendar and meetings', label: 'Record attendees, minutes, attachments and action items', approval: false, available: false },
  { id: 'minutes.export', group: 'Calendar and meetings', label: 'Print or export working minutes', approval: false, available: false },
  { id: 'minutes.finalize', group: 'Calendar and meetings', label: 'Finalize official meeting minutes', approval: true, available: false },
  { id: 'announcements.reminder', group: 'Parent communication', label: 'Send approved event reminders to a class or grade', approval: false, available: false },
  { id: 'announcements.group', group: 'Parent communication', label: 'Send a free-form announcement to a class or grade', approval: true, available: false },
  { id: 'announcements.schoolwide', group: 'Parent communication', label: 'Send schoolwide parent announcements', approval: true, available: false },
  { id: 'announcements.correct', group: 'Parent communication', label: 'Send a correction to a parent announcement', approval: true, available: false },
  { id: 'staff.directory', group: 'Staff and attendance', label: 'View the limited staff directory', approval: false, available: false },
  { id: 'attendance.learner_reports', group: 'Staff and attendance', label: 'View and print learner attendance summaries', approval: false, available: false },
  { id: 'attendance.staff_reports', group: 'Staff and attendance', label: 'View staff attendance summaries', approval: false, available: false },
] as const;

export type SecretaryActivity = (typeof secretaryActivities)[number];
export type SecretaryActivityId = SecretaryActivity['id'];
export type SecretaryActivityMode = 'direct' | 'review' | 'automatic';
export type SecretarySelections = Partial<Record<SecretaryActivityId, SecretaryActivityMode>>;
export type SecretaryActivityGrants = Partial<Record<SecretaryActivityId, {
  mode: SecretaryActivityMode;
  grantedById: string;
}>> & { admissionsRosterRevoked?: true };

export function secretaryActivityDenial(activityId: SecretaryActivityId) {
  const activity = secretaryActivities.find(({ id }) => id === activityId);
  return activity
    ? `You are not allowed to ${activity.label[0].toLowerCase()}${activity.label.slice(1)}.`
    : 'You are not allowed to perform this activity.';
}

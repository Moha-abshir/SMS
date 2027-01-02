import {
  DEFAULT_NAVIGATION_GROUP_ORDER,
  getNavigationGroupOrder,
  type NavigationGroup,
} from '../../lib/navigationOrder';

export type GuideCategory = 'Getting Started' | NavigationGroup | 'Account & Notifications';

export interface GuideUserContext {
  roleName: string;
  delegatedPermissions: string[];
  isClassTeacher: boolean;
  isStandIn?: boolean;
  hasSubjectAllocations: boolean;
  hasCatAssignment: boolean;
  isLowerPrimaryOrPP: boolean;
}

export interface GuideTopic {
  id: string;
  path?: string;
  title: string;
  summary: string;
  category: GuideCategory;
  badge?: string;
  prerequisites?: string[];
  steps: string[];
  notes?: string[];
  keywords: string[];
}

export const GUIDE_CATEGORY_ORDER: readonly GuideCategory[] = [
  'Getting Started',
  ...DEFAULT_NAVIGATION_GROUP_ORDER,
  'Account & Notifications',
];

export function getGuideCategoryOrder(
  roleName: string | undefined | null,
): readonly GuideCategory[] {
  return ['Getting Started', ...getNavigationGroupOrder(roleName), 'Account & Notifications'];
}

export function formatGuideRoleTitle(roleName: string | undefined | null): string {
  switch (roleName) {
    case 'HEAD_TEACHER':
      return 'Head Teacher';
    case 'DEPUTY_HEAD':
    case 'DEPUTY_HEAD_TEACHER':
      return 'Deputy Head';
    case 'DOS':
      return 'Director of Studies';
    case 'BURSAR':
      return 'Bursar';
    case 'SECRETARY':
      return 'Secretary';
    case 'TEACHER':
      return 'Teacher';
    default:
      return 'Staff';
  }
}

export function getGuideTopicsForUser(ctx: GuideUserContext): GuideTopic[] {
  const role = ctx.roleName || '';
  const isHeadTeacher = role === 'HEAD_TEACHER';
  const isDeputy = role === 'DEPUTY_HEAD' || role === 'DEPUTY_HEAD_TEACHER';
  const isDos = role === 'DOS';
  const isBursar = role === 'BURSAR';
  const isSecretary = role === 'SECRETARY';
  const isTeacher = role === 'TEACHER';
  const isOfficeSupport = isBursar || isSecretary;

  const hasDelegated = (code: string) => ctx.delegatedPermissions.includes(code);
  const canReviewAdmissions = isHeadTeacher || hasDelegated('admissions:review');
  const canCreateStudents = isHeadTeacher || isSecretary || hasDelegated('students:create');
  const canSeeAttendanceOversight = isHeadTeacher || isDeputy || hasDelegated('attendance:oversight');
  const canManageAllocations = isDeputy || hasDelegated('allocations:manage');
  const canManageTimetable = isDeputy || hasDelegated('timetable:manage');
  const canManageInventory = isDeputy || hasDelegated('inventory:manage');
  const canManageLeave = isDeputy || hasDelegated('leave:manage');
  const canViewFinance = isHeadTeacher || isBursar || hasDelegated('finance:view');
  const canRecordPayments = isHeadTeacher || isBursar || hasDelegated('finance:record_payment');
  const canReadFinanceReports = isHeadTeacher || isBursar || hasDelegated('finance:reports_read');
  const canSendParentSms = isHeadTeacher || isSecretary || hasDelegated('parent_sms:send');
  const canReadVisitors = isHeadTeacher || isSecretary || hasDelegated('visitors:read');
  const canReviewMarks = isDos || isDeputy || hasDelegated('marks:review');
  const canViewSchoolResults = isHeadTeacher || isDeputy || isDos || hasDelegated('results:schoolwide');
  const isSchoolwideExamRole = isDos || isHeadTeacher || isDeputy;

  const topics: GuideTopic[] = [];

  // ── GETTING STARTED (OVERVIEW DASHBOARD PER ROLE) ──────────────────────────
  if (isHeadTeacher) {
    topics.push({
      id: 'overview',
      path: '/overview',
      title: 'Overview Dashboard',
      summary: 'View a live snapshot of school enrollment, daily attendance, active staff, term fee collections, pending leadership approvals, and quick shortcuts.',
      category: 'Getting Started',
      prerequisites: [
        'If school branding or the active term looks incomplete, configure them first in School Settings.',
        'Attendance Today shows 0% (Roll call pending today) until assigned Class Teachers submit their daily registers.',
        'Pending Head Teacher Actions appear automatically when the Secretary submits a learner admission or transfer request, when the Bursar requests a fee carry-forward, or when Grade 9 learners are held in Pending Graduation; you also receive in-app notifications for admissions, transfers, carry-forwards, fee waivers, and above-threshold expense vouchers.',
      ],
      steps: [
        'Open Overview at the top of the sidebar (your default landing page after signing in).',
        'Check the four live metrics across the summary ribbon: Active Learners, Attendance Today (with absent count), Active Staff, and Term Fee Collection (percentage collected and KES outstanding).',
        'Whenever the amber Pending Head Teacher Actions box appears, click any action button to jump straight to Admissions awaiting approval, Transfer requests awaiting approval, Fee Carry-Forward requests awaiting decision, or Grade 9 learners pending graduation clearance.',
        'Under Executive Shortcuts & Governance, click Admit New Learner, Official Letterhead, or School Profile Settings for common leadership tasks.',
        'Use the bottom navigation cards to jump directly to Staff Management, Daily Attendance, Schoolwide Results, or Fee Accounts.',
      ],
      notes: [
        'The Pending Head Teacher Actions panel stays hidden when there are no pending admissions, transfers, carry-forwards, or graduations.',
        'Pending fee waivers and expense vouchers above your configured approval threshold notify you via the Notifications bell and open directly to Waiver approvals or Pending approval expenses.',
      ],
      keywords: ['overview', 'dashboard', 'home', 'head teacher', 'pending actions', 'shortcuts', 'attendance', 'fee collection'],
    });
  } else if (isDeputy) {
    topics.push({
      id: 'overview',
      path: '/overview',
      title: 'Overview Dashboard',
      summary: 'Monitor daily attendance compliance, staff allocations, inventory checkouts, and staff on leave, with shortcuts to your operational workspaces.',
      category: 'Getting Started',
      prerequisites: [
        'If Staff Allocations shows 0, wait for the Head Teacher or Secretary to invite teachers and register subjects, then assign classes and subjects in Class & Teacher Allocations.',
        'Attendance Today shows 0% until Class Teachers submit their daily registers; if any class misses dismissal by 90 minutes, you receive a "Class register overdue" notification.',
        'Asset Checkouts and Staff on Leave update automatically as you record checkouts in School Inventory and leave-out slips in Teacher Leave-Outs.',
      ],
      steps: [
        'Open Overview at the top of the sidebar to check the active term, academic year, and today’s date.',
        'Click any of the four metric tiles to jump straight to Attendance Today, Staff Allocations, Asset Checkouts (highlights overdue returns), or Staff on Leave.',
        'Use Operational Management Workspaces to open Attendance Oversight, Teacher Leave-Outs, Class & Teacher Allocations, or School Inventory.',
        'Use the bottom academic shortcuts to open School Timetable, Schoolwide Results, or subject performance views.',
      ],
      notes: [
        'After the Head Teacher runs Year-End Promotion, you receive an "Assign class teachers for new year" notification prompting you to confirm new-year class teacher assignments.',
      ],
      keywords: ['overview', 'dashboard', 'home', 'deputy head', 'attendance', 'allocations', 'inventory', 'leave-outs'],
    });
  } else if (isDos) {
    topics.push({
      id: 'overview',
      path: '/overview',
      title: 'Overview Dashboard',
      summary: 'Track active examination series, session progress, marksheet submissions, verification counts, and school mean scores — or CAT metrics when no exam is active.',
      category: 'Getting Started',
      prerequisites: [
        'Ensure the Head Teacher has set the active term in School Settings and the Deputy Head has assigned Class and Subject Teachers in Class & Teacher Allocations before scheduling exams.',
        'If Exam Series shows 0 and School Mean shows Pending, create and publish an examination in Exam Timetabling.',
        'Check back here as teachers submit marksheets and Class Teachers forward classes; once the Deputy Head deploys results, you receive an "Examination results deployed" notification.',
      ],
      steps: [
        'Open Overview at the top of the sidebar to view the Academic Operations Center.',
        'Use the Exam selector in the header to switch between All Exams or any individual examination (Active, Done, or DRAFT).',
        'Review the five-slot analytical ribbon showing Exam Series, Session Progress, Marksheets In, Verification counts, and School Mean (or CAT metrics when no exam is active).',
        'Use Examination & Academic Operations Modules to open Exam Timetabling, Marking Allocations, Exam Mark Review, or Schoolwide Results.',
      ],
      notes: [
        'The top metric ribbon switches automatically between Exam metrics and CAT metrics depending on whether an examination is active for the selected scope.',
      ],
      keywords: ['overview', 'dashboard', 'home', 'dos', 'director of studies', 'exam series', 'marksheets', 'school mean', 'cats'],
    });
  } else if (isBursar) {
    topics.push({
      id: 'overview',
      path: '/overview',
      title: 'Finance Dashboard',
      summary: 'Monitor today’s, weekly, monthly, and term fee collections, outstanding balances, expenses, net position, and pending Secretary intake submissions.',
      category: 'Getting Started',
      prerequisites: [
        'The Head Teacher must set the current academic year/term in School Settings and save Fee Structures for the active term; you receive an in-app notification ("Academic period updated" or "Fee structures updated") when either changes.',
        'If Recent fee payments or Recent expenses displays "No records in this period.", no transactions have been recorded yet for the selected academic year and term.',
        'When the Secretary submits an office fee payment handover, an amber badge count appears on the Fee intake review shortcut and you receive a "Payment intake awaiting review" notification.',
      ],
      steps: [
        'Open Overview at the top of the sidebar to view the Finance Dashboard.',
        'Use the primary Finance shortcuts to jump directly to Record fee payment, Record expense, Find learner balance, or View reports.',
        'Use the secondary shortcuts below to open Fee intake review (with live pending count), Outstanding fees, Non-fee income, Fee structures, or Finance audit.',
        'Switch the Academic year or Term (or select All terms) in the filter bar and click Refresh data whenever you want fresh totals.',
        'Review the eight Financial position cards: Today’s fee collections, This week, This month, Selected period collections, Outstanding fees, Learners with balances, Total expenses, and Income less expenses.',
        'Check Recent fee payments and Recent expenses at the bottom, or click View history on either panel to open the full ledger.',
      ],
      notes: [
        'Calendar totals (Today, This week, This month) use East Africa Time (Nairobi) within the selected academic period.',
        'Total expenses and Income less expenses count approved, non-voided expenses only — vouchers awaiting Head Teacher approval or declined are excluded.',
        'Voided expenses remain visible in Recent expenses labelled "Voided" for transparency.',
      ],
      keywords: ['overview', 'finance dashboard', 'bursar', 'collections', 'outstanding fees', 'expenses', 'net position', 'pending intakes'],
    });
  } else if (isSecretary) {
    topics.push({
      id: 'overview',
      path: '/overview',
      title: 'School Office Overview',
      summary: 'Track your submitted learner admissions (Awaiting review, Admitted, Rejected) and jump quickly into all front-office workflows.',
      category: 'Getting Started',
      prerequisites: [
        'If the top admission summary counters all show 0 and Recent admissions shows "You have no admission submissions yet.", those counters track only single learner applications you personally submitted in Admissions (learners added by another account or via bulk import do not appear there).',
        'Whenever the Head Teacher reviews one of your submitted applications, you receive an in-app notification ("Admission approved" or "Admission declined") and the counters update automatically.',
      ],
      steps: [
        'Open Overview at the top of the sidebar to view the School Office dashboard and today’s date.',
        'Check the admission summary bar for counts of your personal submissions that are Awaiting review, Admitted, or Rejected.',
        'Click any card under Office shortcuts to jump straight to Admissions & Learners, My Submissions, Staff & Subjects, Fee Enquiries & Payment Intake, School Events, Visitor Logbook, or Parent Communication.',
        'Scroll to Recent admissions at the bottom to check the status of your four most recent learner applications.',
      ],
      notes: [
        'If the Deputy Head allocates you teaching subjects or a stand-in class cover, additional teaching pages appear automatically under Classes & Teaching and Class & Subject Exams in your sidebar.',
      ],
      keywords: ['overview', 'school office', 'secretary', 'awaiting review', 'admitted', 'rejected', 'shortcuts', 'recent admissions'],
    });
  } else if (isTeacher) {
    topics.push({
      id: 'overview',
      path: '/overview',
      title: 'Overview Dashboard',
      summary: 'Check your Class Teacher assignment, daily roll-call status, stand-in class cover alerts, marksheet progress, and assigned teaching subjects.',
      category: 'Getting Started',
      prerequisites: [
        'If My Teaching Allocations & Learning Areas says "No subject allocations assigned yet. Please contact the Deputy Head.", wait for the Deputy Head to assign your class or subjects in Class & Teacher Allocations. You will receive a "Class teacher assigned" or "Subject allocated" notification once assigned.',
        'If Marksheets shows 0/0 Done (No active papers), wait for the Director of Studies to publish an examination timetable; you will receive an "Exam timetable published" notification when marking opens.',
        'If you are assigned to cover for a colleague on leave, you will receive a "Class cover assigned" notification and an amber cover strip will appear on this page.',
      ],
      steps: [
        'Open Overview at the top of the sidebar to view your role badge (Class Teacher or Subject Specialist), active term, and today’s date.',
        'If an amber Marksheet(s) Unlocked banner appears at the top, click Review & Fix to jump directly to Marksheet Entry and correct the returned marksheet.',
        'Review the summary ribbon showing Roll Call Taken / Pending Roll Call, enrolled learner count, Marksheets Done, and Teaching Allocations.',
        'If you are standing in for an absent Class Teacher, use the amber Covering [Class] bar to open Take Register / View Register or Learners for that class.',
        'Use the Class Operations buttons to open Take Daily Register / View Class Register, Enter Marks, Class Learners, or My Timetable (for Grades 4–9 allocations).',
        'Review My Teaching Allocations & Learning Areas below and click Marksheet on any row to jump directly to Marksheet Entry.',
      ],
      notes: [
        'The My Timetable button is hidden for self-contained Playgroup–Grade 3 Class Teachers who manage their own full-day schedule.',
        'While you are on approved leave, this dashboard is paused and you see the standalone On Approved Leave screen until the Deputy Head marks you returned.',
      ],
      keywords: ['overview', 'dashboard', 'home', 'teacher', 'class teacher', 'subject specialist', 'stand-in', 'allocations', 'marksheets'],
    });
  }

  // ── STUDENTS ────────────────────────────────────────────────────────────────
  if (canReviewAdmissions || canCreateStudents) {
    const isSecretaryOnly = isSecretary && !canReviewAdmissions;
    const isDelegatedCreateOnly = !isHeadTeacher && !isSecretary && !canReviewAdmissions;
    topics.push({
      id: 'admissions',
      path: '/admissions',
      title: isSecretary ? 'Admissions' : 'Admissions & Students',
      summary: isSecretaryOnly
        ? 'Browse the active learner roster, submit single learner admissions or Excel bulk imports, edit learner/guardian contacts, request transfers, and check archived records.'
        : isDelegatedCreateOnly
          ? 'Browse the active learner roster, edit learner and guardian contacts, register new learners, run Excel bulk imports, and view archived learners.'
          : 'Admit or bulk-import learners immediately, approve or reject Secretary admission and transfer requests, transfer or expel learners with optional fee clearance, and manage guardian links.',
      category: isSecretary ? 'School Administration' : 'Students',
      badge: !isHeadTeacher && !isSecretary ? 'Delegated' : undefined,
      prerequisites: isSecretaryOnly
        ? [
            'Single learner admissions and learner transfer requests you submit require Head Teacher approval before taking effect. You will receive an in-app notification ("Admission approved", "Admission declined", "Transfer request approved", or "Transfer request declined") as soon as the Head Teacher decides.',
            'Excel Bulk Import (20 or more valid rows) activates imported learners immediately without waiting for Head Teacher approval.',
          ]
        : isDelegatedCreateOnly
          ? [
              'This page appears in your sidebar once the Head Teacher grants you Admit & Import Learners permission in Staff Permissions (you receive a "Your Account Permissions Were Updated" notification).',
            ]
          : [
              'Whenever the Secretary submits a learner admission or transfer request, you receive an in-app notification ("Admission awaiting approval" or "Transfer request awaiting approval") linking straight to Pending Approvals or Pending Transfers.',
              'If no applications or transfer requests are waiting, those tabs display "No pending admissions awaiting review." or "No transfer requests are awaiting approval.".',
              'Approving an admission or completing a transfer/expulsion automatically notifies the affected Class Teacher (or active stand-in) with "Learner added to your class" or "Class roster updated".',
            ],
      steps: isSecretaryOnly
        ? [
            'Open Admissions under School Administration in the sidebar.',
            'On the Active Roster tab, click any class card (grouped by ECDE / Pre-Primary, Lower Primary, Upper Primary, and Junior Sec) or use the search box to find learners by name, assessment number, or parent name; click All classes to return to the class grid.',
            'Click Edit on any learner row to update learner names or primary guardian contact details and click Save changes (guardian contact edits apply to all siblings linked to that guardian).',
            'To admit one learner, open the New Learner Admission tab, fill in learner details (KNEC Assessment Number is required for Grade 4 and above), link an existing guardian by searching name/ID/phone or enter a new primary guardian, and click Submit for Head Teacher Approval.',
            'To bulk import 20 or more learners at once, click Excel Template to download the .xlsx file, fill at least 20 valid learner rows (reusing the same Guardian ID for siblings), upload it in Bulk Excel Import, review any warnings, click Start Import, and wait until the progress bar reaches 100% before clicking Done.',
            'To request a learner transfer, open the learner in Active Roster, click Request Transfer, enter optional Destination School and required Reason for Transfer, and click Submit Transfer Request.',
            'Check the My Submissions tab (with Refresh buttons) to track your admission submissions and transfer requests, and check Transferred & Expelled to browse archived learners.',
          ]
        : isDelegatedCreateOnly
          ? [
              'Open Admissions & Students under Students in the sidebar.',
              'Use Active Roster to browse classes, search learners, and click Edit to update learner names or primary guardian contact details.',
              'Use New Learner Admission to register a single learner and link or create their primary guardian.',
              'Use Excel Template and Bulk Excel Import to upload at least 20 valid learner rows in an .xlsx file and wait until the progress bar reaches 100% before clicking Done.',
              'Open Transferred & Expelled to inspect archived learners by status.',
            ]
          : [
              'Open Admissions & Students under Students in the sidebar.',
              'On Active Roster, click any class card or search by learner name, assessment number, or parent name; click Edit on a row to update learner or guardian details (as Head Teacher you can also update National ID / Guardian ID or click Link to a different existing guardian).',
              'To admit one learner immediately, open New Learner Admission, enter learner details (KNEC Assessment Number is required for Grade 4 and above) and guardian details, and click Complete Student Admission.',
              'To bulk import 20 or more learners, click Excel Template, fill at least 20 valid learner rows in the .xlsx workbook, upload it in Bulk Excel Import, review warnings, click Start Import, and wait until 100% before clicking Done.',
              'Open Pending Approvals to review Secretary-submitted admissions: click Approve to enroll immediately, or click Reject, enter a Reason for Rejection, and click Confirm Rejection.',
              'Open Pending Transfers to review Secretary-submitted transfer requests: click Approve Transfer to proceed through fee clearance, or click Decline, enter a reason, and click Confirm Decline.',
              'To transfer or expel an active learner directly from Active Roster, click Transfer or Expel (expulsion requires Expulsion Reason / Board Resolution). If the learner has an unpaid fee balance, choose either Yes, continue with balance or No, clear exact balance first (Cash or M-Pesa — non-reversible, prints an official receipt) before confirming.',
              'Open Transferred & Expelled to search or filter archived learners by All, Transferred, Expelled, Pending Graduation, or Graduated.',
            ],
      notes: [
        'Bulk Excel Import requires at least 20 valid learner rows (use New Learner Admission for fewer than 20) and locks actions while running — do not close or refresh the browser tab until Import finished appears.',
        'KNEC Assessment Number is required only for learners placed in Grade 4 and above.',
        'Settling an outstanding fee balance during transfer or expulsion is recorded as a permanent, non-reversible fee payment and immediately opens a printable A4 receipt.',
        'Changing a guardian’s National ID or re-linking a learner to a different guardian is restricted to the Head Teacher.',
      ],
      keywords: ['admissions', 'admit learner', 'student', 'learner', 'excel', 'xlsx', 'bulk import', 'pending approvals', 'pending transfers', 'my submissions', 'transfer', 'expel', 'edit learner', 'relink guardian', 'archived'],
    });
  }

  if (canSeeAttendanceOversight) {
    const canSmsFromAttendance = isHeadTeacher || canSendParentSms;
    topics.push({
      id: 'attendance-oversight',
      path: '/attendance',
      title: 'Attendance Oversight',
      summary: canSmsFromAttendance
        ? 'Monitor daily register submissions across every class (read-only), inspect submitted registers and absence reasons, and send single or bulk absence SMS alerts to parents.'
        : 'Monitor daily register compliance across every class (read-only), inspect submitted registers, and review absent learners and teacher-recorded absence reasons.',
      category: 'Students',
      badge: !isHeadTeacher && !isDeputy ? 'Delegated' : undefined,
      prerequisites: [
        'Assigned Class Teachers (or their active stand-in covers) must submit daily roll calls in Daily Class Register before class cards change from Pending (Awaiting roll call submission) to Submitted.',
        ...(isHeadTeacher
          ? [
              'Every academic school day at 2:00 PM, you receive automatic in-app notifications if any class has not completed today’s register ("Class register not completed") or if absent learners are still awaiting parent SMS ("Absent learners awaiting parent SMS").',
              'If a bulk absence SMS attempt fails, you receive an "Attendance messages need attention" notification linking back to that date.',
            ]
          : isDeputy
            ? [
                'Every academic school day, if a class with active learners still has not submitted its register 90 minutes after school dismissal, you receive a "Class register overdue" notification, followed by "Overdue register submitted" once the teacher submits.',
              ]
            : ['Check this page during the school day to track which classes have submitted roll call.']),
      ],
      steps: [
        'Open Attendance Oversight under Students in the sidebar.',
        'Choose a date using the Previous Day / Next Day arrows, the calendar picker, typing DD/MM/YY and pressing Enter, or clicking Today.',
        'Review the four summary cards: Registers submitted, Present, Absent, and Attendance rate.',
        'On the Class Registers tab, click Inspect Register on any Submitted class card to review the locked roll call, search learners, and read teacher-recorded Absence Reasons; click Close Inspection when done.',
        'Switch to the Absentee Parents tab and filter by All, Unnotified, or SMS Sent to inspect absent learners, their recorded absence reasons, guardian contacts, and SMS delivery status.',
        ...(canSmsFromAttendance
          ? [
              'Click Send SMS (or Resend) on an individual learner row to notify their parent, or click Notify All Absent in the header and confirm to send absence SMS alerts to all unnotified parents for that date.',
            ]
          : [
              'Contact the Head Teacher (or ask for Parent Communication SMS permission to be delegated) if parent absence SMS alerts need to be dispatched.',
            ]),
      ],
      notes: [
        'Attendance Oversight is strictly read-only — only the assigned Class Teacher or active stand-in cover can submit a daily register.',
        ...(canSmsFromAttendance
          ? [
              'When clicking Notify All Absent, the confirmation dialog warns you if any unnotified learners have absence reasons recorded so you can review them before sending.',
              'Send SMS is disabled for any learner whose primary guardian has no phone number on file.',
            ]
          : [
              'Send SMS and Notify All Absent buttons remain hidden unless the Head Teacher delegates Parent Communication (SMS) permission to your account.',
            ]),
      ],
      keywords: ['attendance oversight', 'register', 'roll call', 'inspect register', 'absent', 'present', 'absence reason', 'notify all absent', 'send sms', 'overdue'],
    });
  }

  // ── CLASSES & TEACHING ──────────────────────────────────────────────────────
  if (canManageAllocations) {
    topics.push({
      id: 'allocations',
      path: '/allocations',
      title: 'Class & Teacher Allocations',
      summary: 'Assign one Class Teacher to each class (Playgroup–Grade 9), allocate certified Subject Teachers for Grades 4–9, and view registered CBC learning areas.',
      category: 'Classes & Teaching',
      badge: !isDeputy ? 'Delegated' : undefined,
      prerequisites: [
        'The Head Teacher (or Secretary for teaching staff) must invite and activate staff accounts in Staff Management / Staff & Subjects and record each teacher’s certified teaching subjects before they can be allocated to Grades 4–9 subjects.',
        'If a Bursar or Secretary will teach subjects or act as a Grades 4–9 Class Teacher, the Head Teacher must first add certified subjects to their profile in Staff Management.',
        'School subjects must be registered in Staff Management / Staff & Subjects — Section 3 on this page is a read-only directory.',
        'After the Head Teacher runs Year-End Promotion in School Settings, all classes are automatically unlinked and you receive an "Assign class teachers for new year" notification; previous-year Class Teachers appear here as one-click Suggested assignments.',
      ],
      steps: [
        'Open Class & Teacher Allocations under Classes & Teaching in the sidebar.',
        'In 1. Class Teacher Assignments, open the -- Assign Class Teacher -- searchable dropdown on any class row, search for a teacher, and select them to save immediately (or choose -- Unassign / None -- to clear).',
        'After a year-end promotion, review any Suggested badge in Current Assigned Class Teacher and click Assign to confirm the carried-forward teacher in one click, or pick another teacher.',
        'In 2. Subject Teacher Allocations (Grades 4–9), click Allocate on any grade card to open its subject allocation slide-over panel.',
        'Filter subjects inside the slide-over using Search subject or code... or All / Allocated / Pending, then pick a certified teacher from -- Choose Teacher -- for each learning area (click the trash icon to clear an allocation).',
        'Click Done (or X / Escape) to close the slide-over and check that every Grades 4–9 card shows Complete before generating the School Timetable.',
        'Scroll to 3. Registered CBC Learning Areas to inspect all registered subjects and codes grouped by school level (read-only).',
      ],
      notes: [
        'One class per teacher: once a teacher is assigned as Class Teacher, they automatically disappear from all other classes’ Class Teacher dropdowns until unassigned.',
        'Playgroup, PP1, PP2, and Grades 1–3 are self-contained (Auto-All Subjects): assigning a Class Teacher automatically covers all subjects for that class, hides them from Grades 4–9 subject dropdowns, and excludes them from School Timetable generation.',
        'Special and office roles (Head Teacher, Deputy Head, Director of Studies, Bursar, and Secretary) cannot be assigned as Class Teachers of Playgroup–Grade 3 — they may only serve as Grades 4–9 Class Teachers or teach Grades 4–9 subjects they are certified for.',
        'A teacher who already teaches Grades 4–9 subjects cannot be assigned as a Playgroup–Grade 3 Class Teacher until those Grades 4–9 allocations are reassigned.',
        'Assigning or removing a Class Teacher or Subject Teacher immediately sends them an in-app notification ("Class teacher assigned", "Class teacher assignment ended", "Subject allocated", or "Subject allocation ended").',
      ],
      keywords: ['allocation', 'class teacher', 'subject teacher', 'assign', 'unassign', 'certified', 'self-contained', 'bursar', 'secretary', 'year-end', 'learning areas'],
    });
  }

  const showTimetableTopic =
    canManageTimetable ||
    (isTeacher && !(ctx.isClassTeacher && ctx.isLowerPrimaryOrPP)) ||
    ((isHeadTeacher || isDos || isOfficeSupport) && (ctx.isClassTeacher || ctx.hasSubjectAllocations) && !(ctx.isClassTeacher && ctx.isLowerPrimaryOrPP));

  if (showTimetableTopic) {
    topics.push({
      id: 'timetable',
      path: '/timetable',
      title: canManageTimetable ? 'School Timetable' : 'My Timetable',
      summary: canManageTimetable
        ? 'Configure bell schedules, breaks, Friday Jummah, co-curricular slots, and weekly lesson counts for Grades 4–9, generate or regenerate timetables, swap lessons safely, and print A4 schedules.'
        : 'View and print your personal weekly teaching schedule across Grades 4–9 once the Deputy Head has generated the term timetable.',
      category: 'Classes & Teaching',
      badge: canManageTimetable ? (!isDeputy ? 'Delegated' : undefined) : 'Read-only',
      prerequisites: canManageTimetable
        ? [
            'Every subject in Grades 4 through 9 must have a certified Subject Teacher assigned in Class & Teacher Allocations before the timetable unlocks; otherwise this page shows "Class & Subject Allocations Required" with a list of pending or uncertified subjects and a Go to Teacher Allocations button.',
            'Before generating the first timetable of a term, this page shows "Configure School Timetable Schedule" with a Launch Setup Wizard button.',
            'There is no automatic notification when allocations finish — open School Timetable once all Grades 4–9 cards show Complete in Class & Teacher Allocations.',
          ]
        : [
            'Wait for the Deputy Head to assign your Grades 4–9 subjects in Class & Teacher Allocations ("Subject allocated" notification) and generate the timetable for the active term.',
            'If no timetable is shown yet, the page asks you to wait for the Deputy Head Teacher to configure it. You will automatically receive an in-app notification ("Your timetable was updated") as soon as it is generated, and "Lesson times changed" whenever one of your lessons is swapped.',
            'Playgroup–Grade 3 self-contained Class Teachers do not use My Timetable because they manage their own full-day class schedule.',
          ],
      steps: canManageTimetable
        ? [
            'Open School Timetable under Classes & Teaching in the sidebar and click Launch Setup Wizard (or Edit Schedule Settings to adjust an existing setup).',
            'In Step 1 (Hours & Days), pick Active School Days, set First Lesson Start Time, Lesson Duration, and Lessons per Day — or tick Separate durations by level to configure Upper Primary (Grades 4–6) and Junior School (Grades 7–9) bell lengths independently — then click Next Step.',
            'In Step 2 (Breaks & Jumuaa), configure Daily Break Intervals (Add Break or delete), enable/configure Friday Jummah Prayer Routine, optionally add Co-Curricular / Fixed Activity Slots for specific periods and grades, verify the calculated dismissal time (must finish by 8:00 PM), and click Next Step.',
            'In Step 3 (Subject Lessons), switch across Grades 4–9 tabs and set each subject’s Single (1x) and Double (2x) lesson counts while keeping within the Weekly Capacity banner, then click Next Step.',
            'In Step 4 (Constraints & Generate), set Max Consecutive Lessons and click Save Settings (to store without regenerating) or Generate Timetable (saves settings and opens generation).',
            'In the Authorize School Timetable Generation modal, enter your account password in Confirm System Password and click Authorize & Generate (this publishes the schedule immediately and replaces any previous term schedule).',
            'Inspect any unplaced periods or scheduling notices and Load Summary if shown, then browse schedules using Class Timetables (Select Grade) and Teachers Timetables (Select Teacher).',
            'To swap lessons within a class, click any lesson on Class Timetables (or click a lesson on Teachers Timetables to jump to its class pre-selected) to inspect color-coded badges — green Safe, amber Caution, red Clash, or red Locked — and click a target lesson to swap (if Clash is clicked, choose Revert to Previous Schedule or Swap Anyway).',
            'Click A4 Print Preview to review the landscape timetable and click Print Timetable to print or save as PDF.',
          ]
        : [
            'Open My Timetable under Classes & Teaching in the sidebar (or click a "Your timetable was updated" or "Lesson times changed" notification).',
            'Check the academic year, term, and your total weekly teaching lessons in the header.',
            'Review your weekly lessons across Monday–Friday, including class names, start/end times, double-lesson tags (Double (1/2) / Double (2/2)), breaks, and Free periods.',
            'If you teach both Upper Primary and Junior School under separate bell lengths, read your schedule in the Chronological Daily Timeline sorted by exact clock time.',
            'Click A4 Print Preview and then Print Timetable to print or save a clean landscape copy.',
          ],
      notes: canManageTimetable
        ? [
            'Playgroup–Grade 3 classes are self-contained and excluded from School Timetable generation.',
            'There is no separate Publish button: clicking Authorize & Generate immediately publishes the timetable and notifies every affected teacher ("Your timetable was updated"); swaps notify affected teachers with "Lesson times changed".',
            'Double lessons always move together as a 2-period pair — you cannot swap a single lesson into half of a double lesson (marked Locked).',
            'When Separate durations by level is enabled, clash checks verify exact clock-time overlap across both Upper Primary and Junior School bell schedules.',
            'If you click Save Settings after changing bell times without regenerating, an amber banner warns you to regenerate before the new bell times apply.',
          ]
        : [
            'My Timetable is read-only; contact the Deputy Head if a lesson needs to be swapped or adjusted.',
          ],
      keywords: ['timetable', 'my timetable', 'school timetable', 'generate', 'wizard', 'bell times', 'separate durations', 'jummah', 'co-curricular', 'double lesson', 'swap', 'clash', 'print'],
    });

    if (
      canManageTimetable &&
      (isDeputy || ((ctx.isClassTeacher || ctx.hasSubjectAllocations) && !ctx.isLowerPrimaryOrPP))
    ) {
      topics.push({
        id: 'my-timetable',
        path: '/my-timetable',
        title: 'My Timetable',
        summary: 'View and print your own personal weekly teaching schedule directly without browsing all classes in School Timetable.',
        category: 'Classes & Teaching',
        badge: 'Read-only',
        prerequisites: [
          'You must have at least one Grades 4–9 subject allocated to you in Class & Teacher Allocations and a generated School Timetable for the active term.',
          'Whenever the School Timetable is regenerated or one of your lessons is swapped, this personal view updates automatically (and sends you "Your timetable was updated" or "Lesson times changed").',
        ],
        steps: [
          'Open My Timetable under Classes & Teaching in the sidebar.',
          'Review your assigned lessons across Monday–Friday (shown as a period grid, or as a Chronological Daily Timeline if you teach both Upper Primary and Junior School under separate bell lengths).',
          'Click A4 Print Preview and then Print Timetable to print or save a clean copy.',
        ],
        notes: [
          'My Timetable is read-only even for the Deputy Head so you cannot accidentally swap lessons while checking your own schedule — use School Timetable for edits and swaps.',
        ],
        keywords: ['my timetable', 'personal schedule', 'deputy', 'print', 'lessons'],
      });
    }
  }

  if (ctx.isClassTeacher) {
    topics.push({
      id: 'class-register',
      path: '/class-register',
      title: 'Daily Class Register',
      summary: ctx.isStandIn
        ? 'Take and submit daily Present/Absent roll call for your assigned or covered class, record optional absence reasons, and review attendance history.'
        : 'Take and submit the daily Present/Absent roll call for your assigned class, record optional absence reasons for the Head Teacher, and review attendance history.',
      category: 'Classes & Teaching',
      badge: ctx.isStandIn ? 'Stand-In Cover' : 'Class Teacher',
      prerequisites: [
        'The Deputy Head must assign you as a Class Teacher in Class & Teacher Allocations ("Class teacher assigned" notification) or as a stand-in cover in Teacher Leave-Outs ("Class cover assigned" notification with an Open register button); otherwise this page is hidden from your sidebar.',
        'Learners appear once admitted and active in your class (you receive "Learner added to your class" when a learner joins and "Class roster updated" when one leaves).',
        'If today’s register has not been submitted by school dismissal time, you automatically receive a "Class register overdue" notification with a Submit register button linking directly to that date.',
      ],
      steps: [
        'Open Daily Class Register under Classes & Teaching in the sidebar (or click Submit register / Open register from a notification).',
        'If you are covering another class as a stand-in teacher, confirm the amber Standing In badge and use the class switcher buttons at the top if you have more than one class.',
        'On the Roll Call tab, optionally click All Present or use Filter student... and the All / Present / Absent filter pills to review your roster (every learner defaults to Present).',
        'Mark each absent learner as Absent and optionally enter an explanation in Optional reason for absence (up to 500 characters — shared with the Head Teacher in Attendance Oversight).',
        'Verify the Total, Present, and Absent counts, then click Submit Register (or Submit on mobile) to save and permanently lock the day’s roll call.',
        'Switch to the History tab to inspect Total Roll Calls, Overall Attendance Rate, Chronic Absenteeism Flags (below 85% across at least 3 days), and per-learner attendance totals.',
      ],
      notes: [
        'Submitting a register locks it immediately (Submitted & Locked, Read-Only) — submitted registers cannot be edited or resubmitted.',
        'Unsaved marks and absence reasons auto-save locally in your browser (Draft Restored badge, with Reset if you want to discard), so refreshing before submitting will not lose your work.',
        'There is no manual date picker: this page always opens today’s date, and only opens a past date when opened from a "Class register overdue" notification.',
        'On school days at 2:00 PM the Head Teacher is notified of pending registers; at dismissal you receive "Class register overdue"; 90 minutes after dismissal the Deputy Head is alerted.',
        'While you are on approved leave, your stand-in teacher submits the register for your class and your own portal is locked until the Deputy Head clicks Mark Returned.',
      ],
      keywords: ['daily class register', 'roll call', 'attendance', 'present', 'absent', 'absence reason', 'submit register', 'locked', 'draft restored', 'overdue', 'stand-in', 'chronic'],
    });

    topics.push({
      id: 'my-learners',
      path: '/my-learners',
      title: 'Class Learners',
      summary: 'Browse your assigned or covered class roster, check guardian phone numbers, filter by attendance or academic standing, and inspect each learner’s exam scorecard.',
      category: 'Classes & Teaching',
      badge: ctx.isStandIn ? 'Stand-In Cover' : 'Class Teacher',
      prerequisites: [
        'The Deputy Head must assign you as a Class Teacher ("Class teacher assigned" notification) or stand-in cover ("Class cover assigned" notification).',
        'Attendance rates show "Not recorded" until at least one daily register has been submitted; exam scorecards appear after examination results have been deployed by the Deputy Head.',
      ],
      steps: [
        'Open Class Learners under Classes & Teaching in the sidebar (use the My Class / Standing In switcher at the top if covering another class).',
        'Search by learner name, assessment number, admission number, or guardian name.',
        'Filter by All Attendance, Chronic Absent (<85%), or Good Standing (≥85%), and sort by Name, Attendance Rate, or Academic Score.',
        'Click any learner row to open their profile slide-over showing Admission/Assessment numbers, Primary Guardian name and phone number, Recent trend (Improving, Declining, or Stable), and Examination results.',
        'Choose an Examination in the slide-over dropdown to inspect subject-by-subject scores with CBC Rubrics (EE–BE) or Junior Secondary Points (1–8); click X or press Escape to close.',
      ],
      notes: [
        'Class Learners is read-only for Class Teachers — learner edits, admissions, and transfers are handled by the Head Teacher and Secretary in Admissions.',
        'Fee statements and payment collection are handled in the Fees & Payments workspace by authorized finance staff rather than on Class Learners.',
      ],
      keywords: ['class learners', 'roster', 'students', 'guardian', 'phone', 'attendance rate', 'chronic absent', 'slide-over', 'scorecard', 'stand-in'],
    });
  }

  // ── SCHOOLWIDE EXAMS & CLASS / SUBJECT EXAMS ───────────────────────────────
  if (isDos) {
    topics.push({
      id: 'exams',
      path: '/exams',
      title: 'Exam Timetabling',
      summary: 'Create examination series, configure Term 3 national-exam class exclusions, adjust draft schedules, reassign invigilators, print class timetables, and publish permanently to staff.',
      category: 'Schoolwide Exams',
      prerequisites: [
        'The Head Teacher must have set the active academic year and term in School Settings, and subjects must be registered.',
        'The Deputy Head should have assigned Class Teachers in Class & Teacher Allocations so the wizard pre-fills room invigilators automatically.',
        'If an invigilator goes on approved leave during an exam, you automatically receive an "Exam invigilation conflict" notification with a Reassign invigilator button linking straight here.',
      ],
      steps: [
        'Open Exam Timetabling under Schoolwide Exams in the sidebar and click New exam (or New examination on an empty screen) to open the 4-step Examination Timetable Generator.',
        'In Step 1 (Timing & Breaks), confirm the Active Academic Term, choose Term 3 exclusions for Grade 3, Grade 6, or Grade 9 if applicable (Include all 3 / Exclude all 3), set Examination Series Title, weekday Exam Period Start Date (use Shift to Monday if needed), Exam Duration (Weekdays), daily start/end times, and Daily Breaks & Recess, then click Next Step.',
        'In Step 2 (Subject Durations), review each grade tab and adjust paper durations in minutes (45m–120m presets or custom), then click Next Step.',
        'In Step 3 (Class Invigilators), confirm or change the room invigilator per class, then click Next Step.',
        'In Step 4 (Review & Generate), verify the summary and click Generate Exam Timetable to build the Draft schedule.',
        'While status is Draft, select an Examination and Class to edit: click the clock icon (Change date / time) to reschedule a paper, click the swap icon (Swap paper) to swap same-duration papers or move to an open day, or open More actions (⋮) for Regenerate timetable, Hours & breaks, and Exam archive.',
        'To change or remove an invigilator (allowed while Draft or Published), click the invigilator’s name or Reassign invigilator icon, search staff, and click Assign or Remove.',
        'Click Print to preview and print an A4 class examination timetable (breaks are included automatically).',
        'When the schedule is final, click Publish in the header, read the Publish examination timetable? confirmation modal carefully, and click Publish timetable.',
      ],
      notes: [
        'Playgroup is always excluded from examinations automatically.',
        'Publishing is permanent: there is no Return to Draft. Once published, dates, times, swaps, regeneration, and hours/breaks are locked — only invigilator reassignments remain open until the Deputy Head deploys results.',
        'Publishing immediately sends an "Exam timetable published" notification to involved staff and makes the timetable visible under Published Exam Timetables.',
        'Reassigning an invigilator automatically sends "Invigilation assigned" / "Invigilation assignment ended" notifications, and clashes are blocked automatically.',
        'There is no Conclude Examination step for DoS — examinations are finalized when the Deputy Head clicks Deploy Results in Exam Mark Review.',
      ],
      keywords: ['exam timetabling', 'examination', 'wizard', 'draft', 'term 3', 'national exam', 'exclude', 'swap', 'move', 'invigilator', 'publish', 'print', 'archive', 'dos'],
    });

    topics.push({
      id: 'marking-allocations',
      path: '/marking-allocations',
      title: 'Marking Allocations',
      summary: 'Assign or auto-assign qualified teachers to mark Upper Primary and Junior Secondary examination papers (Grades 4–9).',
      category: 'Schoolwide Exams',
      prerequisites: [
        'Create an examination first in Exam Timetabling (you can allocate examiners while the exam is Draft or Published).',
        'The Deputy Head must have assigned Grades 4–9 Subject Teachers in Class & Teacher Allocations before Auto-Assign Subject Teachers can match them automatically.',
        'If no examinations exist yet, the Examination selector shows "No examinations".',
      ],
      steps: [
        'Open Marking Allocations under Schoolwide Exams in the sidebar and choose the Examination.',
        'Click Auto-Assign Subject Teachers in the header to automatically match all eligible Grades 4–9 papers to their allocated subject teachers (if some papers are already assigned, choose Fill Unassigned Only or Reset & Overwrite All).',
        'Filter grades using All, Upper Primary, Junior Secondary, or Search grade…, then click Allocate examiners on any grade row to open its drawer.',
        'Inside the grade drawer, click Auto-assign for that class alone, or pick qualified teachers manually per subject (tagged Best Match, Specialist, or Qualified) and use the trash icon to unassign an examiner.',
        'Click Close when finished, or click Refresh in the header to update completion counts.',
      ],
      notes: [
        'Only Grades 4–9 appear here; PP1–Grade 3 are self-contained classes where the Class Teacher marks all learning areas automatically.',
        'Assigning or removing an examiner immediately sends them a "Marking assigned" (with an Enter marks link) or "Marking assignment ended" notification.',
        'Auto-assign automatically skips teachers who are on approved leave during the exam dates and never overwrites papers that already have marks entered.',
        'Once the Deputy Head deploys exam results, Marking Allocations becomes permanently read-only.',
      ],
      keywords: ['marking allocations', 'examiner', 'marker', 'auto-assign', 'fill unassigned', 'grades 4-9', 'drawer', 'dos'],
    });
  }

  const showPublishedExamTimetables =
    !isDos && (!isOfficeSupport || ctx.isClassTeacher || ctx.hasSubjectAllocations);

  if (showPublishedExamTimetables) {
    topics.push({
      id: 'exam-timetables',
      path: '/exam-timetables',
      title: 'Published Exam Timetables',
      summary: 'View and print published class examination schedules and check your personal invigilation duties.',
      category: isSchoolwideExamRole ? 'Schoolwide Exams' : 'Class & Subject Exams',
      badge: 'Read-only',
      prerequisites: [
        'Wait for the Director of Studies to create and publish an examination timetable in Exam Timetabling. Until at least one exam is published, this page does not appear in your sidebar.',
        'Involved staff receive an "Exam timetable published" notification when a schedule is published, and invigilators receive "Invigilation assigned" or "Invigilation assignment ended" if duties change.',
      ],
      steps: [
        'Open Published Exam Timetables from the sidebar (under Schoolwide Exams for leadership, or Class & Subject Exams for teachers).',
        'On the Class Timetables tab, pick the Examination and Class to inspect dates, start/end times, durations, breaks, and assigned invigilators.',
        'Click Print and then Print Document to print an A4 timetable for your classroom or noticeboard.',
        'Switch to the My Invigilation Duties tab (showing your assigned session count) to view your personal invigilation schedule for the selected exam.',
      ],
      notes: [
        'This page is read-only; contact the Director of Studies if an invigilator needs to be changed.',
        'Classes excluded from a Term 3 exam for national exam revision are omitted from that exam’s class dropdown.',
      ],
      keywords: ['published exam timetable', 'exam schedule', 'invigilation', 'my invigilation duties', 'print', 'read-only'],
    });
  }

  const showMarksEntry =
    isDos ||
    isTeacher ||
    ((isHeadTeacher || isDeputy || isBursar || isSecretary) &&
      (ctx.isClassTeacher || ctx.hasSubjectAllocations));

  if (showMarksEntry) {
    topics.push({
      id: 'marks-entry',
      path: '/marks-entry',
      title: 'Marksheet Entry',
      summary: 'Enter examination scores, mark absent learners, save drafts, submit completed marksheets to the Class Teacher, print marksheets, and request corrections when needed.',
      category: 'Class & Subject Exams',
      prerequisites: [
        'The Deputy Head must have assigned your Class Teacher (PP1–Grade 3) or Subject Teacher (Grades 4–9) allocations, OR the Director of Studies must have assigned you a paper in Marking Allocations ("Marking assigned" notification).',
        'The Director of Studies must have published the examination timetable ("Exam timetable published" notification). If no papers are assigned to you (or your class is excluded in Term 3), this page shows "No Examination Papers Found".',
        'Once the Deputy Head deploys results, a banner shows "Examination Score Entry Closed" and marksheets become read-only.',
      ],
      steps: [
        'Open Marksheet Entry under Class & Subject Exams in the sidebar, select the Examination, and search by grade or subject if needed.',
        'Click any paper card (Enter Marks, Continue Draft, Fix Corrections, or View) to open the marksheet slide-over drawer.',
        'Type each learner’s numeric score in the Marks box (use Enter or Up/Down arrow keys to move between rows); CBC rubrics (EE–BE) or Junior Secondary points (1–8) calculate automatically.',
        'If a learner did not sit the paper, click ABS next to their score box to mark them absent (click ABS again to clear and enter a score).',
        'Click Save Draft anytime to save partial progress to the server, or click the printer icon in the drawer header to preview and print a hard copy.',
        'Once every learner has either a valid score or ABS (no blanks or invalid scores), click Submit to Class Teacher (this notifies the Class Teacher with "Subject marks submitted").',
        'If you notice a mistake after submitting (before the Class Teacher forwards the class), reopen the marksheet and click Request Correction — your Class Teacher receives "Marksheet correction requested" to unlock it.',
        'Once unlocked (you receive "Marksheet reopened" and the paper displays Fix Required), click Fix Corrections, update the scores, and click Submit to Class Teacher again.',
      ],
      notes: [
        'Unsaved entries are cached locally in your browser as you type and recovered automatically if you refresh before saving.',
        'Learners marked ABS are counted as accounted for so you can submit, and are excluded from the class mean calculation.',
        'Teacher remarks are not collected on examination marksheets — only scores and ABS status are recorded.',
        'Once the Class Teacher forwards the class to the Deputy Head, marksheets become Permanently Locked and correction requests are no longer possible.',
      ],
      keywords: ['marks', 'marksheet entry', 'score', 'absent', 'abs', 'save draft', 'submit', 'request correction', 'fix corrections', 'print marksheet'],
    });
  }

  if (ctx.isClassTeacher) {
    topics.push({
      id: 'class-exam-progress',
      path: '/class-exam-progress',
      title: 'Class Exam Progress',
      summary: ctx.isLowerPrimaryOrPP
        ? 'Enter and submit marks for all of your self-contained class’s learning areas from one screen, then forward the complete class marksheet to the Deputy Head.'
        : 'Track subject marksheet submissions in your class, review submitted scores, return marksheets for correction, lock verified papers, and forward the complete class marksheet to the Deputy Head.',
      category: 'Class & Subject Exams',
      badge: ctx.isStandIn ? 'Stand-In Cover' : 'Class Teacher',
      prerequisites: [
        'The Deputy Head must have assigned you as Class Teacher (or stand-in cover), and the Director of Studies must have published an examination timetable ("Exam timetable published" notification). If none is published yet, the page shows "No published examinations are available yet.".',
        ...(ctx.isLowerPrimaryOrPP
          ? [
              'As a PP1–Grade 3 self-contained Class Teacher, you enter marks for all learning areas in your class directly here (or via Marksheet Entry).',
            ]
          : [
              'Subject teachers must submit their marksheets in Marksheet Entry before you can review and forward them. You receive "Subject marks submitted" for each paper, "Marksheet correction requested" if a teacher asks to unlock a paper, and "Class marks ready to forward" once every paper in your class is submitted.',
            ]),
      ],
      steps: ctx.isLowerPrimaryOrPP
        ? [
            'Open Class Exam Progress under Class & Subject Exams in the sidebar and choose the Examination (and Class if covering more than one class).',
            'Click Enter marks (or Continue marks) on each learning area row to open the editable marksheet drawer directly.',
            'Enter each learner’s score (or click ABS for absent learners), click Save Draft if needed, and click Submit to Class Teacher when every learner is accounted for.',
            'Repeat until all learning areas are submitted and the header badge shows Ready to forward.',
            'Click Forward to Deputy Head, review the Forward class marksheet? confirmation modal, and click Confirm & forward.',
          ]
        : [
            'Open Class Exam Progress under Class & Subject Exams in the sidebar and select the Examination (and Class if covering another class as a stand-in).',
            'Search or filter the Learning areas table by All statuses, Awaiting submission, Submitted, Unlock requested, or Locked; use the clickable phone number beside any pending teacher to follow up.',
            'Click Review marks (or Review & return for Unlock requested papers) on any submitted subject to open the read-only review drawer and inspect scores and the subject mean.',
            'Inside the review drawer, click Return for Correction to unlock a marksheet back to the teacher ("Marksheet reopened" notification), or click Lock Marksheet to lock a verified subject early.',
            'Once every learning area is submitted (status Ready to forward), click Forward to Deputy Head, review the confirmation modal, and click Confirm & forward.',
          ],
      notes: [
        'Forwarding permanently locks every subject marksheet in your class — scores cannot be unlocked or edited afterwards.',
        'Forwarding immediately notifies the Deputy Head ("Class marks ready for deputy review", and "All marksheets received — ready to deploy" once the final class forwards).',
        'Results remain hidden on all results pages until the Deputy Head deploys the entire examination in Exam Mark Review.',
      ],
      keywords: ['class exam progress', 'forward to deputy head', 'review marks', 'return for correction', 'unlock requested', 'lock marksheet', 'self-contained', 'class teacher'],
    });
  }

  if (canReviewMarks) {
    topics.push({
      id: 'mark-review',
      path: '/mark-review',
      title: 'Exam Mark Review',
      summary: isDeputy
        ? 'Track forwarded class marksheets across the school, inspect subject scores, and deploy finalized results for the whole examination at once.'
        : 'Monitor which classes have forwarded their marksheets and inspect submitted learner scores in read-only mode.',
      category: 'Schoolwide Exams',
      badge: !isDos && !isDeputy ? 'Delegated' : isDeputy ? undefined : 'Read-only',
      prerequisites: [
        'The Director of Studies must have published the examination timetable, teachers must have submitted marksheets, and Class Teachers must have forwarded their classes in Class Exam Progress.',
        ...(isDeputy
          ? [
              'You receive "Class marks ready for deputy review" as each class forwards, and "All marksheets received — ready to deploy" as soon as every participating class has forwarded.',
              'Until every non-excluded class is Received & locked, the Deploy Results button stays disabled.',
            ]
          : [
              'Wait for Class Teachers to forward their classes before opening their marksheets, and wait for the Deputy Head to click Deploy Results before results appear on results pages.',
            ]),
      ],
      steps: [
        'Open Exam Mark Review under Schoolwide Exams in the sidebar and choose the Examination.',
        'Filter the class list by All, Received, or Awaiting CT, or search by Class or class teacher… (use clickable Class Teacher phone numbers to follow up on any Awaiting CT class).',
        'Click View marksheets on any Received & locked class to open the read-only drawer, switch between subject tabs, inspect rubric/8-point breakdowns and learner scores, and click Close.',
        ...(isDeputy
          ? [
              'Once every participating class shows Received & locked (status Ready to deploy), click Deploy Results in the header, review the Deploy examination results? confirmation modal, and click Confirm & deploy.',
            ]
          : []),
      ],
      notes: isDeputy
        ? [
            'Deploying results is a single whole-examination action and is permanent — it immediately releases results across Class Results, Student Reports, My Subject Results, Subject Results, and Schoolwide Results.',
            'Deploying automatically sends an "Examination results deployed" notification to the Head Teacher, DoS, Deputy Head, Class Teachers, and Subject Teachers.',
          ]
        : [
            'Only the Deputy Head can click Deploy Results; DoS and delegated Exam Mark Review users inspect forwarded marksheets in read-only mode.',
          ],
      keywords: ['exam mark review', 'deploy results', 'confirm & deploy', 'received & locked', 'awaiting ct', 'view marksheets', 'deputy head'],
    });
  }

  if (ctx.isClassTeacher) {
    topics.push({
      id: 'class-performance',
      path: '/class-performance',
      title: 'Class Results',
      summary: 'Analyze ranked class broadsheets, subject and CAT comparisons, Learner 360° profiles, and set target means for the next examination.',
      category: 'Class & Subject Exams',
      badge: ctx.isStandIn ? 'Stand-In Cover' : 'Class Teacher',
      prerequisites: [
        'The full exam cycle must be finished: DoS publishes exam → Teachers submit marks → Class Teacher forwards class → Deputy Head clicks Deploy Results in Exam Mark Review.',
        'Until the Deputy Head deploys the active examination, this page either shows the previous deployed exam or displays "<exam title> is being marked or under review". You will receive an "Examination results deployed" notification as soon as results go live.',
      ],
      steps: [
        'Open Class Results under Class & Subject Exams in the sidebar (pick the class from Viewing Class at the top if covering another class as a stand-in).',
        'Choose an Examination and Comparison examination (Compare: Auto, a specific earlier exam, or No Comparison).',
        'Review the summary ribbon (Target Mean, Class Mean, Mastery, and Momentum) and click + Set Next Exam Target (or Next Target) to set a percentage target and optional strategy for the upcoming exam, then click Save Target.',
        'On the Broadsheet tab, filter by All, Remedial, Drops, or Incomplete, search by learner or admission number, click column headers to sort, or click Export CSV / Print.',
        'Click any learner row to open the Learner 360° drawer (showing attendance, Strongest Area, Primary Intervention, Academic Trajectory, and Learning Area Breakdown) and step through learners with ↑/↓ arrows.',
        'Switch to Subject Analysis (or Subject & CAT Analysis for Grades 3, 6, and 9) to compare subject means, click a subject’s BE badge to filter remedial learners, or click Details → under CATs to inspect and print CAT breakdowns.',
      ],
      notes: [
        'Target means always apply to the next examination — if the DoS has not created or published the next exam yet, your target is queued automatically and attached when the next exam is published.',
        'Learners marked ABS in one or more papers display an ABS badge and remain unranked (—) in overall class ranking.',
      ],
      keywords: ['class results', 'broadsheet', 'learner 360', 'subject analysis', 'target mean', 'next exam target', 'remedial', 'export csv', 'print', 'class teacher'],
    });

    topics.push({
      id: 'student-reports',
      path: '/student-reports',
      title: 'Student Reports',
      summary: 'Preview and print single-page A4 CBC summative report cards formatted to match the school’s physical report card booklet.',
      category: 'Class & Subject Exams',
      badge: ctx.isStandIn ? 'Stand-In Cover' : 'Class Teacher',
      prerequisites: [
        'At least one examination in the selected term must have been deployed by the Deputy Head in Exam Mark Review. You will receive an "Examination results deployed" notification when results are ready.',
        'Until an exam in the term is deployed, this page shows "<exam title> is being marked or under review" or "No examination results yet".',
      ],
      steps: [
        'Open Student Reports under Class & Subject Exams in the sidebar (select the class at the top if covering another class as a stand-in).',
        'Select the Academic Term and locate a learner using Search learner, the Learner dropdown, Prev / Next buttons, or the ← and → keyboard arrow keys.',
        'Tick Show percentage (%) under rubric if you want numeric percentages displayed beneath each rubric or point score for reference.',
        'If you need to adjust which deployed exams populate 1st Assessment, 2nd Assessment, and 3rd Assessment (auto-mapped chronologically by default), click Choose assessments, assign slots, and click Apply mapping.',
        'Click Print sheet to print a clean single-page A4 summative report card, or transcribe scores directly onto the physical report booklet.',
      ],
      notes: [
        'Pre-Primary and Primary sheets show the 4-level CBC scale (4-EE, 3-ME, 2-AE, 1-BE); Junior Secondary sheets show the 8-point scale (8-EE1 down to 1-BE2); absent papers show ABS.',
        'Term closing date, next-term opening date, Rubrics Key, and signature lines are included automatically on every single-page sheet; subject teacher remarks are not used.',
      ],
      keywords: ['student reports', 'report card', 'summative', 'booklet', 'a4', 'print sheet', 'assessments', 'rubrics key', 'class teacher'],
    });
  }

  if (ctx.hasSubjectAllocations || (ctx.isClassTeacher && ctx.isLowerPrimaryOrPP)) {
    topics.push({
      id: 'subject-performance',
      path: '/subject-performance',
      title: 'My Subject Results',
      summary: 'Review deployed exam results, learner rankings, and baseline changes for your own allocated subjects, and set next-exam target means.',
      category: 'Class & Subject Exams',
      prerequisites: [
        'The Deputy Head must have allocated you at least one subject (or a self-contained PP1–Grade 3 class) in Class & Teacher Allocations; otherwise this page stays hidden from your sidebar.',
        'Wait for the Deputy Head to deploy examination results in Exam Mark Review ("Examination results deployed" notification). Until deployed, this page shows the previous deployed exam or "<exam title> is being marked or under review".',
      ],
      steps: [
        'Open My Subject Results under Class & Subject Exams in the sidebar.',
        'Choose the Examination and Compare with baseline (Auto, No comparison, or a specific earlier exam), then pick your class-subject tab.',
        'Review Mean (score, rubric badge, and delta), Candidacy (sat/enrolled and absent count), Target status, and the Spread bar.',
        'Click Set next exam target (or Next target) in the header, enter a Target Mean Percentage (%) or pick a preset, add optional Notes / Strategy, and click Save target.',
        'Filter the learner table by All, Needs attention, Top performers, or Dropped, or search by learner name or assessment number.',
      ],
      notes: [
        'Target means are set strictly for the next examination — if the DoS has not published the next exam yet, your target is queued automatically and linked when it is published.',
        'Learners marked ABS appear with an ABS badge and are left unranked (—).',
      ],
      keywords: ['my subject results', 'subject performance', 'target mean', 'next exam target', 'needs attention', 'top performers', 'dropped'],
    });
  }

  if (canViewSchoolResults) {
    topics.push({
      id: 'school-subject-results',
      path: '/school-subject-results',
      title: 'Subject Results',
      summary: 'Compare schoolwide subject performance across grades, organized by CBC education level.',
      category: 'Schoolwide Exams',
      badge: !isHeadTeacher && !isDeputy && !isDos ? 'Delegated' : 'Read-only',
      prerequisites: [
        'Wait for the Deputy Head to deploy the examination in Exam Mark Review ("Examination results deployed" notification). Until deployed, this page shows the previous deployed exam or "<exam title> is being marked or under review".',
      ],
      steps: [
        'Open Subject Results under Schoolwide Exams in the sidebar and choose an Examination.',
        'Switch between the Pre-Primary, Lower Primary, Upper Primary, and Junior Secondary tabs.',
        'Use Search subject… or sort by Sort: A–Z, Highest mean, or Lowest mean (click Reset to clear filters).',
        'Click Breakdown on any subject row to open the read-only drawer showing Mean, Candidacy, rubric distribution, and a grade-by-grade table (Grade, Teacher, Sat, Mean, Needs attention), then click Close.',
      ],
      notes: [
        'All figures on Subject Results are calculated strictly from deployed examinations.',
      ],
      keywords: ['subject results', 'schoolwide subjects', 'pre-primary', 'lower primary', 'upper primary', 'junior secondary', 'breakdown'],
    });

    topics.push({
      id: 'school-results',
      path: '/school-results',
      title: 'Schoolwide Results',
      summary: isHeadTeacher
        ? 'Review whole-school exam performance across every grade, drill into classes and subjects, export CSV broadsheets, and dispatch official result SMS messages to parents.'
        : 'Review whole-school exam performance across every grade, drill into classes and subjects, and export CSV broadsheets.',
      category: 'Schoolwide Exams',
      badge: !isHeadTeacher && !isDeputy && !isDos ? 'Delegated' : undefined,
      prerequisites: [
        'Wait for the Deputy Head to deploy the examination in Exam Mark Review ("Examination results deployed" notification). Until deployed, this page displays the previous deployed exam or "<exam title> is being marked or under review".',
        ...(isHeadTeacher
          ? [
              'To dispatch Exam results SMS to guardians, HostPinnacle SMS credentials must be configured and primary guardian phone numbers must be recorded in Admissions.',
            ]
          : []),
      ],
      steps: [
        'Open Schoolwide Results under Schoolwide Exams in the sidebar and choose the Exam, Comparison Baseline, and level filter (All Levels, Primary, or Junior Secondary).',
        'Review the summary ribbon (Candidacy Sat, Primary mean, Junior mean, Outlier Subjects, and Remedial Watchlist).',
        'Click the chevron (>) on any grade row for a quick inline preview of Strongest Subject, Needs Attention, and Top Learner, or click Inspect to open the Grade Drilldown Drawer.',
        'Inside the Grade Drilldown Drawer, explore Learning Area Breakdown (click any subject to inspect its marksheet and Export CSV) and Student Broadsheet & Merit (filter by Top Movers or Remedial Watchlist and export CSV), or click Class Results / CBC Report Cards to open that grade’s workspace.',
        ...(isHeadTeacher
          ? [
              'To send exam results by SMS, click Send results to guardians on the Exam results SMS panel, review the modal, and click Start dispatch (dispatch runs in the background and notifies you with "Exam result SMS dispatch complete" or "Exam result SMS needs attention").',
              'If any messages were skipped or unconfirmed, expand Review skipped or unconfirmed messages, fix missing guardian phone numbers, and click Retry skipped SMS.',
            ]
          : []),
      ],
      notes: isHeadTeacher
        ? [
            'Only the Head Teacher can dispatch Exam results SMS; Retry skipped SMS only retries skipped entries and never double-messages already-sent or unconfirmed guardians.',
            'Classes excluded from a Term 3 exam for national exam revision are omitted from that exam’s metrics.',
          ]
        : [
            'Exam result SMS dispatch is exclusive to the Head Teacher.',
            'Classes excluded from a Term 3 exam for national exam revision are omitted from that exam’s metrics.',
          ],
      keywords: ['schoolwide results', 'grade matrix', 'drilldown', 'broadsheet', 'export csv', 'exam results sms', 'send results to guardians', 'retry skipped'],
    });
  }

  // ── CONTINUOUS ASSESSMENT (CATs) ───────────────────────────────────────────
  const showCatEntry =
    isDos ||
    isTeacher ||
    ((isHeadTeacher || isDeputy || isBursar || isSecretary) &&
      (ctx.isClassTeacher || ctx.hasSubjectAllocations));

  if (showCatEntry) {
    topics.push({
      id: 'cat-entry',
      path: '/cat-entry',
      title: 'CAT Marksheet Entry',
      summary: 'Create Continuous Assessment Tests (CAT 1–10), set or adjust maximum marks, enter learner scores or absences, and manage CATs for national exam cohorts (Grades 3, 6, and 9).',
      category: 'Continuous Assessment',
      prerequisites: [
        'The Head Teacher must have set an active academic term in School Settings (otherwise the page shows "Set an academic term before creating CATs.").',
        'The Deputy Head must have assigned you as Grade 3 Class Teacher or allocated you subjects in Grade 6 or Grade 9 (including active stand-in covers); otherwise the page shows "No CAT learning areas are assigned to you.".',
        'CATs are independent of main examinations — you do not need a published exam timetable or marking allocation.',
      ],
      steps: [
        'Open CAT Marksheet Entry under Continuous Assessment in the sidebar and filter by grade or search if you teach multiple CAT classes.',
        'Click New CAT (or Add CAT / Create CAT 1 on a learning area panel), select Class & Learning Area, choose a CAT Number (CAT 1–CAT 10), set Total / Out of Marks (5–1000 or presets /20 to /100), and click Create CAT.',
        'Inside the CAT marksheet drawer (or after clicking Open marksheet on an existing CAT), enter numeric scores (use Enter or Up/Down arrows) or click ABS for absent learners, then click Save CAT marks.',
        'To change total marks later, click Edit max in the drawer header, enter the new maximum (must not be lower than an already-entered score), and click Save.',
        'To permanently delete a CAT and its scores, click the trash icon (Delete CAT assessment) in the drawer header and click Confirm delete; click Performance on any panel to jump to CAT Performance.',
      ],
      notes: [
        'CATs apply strictly to Grades 3, 6, and 9 (up to 10 CATs per learning area per term).',
        'Unlike main examinations, CAT marksheets have no submission lock and do not send notifications — you can update scores anytime.',
        'No remarks column is required or stored for CAT marks.',
      ],
      keywords: ['cat', 'continuous assessment', 'cat marksheet entry', 'grade 3', 'grade 6', 'grade 9', 'create cat', 'edit max', 'abs', 'delete cat'],
    });
  }

  if (isDos || ctx.hasCatAssignment) {
    topics.push({
      id: 'cat-performance',
      path: '/cat-performance',
      title: 'CAT Performance',
      summary: isDos
        ? 'Review schoolwide CAT averages, cumulative learner totals, and individual assessment breakdowns across Grades 3, 6, and 9.'
        : 'Track CAT averages, cumulative learner totals, and learners needing support for your assigned Grade 3, 6, or 9 cohort.',
      category: 'Continuous Assessment',
      badge: 'Read-only',
      prerequisites: [
        'The Head Teacher must have set an academic term and teachers must have created CATs and saved scores in CAT Marksheet Entry.',
        'No notifications are sent when CAT scores are saved — check back here whenever you need to monitor cohort readiness.',
        ...(!isDos
          ? [
              'This page appears in your sidebar only after the Deputy Head assigns you to Grade 3, Grade 6, or Grade 9.',
            ]
          : []),
      ],
      steps: [
        'Open CAT Performance under Continuous Assessment in the sidebar and choose the Academic term.',
        'Select a Grade (opens automatically if you only teach one CAT grade) and a Learning area, plus an optional Assessment filter (All CATs or a single CAT).',
        'On Learner totals, search by learner name or assessment number and click any learner row to expand their individual CAT scores and ABS badges.',
        'Switch to Individual CATs and click View learners on any CAT to open its modal and filter by All learners, Needs support (below 50%), Absent, or Missing scores.',
      ],
      notes: [
        'Cumulative learner percentages are calculated from recorded non-absent CATs only.',
        'CAT Performance is read-only; edit scores in CAT Marksheet Entry.',
      ],
      keywords: ['cat performance', 'continuous assessment', 'kpsea', 'kjsea', 'keya', 'grade 3', 'grade 6', 'grade 9', 'learner totals', 'needs support'],
    });
  }

  // ── FEES & PAYMENTS ─────────────────────────────────────────────────────────
  if (isSecretary) {
    topics.push({
      id: 'fee-intake',
      path: '/fee-intake',
      title: 'Fee Enquiries & Payment Intake',
      summary: 'Look up learner fee balances and payment history for visiting parents, and submit Cash or M-Pesa payment details to the Bursar for verification and posting.',
      category: 'Fees & Payments',
      prerequisites: [
        'The Head Teacher must configure the current academic term in School Settings and save Fee Structures for the learner’s education level; you receive an in-app notification ("Academic period updated" or "Fee structures updated") when either changes.',
        'If current-term fees are not configured yet, the learner’s card shows "The school has yet to configure current fees for this learner." and payment submission is disabled.',
        'Submitted payment details do not reduce the learner’s balance until the Bursar verifies and posts them; you receive an in-app notification ("Payment posted" with receipt number, or "Payment intake declined") once reviewed.',
      ],
      steps: [
        'Open Fee Enquiries & Payment Intake under Fees & Payments in the sidebar.',
        'On Learner Account, type at least 2 characters of the learner’s name, admission number, or assessment number in Find a learner, click Search, and select the learner.',
        'Review Outstanding balance, Previous balance, and Current term balance, expand How this balance was calculated to explain the breakdown to parents, and scroll to Payment History to check past receipts and Approved carry-forwards.',
        'Click Submit payment details when a parent brings Cash or M-Pesa payment proof.',
        'Select Payment method (M-Pesa or Cash), enter Amount (KES), confirm Payment date (today or earlier), and provide either the required M-Pesa reference (for M-Pesa) or a Cash handover reference (optional) and/or Proof details (at least one is required for Cash), then click Submit for bursar review.',
        'Switch to My Submissions (and filter by All statuses, Awaiting review, Posted, or Declined) to track review outcomes and read any red decline reason from the Bursar.',
        'If you made an error on a submission still Awaiting bursar review, click Cancel submission to withdraw it and free its M-Pesa reference for reuse.',
      ],
      notes: [
        'Only Cash and M-Pesa are accepted; cheques and bank deposits are not supported.',
        'Duplicate M-Pesa references already posted or waiting in the queue are blocked automatically.',
        'Advance payments on zero balances or overpayments above the current balance are allowed — once posted by the Bursar, any extra amount carries forward as credit to the next term.',
        'Once the Bursar posts a submission, it cannot be reversed.',
      ],
      keywords: ['fee intake', 'fee enquiry', 'balance', 'payment history', 'cash handover reference', 'mpesa reference', 'proof details', 'my submissions', 'cancel submission', 'secretary'],
    });
  }

  if (isBursar || isHeadTeacher) {
    topics.push({
      id: 'fee-intake-review',
      path: '/fee-intake-review',
      title: 'Fee Intake Review',
      summary: isBursar
        ? 'Verify Cash and M-Pesa payment handovers submitted by the Secretary, post confirmed payments to learner accounts, decline invalid entries, and print official A4 receipts.'
        : 'Monitor Secretary payment intake submissions in read-only mode while the Bursar is active, or verify, post, and decline submissions when the Bursar is on approved leave.',
      category: 'Fees & Payments',
      badge: isHeadTeacher ? 'Oversight / Leave Cover' : undefined,
      prerequisites: isBursar
        ? [
            'Wait for the Secretary to submit office payment details from Fee Enquiries & Payment Intake; you receive an in-app notification ("Payment intake awaiting review") and a pending badge on your Finance Dashboard whenever one arrives.',
            'If no entries match your active filter, the queue displays "No submissions match this view.".',
            'Current-term fee structures must be configured and the learner’s ledger must be consistent before a submission can be posted.',
          ]
        : [
            'While the Bursar is active, a banner shows "Read-only oversight view. Verification and posting are handled by the Bursar while active.".',
            'When the Bursar is on approved leave (not yet marked returned), continuity mode activates automatically ("Bursar on leave — Head Teacher continuity active") so you can verify, post, or decline pending intakes.',
            'New Secretary intake notifications go to the Bursar only, so check this queue directly while the Bursar is away.',
          ],
      steps: isBursar
        ? [
            'Open Fee Intake Review under Fees & Payments in the sidebar (or from your Finance Dashboard shortcut).',
            'Filter by Awaiting review (default), All statuses, Posted, or Declined and click Refresh as needed.',
            'Check the learner, class, amount, payment method, date, reference, and proof details on each pending card.',
            'To approve a verified payment, click Verify and post, check the live balance summary, verify the cash received or M-Pesa message, tick "I verified the payment against the M-Pesa record or cash received.", read the non-reversible warning, and click Post payment.',
            'Click Open official receipt in the confirmation banner (or on any Posted row) and click Print Receipt to print an A4 receipt.',
            'To reject an invalid or unverified entry, click Decline, enter a clear Reason for declining, and click Decline submission.',
          ]
        : [
            'Open Fee Intake Review under Fees & Payments in the sidebar and filter by Awaiting review, All statuses, Posted, or Declined.',
            'Click Open official receipt on any Posted row to inspect or print an A4 receipt.',
            'While the Bursar is on approved leave, click Verify and post on pending cards (confirm funds, tick the verification checkbox, and click Post payment) or click Decline with a Reason for declining.',
          ],
      notes: [
        'Once posted, a fee payment is permanent and cannot be reversed — double-check the learner, amount, and M-Pesa code before clicking Post payment.',
        'Posting or declining notifies the Secretary automatically ("Payment posted" with receipt number, or "Payment intake declined"), and declining frees any M-Pesa reference so the Secretary can resubmit if needed.',
        'If Automatic fee payment receipt SMS is turned on in School Settings, posting automatically texts the receipt details to the primary guardian.',
      ],
      keywords: ['fee intake review', 'verify and post', 'decline', 'official receipt', 'bursar', 'head teacher', 'bursar on leave', 'non-reversible'],
    });
  }

  if (canRecordPayments) {
    topics.push({
      id: 'fee-payments',
      path: '/fee-payments',
      title: 'Record Fee Payment',
      summary: 'Record direct Cash or M-Pesa fee payments for individual learners or multi-child families, handle advance and full-year settlements, and print official A4 receipts.',
      category: 'Fees & Payments',
      badge: !isHeadTeacher && !isBursar ? 'Delegated' : undefined,
      prerequisites: [
        'The Head Teacher must configure the active term in School Settings and save Fee Structures for the current term (Bursar receives "Academic period updated" / "Fee structures updated").',
        'To use the Pay full year quick button, upcoming term fee rates for the current academic year must also be saved in Fee Structures.',
        'If a learner’s fee rate is not configured or their ledger needs reconciliation, their amount input is locked until resolved.',
      ],
      steps: [
        'Open Record Fee Payment under Fees & Payments in the sidebar (or click Record payment from Learner Balances or Outstanding Fees).',
        'Choose Parent (name or phone) or Student (name, admission number, or assessment number), type at least 2 characters, and click the matching result.',
        'Review each linked child’s Previous term fees remaining, Current fees remaining, Total outstanding, and any Advance credit available badge.',
        'Enter amounts per child, or use quick actions: Pay full (one child’s balance), Pay all in full (all siblings’ balances), or Pay full year (current balance plus remaining terms this year). You may also type an advance amount even when the balance is KES 0.00.',
        'Select Payment method (Cash or M-Pesa only; enter M-Pesa transaction code if M-Pesa), confirm Payment date (today or earlier), and add optional Notes.',
        'Double-check Total payment and the Final & Non-Reversible Transaction warning, then click Confirm payment & issue receipts.',
        'Click View receipt for [Learner] on each generated receipt card and click Print Receipt for an A4 copy.',
        ...(isBursar
          ? [
              'If a child still has an unpaid balance not already covered by a carry-forward, optionally click Request carry-forward, select the unpaid balance(s), enter an optional Reason, and click Send request to Head Teacher.',
            ]
          : []),
      ],
      notes: [
        'Fee payments are strictly final and CANNOT be reversed once recorded.',
        'Only Cash and M-Pesa are accepted; cheques and bank deposits are not supported.',
        'Payments automatically clear the oldest unpaid term first; any overpayment above the current balance carries forward automatically as credit to the next term.',
        'A multi-child parent payment issues one separate official receipt per learner.',
        'If a network interruption leaves a payment attempt uncertain, click Check payment history before starting a new payment so you never double-record a receipt.',
        'If Automatic fee payment receipt SMS is enabled in School Settings, each learner’s receipt details and updated balance are texted automatically to the primary guardian.',
      ],
      keywords: ['record fee payment', 'parent payment', 'multi-child', 'cash', 'm-pesa', 'pay full', 'pay all in full', 'pay full year', 'advance payment', 'overpayment', 'credit', 'receipt', 'non-reversible'],
    });
  }

  if (canViewFinance) {
    topics.push({
      id: 'fee-structures',
      path: '/fee-structures',
      title: 'Fee Structures',
      summary: isHeadTeacher
        ? 'Set and update term fee amounts for each education level across the current academic year, with automatic balance recalculation and full protection for recorded payments.'
        : 'View approved term fee rates per education level and check how many learners have paid in the current term (read-only).',
      category: 'Fees & Payments',
      badge: isHeadTeacher ? undefined : isBursar ? 'Read-only' : 'Delegated',
      prerequisites: isHeadTeacher
        ? [
            'Academic terms for the active academic year must exist in School Settings first; otherwise the page displays "No academic terms exist for [year]. Configure the academic year in settings before entering fees.".',
            'Learner fee balances cannot be calculated or collected for a term until you save fee rates for their education level.',
          ]
        : [
            'Wait for the Head Teacher to configure academic terms and save fee rates; as Bursar, you receive an in-app notification ("Fee structures updated") whenever current-term rates are saved or revised.',
            'Unconfigured education levels show "Not configured".',
          ],
      steps: isHeadTeacher
        ? [
            'Open Fee Structures under Fees & Payments in the sidebar.',
            'Review the Term 1, Term 2, and Term 3 cards for the current academic year (past terms show Closed · Locked, the active term shows Current Term with [N] paid counters, and future terms show Upcoming).',
            'Enter or edit fee rates (KES) for each education level (Pre-Primary, Lower Primary, Upper Primary, Junior Secondary) in Current Term or Upcoming terms (enter 0.00 if a level is free).',
            'Click Save fee changes in the header.',
            'In the Confirm Fee Changes modal, review the Previous vs. New Rate table, read the impact notice (including any warning if learners have already paid this term), and click Confirm & save fees.',
          ]
        : [
            'Open Fee Structures under Fees & Payments in the sidebar to view saved term fee rates across Pre-Primary, Lower Primary, Upper Primary, and Junior Secondary.',
            'Check the [N] paid counters on the Current Term card and contact the Head Teacher if any level shows Not configured or needs a rate update.',
          ],
      notes: isHeadTeacher
        ? [
            'Updating a current-term fee rate never alters or deletes existing payments or receipts — every learner’s balance recalculates automatically as New Fee minus Amount Paid (lowering a fee below what a learner paid carries the extra forward as credit; raising it adds the difference to their balance).',
            'Saving upcoming term rates enables the Pay full year button in Record Fee Payment without billing learners until those terms open.',
            'Saving current-term fee structures automatically notifies both the Bursar and the Secretary ("Fee structures updated").',
            'Past terms marked Closed · Locked cannot be modified.',
          ]
        : [
            'Only the Head Teacher can modify fee rates; this page is strictly read-only for the Bursar and delegated staff.',
          ],
      keywords: ['fee structures', 'fee rates', 'save fee changes', 'confirm fee changes', 'paid count', 'upcoming term', 'closed locked', 'recalculate'],
    });

    topics.push({
      id: 'learner-balances',
      path: '/learner-balances',
      title: 'Learner Balances',
      summary: isHeadTeacher
        ? 'Inspect learner fee accounts and statements (including original charges and approved waivers), approve carry-forwards and fee waivers, browse statement history, send bulk fee reminders, and export CSV.'
        : isBursar
          ? 'Search and filter learner fee accounts, view and print detailed statements (with original charges and waivers), request carry-forwards and fee waivers, send bulk fee reminders, and export CSV.'
          : 'Search learner fee accounts, inspect and print statements, view carry-forward and waiver histories, and export filtered balances to CSV.',
      category: 'Fees & Payments',
      badge: !isHeadTeacher && !isBursar ? 'Delegated' : undefined,
      prerequisites: [
        'The Head Teacher must configure the active term in School Settings and save Fee Structures for the current term; unconfigured levels display "Fee rate not configured".',
        ...(isHeadTeacher
          ? [
              'You automatically receive in-app notifications when the Bursar submits a carry-forward ("Fee carry-forward awaiting approval") or fee waiver ("Fee waiver awaiting approval"); clicking the notification opens the matching approval tab.',
            ]
          : isBursar
            ? [
                'Carry-forward and fee waiver requests do not take effect until the Head Teacher approves them; you receive in-app notifications ("Fee carry-forward approved" / "Fee carry-forward declined" and "Fee waiver approved" / "Fee waiver declined") once decided.',
              ]
            : [
                'Only the Head Teacher can approve or decline carry-forward and fee waiver requests.',
              ]),
      ],
      steps: isHeadTeacher
        ? [
            'Open Learner Balances under Fees & Payments in the sidebar.',
            'On Learner accounts, filter by Grade, search Learner or guardian (name, admission/KNEC number, or phone), tick With balance only, or expand Outstanding amount for min/max balance filters.',
            'Click Statement on any learner to view Account summary (Opening balance, Charges, Waived if any, Payments, Closing balance), Transactions (original fee charges, approved "(Waived)" credit rows, and payments), and click Print / PDF to print.',
            'To approve a carry-forward directly, click Carry-forward on an unpaid learner (hidden once paid or already approved), add an optional Reason, and click Carry forward.',
            'Open Carry-forward review to approve or reject pending Bursar requests (Approve carry-forward / Reject request with optional note).',
            'Open Waiver approvals, filter by Pending / Approved / Declined, and click Approve (confirm or adjust Approved waiver amount up to the unpaid balance and click Confirm approval) or Decline (enter a reason and click Confirm decline).',
            'Open Statement history to search any learner and print past-term statements, or click Send fee reminders / Export CSV on Learner accounts.',
          ]
        : isBursar
          ? [
              'Open Learner Balances under Fees & Payments in the sidebar (or click Find learner balance on the Finance Dashboard).',
              'On Learner accounts, filter by Grade, search Learner or guardian, tick With balance only, or expand Outstanding amount for min/max balance filters.',
              'Click Statement on any learner to inspect original charges, approved "(Waived)" credit rows, payments, and carry-forwards, and click Print / PDF to print or save.',
              'Click Carry-forward on any unpaid learner (button disappears once paid or carry-forward is approved), add an optional Reason, and click Request permission to notify the Head Teacher.',
              'Click Waiver on any unpaid learner (hidden when fully paid), choose the Term bill, pick a Category (Orphan / Needy, Staff child, Sibling discount, Scholarship, or Other), enter a Waiver amount up to Max waiver (remaining unpaid balance), type a Reason (min 5 characters), and click Submit waiver request.',
              'Track your submitted requests under Carry-forward requests and Fee waivers, or open Statement history to view and print past-term statements.',
              'Click Send fee reminders on Learner accounts to preview and send targeted bulk fee reminder SMS (filtering by class, minimum balance, and excluding approved carry-forwards by default), or click Export CSV to download filtered balances.',
            ]
          : [
              'Open Learner Balances under Fees & Payments in the sidebar.',
              'Filter Learner accounts by Grade, search Learner or guardian, tick With balance only, or filter by Outstanding amount, and click Statement to view or Print / PDF a learner’s statement.',
              'Click Export CSV to download filtered accounts, or browse Carry-forward requests, Fee waivers, and Statement history in read-only mode.',
            ],
      notes: [
        'Fee statements always keep the original billed fee in Charges and list approved waivers as their own "(Waived)" credit row so the full math is transparent.',
        'Fee waivers are strictly capped at the bill’s remaining unpaid balance, cannot reduce an account below zero, and the Waiver button is hidden once a learner is paid in full.',
        'The Carry-forward button is hidden automatically once a learner’s balance is paid or carry-forward has already been approved.',
        'Sending bulk fee reminder SMS requires HostPinnacle SMS credentials; learners without a valid Kenyan guardian phone number are automatically skipped, and delivery issues trigger a "Parent SMS delivery issue" notification.',
      ],
      keywords: ['learner balances', 'statement', 'waiver', 'fee waivers', 'waiver approvals', 'carry-forward', 'with balance only', 'send fee reminders', 'bulk sms', 'export csv', 'statement history'],
    });

    topics.push({
      id: 'outstanding-fees',
      path: '/outstanding-fees',
      title: 'Outstanding Fees',
      summary: 'Track schoolwide and per-class fee collection progress, inspect incoming carry-forwards, print class payment lists, and send bulk fee reminder SMS.',
      category: 'Fees & Payments',
      badge: !isHeadTeacher && !isBursar ? 'Delegated' : undefined,
      prerequisites: [
        'The Head Teacher must set the current term and save Fee Structures; learners whose level lacks a saved rate appear under Needs review with a warning on Expected this term.',
        'If no balances were carried forward into the active term, the carry-forward drawer displays "No unpaid balances were carried forward into Term [X], [Year].".',
      ],
      steps: [
        'Open Outstanding Fees under Fees & Payments in the sidebar.',
        'Review the four summary cards (Expected this term, Total collected, Learners who paid, Learners with no payment) and click View carried-forward learners if you want to inspect balances brought in from earlier terms.',
        'Compare class collection percentages under Class fee summaries and click View learners on any class row to open its drawer.',
        'Filter inside the class drawer by All learners, Paid in full, Partially paid, No payment, or Needs review, and use Statement, Pay (when permitted), or Open learner balances.',
        'Click Print learner list inside the drawer to preview a clean Fee payment list for the active filter and click Print / Save PDF.',
        'Click Send fee reminders at the top (Bursar, Head Teacher, or staff delegated Send Parent SMS) to preview and send bulk balance reminder SMS.',
      ],
      notes: [
        'Expected fees cover the current term only, while Paid in full requires clearing any earlier-term arrears as well.',
        'An asterisk (*) beside a balance on a printed Fee payment list marks a learner whose account needs review (missing fee rate or reconciliation).',
      ],
      keywords: ['outstanding fees', 'class collections', 'paid in full', 'partially paid', 'no payment', 'needs review', 'print learner list', 'carry-forwards', 'send fee reminders'],
    });

    topics.push({
      id: 'finance',
      path: '/finance',
      title: 'Financial Management',
      summary: 'Search recorded fee payments across any academic period, reprint official A4 receipts, and run internal balance checks.',
      category: 'Fees & Payments',
      badge: !isHeadTeacher && !isBursar ? 'Delegated' : undefined,
      prerequisites: [
        'The active academic period must be configured in School Settings; if no payments match your period or filters, the Payments Ledger displays "No payment records found.".',
      ],
      steps: [
        'Open Financial Management under Fees & Payments in the sidebar.',
        'On Payments Ledger, select Academic year and Term (or All terms), and optionally filter by Find payment (receipt number, learner name, or M-Pesa code) and From date / To date.',
        'Click View receipt on any payment row to open the Official Fee Payment Receipt and click Print Receipt to reprint an A4 copy.',
        'Switch to the Balance checks tab to run Internal balance checks for the selected period, inspect any bill-to-payment mismatches if listed, and click Recheck balances after resolution.',
      ],
      notes: [
        'Recorded fee payments cannot be edited or reversed; Financial Management is for auditing history, reprinting receipts, and verifying internal ledger consistency.',
      ],
      keywords: ['financial management', 'payments ledger', 'reprint receipt', 'view receipt', 'balance checks', 'reconciliation'],
    });
  }

  // ── FINANCE & REPORTING ─────────────────────────────────────────────────────
  if (canReadFinanceReports) {
    topics.push({
      id: 'expenses',
      path: '/expenses',
      title: 'Expenses',
      summary: isBursar
        ? 'Record school spending vouchers (VCH-YYYY-NNNN), manage expense categories, attach receipts/invoices, void current-term mistakes, and browse past terms.'
        : isHeadTeacher
          ? 'Review school expenses, approve or decline vouchers exceeding the approval threshold, inspect attachments, and cover current-term recording/voiding when the Bursar is on approved leave.'
          : 'Review recorded school expense vouchers, approval statuses, and supporting attachments in read-only mode.',
      category: 'Finance & Reporting',
      badge: isBursar ? undefined : isHeadTeacher ? 'Approve / Leave Cover' : 'Read-only',
      prerequisites: isBursar
        ? [
            'The Head Teacher must set the current academic term in School Settings and may optionally set an Expense Approval Threshold (KES).',
            'Vouchers at or below the threshold (or any voucher when the threshold is blank or 0) post immediately as Approved; vouchers strictly above the threshold save as Pending approval, are excluded from reports until approved, and notify the Head Teacher ("Expense voucher awaiting approval"). You receive "Expense voucher approved" or "Expense voucher declined" once decided.',
            'If no vouchers exist in the period, the list shows "No records in this period.".',
          ]
        : isHeadTeacher
          ? [
              'Configure or remove the Expense Approval Threshold (KES) in School Settings.',
              'Whenever the Bursar logs a voucher above the threshold, you receive an "Expense voucher awaiting approval" notification linking straight to Pending approval; you also receive "Expense voucher voided" if the Bursar voids a voucher.',
              'When the Bursar is on approved leave, a continuity banner ("Bursar on leave — Head Teacher continuity active") unlocks Manage categories, Record expense, and Correct / void for you.',
            ]
          : [
              'This page is read-only for delegated finance readers; recording, voiding, and approvals are handled by the Bursar and Head Teacher.',
            ],
      steps: isBursar
        ? [
            'Open Expenses under Finance & Reporting in the sidebar (or click Record expense on the Finance Dashboard).',
            'Click Manage categories whenever you need to add, rename, or archive spending categories (Miscellaneous cannot be renamed or archived).',
            'Click Record expense, enter Description, Amount (KES), optional Supplier / recipient, Expense date (today or earlier), Payment method (Cash or M-Pesa only, with reference if M-Pesa), Category, optional Receipt or supporting document (PDF/PNG/JPEG, max 2 MB), and Notes, then click Record transaction.',
            'Filter Expense history by Status pills (All, Pending approval, Approved, Declined) or search by Voucher, item or supplier.',
            'Click View voucher to inspect or Print / Save PDF, or click Download attachment to open uploaded proof.',
            'To cancel an erroneous current-term voucher (pending or approved), click Correct / void, enter a Reason (min 10 characters), and click Confirm void (notifies the Head Teacher).',
            'Click Browse past terms to view historical years and terms in read-only mode, then click Back to current term.',
          ]
        : isHeadTeacher
          ? [
              'Open Expenses under Finance & Reporting in the sidebar (or click an "Expense voucher awaiting approval" notification).',
              'Click the Pending approval status pill to inspect vouchers exceeding your approval threshold, and click View voucher / Download attachment to verify invoices.',
              'Click Approve → Confirm approval to post the voucher into expense totals and reports, or click Decline, enter a Reason for declining (min 5 characters), and click Confirm decline (both notify the Bursar).',
              'Use search or Browse past terms to audit earlier periods.',
              'While the Bursar is on approved leave, use Manage categories, Record expense (posts immediately as Approved), and Correct / void as needed.',
            ]
          : [
              'Open Expenses under Finance & Reporting in the sidebar.',
              'Filter by Status (All, Pending approval, Approved, Declined), search by Voucher, item or supplier, or click Browse past terms.',
              'Click View voucher to print or save as PDF, or click Download attachment to view supporting receipts.',
            ],
      notes: [
        'Expense vouchers use the sequential yearly format VCH-YYYY-NNNN (e.g. VCH-2026-0001) and accept Cash and M-Pesa only.',
        'Pending approval and Declined vouchers are automatically excluded from Financial Reports and Dashboard totals.',
        'Past/closed terms are read-only; pending vouchers from closed terms cannot be approved retroactively.',
      ],
      keywords: ['expenses', 'voucher', 'vch', 'approval threshold', 'pending approval', 'approve expense', 'decline expense', 'manage categories', 'attachment', 'void', 'browse past terms'],
    });

    topics.push({
      id: 'other-income',
      path: '/other-income',
      title: 'Non-Fee Income',
      summary: isBursar
        ? 'Record money received outside school fees (grants, donations, operational services, hall hire) with sequential receipts (INC-YYYY-NNNN), attach proof, and void current-term mistakes.'
        : isHeadTeacher
          ? 'Review recorded non-fee income receipts and attachments, with recording and voiding unlocked automatically while the Bursar is on approved leave.'
          : 'Review recorded non-fee income receipts and supporting attachments in read-only mode.',
      category: 'Finance & Reporting',
      badge: isBursar ? undefined : isHeadTeacher ? 'Oversight / Leave Cover' : 'Read-only',
      prerequisites: [
        'The Head Teacher must have configured the current academic term in School Settings; if no entries exist for the period, the list shows "No records in this period.".',
        ...(isHeadTeacher
          ? [
              'You receive a "Non-fee income receipt voided" notification whenever the Bursar voids a receipt; while the Bursar is on approved leave, continuity mode unlocks Record non-fee income and Correct / void for the current term.',
            ]
          : []),
      ],
      steps: isBursar
        ? [
            'Open Non-Fee Income under Finance & Reporting in the sidebar.',
            'Click Record non-fee income, fill in Description, Amount (KES), Received from, Date received (today or earlier), Payment method (Cash or M-Pesa only, with reference if M-Pesa), optional attachment (PDF/PNG/JPEG, max 2 MB), and Notes, then click Record transaction.',
            'Search Income history by Receipt, source or item, click View receipt (and Print / Save PDF), or click Download attachment.',
            'To cancel an erroneous current-term entry, click Correct / void, enter a Reason (min 10 characters), and click Confirm void (notifies the Head Teacher).',
            'Click Browse past terms to review historical periods in read-only mode.',
          ]
        : [
            'Open Non-Fee Income under Finance & Reporting in the sidebar.',
            'Search by Receipt, source or item, or click Browse past terms to inspect earlier periods.',
            'Click View receipt to print/save a PDF, or click Download attachment to inspect uploaded proof.',
            ...(isHeadTeacher
              ? ['While the Bursar is on approved leave, use Record non-fee income or Correct / void for current-term entries.']
              : []),
          ],
      notes: [
        'Non-fee income receipts use the sequential yearly format INC-YYYY-NNNN, post immediately without an approval threshold, and accept Cash and M-Pesa only.',
        'Voided receipts are removed from report totals while remaining visible in history and Finance Audit.',
      ],
      keywords: ['non-fee income', 'other income', 'inc', 'grant', 'donation', 'receipt', 'attachment', 'void', 'browse past terms'],
    });

    topics.push({
      id: 'financial-reports',
      path: '/financial-reports',
      title: 'Financial Reports',
      summary: 'Review term or full-year income and expense summaries, filter by date range or daily/monthly grouping, and export or print itemized signed reports.',
      category: 'Finance & Reporting',
      badge: isBursar ? undefined : 'Read-only',
      prerequisites: [
        'At least one academic term must be configured in School Settings; otherwise the page shows "Ask the Head Teacher to configure an academic term.".',
        'Totals include only recorded fee payments, non-voided non-fee income, and Approved non-voided expenses (pending and declined expense vouchers are excluded).',
      ],
      steps: [
        'Open Financial Reports under Finance & Reporting in the sidebar (or click View reports on the Finance Dashboard).',
        'Pick a Term (or All terms · [Year]) in the top selector and click Filters to narrow by From date / To date, switch Collection grouping between Daily and Monthly, or use quick presets (Today, This week, This month), then click Apply filters.',
        'Inspect the Income and Expense Report cards (Fee collections, Non-fee income, Total income, Total expenses, Net position), the By payment method breakdown, Fee collections table, and Expenses by category table.',
        'Click Export details on Fee collections, Export details on Expenses by category, or Export non-fee income to open the itemized export preview with Total (KES) and Prepared By / Verified By signature lines.',
        'Click Download CSV to save a spreadsheet or Print / Save PDF to print a formal signed report.',
      ],
      notes: [
        'Exports support up to 10,000 transactions per report — narrow the date range in Filters if a period exceeds that limit.',
        'Reports reflect recorded system receipts rather than an external bank reconciliation.',
      ],
      keywords: ['financial reports', 'income and expense', 'fee collections', 'non-fee income', 'expenses by category', 'download csv', 'print pdf', 'signatures'],
    });

    topics.push({
      id: 'finance-audit',
      path: '/finance-audit',
      title: 'Finance Audit',
      summary: 'Inspect the chronological, read-only trail of every finance action — showing who performed it, when (EAT), receipt/voucher numbers, and before/after changes.',
      category: 'Finance & Reporting',
      badge: 'Read-only',
      prerequisites: [
        'Events log automatically as staff record payments, intakes, fee structures, carry-forwards, waivers, expenses, approvals/declines, non-fee income, voids, term changes, finance settings changes, and bulk fee reminder SMS campaigns.',
        'If no entries match your filters, the table displays "No audit events match these filters.".',
      ],
      steps: [
        'Open Finance Audit under Finance & Reporting in the sidebar.',
        'Pick a Calendar year (and click Apply year), filter by Term and Activity type (Fee payments, Fee rates/bills/carry-forward, Expenses and categories, Non-fee income, or Academic periods), or type a name, learner, M-Pesa code, or voucher/receipt number into Search finance audit.',
        'Click any row to open its detail modal showing Staff member, Recorded at (EAT), Voucher / receipt, and side-by-side Before and After values.',
        'Use Previous and Next at the bottom to browse pages of 25 events.',
      ],
      notes: [
        'Finance Audit is tamper-evident and strictly read-only for every role; Head Teacher notifications for voided expenses or non-fee income link directly here.',
      ],
      keywords: ['finance audit', 'audit trail', 'history', 'before after', 'voided', 'who changed', 'activity type'],
    });
  }

  // ── SCHOOL ADMINISTRATION ───────────────────────────────────────────────────
  if (isHeadTeacher) {
    topics.push({
      id: 'settings',
      path: '/settings',
      title: 'School Settings',
      summary: 'Manage school identity and logo, finance/SMS defaults (expense approval threshold and automatic fee receipt SMS), academic term dates and switches, Year-End Promotion, and Pending Grade 9 Graduations.',
      category: 'School Administration',
      prerequisites: [
        'School Settings is exclusive to the Head Teacher and cannot be delegated.',
        'Before switching terms, review the automated checklist inside Review transition (open exams, pending carry-forwards, and pending fee payment intakes).',
        'Before running Year-end promotion, Term 3 of the outgoing year must be active and past its closing date, Term 1 dates for the incoming year must be saved, all outgoing exams must be deployed/locked (or draft), and pending carry-forwards and payment intakes must be decided.',
      ],
      steps: [
        'Open School Settings under School Administration in the sidebar.',
        'Upload the Junior Secondary / Main School Logo (used on the login page, sidebar, official letters, and Upper Primary / Junior Secondary receipts and documents) and the Pre-Primary & Lower Primary Logo (used on fee receipts and fee statements for Playgroup–PP2 and Grades 1–3), and edit School identity and Contact details.',
        'Under Academic defaults, set Absence SMS Alert Threshold (1–30 days), set Expense Approval Threshold (KES) (leave blank or 0 to let all Bursar expenses post immediately; enter an amount so vouchers above it require your approval), and tick or untick Automatic fee payment receipt SMS, then click Save School Settings.',
        'Under Term schedule, click Configure next year dates to prepare upcoming year dates, or click Edit Dates on any term row to adjust opening/closing dates and click Save Term Dates.',
        'To open another term in the current year, click Review transition on an inactive term, check the automated warnings, enter a Reason for proceeding if prompted, and click Confirm term switch (notifies the Bursar and Secretary with "Academic period updated").',
        'At the end of Term 3, click Year-end promotion to preview blockers, grade promotions, cleared Grade 9 graduates, and learners with unpaid balances who will enter Pending Graduation; once blockers are cleared, tick the confirmation checkbox and click Promote now.',
        'If any Grade 9 learners appear in Pending Grade 9 Graduation below Term schedule, click Pay Balance & Graduate (Cash or M-Pesa, exact remaining balance — non-reversible, prints a receipt) or click Graduate Learner once their balance shows Cleared.',
      ],
      notes: [
        'A Grade 9 learner cannot graduate with an unpaid fee balance; learners in Pending Graduation are not billed for the new year.',
        'Year-end promotion unlinks all Class Teachers and automatically notifies the Deputy Head ("Assign class teachers for new year") along with the Bursar and Secretary.',
        'Automatic fee payment receipt SMS requires active HostPinnacle SMS credentials and texts the primary guardian automatically after every direct or intake-verified fee payment.',
      ],
      keywords: ['school settings', 'logo', 'academic terms', 'term transition', 'expense approval threshold', 'automatic fee receipt sms', 'year-end promotion', 'pending graduation', 'grade 9'],
    });

    topics.push({
      id: 'staff',
      path: '/staff',
      title: 'Staff Management',
      summary: 'Invite staff of any role, manage pending invitations, edit profiles and teaching qualifications, print employment contracts, recover emails, reset 2FA, deactivate/reactivate accounts, and manage school subjects.',
      category: 'School Administration',
      prerequisites: [
        'Register school subjects via Manage Subjects first so you can select a new teacher’s Subjects Qualified to Teach during invitation.',
        'Single-seat leadership roles (Head Teacher, Deputy Head, DoS, Bursar, Secretary) can only have one active holder or pending invitation at a time — revoke the existing role or cancel a pending invitation first before reassigning that seat.',
        'No in-app notification fires when a staff member accepts an invitation; check Active Staff and Pending Invitations to monitor onboarding.',
      ],
      steps: [
        'Open Staff Management under School Administration in the sidebar and switch between Active Staff, Pending Invitations, and Deactivated Staff tabs.',
        'Click Invite Staff, fill in Personal Details, Professional Details (Email, Role, optional TSC Number), optional Subjects Qualified to Teach, and Financial Details (Salary and Payment Day), optionally click Preview Contract, and click Send Invitation.',
        'On Pending Invitations, click Refresh invitations to check email delivery status, or use row actions to Resend Invitation, Cancel Invitation, or delete Expired/Cancelled invitations.',
        'On any Active Staff row, click the contract icon to Preview & Print an Employment Contract, or click the pencil icon to edit profile details, qualified subjects, salary, or click Revoke office role and keep as Teacher.',
        'Use the envelope icon (Recover / Change Staff Email) or refresh icon (Reset 2FA Configuration) — both require your Head Teacher password — when a staff member loses inbox access or needs fresh 2FA setup.',
        'Use the shield icon to Deactivate Staff Account (or Reactivate from Deactivated Staff).',
        'Click Manage Subjects in the header to add subjects via Batch Add Multiple or Single Add (leaving Code blank auto-generates a level-prefixed code: PPE-, LP-, UP-, or JSS-), or edit/delete existing subjects.',
      ],
      notes: [
        'You cannot deactivate a teacher who is currently assigned as a Class Teacher — ask the Deputy Head to unassign or reassign their class in Class & Teacher Allocations first.',
        'The Secretary can also invite teaching staff and manage school subjects directly from Staff & Subjects; leadership roles, contracts, salaries, edits, deactivation, email recovery, and 2FA resets remain exclusive to the Head Teacher.',
        'Staff who forget their password use the Forgot Password link on the sign-in screen.',
      ],
      keywords: ['staff management', 'invite staff', 'pending invitations', 'employment contract', 'edit staff', 'qualified subjects', 'manage subjects', 'subject code', 'email recovery', 'reset 2fa', 'deactivate'],
    });

    topics.push({
      id: 'permissions',
      path: '/permissions',
      title: 'Staff Permissions',
      summary: 'Grant or revoke extra delegated permissions for individual active staff members, or enable Deputy operational modules on your own account.',
      category: 'School Administration',
      prerequisites: [
        'Staff members must have active accounts (accepted their invitation) before they appear in Active Staff.',
        'Saving changes for another staff member immediately applies their updated access and sends them a "Your Account Permissions Were Updated" notification.',
      ],
      steps: [
        'Open Staff Permissions under School Administration in the sidebar.',
        'Search and select a staff member from Active Staff on the left.',
        'Review the five permission categories: role defaults are locked as Included by role, while extra checkboxes can be ticked or unticked (marked Extra delegated when enabled).',
        'Click Save permissions in the bottom bar to apply immediately, or click Discard to revert unsaved changes.',
      ],
      notes: [
        'Protected Head Teacher-only areas (School Settings, Staff Management, Staff Permissions, Year-End Promotion, and Official Letters) can never be delegated.',
        'Record Fee Payments is blocked for the Secretary (Blocked · use Fee Intake) so office payments always go through the Bursar’s Fee Intake Review queue.',
        'Deputy operational pages (Allocations, Timetable, Inventory, Leave-Outs) stay hidden from your own sidebar unless you select yourself here and enable them.',
      ],
      keywords: ['staff permissions', 'delegate', 'grant', 'revoke', 'extra delegated', 'included by role', 'deputy modules'],
    });

    topics.push({
      id: 'letters',
      path: '/letters',
      title: 'Official Letters',
      summary: 'Compose, format, edit, archive, preview, and print official A4 school letterhead documents featuring your school logo and contact details.',
      category: 'School Administration',
      prerequisites: [
        'Upload your school crest and confirm your school name, motto, P.O. Box, county, phone, and email in School Settings so they appear accurately on every letterhead.',
        'When no letters exist yet, the table prompts you to click Generate New Letter.',
      ],
      steps: [
        'Open Official Letters under School Administration in the sidebar and click Generate New Letter.',
        'Enter Letter Title / Subject Line, optional Recipient Name (defaults to To Whom It May Concern), and optional Recipient Address / Institution.',
        'Compose the body using the rich-text toolbar (Bold, Italic, Underline, Section heading, Bullet/Numbered lists, Alignment, Clear formatting, Undo/Redo) and click Generate & Archive.',
        'Click Preview / Print on any archived letter to inspect the formatted A4 letterhead (with logo, reference number, signature line, and stamp box) and click Print A4 Letter.',
        'Use the pencil icon (Edit Letter) to update an archived letter or the trash icon (Delete Letter) to delete it permanently.',
      ],
      notes: [
        'Official Letters is strictly exclusive to the Head Teacher and cannot be delegated.',
      ],
      keywords: ['official letters', 'letterhead', 'logo', 'rich text', 'print a4', 'archive', 'edit letter'],
    });
  }

  if (isSecretary) {
    topics.push({
      id: 'secretary-staff-subjects',
      path: '/staff',
      title: 'Staff & Subjects',
      summary: 'Invite teaching staff directly without Head Teacher approval, manage pending invitations, and maintain school subjects across all four levels.',
      category: 'School Administration',
      prerequisites: [
        'Add school subjects via Manage Subjects first if you want to tag a new teacher’s Subjects Qualified to Teach during invitation.',
        'Teaching staff invitations send immediately with no Head Teacher approval needed.',
      ],
      steps: [
        'Open Staff & Subjects under School Administration in the sidebar.',
        'Browse Active Staff (read-only directory) or switch to Pending Invitations to track onboarding links.',
        'Click Invite Staff, complete Personal Details, Email, teaching Role, optional TSC Number, and Subjects Qualified to Teach, then click Send Invitation.',
        'On Pending Invitations, click Refresh invitations to check email status, or Resend, Cancel, or delete Expired/Cancelled invitations.',
        'Click Manage Subjects to add subjects via Batch Add Multiple or Single Add (leave Code blank to auto-generate PPE-, LP-, UP-, or JSS- codes), or edit and remove existing subjects.',
      ],
      notes: [
        'Leadership roles, salaries, employment contracts, editing/deactivating staff accounts, email recovery, and 2FA resets remain exclusive to the Head Teacher.',
      ],
      keywords: ['staff and subjects', 'invite teacher', 'pending invitations', 'manage subjects', 'subject code', 'secretary'],
    });
  }

  if (canManageInventory) {
    topics.push({
      id: 'inventory',
      path: '/inventory',
      title: 'School Inventory',
      summary: 'Catalog school assets and supplies, monitor low-stock alerts, issue checkouts to teachers, track overdue returns, and log returned items.',
      category: 'School Administration',
      badge: !isDeputy ? 'Delegated' : undefined,
      prerequisites: [
        'Teachers must have active staff accounts before they appear in Checked Out To (Teacher Name) during checkout.',
        'Checking out an item sends an "Equipment issued" notification to the teacher, marking it returned sends "Equipment return recorded", and passing the expected return date automatically notifies both the teacher ("Equipment overdue") and the Deputy Head ("Equipment return overdue").',
      ],
      steps: [
        'Open School Inventory under School Administration in the sidebar and check the four KPI cards (Registered Assets, Units Available, Active Checkouts, and Stock Alerts for items with 3 or fewer units left).',
        'Click Add Item to register a new asset (Name, Category, Total Initial Quantity, optional Description/Serial Info) and click Save Asset Item.',
        'On Asset Catalog, search or filter by category, click Edit to update quantities or notes, or click Checkout Item (or Checkout on a row), pick the item, teacher, quantity, and optional Expected Return Date, and click Complete Checkout.',
        'Switch to Checkouts & Returns, filter by All, Active, Overdue, or Returned, and click Mark Returned once borrowed items are brought back.',
      ],
      notes: [
        'You cannot reduce an item’s Total Quantity below the units currently checked out, and out-of-stock items (0 available) cannot be checked out until stock is restored.',
      ],
      keywords: ['school inventory', 'assets', 'catalog', 'checkout', 'mark returned', 'overdue', 'stock alerts'],
    });
  }

  if (canManageLeave) {
    topics.push({
      id: 'leave-requests',
      path: '/leave-requests',
      title: 'Teacher Leave-Outs',
      summary: 'Log and approve teaching staff leave-out slips, assign eligible stand-in Class Teachers with full class delegation, print A4 Leave Out Sheets, and mark teachers reported back.',
      category: 'School Administration',
      badge: !isDeputy ? 'Delegated' : undefined,
      prerequisites: [
        'Keep Class & Teacher Allocations up to date so the system detects Class Teachers accurately and filters eligible stand-in teachers by level.',
        'Saving a leave-out slip immediately sends "Leave approved" to the teacher, "Class cover assigned" (with Open register) to the stand-in teacher, and — if the teacher has scheduled exam invigilation during those dates — an "Exam invigilation conflict" alert to the Director of Studies.',
        'Clicking Mark Returned sends "Class cover ended" to both the returning teacher and stand-in teacher and immediately restores the returning teacher’s portal access.',
      ],
      steps: [
        'Open Teacher Leave-Outs under School Administration in the sidebar and click Log Leave Out Slip.',
        'Select Teacher Seeking Permission (teaching staff only; leadership seats are excluded).',
        'If the selected teacher is an active Class Teacher, pick an eligible Substitute / Standing-In Class Teacher from the filtered dropdown.',
        'Enter Departure Date, Departure Time, Duration (in Hours or Days — expected return date calculates automatically), 1. Primary Reason (plus optional 2nd/3rd reasons), and optional approval note, then click Save & Generate Slip.',
        'Click Leave Sheet on any row in Teacher Leave History to preview and click Print Leave Out Sheet for an official A4 copy.',
        'Once the teacher reports back to school, click Mark Returned on their Away (Active) row to mark them Reported Back, restore their portal access, and end the stand-in cover.',
      ],
      notes: [
        'Leadership roles (Head Teacher, Deputy Head, Director of Studies, Bursar, and Secretary) cannot be placed on a Teacher Leave-Out Sheet.',
        'Stand-in Class Teacher eligibility: existing Class Teachers are excluded; Bursar/Secretary accounts without teaching subjects are excluded; Upper/Junior teachers cannot stand in for Playgroup–Grade 3 classes, and Playgroup–Grade 3 teachers cannot stand in for Grades 4–9 classes.',
        'Full delegation: while covering a Class Teacher, the stand-in automatically receives full access to Daily Class Register, Class Learners, Marksheet/CAT Entry, Class Exam Progress, Class Results, and Student Reports for that class until you click Mark Returned.',
        'While a teacher is Away (Active), their account is locked to the standalone On Approved Leave status screen and all other workspace pages are blocked.',
      ],
      keywords: ['teacher leave-outs', 'leave slip', 'stand-in', 'substitute', 'delegation', 'mark returned', 'leave sheet', 'print', 'invigilation conflict'],
    });
  }

  if (canReadVisitors) {
    topics.push({
      id: 'visitors',
      path: '/visitors',
      title: 'Visitor Logbook',
      summary: isSecretary
        ? 'Log special school visitors with phone number and purpose, track who is currently on site, sign visitors out upon departure, and search visit history.'
        : 'Inspect recorded special school visitors, contact numbers, visit purposes, hosts, and sign-in/out times in read-only mode.',
      category: 'School Administration',
      badge: isSecretary ? undefined : isHeadTeacher ? 'Read-only' : 'Delegated',
      prerequisites: isSecretary
        ? [
            'Saving a new visitor entry automatically sends an instant in-app notification ("New School Visitor Logged" with name, phone, purpose, and View Visitor Log button) to the Head Teacher.',
          ]
        : [
            'Wait for the Secretary to log visits; as Head Teacher, you receive an instant "New School Visitor Logged" notification for every new visitor.',
          ],
      steps: isSecretary
        ? [
            'Open Visitor Logbook under School Administration in the sidebar and check Visitors Today, Currently Signed In, and Matching Records.',
            'Click Log Visitor, enter Full Name, Phone Number, Date of Visit, Purpose of Visit, and optional ID/Passport, Organization, Person/Office Visited, Time In, Time Out, and Notes, then click Log Visitor.',
            'When a visitor departs, click Sign Out on their row to record their departure time.',
            'Use Edit entry (pencil icon) or Remove entry (trash icon) to correct records, and search or filter by From date / To date.',
          ]
        : [
            'Open Visitor Logbook under School Administration in the sidebar (or click View Visitor Log from a visitor notification).',
            'Review Visitors Today, Currently Signed In, and Matching Records, and search by name, phone, purpose, organization, host, or date range.',
          ],
      notes: [
        'Adding, editing, signing out, and removing visitor entries are managed exclusively by the Secretary.',
      ],
      keywords: ['visitor logbook', 'log visitor', 'sign out', 'guest', 'phone', 'purpose', 'notification'],
    });
  }

  // ── COMMUNICATION ───────────────────────────────────────────────────────────
  topics.push({
    id: 'school-events',
    path: '/school-events',
    title: 'School Events',
    summary: isSecretary
      ? 'Create school calendar events, manage reusable parent groups and external staff contacts, queue single-segment SMS announcements, and check delivery status.'
      : 'View upcoming and past school events with dates, East Africa Time schedules, venues, and notes (read-only).',
    category: 'Communication',
    badge: isSecretary ? undefined : 'Read-only',
    prerequisites: isSecretary
      ? [
          'Active learners must have primary guardians with valid mobile numbers in Admissions to receive parent SMS announcements.',
          'Queuing an announcement to internal staff immediately sends each selected staff member an in-app notification; if any SMS fails or is unconfirmed, you receive an "Event announcement needs attention" notification.',
        ]
      : [
          'Wait for the School Secretary to publish events (if none exist yet, the page displays "No school events yet."). If the Secretary includes you in an event announcement, you also receive an in-app notification.',
        ],
    steps: isSecretary
      ? [
          'Open School Events under Communication in the sidebar and click Create event to enter Event title, Event type, Event date, optional Start/End time (EAT), Venue, and Notes, then click Save event.',
          'Select an event from the list, choose Audience (Staff and/or Parents), pick internal staff or Add external staff, and choose Selected parents, All parents, or a Saved parent group (use Save as group to reuse recipient lists).',
          'Edit the SMS message so it fits within 1 SMS segment, click Review announcement, verify the deduplicated recipient count, and click Send SMS announcement.',
          'Under Announcements, click Refresh status or Check delivery on submitted messages to confirm carrier delivery.',
        ]
      : [
          'Open School Events under Communication in the sidebar.',
          'Select any event from the list to read its type, date, time (EAT), venue, and notes.',
        ],
    notes: isSecretary
      ? [
          'Event SMS messages must stay within 1 SMS segment, and duplicate mobile numbers across siblings or staff/parents are merged automatically to one SMS per phone.',
          'Events cannot be edited or deleted once saved — double-check date, time, and venue before clicking Save event.',
        ]
      : [
          'Creating events and sending event SMS announcements are managed exclusively by the School Secretary.',
        ],
    keywords: ['school events', 'calendar', 'create event', 'announce event', 'parent group', 'external staff', 'sms', 'check delivery'],
  });

  if (canSendParentSms) {
    topics.push({
      id: 'parent-communication',
      path: '/parent-communication',
      title: 'Parent Communication',
      summary: 'Search for a learner’s primary guardian, send a single-segment SMS for a specific school reason, and track carrier delivery status.',
      category: 'Communication',
      badge: !isHeadTeacher && !isSecretary ? 'Delegated' : undefined,
      prerequisites: [
        'Learners (active or pending admission) must have a primary guardian with a valid mobile number in Admissions.',
        'If an SMS fails to send or deliver, you receive a "Parent message needs attention" notification with a Check delivery link.',
      ],
      steps: [
        'Open Parent Communication under Communication in the sidebar and pick Reason for contacting (Academic performance, Fees, Attendance, Meeting or callback, or Admissions and documents).',
        'Type at least 2 characters in Find a learner or guardian, click Search, and select the learner to load their guardian’s phone number and Recent messages.',
        'Edit the pre-filled Message within 1 SMS segment, click Review SMS, confirm the recipient details, and click Send SMS.',
        'Under Recent messages, click Check delivery on any submitted message to refresh its carrier status.',
      ],
      notes: [
        'Changing Reason for contacting clears the selected learner and draft so you do not send a message under the wrong category.',
        'Messages longer than 1 SMS segment cannot be sent until shortened.',
      ],
      keywords: ['parent communication', 'sms', 'guardian', 'check delivery', 'reason', 'message'],
    });
  }

  // ── ACCOUNT & NOTIFICATIONS ─────────────────────────────────────────────────
  if (isTeacher) {
    topics.push({
      id: 'on-leave-status',
      title: 'When You Are On Approved Leave',
      summary: 'Understand what happens to your portal account while you are away on an approved leave-out slip.',
      category: 'Account & Notifications',
      badge: 'Info',
      prerequisites: [
        'This standalone screen activates automatically whenever the Deputy Head logs an active leave-out slip for you in Teacher Leave-Outs (you receive a "Leave approved" notification).',
        'Normal portal access returns only after you report back to school and the Deputy Head clicks Mark Returned ("Class cover ended" notification).',
      ],
      steps: [
        'If you sign in while on approved leave, the portal automatically opens the On Approved Leave screen with all other pages paused.',
        'Check your Expected Return date/time, Departure & Duration, assigned Substitute Teacher (if you are a Class Teacher), and Approval Status.',
        'Scroll down and click Print Leave Out Sheet if you need a printed A4 copy of your approved slip.',
        'Once you return to school and the Deputy Head marks you returned, click Refresh Status in the top bar to restore your full workspace immediately.',
      ],
      notes: [
        'All school actions and URLs are blocked during your leave for security and audit integrity; if you are a Class Teacher, your assigned stand-in handles registers and class duties until you are marked returned.',
      ],
      keywords: ['on leave', 'approved leave', 'locked screen', 'substitute teacher', 'expected return', 'refresh status', 'leave out sheet'],
    });
  }

  topics.push({
    id: 'my-account',
    path: '/my-account',
    title: 'My Account (Password, Email & 2FA)',
    summary: 'View your profile, change your sign-in password, request a verified email change, or reset two-factor authentication (2FA) across all devices.',
    category: 'Account & Notifications',
    prerequisites: [
      'You need your current password to update your password, change your email address, or reset 2FA.',
      'If you lose access to your email inbox completely, ask the Head Teacher to run Recover / Change Staff Email from Staff Management.',
    ],
    steps: [
      'Click your name / My Account near the bottom of the sidebar.',
      'To change your password, enter Current password, New password (at least 8 characters, different from current), and Confirm new password, then click Update password (other devices sign out automatically while this session stays active).',
      'To change your verified email, enter New email address and Current password confirmation, click Send verification link, and click the link in your new inbox within 60 minutes (all sessions sign out once confirmed).',
      'To force fresh 2FA sign-in everywhere, click Reset 2FA & sign out everywhere, enter your Current password, and click Confirm & reset 2FA.',
    ],
    notes: [
      'Your verified email address is used both to sign in and to receive 6-digit 2FA OTP login codes.',
    ],
    keywords: ['my account', 'password', 'change email', 'verification link', '2fa', 'otp', 'sign out all devices'],
  });

  if (isHeadTeacher || isDeputy) {
    topics.push({
      id: 'notifications-and-chat',
      title: 'Notifications & Staff Messages',
      summary: 'Act on real-time school alerts from the Notifications bell, chat two-way with office colleagues, and send direct notification messages to teachers and the DoS.',
      category: 'Account & Notifications',
      prerequisites: [
        'Notifications arrive automatically as school workflows happen (admissions, transfers, overdue registers, carry-forwards, fee waivers, expense approvals, visitor logs, and deployed results); when empty, the inbox shows "No notifications yet.".',
        'Colleagues must have active accounts to appear in Staff Messages.',
      ],
      steps: [
        'Click the Notifications bell in the top-right header bar to inspect unread alerts.',
        'Click any notification or its action button (such as Review & approve, Approve transfer, View Visitor Log, or View attendance) to mark it read and jump straight to the task, or click Mark all as read.',
        'Click the Staff Messages speech-bubble icon next to the bell, search for a colleague in Search staff, type in Write a message, and send.',
        'Click or hover over any message you sent to Edit (Save edit) or Unsend (Unsend for everyone).',
      ],
      notes: [
        'Chats with office roles (Head Teacher, Deputy Head, Bursar, Secretary) are two-way with Seen read receipts.',
        'Messages sent to Teachers or the Director of Studies deliver directly into their Notifications bell ("Message from [Your Name]") and are one-way.',
      ],
      keywords: ['notifications', 'bell', 'alerts', 'mark all as read', 'staff messages', 'staff chat', 'edit message', 'unsend'],
    });
  } else if (isBursar || isSecretary) {
    topics.push({
      id: 'notifications-and-chat',
      title: 'Notifications & Staff Messages',
      summary: 'Act on real-time office alerts from the Notifications bell and exchange two-way direct messages with fellow office staff.',
      category: 'Account & Notifications',
      prerequisites: [
        'Notifications arrive automatically for office workflows (payment intake handovers, admission/transfer outcomes, carry-forward and waiver decisions, expense approvals, fee structure updates, and term transitions); when empty, the inbox shows "No notifications yet.".',
      ],
      steps: [
        'Click the Notifications bell in the top-right header bar to view unread alerts.',
        'Click any notification or its action button (such as Verify payment, View submissions, or Open finance) to mark it read and jump straight to the task, or click Mark all as read.',
        'Click the Staff Messages speech-bubble icon next to the bell to chat two-way with office staff (Head Teacher, Deputy Head, Bursar, and Secretary).',
        'Click or hover over any message you sent to Edit or Unsend it.',
      ],
      notes: [
        'Teaching staff and the Director of Studies do not appear in the Bursar or Secretary contact list in Staff Messages.',
      ],
      keywords: ['notifications', 'bell', 'alerts', 'staff messages', 'staff chat', 'office chat', 'mark all as read'],
    });
  } else {
    topics.push({
      id: 'notifications-and-chat',
      title: 'Notifications Inbox',
      summary: 'Receive real-time alerts for class and subject allocations, timetable updates, exam schedules, marksheet statuses, equipment checkouts, and direct messages from school leadership.',
      category: 'Account & Notifications',
      prerequisites: [
        'Notifications arrive automatically when the Deputy Head assigns classes, subjects, timetables, cover duties, or equipment, when the DoS publishes exam timetables or marking/invigilation duties, when marksheets are returned or results deployed, or when the Head Teacher or Deputy Head messages you.',
      ],
      steps: [
        'Click the Notifications bell in the top-right header bar whenever an unread badge appears.',
        'Click any notification or its action button (such as View class, View timetable, Open register, Enter marks, Forward marks, or Reassign invigilator) to mark it read and jump directly to that page.',
        'Click Mark all as read once reviewed, or scroll down and click Load older notifications to inspect earlier alerts.',
      ],
      notes: [
        'The Staff Messages chat icon is for office roles only; direct messages from the Head Teacher or Deputy Head appear right inside your Notifications bell as "Message from [Name]".',
      ],
      keywords: ['notifications', 'bell', 'alerts', 'mark all as read', 'action button', 'messages'],
    });
  }

  return topics;
}

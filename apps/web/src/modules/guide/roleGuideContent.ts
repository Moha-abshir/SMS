import {
  DEFAULT_NAVIGATION_GROUP_ORDER,
  getNavigationGroupOrder,
  type NavigationGroup,
} from '../../lib/navigationOrder';

export type GuideCategory = NavigationGroup | 'Account & Notifications';

export interface GuideUserContext {
  roleName: string;
  delegatedPermissions: string[];
  isClassTeacher: boolean;
  hasSubjectAllocations: boolean;
  hasCatAssignment: boolean;
  isLowerPrimaryOrPP: boolean;
}

export interface GuideTopic {
  id: string;
  path: string;
  title: string;
  summary: string;
  category: GuideCategory;
  badge?: string;
  steps: string[];
  notes?: string[];
  keywords: string[];
}

export const GUIDE_CATEGORY_ORDER: readonly GuideCategory[] = [
  ...DEFAULT_NAVIGATION_GROUP_ORDER,
  'Account & Notifications',
];

export function getGuideCategoryOrder(
  roleName: string | undefined | null,
): readonly GuideCategory[] {
  return [...getNavigationGroupOrder(roleName), 'Account & Notifications'];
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
  const officeTeacher = isHeadTeacher || isDeputy || isBursar || isSecretary;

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

  // ── STUDENTS ────────────────────────────────────────────────────────────────
  if (canReviewAdmissions || canCreateStudents) {
    const isSecretaryOnly = isSecretary && !canReviewAdmissions;
    topics.push({
      id: 'admissions',
      path: '/admissions',
      title: isSecretary ? 'Admissions' : 'Admissions & Students',
      summary: isSecretaryOnly
        ? 'Admit learners via single entry or Excel bulk import, manage profiles, and submit transfer requests for Head Teacher approval.'
        : 'Review pending learner admissions and transfer requests, admit or bulk-import learners, and manage transferred/expelled records.',
      category: isSecretary ? 'School Administration' : 'Students',
      badge: !isHeadTeacher && !isSecretary ? 'Delegated' : undefined,
      steps: isSecretaryOnly
        ? [
            'Open Admissions from the sidebar and choose the learner roster, My Submissions, or Transferred/Expelled tab.',
            'To admit one learner, click Admit Learner, fill in the learner and guardian details, and submit for Head Teacher approval.',
            'To bulk import many learners, download the Excel (.xlsx) template, fill at least 20 valid learner rows in the Learners sheet (use Admit Learner for fewer than 20), upload it, and wait for the progress bar to finish before closing or navigating away.',
            'To request a learner transfer, open the active learner’s actions, submit a transfer request with reason and optional destination school, and track its status under My Submissions.',
            'Use the Transferred / Expelled tab to inspect archived learner details (exam results are omitted there).',
          ]
        : [
            'Open Admissions & Students from the sidebar to review the active roster, pending admissions, pending transfer requests, and archived learners.',
            'Check the Pending Admissions tab to approve or reject applications submitted by the Secretary.',
            'Check the Pending Transfers tab (or click Approve from a notification) to approve or decline Secretary-initiated transfer requests.',
            'When transferring or expelling a learner with an unpaid fee balance, choose whether to exit with balance or settle the exact remaining balance first (recorded as a regular fee payment).',
            'Use Excel (.xlsx) Bulk Import with the downloadable template when adding multiple learners at once — stay on the modal until the progress bar finishes.',
          ],
      notes: [
        'Secretary-initiated learner transfers require Head Teacher approval before the learner leaves the active roster.',
        'Bulk import uses Excel (.xlsx) files and locks actions while importing so no duplicate rows are created.',
        'Transferred and expelled learners remain searchable in their own tab for record-keeping.',
      ],
      keywords: ['admit', 'admission', 'student', 'learner', 'excel', 'xlsx', 'bulk import', 'transfer', 'expel', 'archived', 'pending'],
    });
  }

  if (canSeeAttendanceOversight) {
    topics.push({
      id: 'attendance-oversight',
      path: '/attendance',
      title: 'Attendance Oversight',
      summary: 'Monitor daily register submissions across all classes (read-only), review absence reasons, and notify parents of absent learners.',
      category: 'Students',
      badge: !isHeadTeacher && !isDeputy ? 'Delegated' : undefined,
      steps: [
        'Open Attendance Oversight to see which classes have submitted today’s roll call and which class teachers are still pending.',
        'Click Inspect Register on any submitted class card to review Present/Absent records and any optional absence reasons recorded by the class teacher.',
        'Switch to the Absentee Parents Hub tab to review absent learners and their teacher-recorded reasons.',
        canSendParentSms
          ? 'Use Send SMS or Notify All Absent to dispatch parent absence alerts directly from the Absentee Parents Hub.'
          : 'Escalate unnotified absences to the Head Teacher or Secretary if a parent SMS needs to be sent.',
      ],
      notes: [
        'Only assigned class teachers (or active stand-in covers) submit registers; leadership oversight is strictly read-only.',
        'On every academic school day at 2:00 PM, the Head Teacher receives in-app notifications for absent learners awaiting parent SMS and any class whose register has not yet been completed.',
      ],
      keywords: ['attendance', 'register', 'roll call', 'absent', 'present', 'oversight', 'sms', 'reason'],
    });
  }

  // ── CLASSES & TEACHING ──────────────────────────────────────────────────────
  if (canManageAllocations) {
    topics.push({
      id: 'allocations',
      path: '/allocations',
      title: 'Class & Teacher Allocations',
      summary: 'Assign Class Teachers, allocate Subject Teachers to Upper Primary & Junior Secondary classes, and manage subjects.',
      category: 'Classes & Teaching',
      badge: !isDeputy ? 'Delegated' : undefined,
      steps: [
        'Open Class & Teacher Allocations from the sidebar.',
        'Assign one active Class Teacher to each single-stream class (PP1 through Grade 9).',
        'For Upper Primary (Grades 4–6) and Junior Secondary (Grades 7–9), allocate teachers to each subject taught.',
        'Add or update subjects when curriculum offerings change before generating timetables or marksheets.',
      ],
      notes: [
        'Pre-Primary and Lower Primary (PP1–Grade 3) are self-contained classes where the Class Teacher handles all subjects.',
        'After year-end promotion, all classes are unlinked and previous-year class teachers appear as one-click suggestions so you can confirm each new-year assignment (including across Grade 3 → Grade 4 boundaries).',
        'This school uses one class per grade level (no East/West or A/B streams).',
      ],
      keywords: ['allocation', 'class teacher', 'subject teacher', 'assign', 'subject', 'stream'],
    });
  }

  const showTimetableTopic =
    canManageTimetable ||
    (isTeacher && !(ctx.isClassTeacher && ctx.isLowerPrimaryOrPP)) ||
    ((officeTeacher || isDos) && (ctx.isClassTeacher || ctx.hasSubjectAllocations));

  if (showTimetableTopic) {
    topics.push({
      id: 'timetable',
      path: '/timetable',
      title: canManageTimetable ? 'School Timetable' : 'My Timetable',
      summary: canManageTimetable
        ? 'Configure lesson periods and breaks, generate class/teacher timetables, and swap lesson slots safely.'
        : 'View your weekly teaching schedule by day, period, class, and subject.',
      category: 'Classes & Teaching',
      badge: canManageTimetable && !isDeputy ? 'Delegated' : undefined,
      steps: canManageTimetable
        ? [
            'Open School Timetable and verify the period count, start times, and break configuration.',
            'Confirm Class & Teacher Allocations are complete before clicking Generate Timetable.',
            'Review class and teacher timetable views to spot any free periods or scheduling preferences.',
            'To adjust a lesson, use slot swapping so the system automatically checks for teacher/class clashes.',
          ]
        : [
            'Open My Timetable from the sidebar.',
            'Review your assigned lessons across Monday–Friday with exact class names and times.',
            'Contact the Deputy Head if a lesson needs to be swapped or adjusted.',
          ],
      notes: canManageTimetable
        ? ['Only users with School Timetable Management access (Deputy Head by default, or delegated via Staff Permissions) can edit or regenerate timetables.']
        : ['My Timetable is hidden for self-contained PP1–Grade 3 Class Teachers who manage their own full-day schedule.'],
      keywords: ['timetable', 'schedule', 'period', 'lesson', 'swap', 'generate', 'clash'],
    });

    if (
      canManageTimetable &&
      (isDeputy || ((ctx.isClassTeacher || ctx.hasSubjectAllocations) && !ctx.isLowerPrimaryOrPP))
    ) {
      topics.push({
        id: 'my-timetable',
        path: '/my-timetable',
        title: 'My Timetable',
        summary: 'View and print your personal weekly teaching schedule directly without browsing School Timetable.',
        category: 'Classes & Teaching',
        steps: [
          'Open My Timetable from the sidebar.',
          'Review your assigned lessons across Monday–Friday with exact class names and times.',
          'Use A4 Print Preview to print or save a clean copy of your personal timetable.',
        ],
        notes: [
          'Updates automatically whenever the School Timetable is regenerated or a lesson is swapped.',
        ],
        keywords: ['my timetable', 'personal', 'schedule', 'teaching', 'deputy', 'print'],
      });
    }
  }

  if (ctx.isClassTeacher) {
    topics.push({
      id: 'class-register',
      path: '/class-register',
      title: 'Daily Class Register',
      summary: 'Take daily Present/Absent roll call for your assigned class, record optional absence reasons, and review past attendance history.',
      category: 'Classes & Teaching',
      badge: 'Class Teacher',
      steps: [
        'Open Daily Class Register from the sidebar.',
        'Confirm the selected date (defaults to today) and mark each learner as Present or Absent.',
        'When a learner is marked Absent, enter an optional absent-with-reason note in the field that appears (shared with the Head Teacher).',
        'Submit the register once every learner is marked; submitted registers are locked for audit integrity.',
        'Use the history tab to check attendance trends for previous school days.',
      ],
      notes: [
        'If you are out on leave, your assigned stand-in teacher can submit the register on your behalf.',
      ],
      keywords: ['register', 'attendance', 'roll call', 'present', 'absent', 'reason', 'class teacher'],
    });

    topics.push({
      id: 'my-learners',
      path: '/my-learners',
      title: 'Class Learners',
      summary: 'Browse your assigned class roster, contact guardians, and inspect individual learner summaries.',
      category: 'Classes & Teaching',
      badge: 'Class Teacher',
      steps: [
        'Open Class Learners from the sidebar to see every active learner in your class.',
        'Search by learner name or admission number to locate a specific student quickly.',
        'Click a learner to inspect guardian contact details and class profile information.',
      ],
      keywords: ['learners', 'students', 'roster', 'class', 'guardian', 'phone', 'class teacher'],
    });
  }

  // ── EXAMS ───────────────────────────────────────────────────────────────────
  if (isDos) {
    topics.push({
      id: 'exams',
      path: '/exams',
      title: 'Exam Timetabling',
      summary: 'Create examination periods, configure Term 3 national-exam class exclusions, build clash-free exam timetables, and publish schedules.',
      category: 'Schoolwide Exams',
      steps: [
        'Open Exam Timetabling from the sidebar and create or select an exam period.',
        'If the selected term is Term 3, choose whether Grade 3, Grade 6, and Grade 9 should sit the school exam or be excluded for national exam revision.',
        'Add papers and durations, then generate or adjust exam sessions — the system blocks class and invigilator clashes automatically.',
        'Review readiness checks before transitioning status through Marks Entry, Review, and Lock.',
      ],
      notes: [
        'Playgroup is always excluded from examinations.',
        'In Term 3, excluding Grade 3, 6, or 9 removes them only from that exam’s marksheets and results while other grades proceed normally.',
      ],
      keywords: ['exam', 'timetable', 'term 3', 'national exam', 'grade 3', 'grade 6', 'grade 9', 'exclude', 'publish', 'lock', 'dos'],
    });

    topics.push({
      id: 'marking-allocations',
      path: '/marking-allocations',
      title: 'Marking Allocations',
      summary: 'Assign teachers to mark and submit examination scripts for each subject and class.',
      category: 'Schoolwide Exams',
      steps: [
        'Open Marking Allocations and select the active examination.',
        'Assign teachers to their respective classes and subjects for marking and mark entry.',
        'Update or remove allocations anytime before the exam period is locked.',
      ],
      keywords: ['marking', 'allocation', 'marker', 'invigilator', 'exam', 'dos'],
    });
  }

  if (!isSecretary && !isDos) {
    topics.push({
      id: 'exam-timetables',
      path: '/exam-timetables',
      title: 'Published Exam Timetables',
      summary: 'View the latest published examination schedule, paper dates, durations, and assigned invigilators.',
      category: isSchoolwideExamRole ? 'Schoolwide Exams' : 'Class & Subject Exams',
      badge: 'Read-only',
      steps: [
        'Open Published Exam Timetables from the sidebar (appears once an exam timetable is published by the DoS).',
        'Select the active examination to inspect paper dates, start/end times, and classes.',
        'Download or print the schedule for classroom or staffroom reference if needed.',
      ],
      keywords: ['exam', 'timetable', 'published', 'schedule', 'invigilator'],
    });
  }

  const showMarksEntry =
    isDos || isTeacher || ((isHeadTeacher || isDeputy || isBursar) && (ctx.isClassTeacher || ctx.hasSubjectAllocations));

  if (showMarksEntry) {
    topics.push({
      id: 'marks-entry',
      path: '/marks-entry',
      title: 'Marksheet Entry',
      summary: 'Enter and submit examination scores for your allocated classes and subjects.',
      category: 'Class & Subject Exams',
      steps: [
        'Open Marksheet Entry and pick the active exam, class, and subject.',
        'Enter numeric scores for each learner (the system calculates CBC rubric levels / Junior Secondary points automatically).',
        'Leave no blank required entries, then save draft or submit for review.',
        'If a score correction is requested after submission, reopen the unlocked marksheet from the alert banner, correct the score, and resubmit.',
      ],
      notes: [
        'Teacher remarks are no longer collected on exam marksheets — only marks are entered.',
      ],
      keywords: ['marks', 'marksheet', 'entry', 'score', 'exam', 'submit', 'correction', 'remarks'],
    });
  }

  if (ctx.isClassTeacher) {
    topics.push({
      id: 'class-exam-progress',
      path: '/class-exam-progress',
      title: 'Class Exam Progress',
      summary: 'Track which subject marksheets in your class are pending, submitted, or approved for the active exam.',
      category: 'Class & Subject Exams',
      badge: 'Class Teacher',
      steps: [
        'Open Class Exam Progress and choose the active exam.',
        'Check each learning area’s completion status to identify subjects still awaiting marks.',
        'Follow up with the allocated subject teacher so your class results can be finalized on time.',
      ],
      keywords: ['progress', 'marksheet', 'pending', 'class teacher', 'exam'],
    });
  }

  if (canReviewMarks) {
    topics.push({
      id: 'mark-review',
      path: '/mark-review',
      title: 'Exam Mark Review',
      summary: 'Inspect forwarded class marksheets and, for the Deputy Head, deploy finalized results across the whole school.',
      category: 'Schoolwide Exams',
      badge: !isDos && !isDeputy ? 'Delegated' : undefined,
      steps: [
        'Open Exam Mark Review and select the examination.',
        'Click View marksheets on any forwarded class to inspect subject scores.',
        ...(isDeputy
          ? ['Once every class has forwarded its marksheets, click Deploy Results to release the results across all pages and notify staff.']
          : ['Results remain hidden from result pages until the Deputy Head deploys the entire examination.']),
      ],
      keywords: ['review', 'deploy', 'results', 'lock', 'marksheet', 'exam', 'deputy'],
    });
  }

  if (ctx.isClassTeacher) {
    topics.push({
      id: 'class-performance',
      path: '/class-performance',
      title: 'Class Results',
      summary: 'View ranked learner results, subject averages, and CBC/Junior Secondary rubric distributions for your class.',
      category: 'Class & Subject Exams',
      badge: 'Class Teacher',
      steps: [
        'Open Class Results and pick the examination.',
        'Review overall class mean, subject performance bars, and individual learner totals.',
        'Click any learner to inspect their full subject breakdown.',
      ],
      keywords: ['class results', 'performance', 'ranking', 'mean', 'rubric', 'class teacher'],
    });

    topics.push({
      id: 'student-reports',
      path: '/student-reports',
      title: 'Student Reports',
      summary: 'View and print each learner’s term summative report laid out to match the school’s physical report card booklet.',
      category: 'Class & Subject Exams',
      badge: 'Class Teacher',
      steps: [
        'Open Student Reports under Class & Subject Exams in your sidebar.',
        'Select the academic year/term and pick up to 3 assessments (1st, 2nd, and 3rd assessment — auto-mapped chronologically by default).',
        'Browse each learner’s formatted report showing rubric levels (4–1 / EE–BE for Primary, 8-point scale for JSS) matching the hard-copy booklet.',
        'Use Print to produce clean hard copies or copy scores accurately onto prefilled physical report cards.',
      ],
      notes: [
        'Marks remarks were removed from data entry so teachers only transfer clean scores and rubric codes.',
      ],
      keywords: ['report', 'report card', 'summative', 'print', 'cbc', 'booklet', 'assessment', 'class teacher'],
    });
  }

  if (ctx.hasSubjectAllocations || isDos || isHeadTeacher || isDeputy) {
    topics.push({
      id: 'subject-performance',
      path: '/subject-performance',
      title: 'My Subject Results',
      summary: 'Review average scores, targets, and learner progress for the subjects you teach.',
      category: 'Class & Subject Exams',
      steps: [
        'Open My Subject Results and choose an examination and class-subject allocation.',
        'Review mean score, proficiency, baseline changes, and individual learner ratings.',
        'Use Needs attention and Top performers filters to plan targeted revision.',
      ],
      keywords: ['my subject results', 'subject results', 'performance', 'average', 'mean', 'exam'],
    });
  }

  if (canViewSchoolResults) {
    topics.push({
      id: 'school-subject-results',
      path: '/school-subject-results',
      title: 'Subject Results',
      summary: 'Compare schoolwide subject performance across grades, organized by education level.',
      category: 'Schoolwide Exams',
      badge: !isHeadTeacher && !isDeputy && !isDos ? 'Delegated' : undefined,
      steps: [
        'Open Subject Results under Schoolwide Exams and choose an examination.',
        'Switch between Pre-Primary, Lower Primary, Upper Primary, and Junior Secondary tabs.',
        'Click Breakdown on any subject to inspect grade-by-grade means, teachers, and learners needing attention.',
      ],
      keywords: ['subject results', 'schoolwide subjects', 'education level', 'comparison', 'exam'],
    });
  }

  if (canViewSchoolResults) {
    topics.push({
      id: 'school-results',
      path: '/school-results',
      title: 'Schoolwide Results',
      summary: 'Inspect schoolwide exam summaries across every class and, for Head Teacher, dispatch exam result SMS messages to parents.',
      category: 'Schoolwide Exams',
      badge: !isHeadTeacher && !isDeputy && !isDos ? 'Delegated' : undefined,
      steps: [
        'Open Schoolwide Results and choose the examination to view overall grade rankings and pass distributions.',
        'Click any class to drill into subject averages and individual learner scores.',
        ...(isHeadTeacher
          ? ['Once results have been deployed by the Deputy Head, use the Result SMS action to queue and monitor parent result SMS delivery per grade.']
          : []),
      ],
      keywords: ['schoolwide', 'results', 'ranking', 'overview', 'result sms', 'exam'],
    });
  }

  // ── CONTINUOUS ASSESSMENT ───────────────────────────────────────────────────
  const showCatEntry = isDos || isTeacher || (officeTeacher && (ctx.isClassTeacher || ctx.hasSubjectAllocations));
  if (showCatEntry) {
    topics.push({
      id: 'cat-entry',
      path: '/cat-entry',
      title: 'CAT Marksheet Entry',
      summary: 'Record Continuous Assessment Test (CAT) scores for national examination cohorts (Grades 3, 6, and 9).',
      category: 'Continuous Assessment',
      steps: [
        'Open CAT Marksheet Entry under Continuous Assessment.',
        'Select your Grade 3, Grade 6, or Grade 9 class, subject, and CAT assessment.',
        'Enter learner marks (out of the configured maximum) and save/submit.',
      ],
      notes: [
        'CATs apply specifically to national exam transition cohorts (Grades 3, 6, and 9).',
        'No remarks column is required or stored for CAT marks.',
      ],
      keywords: ['cat', 'continuous assessment', 'grade 3', 'grade 6', 'grade 9', 'marks', 'entry'],
    });
  }

  if (isDos || ctx.hasCatAssignment) {
    topics.push({
      id: 'cat-performance',
      path: '/cat-performance',
      title: 'CAT Performance',
      summary: 'Track CAT averages, totals, and learner progress across Grade 3, 6, and 9 cohorts.',
      category: 'Continuous Assessment',
      steps: [
        'Open CAT Performance and choose the cohort and subject or assessment.',
        'Inspect normalized means and individual learner totals across recorded CAT attempts.',
        'Identify learners who need extra preparation ahead of national assessments.',
      ],
      keywords: ['cat', 'performance', 'kpsea', 'kjsea', 'keya', 'mean', 'progress'],
    });
  }

  // ── FEES & PAYMENTS ─────────────────────────────────────────────────────────
  if (isSecretary) {
    topics.push({
      id: 'fee-intake',
      path: '/fee-intake',
      title: 'Fee Enquiries & Payment Intake',
      summary: 'Look up learner fee balances for visiting parents and submit payment details for the Bursar to verify and post.',
      category: 'Fees & Payments',
      steps: [
        'Open Fee Enquiries & Payment Intake from the sidebar.',
        'Search for a learner to answer parent balance enquiries accurately.',
        'When a parent brings payment proof (e.g., M-Pesa confirmation or deposit slip), fill in the payment intake details and submit to the Bursar for review.',
      ],
      notes: [
        'Payment intake submissions are verified by the Bursar before posting to the learner’s fee ledger.',
      ],
      keywords: ['fee', 'enquiry', 'balance', 'intake', 'mpesa', 'payment', 'secretary'],
    });
  }

  if (isBursar) {
    topics.push({
      id: 'fee-intake-review',
      path: '/fee-intake-review',
      title: 'Fee Intake Review',
      summary: 'Review payment details submitted by the Secretary, verify references, and approve posting to learner accounts.',
      category: 'Fees & Payments',
      steps: [
        'Open Fee Intake Review from the sidebar to see pending submissions from the Secretary.',
        'Verify the payment method, reference code, amount, and learner before approving.',
        'Reject invalid or duplicate submissions with a clear reason so the Secretary can follow up.',
      ],
      notes: [
        'Once a payment is posted/approved, it cannot be reversed — double-check the amount and learner before confirming.',
      ],
      keywords: ['intake', 'review', 'approve', 'verify', 'fee', 'mpesa', 'bursar'],
    });
  }

  if (canRecordPayments) {
    topics.push({
      id: 'fee-payments',
      path: '/fee-payments',
      title: 'Record Fee Payment',
      summary: 'Record Cash, Manual M-Pesa, or Bank Deposit fee payments for learners or multi-child families and print receipts.',
      category: 'Fees & Payments',
      badge: !isHeadTeacher && !isBursar ? 'Delegated' : undefined,
      steps: [
        'Open Record Fee Payment and search for the learner (or parent for multi-child allocation).',
        'Review the current fee balance, enter the exact amount paid, payment method, and reference code.',
        'Carefully verify the learner name and amount after reading the non-reversible payment notice.',
        'Submit to generate the official receipt immediately — print or share as needed.',
      ],
      notes: [
        'Important: Once a fee payment is recorded, it CANNOT be reversed in the system.',
      ],
      keywords: ['fee', 'payment', 'record', 'receipt', 'mpesa', 'cash', 'bank', 'non-reversible'],
    });
  }

  if (canViewFinance) {
    topics.push({
      id: 'fee-structures',
      path: '/fee-structures',
      title: 'Fee Structures',
      summary: isHeadTeacher
        ? 'Define and update term fee amounts for each grade level.'
        : 'View current term fee rates charged per grade level.',
      category: 'Fees & Payments',
      badge: isHeadTeacher ? undefined : isBursar ? 'Read-only' : 'Delegated',
      steps: isHeadTeacher
        ? [
            'Open Fee Structures from the sidebar.',
            'Select the academic year/term and configure or update fee rates for each grade.',
            'Save changes carefully — fee accounts recalculate automatically for the active term.',
          ]
        : [
            'Open Fee Structures from the sidebar to inspect approved term fee amounts for each grade.',
            'Contact the Head Teacher if a fee rate needs to be revised.',
          ],
      keywords: ['fee structure', 'rates', 'tuition', 'term', 'billing', 'grade'],
    });

    topics.push({
      id: 'learner-balances',
      path: '/learner-balances',
      title: 'Learner Balances',
      summary: 'Search individual learner fee accounts, open full statements, and review carry-forward balances.',
      category: 'Fees & Payments',
      badge: !isHeadTeacher && !isBursar ? 'Delegated' : undefined,
      steps: [
        'Open Learner Balances and filter by class or search by learner name/admission number.',
        'Click a learner to view their complete statement of charges, payments, arrears, and advances.',
        'Export or print statements when parents request fee records.',
      ],
      keywords: ['balance', 'statement', 'arrears', 'advance', 'carry forward', 'learner'],
    });

    topics.push({
      id: 'outstanding-fees',
      path: '/outstanding-fees',
      title: 'Outstanding Fees',
      summary: 'Track fee collection progress by class and print lists of learners with partial or unpaid balances.',
      category: 'Fees & Payments',
      badge: !isHeadTeacher && !isBursar ? 'Delegated' : undefined,
      steps: [
        'Open Outstanding Fees to see collection totals grouped by class.',
        'Click a class to filter by Full, Partial, or Unpaid learners.',
        'Print the filtered list for follow-up or fee reminders.',
      ],
      keywords: ['outstanding', 'unpaid', 'partial', 'defaulters', 'collection', 'print list'],
    });

    topics.push({
      id: 'finance',
      path: '/finance',
      title: 'Financial Management',
      summary: 'Monitor overall term billing totals, collections, reconciliation, and recent payment history.',
      category: 'Fees & Payments',
      badge: !isHeadTeacher && !isBursar ? 'Delegated' : undefined,
      steps: [
        'Open Financial Management from the sidebar to review school-wide fee summary cards.',
        'Inspect reconciliation totals and payment history across payment methods (Cash, M-Pesa, Bank).',
        'Verify receipt numbers and dates when preparing term briefings.',
      ],
      keywords: ['financial management', 'summary', 'reconciliation', 'collections', 'history'],
    });
  }

  // ── FINANCE & REPORTING ─────────────────────────────────────────────────────
  if (canReadFinanceReports) {
    const canWriteBursar = isBursar;
    topics.push({
      id: 'expenses',
      path: '/expenses',
      title: 'Expenses',
      summary: canWriteBursar
        ? 'Record school spending vouchers, categorize expenses, and attach invoice/receipt PDFs or images.'
        : 'Review recorded school expenses, categories, and attached supporting invoices (read-only oversight).',
      category: 'Finance & Reporting',
      badge: canWriteBursar ? undefined : 'Read-only',
      steps: canWriteBursar
        ? [
            'Open Expenses and select the academic year and term.',
            'Click to record an expense: enter title, category, amount, payment method, supplier, and optional receipt attachment (PDF/PNG/JPEG, max 2 MB).',
            'If an entry was recorded in error, void it with a clear reason so the audit trail stays accurate.',
          ]
        : [
            'Open Expenses under Finance & Reporting to review spending entries by academic year and term.',
            'Filter by category or search by voucher number, title, or supplier.',
            'Open attached receipts/invoices directly to verify spending records (recording and voiding are managed by the Bursar).',
          ],
      keywords: ['expenses', 'spending', 'voucher', 'invoice', 'attachment', 'receipt', 'bursar'],
    });

    topics.push({
      id: 'other-income',
      path: '/other-income',
      title: 'Non-Fee Income',
      summary: canWriteBursar
        ? 'Record non-fee income such as grants, donations, or hall hire with receipts and attachments.'
        : 'Review recorded non-fee income entries and supporting receipts (read-only oversight).',
      category: 'Finance & Reporting',
      badge: canWriteBursar ? undefined : 'Read-only',
      steps: canWriteBursar
        ? [
            'Open Non-Fee Income and choose the active academic year and term.',
            'Record income details including payer, amount, payment method, reference, and optional attachment.',
            'Use void (with reason) if an entry must be cancelled for audit accuracy.',
          ]
        : [
            'Open Non-Fee Income to inspect grants, donations, or other non-fee receipts.',
            'Search by title, payer, or receipt number and view any attached proof.',
          ],
      keywords: ['non-fee', 'other income', 'grant', 'donation', 'receipt', 'bursar'],
    });

    topics.push({
      id: 'financial-reports',
      path: '/financial-reports',
      title: 'Financial Reports',
      summary: 'Review term-by-term summaries comparing collections, non-fee income, and school expenses.',
      category: 'Finance & Reporting',
      badge: canWriteBursar ? undefined : 'Read-only',
      steps: [
        'Open Financial Reports and select the academic year and term.',
        'Inspect income vs. expense totals and drill into transaction lists for collections or expenses.',
        'Use the printed/exported summaries for board and leadership meetings.',
      ],
      keywords: ['financial report', 'report', 'income', 'spending', 'summary', 'term'],
    });

    topics.push({
      id: 'finance-audit',
      path: '/finance-audit',
      title: 'Finance Audit',
      summary: 'Inspect the chronological trail showing who recorded, updated, or voided every financial record and when.',
      category: 'Finance & Reporting',
      badge: canWriteBursar ? undefined : 'Read-only',
      steps: [
        'Open Finance Audit and filter by academic year, action type, or search text.',
        'Review timestamps, staff member names, receipt/voucher references, and changed values.',
        'Verify any voided expense or non-fee income entries include clear reasons.',
      ],
      keywords: ['audit', 'history', 'trail', 'who', 'changed', 'voided', 'finance'],
    });
  }

  // ── SCHOOL ADMINISTRATION ───────────────────────────────────────────────────
  if (isHeadTeacher) {
    topics.push({
      id: 'settings',
      path: '/settings',
      title: 'School Settings',
      summary: 'Manage school branding (name, logo, contacts), academic terms, and Year-End Promotion / Grade 9 Graduation.',
      category: 'School Administration',
      steps: [
        'Open School Settings to update school name, address, phone, email, and official logo (used on Official Letters and portal headers).',
        'Review Academic Terms to confirm the active year/term before term transitions.',
        'At the end of Term 3, run Year-End Promotion: learners in lower grades move up one grade, while cleared Grade 9 learners graduate.',
        'Any Grade 9 learner with an unpaid fee balance is placed in Pending Graduation — once their balance is settled, graduate them individually from the Pending Graduations list.',
      ],
      notes: [
        'A Grade 9 learner cannot graduate with an outstanding fee balance.',
        'Year-end promotion unlinks all class teachers and notifies the Deputy Head to reassign them for the new year (with previous-year suggestions in Class & Teacher Allocations).',
        'School Settings and Year-End Promotion are protected Head Teacher-only tools and cannot be delegated.',
      ],
      keywords: ['settings', 'logo', 'branding', 'term', 'academic year', 'promotion', 'graduation', 'grade 9', 'pending graduation'],
    });

    topics.push({
      id: 'staff',
      path: '/staff',
      title: 'Staff Management',
      summary: 'Invite new staff members, edit staff profiles/roles, activate or deactivate accounts, and trigger password/2FA/email recovery.',
      category: 'School Administration',
      steps: [
        'Open Staff Management to view all active and deactivated staff accounts and pending invitations.',
        'Click Invite Staff to send an onboarding email — the new member sets their own password via the invitation link.',
        'Use row actions to edit staff details, change role, deactivate/reactivate, reset 2FA, send a password reset link, or initiate an email change verification link.',
      ],
      notes: [
        'The Secretary can also invite teaching staff and manage school subjects directly without approval; editing/deactivating accounts, contracts, salaries, credential recovery, and leadership roles remain exclusive to the Head Teacher.',
      ],
      keywords: ['staff', 'invite', 'teacher', 'role', 'deactivate', 'reset password', 'reset 2fa', 'email recovery'],
    });

    topics.push({
      id: 'permissions',
      path: '/permissions',
      title: 'Staff Permissions',
      summary: 'Grant or revoke extra delegated permissions for individual staff members without changing anyone else’s role.',
      category: 'School Administration',
      steps: [
        'Open Staff Permissions under School Administration.',
        'Select a staff member from the left panel (you can search by name, email, or role).',
        'Permissions already provided by their role show as "Included by role". Tick or untick extra delegated permissions in each category.',
        'Click Save permissions — the staff member is notified automatically and their updated access applies right away.',
      ],
      notes: [
        'Deputy operational pages (Allocations, Timetable, Inventory, Leave-Outs) stay hidden from the Head Teacher sidebar unless you explicitly enable them for yourself here.',
        'School Settings, Staff Management, Staff Permissions, Year-End Promotion, and Official Letters can never be delegated.',
      ],
      keywords: ['permissions', 'delegate', 'access', 'rights', 'grant', 'revoke', 'roles', 'deputy'],
    });

    topics.push({
      id: 'letters',
      path: '/letters',
      title: 'Official Letters',
      summary: 'Compose, edit, preview, and print official school letterhead documents featuring your exact school logo.',
      category: 'School Administration',
      steps: [
        'Open Official Letters from the sidebar.',
        'Click Generate New Letter (or edit an existing letter) to set the subject, recipient, and formatted body.',
        'Use the formatting toolbar for bold, italic, underline, section headings, bullet or numbered lists, and text alignment.',
        'Verify the header displays your school logo and contact information pulled from School Settings.',
        'Save the letter and print when ready for signature and school stamp.',
      ],
      notes: [
        'Official Letters are strictly exclusive to the Head Teacher.',
      ],
      keywords: ['letter', 'official letter', 'letterhead', 'logo', 'print', 'edit', 'bold', 'italic', 'bullets', 'format'],
    });
  }

  if (isSecretary) {
    topics.push({
      id: 'secretary-staff-subjects',
      path: '/staff',
      title: 'Staff & Subjects',
      summary: 'Invite teaching staff directly without Head Teacher approval, manage pending invitations, and maintain school subjects.',
      category: 'School Administration',
      steps: [
        'Open Staff & Subjects from the sidebar.',
        'Click Invite Staff to send an onboarding email directly to a new teacher — no Head Teacher approval is required.',
        'Use the Pending Invitations tab to resend, cancel, or clean up expired/cancelled teaching staff invitations.',
        'Click Manage Subjects to add, edit, or remove school subjects across all four school levels.',
      ],
      notes: [
        'Leadership roles, salaries, employment contracts, and editing or deactivating existing staff accounts remain exclusive to the Head Teacher.',
      ],
      keywords: ['staff', 'invite', 'teacher', 'subjects', 'curriculum', 'invitation', 'secretary'],
    });
  }

  if (canManageInventory) {
    topics.push({
      id: 'inventory',
      path: '/inventory',
      title: 'School Inventory',
      summary: 'Track school assets and supplies, record item checkouts to staff, and log returns.',
      category: 'School Administration',
      badge: !isDeputy ? 'Delegated' : undefined,
      steps: [
        'Open School Inventory to browse all tracked items and available stock counts.',
        'Add new items or update quantities/details when supplies are purchased.',
        'Record a checkout when issuing items to staff, then mark the checkout Returned once brought back.',
      ],
      keywords: ['inventory', 'assets', 'supplies', 'checkout', 'return', 'stock'],
    });
  }

  if (canManageLeave) {
    topics.push({
      id: 'leave-requests',
      path: '/leave-requests',
      title: 'Teacher Leave-Outs',
      summary: 'Record teacher leave-out requests, assign stand-in teachers, update approval status, and log when teachers report back.',
      category: 'School Administration',
      badge: !isDeputy ? 'Delegated' : undefined,
      steps: [
        'Open Teacher Leave-Outs from the sidebar.',
        'Log a new leave-out request with teacher, departure time, duration, reason, and stand-in teacher if needed.',
        'Approve or decline the request with clear remarks.',
        'Once the teacher returns to school, click Mark Reported Back to close the leave-out record.',
      ],
      keywords: ['leave', 'leave-out', 'stand-in', 'absence', 'report back', 'teacher'],
    });
  }

  if (canReadVisitors) {
    topics.push({
      id: 'visitors',
      path: '/visitors',
      title: 'Visitor Logbook',
      summary: isSecretary
        ? 'Log special school visitors with phone number, purpose, and optional details, and record sign-out times.'
        : 'Inspect recorded special school visitors, contact numbers, purpose of visit, and sign-in/out times (read-only).',
      category: 'School Administration',
      badge: isSecretary ? undefined : isHeadTeacher ? 'Read-only' : 'Delegated',
      steps: isSecretary
        ? [
            'Open Visitor Logbook and click Log Visitor.',
            'Enter the visitor’s full name, phone number, date of visit, and purpose (plus optional ID number, organization, host, and time in/out).',
            'Saving automatically sends an alert notification with the visitor’s name, phone, and purpose to the Head Teacher.',
            'When the visitor departs, click Sign Out on their row to record the exact departure time.',
          ]
        : [
            'Open Visitor Logbook from the sidebar (or click View Visitor Log from a new-visitor notification).',
            'Search by name, phone, purpose, organization, or host, or filter by date range.',
            'Review sign-in/out times and notes — adding, editing, and signing out visitors is managed by the Secretary.',
          ],
      notes: [
        'Every new visitor logged by the Secretary sends an instant notification only to the Head Teacher.',
      ],
      keywords: ['visitor', 'logbook', 'guest', 'sign in', 'sign out', 'phone', 'purpose', 'notification'],
    });
  }

  // ── COMMUNICATION ───────────────────────────────────────────────────────────
  topics.push({
    id: 'school-events',
    path: '/school-events',
    title: 'School Events',
    summary: isSecretary
      ? 'Create school calendar events, manage parent/external contact groups, and queue SMS event announcements.'
      : 'View upcoming and past school events including dates, times, venues, and notes.',
    category: 'Communication',
    badge: isSecretary ? undefined : 'Read-only',
    steps: isSecretary
      ? [
          'Open School Events from the sidebar and click Create event to add a title, type, date, start/end times, venue, and notes.',
          'Select an event to compose and queue SMS announcements for staff, saved external staff, individual parents, parent groups, or all parents.',
          'Review announcement history and use Check delivery to confirm SMS delivery status.',
        ]
      : [
          'Open School Events under Communication in the sidebar.',
          'Select any event from the list to read its date, time (EAT), venue, and notes.',
          'Event creation and SMS announcements are managed exclusively by the School Secretary.',
        ],
    keywords: ['event', 'calendar', 'meeting', 'venue', 'announcement', 'sms', 'parent group'],
  });

  if (canSendParentSms) {
    topics.push({
      id: 'parent-communication',
      path: '/parent-communication',
      title: 'Parent Communication',
      summary: 'Search learners by name, send single-segment SMS messages to guardians, and track delivery status.',
      category: 'Communication',
      badge: !isHeadTeacher && !isSecretary ? 'Delegated' : undefined,
      steps: [
        'Open Parent Communication under Communication in the sidebar.',
        'Pick the SMS reason and search for the learner to load their primary guardian’s verified phone number.',
        'Compose a clear message within 1 SMS segment and send.',
        'Open message history anytime to refresh delivery status.',
      ],
      keywords: ['parent', 'sms', 'message', 'communication', 'guardian', 'delivery'],
    });
  }

  // ── ACCOUNT & NOTIFICATIONS ─────────────────────────────────────────────────
  topics.push({
    id: 'my-account',
    path: '/my-account',
    title: 'My Account (Password, Email & 2FA)',
    summary: 'Update your sign-in password, change your verified email with 2-step confirmation, or reset 2FA across all devices.',
    category: 'Account & Notifications',
    steps: [
      'Click your name / "My Account" at the bottom of the sidebar.',
      'To change your password, enter your current password and a new password (8+ characters) — other devices are signed out automatically while this session stays signed in.',
      'To change your email address, enter your new email and confirm with your current password. Click the verification link sent to your new inbox within 60 minutes (all sessions sign out once confirmed).',
      'If you ever need to sign out every device and re-verify 2FA, use Reset Two-Factor Authentication (2FA) & Sign Out All Devices.',
    ],
    notes: [
      'Your email address is used both to sign in and to receive 6-digit 2FA OTP login codes.',
    ],
    keywords: ['account', 'password', 'email', '2fa', 'otp', 'security', 'sign out', 'profile'],
  });

  topics.push({
    id: 'notifications-and-chat',
    path: '/overview',
    title: 'Notifications & Staff Chat',
    summary: 'Stay on top of real-time school alerts with one-click action buttons and message colleagues directly using Staff Chat.',
    category: 'Account & Notifications',
    steps: [
      'Click the bell icon in the header to open your Notifications inbox.',
      'When a notification includes an action button (e.g., Approve Transfer, View Visitor Log), click it to jump straight to the exact page.',
      'Click Mark all as read to clear unread badges once reviewed.',
      'Use the Staff Chat icon next to Notifications to send direct messages to colleagues inside the portal.',
    ],
    notes: [
      'Notifications are event-driven (sent only when real actions occur) so your inbox stays relevant and fast.',
    ],
    keywords: ['notification', 'bell', 'alert', 'cta', 'action', 'chat', 'message'],
  });

  return topics;
}

import { StaffChatButton } from './StaffChat';
import { NotificationsButton } from './Notifications';
import { getPublicSettings } from '../lib/publicSettings';
import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  LogOut,
  Menu,
  School,
  UserCog,
  X,
} from 'lucide-react';
import { apiClient } from '../lib/apiClient';
import { getNavigationGroupOrder, type NavigationGroup } from '../lib/navigationOrder';
import { ThemeToggle } from './ThemeToggle';
import { isNationalExamClass, isSelfContainedClass, parentSmsRoles, type DelegablePermissionCode } from '@school/shared/types';

interface NavItem {
  path: string;
  label: string;
  group?: NavigationGroup;
  roles?: string[]; // Allowed roles (if omitted, visible to all)
  permission?: DelegablePermissionCode | readonly DelegablePermissionCode[]; // Extra delegated permission granted by Head Teacher
  isClassTeacherFeature?: boolean; // Visible if user is an active Class Teacher
}

interface SidebarProps {
  user: any;
  onLogout: () => void;
  hasPublishedExam?: boolean;
  activeView?: string;
  onNavigate?: (viewId: any) => void;
}

export const publishedTimetableRoles = ['TEACHER', 'HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'BURSAR', 'SECRETARY'];

export const Sidebar: React.FC<SidebarProps> = ({ user, onLogout, hasPublishedExam }) => {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    {},
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [schoolName, setSchoolName] = useState<string>(
    'Eldoret Muslim Academy',
  );

  // Initialize state with cache if available to prevent flicker during async fetch
  const getCachedWs = () => {
    try {
      const saved = localStorage.getItem('teacher_workstation');
      if (saved) return JSON.parse(saved);
    } catch {}
    return null;
  };

  const initialWs = getCachedWs();
  const initialClassTeacher = initialWs?.classTeacher || null;
  const initialIsClassTeacher = Boolean(initialClassTeacher);
  const initialHasSubjectAllocations =
    Array.isArray(initialWs?.subjectAllocations) &&
    initialWs.subjectAllocations.length > 0;
  const initialIsLower = initialClassTeacher
    ? isSelfContainedClass({
        levelCategory: initialClassTeacher.levelCategory,
        numericOrder: initialClassTeacher.numericOrder,
        name: initialClassTeacher.className || initialClassTeacher.name,
      })
    : false;

  const [hasCatAssignment, setHasCatAssignment] = useState(() => [
    initialClassTeacher, ...(Array.isArray(initialWs?.subjectAllocations) ? initialWs.subjectAllocations : []),
  ].some((row) => isNationalExamClass(row && { ...row, name: row.className ?? row.name })));
  const [isClassTeacher, setIsClassTeacher] = useState<boolean>(
    initialIsClassTeacher,
  );
  const [assignedClassName, setAssignedClassName] = useState<string | null>(
    initialClassTeacher?.className || null,
  );
  const [isLowerPrimaryOrPP, setIsLowerPrimaryOrPP] =
    useState<boolean>(initialIsLower);
  const [hasSubjectAllocations, setHasSubjectAllocations] = useState<boolean>(
    initialHasSubjectAllocations,
  );

  const location = useLocation();
  const userRole = String(user?.roleName || user?.role || 'TEACHER');
  const navigationGroups = getNavigationGroupOrder(userRole);
  const officeTeacher = userRole === 'BURSAR' || userRole === 'SECRETARY';
  const isDeputy =
    userRole === 'DEPUTY_HEAD' || userRole === 'DEPUTY_HEAD_TEACHER';
  const isSchoolwideExamRole =
    userRole === 'DOS' || userRole === 'HEAD_TEACHER' || isDeputy;

  // Lock body scroll only when mobile drawer is open
  useEffect(() => {
    if (mobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileOpen]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [mobileOpen]);

  useEffect(() => {
    getPublicSettings()
      .then((res) => {
        if (res.data.data) {
          if (res.data.data.logoUrl) setLogoUrl(res.data.data.logoUrl);
          if (res.data.data.schoolName) setSchoolName(res.data.data.schoolName);
        }
      })
      .catch(() => {});

    // Teacher workstation check for class teacher assignment and level category
    const canHaveTeacherWorkstation = [
      'TEACHER',
      'HEAD_TEACHER',
      'DEPUTY_HEAD',
      'DEPUTY_HEAD_TEACHER',
      'DOS',
      'CLASS_TEACHER',
      'SUBJECT_TEACHER',
      'BURSAR',
      'SECRETARY',
    ].includes(userRole);
    if (!canHaveTeacherWorkstation) {
      return;
    }

    apiClient
      .get('/api/teacher/workstation')
      .then((res) => {
        const ws = res.data?.data || res.data;
        if (!ws) return;

        localStorage.setItem('teacher_workstation', JSON.stringify(ws));

        if (ws?.classTeacher) {
          setIsClassTeacher(true);
          setAssignedClassName(ws.classTeacher.className);
          const isLower = isSelfContainedClass({
            levelCategory: ws.classTeacher.levelCategory,
            numericOrder: ws.classTeacher.numericOrder,
            name: ws.classTeacher.className || ws.classTeacher.name,
          });
          setIsLowerPrimaryOrPP(isLower);
        } else {
          setIsClassTeacher(false);
          setAssignedClassName(null);
          setIsLowerPrimaryOrPP(false);
        }

        const allocations = Array.isArray(ws.subjectAllocations) ? ws.subjectAllocations : [];
        setHasSubjectAllocations(allocations.length > 0);
        setHasCatAssignment([ws.classTeacher, ...allocations].some((row) =>
          isNationalExamClass(row && { ...row, name: row.className ?? row.name })));

      })
      .catch(() => {});
  }, [user?.id, location.state?.notificationId]);

  // Strict Navigation Items defined per system role according to blueprint & requirements
  const allNavItems: NavItem[] = [
    { path: '/overview', label: 'Overview' },
    {
      path: '/settings',
      label: 'School Settings',
      group: 'School Administration',
      roles: ['HEAD_TEACHER'],
    },
    {
      path: '/staff',
      label: userRole === 'SECRETARY' ? 'Staff & Subjects' : 'Staff Management',
      group: 'School Administration',
      roles: ['HEAD_TEACHER', 'SECRETARY'],
    },
    {
      path: '/permissions',
      label: 'Staff Permissions',
      group: 'School Administration',
      roles: ['HEAD_TEACHER'],
    },
    {
      path: '/admissions',
      label: userRole === 'SECRETARY' ? 'Admissions' : 'Admissions & Students',
      group: userRole === 'SECRETARY' ? 'School Administration' : 'Students',
      roles: ['HEAD_TEACHER', 'SECRETARY'],
      permission: ['admissions:review', 'students:create'],
    },
    {
      path: '/school-events',
      label: 'School Events',
      group: 'Communication',
    },
    {
      path: '/visitors',
      label: 'Visitor Logbook',
      group: 'School Administration',
      roles: ['SECRETARY', 'HEAD_TEACHER'],
      permission: 'visitors:read',
    },
    {
      path: '/parent-communication',
      label: 'Parent Communication',
      group: 'Communication',
      roles: [...parentSmsRoles],
      permission: 'parent_sms:send',
    },
    {
      path: '/letters',
      label: 'Official Letters',
      group: 'School Administration',
      roles: ['HEAD_TEACHER'],
    },
    {
      path: '/fee-structures',
      label: 'Fee Structures',
      group: 'Fees & Payments',
      roles: ['HEAD_TEACHER', 'BURSAR'],
      permission: 'finance:view',
    },
    {
      path: '/allocations',
      label: 'Class & Teacher Allocations',
      group: 'Classes & Teaching',
      roles: ['DEPUTY_HEAD'],
      permission: 'allocations:manage',
    },
    {
      path: '/timetable',
      label:
        isDeputy || (Array.isArray(user?.delegatedPermissions) && user.delegatedPermissions.includes('timetable:manage'))
          ? 'School Timetable'
          : 'My Timetable',
      group: 'Classes & Teaching',
      roles: ['DEPUTY_HEAD', 'HEAD_TEACHER', 'TEACHER', 'DOS', 'BURSAR', 'SECRETARY'],
      permission: 'timetable:manage',
    },
    {
      path: '/my-timetable',
      label: 'My Timetable',
      group: 'Classes & Teaching',
      roles: ['DEPUTY_HEAD', 'HEAD_TEACHER', 'TEACHER', 'DOS', 'BURSAR', 'SECRETARY'],
    },
    {
      path: '/inventory',
      label: 'School Inventory',
      group: 'School Administration',
      roles: ['DEPUTY_HEAD'],
      permission: 'inventory:manage',
    },
    {
      path: '/leave-requests',
      label: 'Teacher Leave-Outs',
      group: 'School Administration',
      roles: ['DEPUTY_HEAD'],
      permission: 'leave:manage',
    },
    {
      path: '/attendance',
      label: 'Attendance Oversight',
      group: 'Students',
      roles: ['HEAD_TEACHER', 'DEPUTY_HEAD'],
      permission: 'attendance:oversight',
    },
    {
      path: '/class-register',
      label: 'Daily Class Register',
      group: 'Classes & Teaching',
      isClassTeacherFeature: true,
      roles: [
        'TEACHER',
        'HEAD_TEACHER',
        'DEPUTY_HEAD',
        'DEPUTY_HEAD_TEACHER',
        'DOS',
        'BURSAR',
        'SECRETARY',
      ],
    },
    {
      path: '/my-learners',
      label: 'Class Learners',
      group: 'Classes & Teaching',
      isClassTeacherFeature: true,
      roles: [
        'TEACHER',
        'HEAD_TEACHER',
        'DEPUTY_HEAD',
        'DEPUTY_HEAD_TEACHER',
        'DOS',
        'BURSAR',
        'SECRETARY',
      ],
    },
    {
      path: '/exam-timetables',
      label: 'Published Exam Timetables',
      group: isSchoolwideExamRole ? 'Schoolwide Exams' : 'Class & Subject Exams',
      roles: publishedTimetableRoles,
    },
    {
      path: '/exams',
      label: 'Exam Timetabling',
      group: 'Schoolwide Exams',
      roles: ['DOS'],
    },
    {
      path: '/marking-allocations',
      label: 'Marking Allocations',
      group: 'Schoolwide Exams',
      roles: ['DOS'],
    },
    {
      path: '/marks-entry',
      label: 'Marksheet Entry',
      group: 'Class & Subject Exams',
      roles: ['TEACHER', 'HEAD_TEACHER', 'DEPUTY_HEAD', 'DOS', 'BURSAR', 'SECRETARY'],
    },
    {
      path: '/class-exam-progress',
      label: 'Class Exam Progress',
      group: 'Class & Subject Exams',
      isClassTeacherFeature: true,
      roles: [
        'TEACHER',
        'HEAD_TEACHER',
        'DEPUTY_HEAD',
        'DEPUTY_HEAD_TEACHER',
        'DOS',
        'BURSAR',
        'SECRETARY',
      ],
    },
    {
      path: '/mark-review',
      label: 'Exam Mark Review',
      group: 'Schoolwide Exams',
      roles: ['DOS', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'],
      permission: 'marks:review',
    },
    {
      path: '/class-performance',
      label: 'Class Results',
      group: 'Class & Subject Exams',
      isClassTeacherFeature: true,
      roles: [
        'TEACHER',
        'HEAD_TEACHER',
        'DEPUTY_HEAD',
        'DEPUTY_HEAD_TEACHER',
        'DOS',
        'BURSAR',
        'SECRETARY',
      ],
    },
    {
      path: '/student-reports',
      label: 'Student Reports',
      group: 'Class & Subject Exams',
      isClassTeacherFeature: true,
      roles: [
        'TEACHER',
        'HEAD_TEACHER',
        'DEPUTY_HEAD',
        'DEPUTY_HEAD_TEACHER',
        'DOS',
        'BURSAR',
        'SECRETARY',
      ],
    },
    {
      path: '/subject-performance',
      label: 'My Subject Results',
      group: 'Class & Subject Exams',
      roles: [
        'HEAD_TEACHER',
        'DEPUTY_HEAD',
        'DEPUTY_HEAD_TEACHER',
        'DOS',
        'TEACHER',
        'BURSAR',
        'SECRETARY',
      ],
    },
    {
      path: '/school-subject-results',
      label: 'Subject Results',
      group: 'Schoolwide Exams',
      roles: ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'],
      permission: 'results:schoolwide',
    },
    {
      path: '/school-results',
      label: 'Schoolwide Results',
      group: 'Schoolwide Exams',
      roles: ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'],
      permission: 'results:schoolwide',
    },
    {
      path: '/cat-entry',
      label: 'CAT Marksheet Entry',
      group: 'Continuous Assessment',
      roles: ['TEACHER', 'HEAD_TEACHER', 'DEPUTY_HEAD', 'DOS', 'BURSAR', 'SECRETARY', 'CLASS_TEACHER', 'SUBJECT_TEACHER'],
    },
    {
      path: '/cat-performance',
      label: 'CAT Performance',
      group: 'Continuous Assessment',
      roles: ['DOS', 'TEACHER', 'BURSAR', 'SECRETARY', 'HEAD_TEACHER', 'DEPUTY_HEAD', 'CLASS_TEACHER', 'SUBJECT_TEACHER'],
    },
    {
      path: '/fee-intake',
      label: 'Fee Enquiries & Payment Intake',
      group: 'Fees & Payments',
      roles: ['SECRETARY'],
    },
    {
      path: '/fee-intake-review',
      label: 'Fee Intake Review',
      group: 'Fees & Payments',
      roles: ['BURSAR', 'HEAD_TEACHER'],
    },
    {
      path: '/fee-payments',
      label: 'Record Fee Payment',
      group: 'Fees & Payments',
      roles: ['HEAD_TEACHER', 'BURSAR'],
      permission: 'finance:record_payment',
    },
    {
      path: '/learner-balances',
      label: 'Learner Balances',
      group: 'Fees & Payments',
      roles: ['HEAD_TEACHER', 'BURSAR'],
      permission: 'finance:view',
    },
    {
      path: '/expenses',
      label: 'Expenses',
      group: 'Finance & Reporting',
      roles: ['BURSAR', 'HEAD_TEACHER'],
      permission: 'finance:reports_read',
    },
    {
      path: '/other-income',
      label: 'Non-Fee Income',
      group: 'Finance & Reporting',
      roles: ['BURSAR', 'HEAD_TEACHER'],
      permission: 'finance:reports_read',
    },
    {
      path: '/outstanding-fees',
      label: 'Outstanding Fees',
      group: 'Fees & Payments',
      roles: ['HEAD_TEACHER', 'BURSAR'],
      permission: 'finance:view',
    },
    {
      path: '/financial-reports',
      label: 'Financial Reports',
      group: 'Finance & Reporting',
      roles: ['BURSAR', 'HEAD_TEACHER'],
      permission: 'finance:reports_read',
    },
    {
      path: '/finance-audit',
      label: 'Finance Audit',
      group: 'Finance & Reporting',
      roles: ['BURSAR', 'HEAD_TEACHER'],
      permission: 'finance:reports_read',
    },
    {
      path: '/finance',
      label: 'Financial Management',
      group: 'Fees & Payments',
      roles: ['HEAD_TEACHER', 'BURSAR'],
      permission: 'finance:view',
    },
  ];

  // Filter items based on logged in user role, active Class Teacher assignment, and class level
  const navItems = allNavItems.filter((item) => {
    // 1. Role-based or Head Teacher-delegated permission check
    const delegatedPerms: string[] = Array.isArray(user?.delegatedPermissions)
      ? user.delegatedPermissions
      : [];
    const requiredPermList = Array.isArray(item.permission)
      ? item.permission
      : item.permission
        ? [item.permission]
        : [];
    const hasDelegated = requiredPermList.some((code) => delegatedPerms.includes(code));
    if (item.roles) {
      const hasRole = item.roles.some((role) => {
        if (role === 'DEPUTY_HEAD') {
          return (
            userRole === 'DEPUTY_HEAD' || userRole === 'DEPUTY_HEAD_TEACHER'
          );
        }
        return userRole === role;
      });
      if (!hasRole && !hasDelegated) return false;
    }

    if (item.path === '/cat-performance' && userRole !== 'DOS' && !hasCatAssignment) return false;
    if (item.path === '/exam-timetables' && !hasPublishedExam) return false;

    // 2. Class Teacher features (Daily Register & Class Learners) only visible if assigned as Class Teacher
    if (item.isClassTeacherFeature && !isClassTeacher) {
      return false;
    }

    const canManageTimetable =
      isDeputy ||
      (Array.isArray(user?.delegatedPermissions) &&
        user.delegatedPermissions.includes('timetable:manage'));
    if (item.path === '/my-timetable') {
      if (!canManageTimetable) return false;
      if (!isDeputy) {
        if ((officeTeacher || userRole === 'DOS') && !isClassTeacher && !hasSubjectAllocations) return false;
        if (isClassTeacher && isLowerPrimaryOrPP) return false;
      }
    }

    if (officeTeacher && ['/timetable', '/marks-entry', '/cat-entry', '/exam-timetables'].includes(item.path) &&
        !isClassTeacher && !hasSubjectAllocations && !(item.path === '/timetable' && hasDelegated)) return false;
    if (userRole === 'DOS' && item.path === '/timetable' && !isClassTeacher && !hasSubjectAllocations && !hasDelegated) return false;

    // Personal Subject Results: visible ONLY for staff with active subject allocations (or PP1-G3 class teachers)
    if (item.path === '/subject-performance' && !hasSubjectAllocations && !(isClassTeacher && isLowerPrimaryOrPP)) {
      return false;
    }

    // 3. Assignment-based teaching links
    if (userRole === 'TEACHER' || officeTeacher) {
      if (
        item.path === '/cat-performance' &&
        !isClassTeacher &&
        !hasSubjectAllocations
      )
        return false;
      // Class Performance: strictly visible ONLY for active Class Teachers
      if (item.path === '/class-performance' && !isClassTeacher) {
        return false;
      }

      // My Timetable: Hidden ONLY for Pre-Primary and Lower Primary Class Teachers (PP1 - Grade 3) unless delegated timetable:manage
      if (item.path === '/timetable' && isClassTeacher && isLowerPrimaryOrPP && !hasDelegated) {
        return false;
      }
    }

    return true;
  });

  const activeItem = navItems.find(({ path }) =>
    location.pathname === path || location.pathname.startsWith(`${path}/`) ||
    (path === '/overview' && location.pathname === '/') ||
    (path === '/timetable' &&
      location.pathname === '/my-timetable' &&
      !navItems.some((n) => n.path === '/my-timetable'))
  );
  const activeGroup = activeItem?.group;

  useEffect(() => {
    if (activeGroup)
      setExpandedGroups((groups) => ({ ...groups, [activeGroup]: true }));
  }, [activeGroup, location.pathname]);

  const renderLink = (item: NavItem, nested = false) => (
    <Link
      key={item.path}
      to={item.path}
      aria-current={item === activeItem ? 'page' : undefined}
      onClick={() => setMobileOpen(false)}
      className={`flex min-h-9 min-w-0 items-center justify-between gap-2 rounded-md px-3 py-2 text-xs leading-snug transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${
        item === activeItem
          ? 'bg-sky-100 font-semibold text-sky-800 dark:bg-[#102c4c] dark:text-sky-200'
          : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#0d1c38] dark:hover:text-white'
      } ${nested ? 'relative before:absolute before:-left-2.5 before:top-1/2 before:w-2.5 before:border-t before:border-slate-200 dark:before:border-[#253956]' : ''}`}
    >
      <span>{item.label}</span>
      {item.isClassTeacherFeature && assignedClassName && (
        <span className="shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-[9px] font-semibold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
          {assignedClassName}
        </span>
      )}
    </Link>
  );

  return (
    <>
      {/* Mobile Top Header */}
      <div className="lg:hidden sticky top-0 z-40 w-full bg-white/85 backdrop-blur-xl border-b border-sky-100 dark:bg-[#081020]/95 dark:border-[#112038] px-3.5 py-2.5 flex items-center justify-between shadow-xs">
        <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileOpen}
            aria-controls="school-navigation"
            className="p-2 text-slate-600 hover:text-sky-600 hover:bg-sky-50 dark:text-slate-400 dark:hover:text-sky-400 dark:hover:bg-[#0d1c38] rounded-xl shrink-0 cursor-pointer transition-colors"
          >
            {mobileOpen ? (
              <X className="w-5 h-5" />
            ) : (
              <Menu className="w-5 h-5" />
            )}
          </button>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl border border-sky-100 bg-sky-50/50 dark:border-[#162d50] dark:bg-[#0d1c38]/60 flex items-center justify-center overflow-hidden p-1 shadow-xs shrink-0">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Logo"
                  className="w-full h-full object-contain"
                />
              ) : (
                <School className="w-5 h-5 text-sky-500" />
              )}
            </div>
            <div className="min-w-0">
              <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 block leading-tight truncate">
                {schoolName}
              </span>
              <span className="text-[10px] text-sky-600 dark:text-sky-400 font-semibold block">
                Staff Portal
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <StaffChatButton />
          <NotificationsButton />
          <ThemeToggle variant="icon" />
        </div>
      </div>

      {/* Backdrop overlay for mobile drawer */}
      {mobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          className="lg:hidden fixed inset-0 bg-slate-900/40 dark:bg-black/60 backdrop-blur-xs z-40 transition-opacity"
        />
      )}

      {/* Sidebar Container */}
      <aside
        id="school-navigation"
        aria-label="School navigation"
        className={`fixed lg:sticky top-0 bottom-0 left-0 z-50 flex h-dvh max-h-dvh w-72 max-w-[85vw] shrink-0 flex-col border-r border-sky-100/90 bg-white/95 shadow-glass backdrop-blur-xl transition-transform duration-300 dark:border-[#112038] dark:bg-[#081020]/95 lg:w-64 ${
          mobileOpen
            ? 'visible translate-x-0 shadow-2xl'
            : 'invisible -translate-x-full lg:visible lg:translate-x-0'
        }`}
      >
        <div className="shrink-0 border-b border-sky-100/70 dark:border-[#112038]">
          <div className="flex items-center justify-between gap-2 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-sky-100 bg-sky-50/60 p-1 dark:border-[#162d50] dark:bg-[#0d1c38]/60">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt="School Logo"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <School className="h-5 w-5 text-sky-500" />
                )}
              </div>
              <div className="min-w-0">
                <p
                  className="truncate text-xs font-bold tracking-wide text-slate-900 dark:text-slate-100"
                  title={schoolName}
                >
                  {schoolName}
                </p>
                <p className="mt-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-400">
                  {userRole.replace(/_/g, ' ')}
                </p>
              </div>
            </div>

            {/* Close button inside mobile drawer only */}
            <div className="flex items-center lg:hidden">
              <button
                onClick={() => setMobileOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:text-slate-400 dark:hover:text-slate-200 rounded-lg cursor-pointer"
                title="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        <nav
          aria-label="Workspaces"
          className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3"
        >
          {navItems
            .filter((item) => !item.group)
            .map((item) => renderLink(item))}
          {navigationGroups.map((group, index) => {
            const items = navItems.filter((item) => item.group === group);
            if (!items.length) return null;
            const active = group === activeGroup;
            const expanded = expandedGroups[group] ?? active;
            const id = `navigation-group-${index}`;
            const Chevron = expanded ? ChevronDown : ChevronRight;
            return (
              <div key={group}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={id}
                  onClick={() =>
                    setExpandedGroups((groups) => ({
                      ...groups,
                      [group]: !expanded,
                    }))
                  }
                  className={`flex min-h-10 w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${
                    active
                      ? 'text-sky-800 dark:text-sky-300'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-[#0d1c38]'
                  }`}
                >
                  <Chevron aria-hidden="true" className="h-4 w-4 shrink-0" />
                  {group}
                </button>
                <div
                  id={id}
                  hidden={!expanded}
                  className="ml-4 space-y-0.5 border-l border-slate-200 pl-2.5 dark:border-[#253956]"
                >
                  {items.map((item) => renderLink(item, true))}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-sky-100/70 p-3 dark:border-[#112038]">
          <ThemeToggle variant="pill" className="w-full" />
          <Link
            to="/my-account"
            onClick={() => setMobileOpen(false)}
            aria-current={location.pathname === '/my-account' ? 'page' : undefined}
            className={`flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${
              location.pathname === '/my-account'
                ? 'bg-sky-50 text-sky-900 dark:bg-sky-950/60 dark:text-sky-100'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-[#0d1c38]'
            }`}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-100/80 text-sky-700 dark:bg-sky-950/80 dark:text-sky-300">
              <UserCog aria-hidden="true" className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                {user?.firstName} {user?.lastName}
              </span>
              <span className="block truncate text-[10px] text-slate-500 dark:text-slate-400">
                {user?.email}
              </span>
              <span className="mt-0.5 block text-[10px] font-semibold text-sky-700 dark:text-sky-400">
                My Account
              </span>
            </span>
          </Link>
          <Link
            to="/guide"
            onClick={() => setMobileOpen(false)}
            aria-current={location.pathname === '/guide' ? 'page' : undefined}
            className={`flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${
              location.pathname === '/guide'
                ? 'bg-sky-50 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#0d1c38] dark:hover:text-slate-100'
            }`}
          >
            <BookOpen aria-hidden="true" className="h-4 w-4 shrink-0" />
            User Guide
          </Link>
          <button
            type="button"
            onClick={onLogout}
            className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 py-2 text-xs font-semibold text-slate-600 hover:bg-rose-50 hover:text-rose-700 dark:text-slate-300 dark:hover:bg-rose-950/30 dark:hover:text-rose-300"
          >
            <LogOut aria-hidden="true" className="h-4 w-4 shrink-0" />
            Sign Out
          </button>
        </div>
      </aside>
    </>
  );
};

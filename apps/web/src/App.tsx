import { RouteLoading } from './components/RouteLoading';
import { WorkspaceErrorBoundary } from './components/WorkspaceErrorBoundary';
import { lazyWithRetry } from './lib/lazyWithRetry';
import { getPublicSettings } from './lib/publicSettings';
import React, { useState, useEffect, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { ThemeProvider } from './context/ThemeContext';
import { PullToRefresh } from './components/PullToRefresh';
import { DEPUTY_ROLES, parentSmsRoles } from '@school/shared/types';
const LoginPage = lazyWithRetry(() => import('./modules/auth/LoginPage').then(module => ({ default: module.LoginPage })));
const AcceptInvitationPage = lazyWithRetry(() => import('./modules/auth/AcceptInvitationPage').then(module => ({ default: module.AcceptInvitationPage })));
const ResetPasswordPage = lazyWithRetry(() => import('./modules/auth/ResetPasswordPage').then(module => ({ default: module.ResetPasswordPage })));
const VerifyEmailChangePage = lazyWithRetry(() => import('./modules/auth/VerifyEmailChangePage').then(module => ({ default: module.VerifyEmailChangePage })));
const MyAccountView = lazyWithRetry(() => import('./modules/auth/MyAccountView').then(module => ({ default: module.MyAccountView })));
const RoleGuideView = lazyWithRetry(() => import('./modules/guide/RoleGuideView').then(module => ({ default: module.RoleGuideView })));
import { AppLayout, hasSecretaryTeachingScope } from './components/AppLayout';
import { Forbidden403Page } from './components/Forbidden403Page';
import { RoleGuard } from './components/RoleGuard';
const SecretaryOverview = lazyWithRetry(() => import('./modules/secretary/SecretaryOverview').then(module => ({ default: module.SecretaryOverview })));
const VisitorLogbookView = lazyWithRetry(() => import('./modules/secretary/VisitorLogbookView').then(module => ({ default: module.VisitorLogbookView })));
const OverviewView = lazyWithRetry(() => import('./modules/dashboard/OverviewView').then(module => ({ default: module.OverviewView })));
const DeputyDashboardView = lazyWithRetry(() => import('./modules/dashboard/DeputyDashboardView').then(module => ({ default: module.DeputyDashboardView })));
const DosDashboardView = lazyWithRetry(() => import('./modules/dashboard/DosDashboardView').then(module => ({ default: module.DosDashboardView })));
const TeacherDashboardView = lazyWithRetry(() => import('./modules/dashboard/TeacherDashboardView').then(module => ({ default: module.TeacherDashboardView })));
const ClassLearnersView = lazyWithRetry(() => import('./modules/learners/ClassLearnersView').then(module => ({ default: module.ClassLearnersView })));
const SettingsView = lazyWithRetry(() => import('./modules/settings/SettingsView').then(module => ({ default: module.SettingsView })));
const StaffManagementView = lazyWithRetry(() => import('./modules/staff/StaffManagementView').then(module => ({ default: module.StaffManagementView })));
const PermissionsManagementView = lazyWithRetry(() => import('./modules/permissions/PermissionsManagementView').then(module => ({ default: module.PermissionsManagementView })));
const StudentAdmissionView = lazyWithRetry(() => import('./modules/admissions/StudentAdmissionView').then(module => ({ default: module.StudentAdmissionView })));
const SchoolEventsView = lazyWithRetry(() => import('./modules/school-events/SchoolEventsView').then(module => ({ default: module.SchoolEventsView })));
const ParentCommunicationView = lazyWithRetry(() => import('./modules/parent-communication/ParentCommunicationView').then(module => ({ default: module.ParentCommunicationView })));
const OfficialLetterView = lazyWithRetry(() => import('./modules/letters/OfficialLetterView').then(module => ({ default: module.OfficialLetterView })));
const FeeStructureView = lazyWithRetry(() => import('./modules/finance/FeeStructureView').then(module => ({ default: module.FeeStructureView })));
const BursarWorkspace = lazyWithRetry(() => import('./modules/finance/BursarWorkspace').then(module => ({ default: module.BursarWorkspace })));
const FeePaymentIntakeView = lazyWithRetry(() => import('./modules/finance/FeePaymentIntakeView').then(module => ({ default: module.FeePaymentIntakeView })));
const FeeIntakeReviewView = lazyWithRetry(() => import('./modules/finance/FeePaymentIntakeView').then(module => ({ default: module.FeeIntakeReviewView })));
const FeePaymentView = lazyWithRetry(() => import('./modules/finance/FeePaymentView').then(module => ({ default: module.FeePaymentView })));
const FinancialManagementView = lazyWithRetry(() => import('./modules/finance/FinancialManagementView').then(module => ({ default: module.FinancialManagementView })));
const AllocationView = lazyWithRetry(() => import('./modules/allocations/AllocationView').then(module => ({ default: module.AllocationView })));
const InventoryView = lazyWithRetry(() => import('./modules/inventory/InventoryView').then(module => ({ default: module.InventoryView })));
const LeaveManagementView = lazyWithRetry(() => import('./modules/leave/LeaveManagementView').then(module => ({ default: module.LeaveManagementView })));
const OnLeaveStatusView = lazyWithRetry(() => import('./modules/leave/OnLeaveStatusView').then(module => ({ default: module.OnLeaveStatusView })));
const AttendanceOversightView = lazyWithRetry(() => import('./modules/attendance/AttendanceOversightView').then(module => ({ default: module.AttendanceOversightView })));
const ClassRegisterView = lazyWithRetry(() => import('./modules/attendance/ClassRegisterView').then(module => ({ default: module.ClassRegisterView })));
const MarkReviewView = lazyWithRetry(() => import('./modules/marks/MarkReviewView').then(module => ({ default: module.MarkReviewView })));
const MarksheetEntryView = lazyWithRetry(() => import('./modules/marks/MarksheetEntryView').then(module => ({ default: module.MarksheetEntryView })));
const ClassExamProgressView = lazyWithRetry(() => import('./modules/marks/ClassExamProgressView').then(module => ({ default: module.ClassExamProgressView })));
const SubjectPerformanceView = lazyWithRetry(() => import('./modules/dos/SubjectPerformanceView').then(module => ({ default: module.SubjectPerformanceView })));
const SchoolwideSubjectResultsView = lazyWithRetry(() => import('./modules/dos/SchoolwideSubjectResultsView').then(module => ({ default: module.SchoolwideSubjectResultsView })));
const SchoolResultsView = lazyWithRetry(() => import('./modules/dos/SchoolResultsView').then(module => ({ default: module.SchoolResultsView })));
const ClassPerformanceView = lazyWithRetry(() => import('./modules/class-performance/ClassPerformanceView').then(module => ({ default: module.ClassPerformanceView })));
const StudentReportsView = lazyWithRetry(() => import('./modules/class-performance/StudentReportsView').then(module => ({ default: module.StudentReportsView })));
const CatEntryView = lazyWithRetry(() => import('./modules/cats/CatEntryView').then(module => ({ default: module.CatEntryView })));
const CatPerformanceView = lazyWithRetry(() => import('./modules/cats/CatPerformanceView').then(module => ({ default: module.CatPerformanceView })));
const PublishedExamTimetableView = lazyWithRetry(() => import('./modules/exams/PublishedExamTimetableView').then(module => ({ default: module.PublishedExamTimetableView })));
const ExamTimetableView = lazyWithRetry(() => import('./modules/exams/ExamTimetableView').then(module => ({ default: module.ExamTimetableView })));
const MarkingAllocationView = lazyWithRetry(() => import('./modules/exams/MarkingAllocationView').then(module => ({ default: module.MarkingAllocationView })));
const TimetableManagementView = lazyWithRetry(() => import('./modules/timetable/TimetableManagementView').then(module => ({ default: module.TimetableManagementView })));
import { apiClient } from './lib/apiClient';

// Helper component that selects the appropriate Dashboard Overview based on logged-in role
const OverviewDispatcher: React.FC<{ user: any }> = ({ user }) => {
  const userRole = user?.roleName || user?.role || 'HEAD_TEACHER';
  if (userRole === 'DEPUTY_HEAD' || userRole === 'DEPUTY_HEAD_TEACHER') {
    return <DeputyDashboardView />;
  }
  if (userRole === 'BURSAR') return <BursarWorkspace page="dashboard" />;
  if (userRole === 'SECRETARY') return <SecretaryOverview />;
  if (userRole === 'DOS') {
    return <DosDashboardView />;
  }
  if (userRole === 'TEACHER') {
    return <TeacherDashboardView />;
  }
  return <OverviewView />;
};

function ExamMarksheetRoute() {
  const [query] = useSearchParams();
  return query.get('assessment') === 'cat' ? <Navigate to="/cat-entry" replace /> : <MarksheetEntryView />;
}

const AppContent: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<any>(() => {
    try {
      const saved = localStorage.getItem('auth_user');
      if (!saved || saved === 'undefined' || saved === 'null') return null;
      return JSON.parse(saved);
    } catch (e) {
      console.warn('[Auth] Corrupted auth_user in localStorage, resetting:', e);
      try {
        localStorage.removeItem('auth_user');
      } catch {}
      return null;
    }
  });

  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const role = currentUser?.roleName || currentUser?.role;
  const isSecretary = role === 'SECRETARY';

  useEffect(() => {
    // Synchronize school branding, tab title, and favicon dynamically
    getPublicSettings().then((res) => {
      if (res.data.data) {
        const { logoUrl, schoolName } = res.data.data;
        if (schoolName) {
          document.title = `${schoolName} — Staff Portal`;
        }
        if (logoUrl) {
          let favicon: HTMLLinkElement | null = document.querySelector("link[rel*='icon']");
          if (!favicon) {
            favicon = document.createElement('link');
            favicon.rel = 'icon';
            document.head.appendChild(favicon);
          }
          favicon.href = logoUrl;
        }
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const syncAuthUser = () => {
      try {
        const saved = localStorage.getItem('auth_user');
        if (saved && saved !== 'undefined' && saved !== 'null') {
          setCurrentUser(JSON.parse(saved));
        }
      } catch {}
    };
    window.addEventListener('auth-user-updated', syncAuthUser);
    return () => window.removeEventListener('auth-user-updated', syncAuthUser);
  }, []);

  const refreshAuthProfile = React.useCallback(async (): Promise<boolean> => {
    if (!localStorage.getItem('auth_token')) return false;
    try {
      const res = await apiClient.get('/api/auth/me');
      const profile = res.data?.data;
      if (!profile) return Boolean(currentUser?.isOnLeave);
      const nextPerms = Array.isArray(profile.delegatedPermissions)
        ? [...profile.delegatedPermissions].sort()
        : [];
      const nextOnLeave = Boolean(profile.isOnLeave);
      const prevPerms = Array.isArray(currentUser?.delegatedPermissions)
        ? [...currentUser.delegatedPermissions].sort()
        : [];
      const prevOnLeave = Boolean(currentUser?.isOnLeave);

      if (
        JSON.stringify(prevPerms) !== JSON.stringify(nextPerms) ||
        prevOnLeave !== nextOnLeave
      ) {
        setCurrentUser((prev: any) => {
          if (!prev) return prev;
          const updated = {
            ...prev,
            delegatedPermissions: nextPerms,
            isOnLeave: nextOnLeave,
            activeLeaveId: profile.activeLeaveId ?? null,
          };
          localStorage.setItem('auth_user', JSON.stringify(updated));
          return updated;
        });
      }

      if (nextOnLeave && pathname !== '/on-leave') {
        navigate('/on-leave', { replace: true });
      } else if (!nextOnLeave && prevOnLeave && pathname === '/on-leave') {
        navigate('/overview', { replace: true });
      }
      return nextOnLeave;
    } catch {
      return Boolean(currentUser?.isOnLeave);
    }
  }, [currentUser?.id, currentUser?.isOnLeave, currentUser?.delegatedPermissions, navigate, pathname]);

  useEffect(() => {
    if (!currentUser?.id || !localStorage.getItem('auth_token')) return;
    void refreshAuthProfile();
  }, [currentUser?.id]);

  useEffect(() => {
    const handleOnLeaveLocked = () => {
      void refreshAuthProfile();
    };
    window.addEventListener('auth-on-leave-locked', handleOnLeaveLocked);
    return () => window.removeEventListener('auth-on-leave-locked', handleOnLeaveLocked);
  }, [refreshAuthProfile]);

  const handleLoginSuccess = (user: any, token: string) => {
    localStorage.setItem('auth_user', JSON.stringify(user));
    localStorage.setItem('auth_token', token);
    setCurrentUser(user);
    navigate(user?.isOnLeave ? '/on-leave' : '/overview');
  };

  const handleLogout = () => {
    localStorage.removeItem('auth_user');
    localStorage.removeItem('auth_token');
    localStorage.removeItem('teacher_workstation');
    setCurrentUser(null);
    navigate('/login');
  };

  const isOnLeave = Boolean(currentUser?.isOnLeave);

  return (
    <PullToRefresh>
      <div className="min-h-screen bg-gradient-to-br from-sky-50/40 via-white to-sky-50/30 text-slate-800 antialiased selection:bg-sky-100 selection:text-sky-800 dark:from-[#060c18] dark:via-[#081020] dark:to-[#060c18] dark:text-slate-100 dark:selection:bg-sky-900/60 dark:selection:text-sky-200 transition-colors duration-200">
        <WorkspaceErrorBoundary resetKey={pathname}><Suspense fallback={<RouteLoading />}><Routes>
        {/* Public & Invitation Routes */}
        <Route
          path="/login"
          element={
            currentUser ? (
              <Navigate to={isOnLeave ? '/on-leave' : '/overview'} replace />
            ) : (
              <LoginPage onLoginSuccess={handleLoginSuccess} />
            )
          }
        />
        <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email-change" element={<VerifyEmailChangePage />} />

        {isOnLeave ? (
          <>
            <Route
              path="/on-leave"
              element={
                <OnLeaveStatusView
                  user={currentUser}
                  onLogout={handleLogout}
                  onCheckStatus={refreshAuthProfile}
                />
              }
            />
            <Route path="*" element={<Navigate to="/on-leave" replace />} />
          </>
        ) : (
        <>
        {/* Protected App Routes under AppLayout Shell */}
        <Route
          element={
            <RoleGuard user={currentUser}>
              <AppLayout user={currentUser} onLogout={handleLogout} />
            </RoleGuard>
          }
        >
          <Route index element={<Navigate to="/overview" replace />} />
          <Route path="/overview" element={<OverviewDispatcher user={currentUser} />} />
          <Route path="/my-account" element={<MyAccountView onLogout={handleLogout} />} />
          <Route path="/guide" element={<RoleGuideView user={currentUser} />} />

          {([
            {
              roles: ['BURSAR', 'HEAD_TEACHER'],
              permission: 'finance:view',
              pages: [
                ['/learner-balances', 'balances'],
                ['/outstanding-fees', 'outstanding'],
              ],
            },
            {
              roles: ['BURSAR', 'HEAD_TEACHER'],
              permission: 'finance:reports_read',
              pages: [
                ['/expenses', 'expenses'],
                ['/other-income', 'income'],
                ['/financial-reports', 'reports'],
                ['/finance-audit', 'audit'],
              ],
            },
          ] as const).flatMap(({ roles, permission, pages }) =>
            pages.map(([path, page]) => (
              <Route key={path} path={path} element={
                <RoleGuard allowedRoles={[...roles]} requiredPermission={permission} user={currentUser}>
                  <BursarWorkspace page={page} />
                </RoleGuard>
              } />
            )),
          )}
          {/* BATCH 1: Headteacher Routes */}
          <Route
            path="/settings"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER']} user={currentUser}>
                <SettingsView />
              </RoleGuard>
            }
          />
          <Route
            path="/staff"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER', 'SECRETARY']} user={currentUser}>
                <StaffManagementView />
              </RoleGuard>
            }
          />
          <Route
            path="/permissions"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER']} user={currentUser}>
                <PermissionsManagementView />
              </RoleGuard>
            }
          />
          <Route
            path="/admissions"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER', 'SECRETARY']} requiredPermission={['admissions:review', 'students:create']} user={currentUser}>
                <StudentAdmissionView
                  isSecretary={isSecretary}
                  canReview={
                    role === 'HEAD_TEACHER' ||
                    Boolean(currentUser?.delegatedPermissions?.includes?.('admissions:review'))
                  }
                />
              </RoleGuard>
            }
          />
          <Route
            path="/school-events"
            element={<SchoolEventsView canManage={isSecretary} />}
          />
          <Route
            path="/visitors"
            element={
              <RoleGuard allowedRoles={['SECRETARY', 'HEAD_TEACHER']} requiredPermission="visitors:read" user={currentUser}>
                <VisitorLogbookView readOnly={!isSecretary} />
              </RoleGuard>
            }
          />
          <Route
            path="/parent-communication"
            element={
              <RoleGuard allowedRoles={[...parentSmsRoles]} requiredPermission="parent_sms:send" user={currentUser}>
                <ParentCommunicationView />
              </RoleGuard>
            }
          />
          <Route
            path="/letters"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER']} user={currentUser}>
                <OfficialLetterView />
              </RoleGuard>
            }
          />
          <Route
            path="/fee-structures"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER', 'BURSAR']} requiredPermission="finance:view" user={currentUser}>
                <FeeStructureView />
              </RoleGuard>
            }
          />
          <Route
            path="/attendance"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER', ...DEPUTY_ROLES]} requiredPermission="attendance:oversight" user={currentUser}>
                <AttendanceOversightView canNotifyParents={(currentUser?.roleName || currentUser?.role) === 'HEAD_TEACHER' || Boolean(currentUser?.delegatedPermissions?.includes?.('parent_sms:send'))} />
              </RoleGuard>
            }
          />
          <Route
            path="/class-register"
            element={
              <RoleGuard allowedRoles={['TEACHER', ...DEPUTY_ROLES, 'HEAD_TEACHER', 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <ClassRegisterView />
              </RoleGuard>
            }
          />
          <Route
            path="/my-learners"
            element={
              <RoleGuard allowedRoles={['TEACHER', ...DEPUTY_ROLES, 'HEAD_TEACHER', 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <ClassLearnersView />
              </RoleGuard>
            }
          />
          <Route
            path="/class-performance"
            element={
              <RoleGuard allowedRoles={['TEACHER', 'HEAD_TEACHER', ...DEPUTY_ROLES, 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <ClassPerformanceView />
              </RoleGuard>
            }
          />
          <Route
            path="/class-performance/:classId"
            element={
              <RoleGuard allowedRoles={['TEACHER', 'HEAD_TEACHER', ...DEPUTY_ROLES, 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <ClassPerformanceView />
              </RoleGuard>
            }
          />
          <Route
            path="/student-reports"
            element={
              <RoleGuard allowedRoles={['TEACHER', 'HEAD_TEACHER', ...DEPUTY_ROLES, 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <StudentReportsView />
              </RoleGuard>
            }
          />
          <Route
            path="/student-reports/:classId"
            element={
              <RoleGuard allowedRoles={['TEACHER', 'HEAD_TEACHER', ...DEPUTY_ROLES, 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <StudentReportsView />
              </RoleGuard>
            }
          />
          <Route
            path="/school-subject-results"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER', ...DEPUTY_ROLES, 'DOS']} requiredPermission="results:schoolwide" user={currentUser}>
                <SchoolwideSubjectResultsView />
              </RoleGuard>
            }
          />
          <Route
            path="/school-results"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER', ...DEPUTY_ROLES, 'DOS']} requiredPermission="results:schoolwide" user={currentUser}>
                <SchoolResultsView />
              </RoleGuard>
            }
          />
          <Route
            path="/subject-performance"
            element={
              role === 'SECRETARY' && !hasSecretaryTeachingScope(role) ? (
                <Forbidden403Page requestedPath="/subject-performance" userRole="SECRETARY" />
              ) : (
                <RoleGuard allowedRoles={['HEAD_TEACHER', ...DEPUTY_ROLES, 'DOS', 'TEACHER', 'BURSAR', 'SECRETARY']} user={currentUser}>
                  <SubjectPerformanceView />
                </RoleGuard>
              )
            }
          />
          <Route path="/fee-intake" element={<RoleGuard allowedRoles={['SECRETARY']} user={currentUser}><FeePaymentIntakeView /></RoleGuard>} />
          <Route path="/fee-intake-review" element={<RoleGuard allowedRoles={['BURSAR', 'HEAD_TEACHER']} user={currentUser}><FeeIntakeReviewView /></RoleGuard>} />
          <Route path="/fee-payments" element={<RoleGuard allowedRoles={['HEAD_TEACHER','BURSAR']} requiredPermission="finance:record_payment" user={currentUser}><FeePaymentView/></RoleGuard>}/>
          <Route
            path="/finance"
            element={
              <RoleGuard allowedRoles={['HEAD_TEACHER', 'BURSAR']} requiredPermission="finance:view" user={currentUser}>
                <FinancialManagementView />
              </RoleGuard>
            }
          />

          {/* BATCH 2: Deputy Headteacher Routes */}
          <Route
            path="/allocations"
            element={
              <RoleGuard allowedRoles={[...DEPUTY_ROLES]} requiredPermission="allocations:manage" user={currentUser}>
                <AllocationView />
              </RoleGuard>
            }
          />
          <Route
            path="/timetable"
            element={
              <RoleGuard allowedRoles={[...DEPUTY_ROLES, 'HEAD_TEACHER', 'TEACHER', 'DOS', 'BURSAR', 'SECRETARY']} requiredPermission="timetable:manage" user={currentUser}>
                <TimetableManagementView key="school-timetable" user={currentUser} />
              </RoleGuard>
            }
          />
          <Route
            path="/my-timetable"
            element={
              <RoleGuard allowedRoles={[...DEPUTY_ROLES, 'HEAD_TEACHER', 'TEACHER', 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <TimetableManagementView key="my-timetable" user={currentUser} personalOnly />
              </RoleGuard>
            }
          />
          <Route
            path="/inventory"
            element={
              <RoleGuard allowedRoles={[...DEPUTY_ROLES]} requiredPermission="inventory:manage" user={currentUser}>
                <InventoryView />
              </RoleGuard>
            }
          />
          <Route
            path="/leave-requests"
            element={
              <RoleGuard allowedRoles={[...DEPUTY_ROLES]} requiredPermission="leave:manage" user={currentUser}>
                <LeaveManagementView />
              </RoleGuard>
            }
          />
          <Route
            path="/marks-entry"
            element={
              <RoleGuard allowedRoles={['TEACHER', 'HEAD_TEACHER', ...DEPUTY_ROLES, 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <ExamMarksheetRoute />
              </RoleGuard>
            }
          />
          <Route
            path="/class-exam-progress"
            element={
              <RoleGuard allowedRoles={['TEACHER', ...DEPUTY_ROLES, 'HEAD_TEACHER', 'DOS', 'BURSAR', 'SECRETARY']} user={currentUser}>
                <ClassExamProgressView />
              </RoleGuard>
            }
          />

          <Route path="/cat-entry" element={
            <RoleGuard allowedRoles={['DOS', 'TEACHER', 'HEAD_TEACHER', ...DEPUTY_ROLES, 'BURSAR', 'SECRETARY', 'CLASS_TEACHER', 'SUBJECT_TEACHER']} user={currentUser}>
              <CatEntryView />
            </RoleGuard>
          } />
          <Route
            path="/cat-performance"
            element={
              <RoleGuard allowedRoles={['DOS', 'TEACHER', 'BURSAR', 'SECRETARY', 'HEAD_TEACHER', ...DEPUTY_ROLES, 'CLASS_TEACHER', 'SUBJECT_TEACHER']} user={currentUser}>
                <CatPerformanceView />
              </RoleGuard>
            }
          />

          {/* BATCH 3: Director of Studies Routes */}
          <Route path="/exam-timetables" element={role === 'SECRETARY' && !hasSecretaryTeachingScope(role)
            ? <Forbidden403Page requestedPath="/exam-timetables" userRole="SECRETARY" />
            : role === 'DOS'
              ? <Navigate to={`/exams${search}`} replace />
              : <PublishedExamTimetableView />} />
          <Route
            path="/exams"
            element={
              <RoleGuard allowedRoles={['DOS']} user={currentUser}>
                <ExamTimetableView />
              </RoleGuard>
            }
          />
          <Route
            path="/marking-allocations"
            element={
              <RoleGuard allowedRoles={['DOS']} user={currentUser}>
                <MarkingAllocationView />
              </RoleGuard>
            }
          />
          <Route
            path="/mark-review"
            element={
              <RoleGuard allowedRoles={['DOS', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER']} requiredPermission="marks:review" user={currentUser}>
                <MarkReviewView />
              </RoleGuard>
            }
          />
        </Route>

        {/* Catch-all Fallback */}
        <Route path="*" element={<Navigate to="/overview" replace />} />
        </>
        )}
      </Routes></Suspense></WorkspaceErrorBoundary>
      <ToastContainer position="top-right" autoClose={3500} theme="colored" />
    </div>
    </PullToRefresh>
  );
};

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AppContent />
      </BrowserRouter>
    </ThemeProvider>
  );
};

export default App;

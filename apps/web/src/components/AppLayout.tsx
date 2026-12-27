import { StaffChatButton, StaffChatProvider } from './StaffChat';
import React, { Suspense, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { WorkspaceErrorBoundary } from './WorkspaceErrorBoundary';
import { RouteLoading } from './RouteLoading';
import { publishedTimetableRoles, Sidebar } from './Sidebar';
import { NotificationsButton, NotificationsProvider } from './Notifications';
import { useApiResource } from '../hooks/useApiResource';
import type { CurrentInvigilation } from '../modules/exams/PublishedExamTimetableView';

interface AppLayoutProps {
  user: any;
  onLogout: () => void;
}

export function hasSecretaryTeachingScope(userRole?: string | null): boolean {
  if (userRole !== 'SECRETARY') return true;
  try {
    const raw = localStorage.getItem('teacher_workstation');
    if (!raw) return false;
    const ws = JSON.parse(raw);
    return Boolean(
      ws?.classTeacher ||
      (Array.isArray(ws?.managedClasses) && ws.managedClasses.length > 0) ||
      (Array.isArray(ws?.subjectAllocations) && ws.subjectAllocations.length > 0),
    );
  } catch {
    return false;
  }
}

export const AppLayout: React.FC<AppLayoutProps> = ({ user, onLogout }) => {
  const location = useLocation();
  const userRole = user?.roleName || user?.role;
  const canViewInvigilation = publishedTimetableRoles.includes(userRole) && hasSecretaryTeachingScope(userRole);
  const invigilation = useApiResource<CurrentInvigilation>(
    canViewInvigilation ? '/api/exams/my-invigilation' : null,
    (data) => !!data && typeof data === 'object' && 'exam' in data && 'assignments' in data && Array.isArray(data.assignments),
    true,
  );
  const refreshInvigilation = invigilation.refresh;
  useEffect(() => {
    if (!canViewInvigilation) return;
    window.addEventListener('exam-invigilation', refreshInvigilation);
    return () => window.removeEventListener('exam-invigilation', refreshInvigilation);
  }, [canViewInvigilation, refreshInvigilation]);

  return (
    <NotificationsProvider key={user?.id}>
    <StaffChatProvider user={user}>
    <div className="min-h-dvh lg:h-dvh w-full lg:overflow-hidden bg-slate-50 text-slate-800 dark:bg-[#081020] dark:text-slate-100 flex flex-col lg:flex-row font-['Plus_Jakarta_Sans',sans-serif] transition-colors duration-200">
      {/* Dynamic Route-Aware Sidebar */}
      <Sidebar user={user} onLogout={onLogout} hasPublishedExam={!!invigilation.data?.exam} />

      {/* Main Routed Content Area */}
      <main className="flex-1 flex flex-col min-w-0 lg:overflow-y-auto lg:h-full">
        <div className="sticky top-0 z-30 hidden justify-end gap-2 border-b border-slate-200 bg-white/95 px-5 py-1.5 dark:border-slate-800 dark:bg-[#081020] lg:flex">
          <StaffChatButton />
          <NotificationsButton />
        </div>
        <div className="flex-1 min-w-0 p-3 sm:p-4 lg:p-5 max-w-7xl w-full mx-auto space-y-4">
          <WorkspaceErrorBoundary key={location.state?.notificationId ? location.key : location.pathname}>
            <Suspense fallback={<RouteLoading />}>
              <Outlet context={invigilation} />
            </Suspense>
          </WorkspaceErrorBoundary>
        </div>
      </main>
    </div>
    </StaffChatProvider>
    </NotificationsProvider>
  );
};

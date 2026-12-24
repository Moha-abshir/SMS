import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Clock,
  LogOut,
  Phone,
  Mail,
  Printer,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  CheckCircle2,
  FileText,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { getPublicSettings } from '../../lib/publicSettings';
import { formatDate } from '../../lib/formatters';
import { printElement } from '../../lib/printElement';
import { LeaveOutSheetPaper, type LeaveSlipData } from './LeaveOutSheetPaper';

interface OnLeaveStatusViewProps {
  user: any;
  onLogout: () => void;
  onCheckStatus: () => Promise<boolean>;
}

/** Standalone locked-down screen shown exclusively while a staff member is on approved leave. */
export const OnLeaveStatusView: React.FC<OnLeaveStatusViewProps> = ({
  user,
  onLogout,
  onCheckStatus,
}) => {
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [leaveData, setLeaveData] = useState<LeaveSlipData | null>(null);
  const [schoolBrand, setSchoolBrand] = useState<{ schoolName?: string; logoUrl?: string | null }>({});

  const loadLeaveDetails = async () => {
    setLoading(true);
    try {
      const [leaveRes, settingsRes] = await Promise.all([
        apiClient.get('/api/leave-requests/my-active'),
        getPublicSettings().catch(() => null),
      ]);
      const payload = leaveRes.data?.data ?? null;
      setLeaveData(payload);
      if (settingsRes?.data?.data) {
        setSchoolBrand({
          schoolName: settingsRes.data.data.schoolName,
          logoUrl: settingsRes.data.data.logoUrl,
        });
      }
      if (!payload) {
        await onCheckStatus();
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not load your leave status right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLeaveDetails();
  }, []);

  const handleRefreshStatus = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const stillOnLeave = await onCheckStatus();
      if (stillOnLeave) {
        await loadLeaveDetails();
        toast.info('Your return has not yet been recorded. Please contact the Deputy or Head Teacher.');
      } else {
        toast.success('Welcome back! Your portal access has been restored.');
      }
    } finally {
      setChecking(false);
    }
  };

  const handlePrint = () => {
    const teacherName = leaveData?.teacher
      ? `${leaveData.teacher.firstName} ${leaveData.teacher.lastName}`
      : `${user?.firstName || ''} ${user?.lastName || ''}`.trim();
    printElement('leave-slip-printable', `Leave Out Sheet - ${teacherName}`);
  };

  const schoolName = leaveData?.settings?.schoolName || schoolBrand.schoolName || 'Eldoret Muslim Academy';
  const standIn = leaveData?.standingInTeacher;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060c18] text-slate-800 dark:text-slate-100">
      {/* Standalone Top Bar (no sidebar, no workspace navigation, no bell/chat) */}
      <header className="no-print border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-[#091326]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {schoolBrand.logoUrl ? (
              <img
                src={schoolBrand.logoUrl}
                alt={schoolName}
                className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5 dark:border-slate-700"
              />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-600 text-xs font-bold text-white">
                {schoolName.slice(0, 2).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{schoolName}</p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {user?.firstName} {user?.lastName}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" />
                  On Approved Leave
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefreshStatus}
              disabled={checking || loading}
              className="workspace-button-secondary"
            >
              <RefreshCw className={`size-3.5 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
              {checking ? 'Checking…' : 'Refresh Status'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
            >
              <LogOut className="size-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        {/* Lockdown Notice Banner */}
        <section
          role="status"
          className="no-print flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/90 p-4 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-100"
        >
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="text-base font-bold">You are currently on approved leave</h1>
            <p className="text-xs leading-relaxed text-amber-900/90 dark:text-amber-200/90">
              All school workspace pages and actions are paused during your leave period. Full access will be restored automatically once the Head Teacher or Deputy records that you have reported back.
            </p>
          </div>
        </section>

        {loading ? (
          <div className="workspace-panel flex flex-col items-center justify-center gap-2 py-16 text-center">
            <RefreshCw className="size-5 animate-spin text-sky-600" aria-hidden="true" />
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Loading your leave status and leave-out sheet…
            </p>
          </div>
        ) : !leaveData ? (
          <div className="workspace-panel space-y-3 py-12 text-center">
            <CheckCircle2 className="mx-auto size-8 text-emerald-500" aria-hidden="true" />
            <p className="text-sm font-bold text-slate-800 dark:text-slate-100">No active leave record found</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click Refresh Status above to return to the portal.
            </p>
          </div>
        ) : (
          <>
            {/* 4-Tile Summary Card */}
            <dl className="no-print grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="workspace-panel flex items-start gap-3 p-4">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300">
                  <Calendar className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Expected Return
                  </dt>
                  <dd className="mt-0.5 text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatDate(leaveData.request.endDate)}
                  </dd>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Time: {leaveData.request.departureTime || '—'}
                  </p>
                </div>
              </div>

              <div className="workspace-panel flex items-start gap-3 p-4">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <Clock className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Departure &amp; Duration
                  </dt>
                  <dd className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatDate(leaveData.request.startDate)}
                  </dd>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {leaveData.request.departureTime || '08:00 AM'} · {leaveData.request.duration || '1 Day'}
                  </p>
                </div>
              </div>

              <div className="workspace-panel flex items-start gap-3 p-4">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                  <UserCheck className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Substitute Teacher
                  </dt>
                  {standIn ? (
                    <>
                      <dd className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                        {standIn.firstName} {standIn.lastName}
                      </dd>
                      {leaveData.classTeacherOf && (
                        <p className="mt-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                          Covering {leaveData.classTeacherOf.name}
                        </p>
                      )}
                      {standIn.phoneNumber && (
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <Phone className="size-3 shrink-0" aria-hidden="true" />
                          {standIn.phoneNumber}
                        </p>
                      )}
                      {standIn.email && (
                        <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          <Mail className="size-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{standIn.email}</span>
                        </p>
                      )}
                    </>
                  ) : (
                    <dd className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                      Not required (Subject Specialist)
                    </dd>
                  )}
                </div>
              </div>

              <div className="workspace-panel flex items-start gap-3 p-4">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300">
                  <FileText className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Approval Status
                  </dt>
                  <dd className="mt-0.5 text-sm font-bold text-amber-700 dark:text-amber-400">
                    Awaiting Return
                  </dd>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                    {leaveData.request.deputyReason || 'Approved official leave permission'}
                  </p>
                </div>
              </div>
            </dl>

            {/* Printable Leave Out Sheet */}
            <section className="workspace-panel overflow-hidden p-0 sm:p-0">
              <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Official Leave Out Sheet
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Keep a printed copy or view your approved leave details below.
                  </p>
                </div>
                <button type="button" onClick={handlePrint} className="workspace-button-primary">
                  <Printer className="size-4" aria-hidden="true" />
                  Print Leave Out Sheet
                </button>
              </div>

              <div className="overflow-x-auto bg-slate-100 p-4 sm:p-8 dark:bg-[#060c18]">
                <LeaveOutSheetPaper data={leaveData} />
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
};

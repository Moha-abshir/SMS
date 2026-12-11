import { ArrowRight, CalendarCheck, ClipboardList, FileText, ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { admissionActivities, useSecretaryOffice } from './SecretaryOfficeContext';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';

const admissionLabels = {
  'admissions.view': 'Learner rosters',
  'admissions.submit': 'Individual admissions',
  'admissions.import': 'CSV imports',
};

const accessLabels = {
  automatic: 'Automatically approved',
  review: 'Head Teacher review',
  direct: 'Read only',
};

const submissionStatuses = [
  { id: 'PENDING', label: 'Awaiting review', color: 'text-amber-700 dark:text-amber-300' },
  { id: 'APPROVED', label: 'Approved', color: 'text-emerald-700 dark:text-emerald-300' },
  { id: 'REJECTED', label: 'Rejected', color: 'text-rose-700 dark:text-rose-300' },
] as const;

export function SecretaryOverview() {
  const office = useSecretaryOffice();
  const selections = office?.data?.selections ?? {};
  const activeIds = new Set(office?.data?.activities.filter(({ id, available }) => available && selections[id]).map(({ id }) => id));
  const admissions = admissionActivities.flatMap((id) => {
    const mode = selections[id];
    return activeIds.has(id) && mode ? [{ id, mode }] : [];
  });
  const letters = activeIds.has('letters.print');
  const submissions = useApiResource<{ status: (typeof submissionStatuses)[number]['id'] }[]>(
    admissions.length ? '/api/admissions/my-submissions' : null,
    Array.isArray,
  );
  const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const { status } of submissions.data ?? []) counts[status]++;

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={FileText} title="Secretary Overview" description="Learner records, admission decisions, and school correspondence.">
        <button type="button" className="workspace-button-secondary" disabled={office?.loading} onClick={office?.refresh}>Refresh workspace</button>
      </WorkspaceHeader>
      {office?.loading && <ContentSkeleton layout="cards" rows={2} />}
      {office?.error && <RequestError message={office.error} onRetry={office.refresh} />}
      {office?.data && (
        <>
          {!admissions.length && !letters && (
            <section className="workspace-panel flex items-start gap-3">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-sm font-semibold">No office access assigned</h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">Ask the Head Teacher to enable the work you need under Secretary Activities. Your workspaces will appear here when access is granted.</p>
              </div>
            </section>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {admissions.length > 0 && (
              <>
                <OfficeCard to="/admissions" label="Admissions & Learners" icon={Users}>
                  <dl className="divide-y divide-slate-200 dark:divide-slate-800">
                    {admissions.map(({ id, mode }) => (
                      <div key={id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2 text-xs">
                        <dt>{admissionLabels[id]}</dt>
                        <dd className="font-medium text-slate-600 dark:text-slate-400">{accessLabels[mode]}</dd>
                      </div>
                    ))}
                  </dl>
                </OfficeCard>
                <OfficeCard to="/admissions?tab=submissions" label="My Submissions" icon={ClipboardList}>
                  {submissions.loading && <ContentSkeleton layout="cards" rows={1} />}
                  {submissions.error && <RequestError message={submissions.error} onRetry={submissions.refresh} />}
                  {submissions.data?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">Your admission decisions will appear here after you submit an application.</p>}
                  {submissions.data && submissions.data.length > 0 && (
                    <dl className="grid grid-cols-3 gap-2">
                      {submissionStatuses.map(({ id, label, color }) => (
                        <div key={id} className="rounded-lg bg-slate-50 p-2 dark:bg-slate-900/60">
                          <dt className="text-xs text-slate-600 dark:text-slate-400">{label}</dt>
                          <dd className={`mt-1 text-lg font-semibold tabular-nums ${color}`}>{counts[id]}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </OfficeCard>
              </>
            )}
            {letters && (
              <OfficeCard to="/letters" label="Print official letters" icon={FileText}>
                <p className="text-sm text-slate-600 dark:text-slate-400">Open finalized school letters for printing.</p>
              </OfficeCard>
            )}
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
        <CalendarCheck className="size-4 text-slate-500" aria-hidden="true" />
        <Link to="/staff-attendance" className="font-medium text-slate-600 underline underline-offset-2 hover:text-sky-600 dark:text-slate-400 dark:hover:text-sky-300">Staff Attendance</Link>
        <span className="text-slate-500 dark:text-slate-400">Planned</span>
      </div>
    </div>
  );
}

function OfficeCard({ to, label, icon: Icon, children }: { to: string; label: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <section className="workspace-panel min-w-0 space-y-3">
      <h2 className="text-sm font-semibold">
        <Link to={to} className="group flex items-center gap-2 rounded-md hover:text-sky-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:hover:text-sky-300">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          {label}
          <ArrowRight className="ml-auto size-4 shrink-0 text-slate-400 group-hover:text-sky-600" aria-hidden="true" />
        </Link>
      </h2>
      {children}
    </section>
  );
}

export function StaffAttendancePlaceholder() {
  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={CalendarCheck} title="Staff Attendance" />
      <section className="workspace-panel space-y-2">
        <h2 className="text-sm font-semibold">Future development</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Staff attendance reporting will be added in a future update.</p>
        <Link to="/overview" className="workspace-button-secondary">Back to overview</Link>
      </section>
    </div>
  );
}

import { ArrowRight, BookUser, CalendarCheck, CalendarDays, CheckCircle2, ClipboardList, Clock, FileText, MessageSquare, Users, Wallet, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import type { AdmissionSubmission } from '../admissions/StudentAdmissionView';

const officeLinks = [
  { path: '/admissions', label: 'Admissions & Learners', description: 'Find learners and submit applications', icon: Users },
  { path: '/admissions?tab=submissions', label: 'My Submissions', description: 'Review your admission history', icon: ClipboardList },
  { path: '/fee-intake', label: 'Fee Enquiries & Payment Intake', description: 'Check balances and submit payment details', icon: Wallet },
  { path: '/school-events', label: 'School Events', description: 'Create events and announce them', icon: CalendarDays },
  { path: '/visitors', label: 'Visitor Logbook', description: 'Record special visitors and check-out times', icon: BookUser },
  { path: '/parent-communication', label: 'Parent Communication', description: 'Send SMS and check delivery', icon: MessageSquare },
];

const admissionStatuses = [
  { id: 'PENDING', label: 'Awaiting review', icon: Clock, color: 'text-amber-700 dark:text-amber-300' },
  { id: 'APPROVED', label: 'Admitted', icon: CheckCircle2, color: 'text-emerald-700 dark:text-emerald-300' },
  { id: 'REJECTED', label: 'Rejected', icon: XCircle, color: 'text-rose-700 dark:text-rose-300' },
] as const;

export function SecretaryOverview() {
  const submissions = useApiResource<AdmissionSubmission[]>('/api/admissions/my-submissions', Array.isArray);
  const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const { status } of submissions.data ?? []) counts[status]++;

  const today = new Date().toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });

  return (
    <div className="mx-auto max-w-7xl space-y-3.5">
      <header className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-600 text-white" aria-hidden="true">
            <FileText className="size-4" />
          </span>
          <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-lg">School Office</h1>
        </div>
        <div className="flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 shadow-xs dark:border-slate-800 dark:bg-[#0c1830] dark:text-slate-300 sm:self-auto">
          <CalendarCheck className="size-3.5 text-sky-500" aria-hidden="true" />
          <span>{today}</span>
        </div>
      </header>

      <div aria-busy={submissions.loading}>
        {submissions.loading && <ContentSkeleton layout="cards" rows={1} />}
        {submissions.error && <RequestError message={submissions.error} onRetry={submissions.refresh} />}
        {submissions.data && (
          <dl aria-label="My admission summary" className="grid grid-cols-3 divide-x divide-slate-200 rounded-lg border border-slate-200 bg-white px-1 py-2 shadow-xs dark:divide-slate-800 dark:border-slate-800 dark:bg-[#0f172a]/70 sm:px-3">
            {admissionStatuses.map(({ id, label, icon: Icon, color }) => (
              <div key={id} className="flex min-w-0 flex-col gap-1 px-2 py-1 sm:flex-row sm:items-center sm:gap-2.5">
                <dt className="order-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">{label}</dt>
                <dd className="flex items-center gap-1.5 text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  <Icon className={`size-4 shrink-0 ${color}`} aria-hidden="true" />
                  {counts[id]}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <section className="workspace-panel space-y-2.5" aria-labelledby="office-shortcuts">
        <h2 id="office-shortcuts" className="flex items-center gap-2 px-1 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
          <ClipboardList className="size-4 text-sky-500" aria-hidden="true" />
          Office shortcuts
        </h2>
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {officeLinks.map(({ path, label, description, icon: Icon }) => (
            <Link key={path} to={path} className="group flex min-w-0 items-start gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3 transition-colors hover:border-sky-300 hover:bg-sky-50/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-sky-700 dark:hover:bg-[#122444]">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-600 dark:bg-sky-950/80 dark:text-sky-400" aria-hidden="true">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-bold text-slate-900 dark:text-slate-100">{label}</span>
                <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">{description}</span>
              </span>
              <ArrowRight className="mt-0.5 size-3 shrink-0 text-slate-400 group-hover:text-sky-500" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      {submissions.data && (
        <section className="workspace-panel space-y-2.5" aria-labelledby="office-recent-admissions">
          <h2 id="office-recent-admissions" className="px-1 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">Recent admissions</h2>
          {submissions.data.length === 0 ? (
            <p className="px-1 text-xs text-slate-500 dark:text-slate-400">You have no admission submissions yet.</p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {submissions.data.slice(0, 4).map((row) => {
                const status = admissionStatuses.find(({ id }) => id === row.status);
                return (
                  <li key={row.id} className="flex items-start justify-between gap-3 px-1 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{[row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ')}</p>
                      <p className="mt-0.5 text-slate-500 dark:text-slate-400">{row.className} · <time dateTime={row.admissionDate}>{row.admissionDate}</time></p>
                    </div>
                    <span className={`shrink-0 font-semibold ${status?.color ?? ''}`}>{status?.label}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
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

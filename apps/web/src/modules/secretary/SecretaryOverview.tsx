import { ArrowRight, CalendarCheck, FileText, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { admissionActivities, useSecretaryOffice } from './SecretaryOfficeContext';
import { ContentSkeleton } from '../../components/ContentSkeleton';

export function SecretaryOverview() {
  const office = useSecretaryOffice();
  const activities = office?.data?.activities.filter(({ id }) => office.data?.selections[id]) ?? [];
  const admissions = activities.some(({ id }) => admissionActivities.some((activity) => activity === id));
  const letters = activities.some(({ id }) => id === 'letters.print');

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={FileText} title="Secretary Overview" description="Open your assigned school office activities.">
        <button type="button" className="workspace-button-secondary" disabled={office?.loading} onClick={office?.refresh}>Refresh activities</button>
      </WorkspaceHeader>
      {office?.loading && <ContentSkeleton layout="cards" />}
      {office?.error && <p role="alert" className="workspace-panel text-sm">{office.error}</p>}
      {office?.data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {admissions && <OfficeLink to="/admissions" label="Admissions & Learners" icon={Users} />}
            {letters && <OfficeLink to="/letters" label="Print official letters" icon={FileText} />}
            <OfficeLink to="/staff-attendance" label="Staff Attendance" icon={CalendarCheck} />
          </div>
          <section className="workspace-panel space-y-3">
            <h2 className="text-sm font-semibold">Assigned activities</h2>
            {activities.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">The Head Teacher has not enabled any available activities for this account.</p>}
            {activities.map(({ id, label }) => {
              const mode = office.data?.selections[id];
              return <div key={id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{label}</span><span className="text-xs text-slate-600 dark:text-slate-400">{mode === 'automatic' ? 'Automatically approved' : mode === 'review' ? 'Head Teacher review' : 'No approval needed'}</span></div>;
            })}
          </section>
        </>
      )}
    </div>
  );
}

function OfficeLink({ to, label, icon: Icon }: { to: string; label: string; icon: typeof FileText }) {
  return (
    <Link to={to} className="workspace-panel flex items-center gap-3 text-sm font-semibold hover:border-sky-500">
      <Icon className="size-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
      {label}
      <ArrowRight className="ml-auto size-4 text-slate-500" aria-hidden="true" />
    </Link>
  );
}

export function StaffAttendancePlaceholder() {
  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={CalendarCheck} title="Staff Attendance" />
      <section className="workspace-panel space-y-2">
        <h2 className="text-sm font-semibold">Future development</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Staff attendance reporting will be added in a future update.</p>
      </section>
    </div>
  );
}

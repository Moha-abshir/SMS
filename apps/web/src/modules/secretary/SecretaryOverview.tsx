import { ArrowRight, CalendarCheck, ClipboardList, FileText, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';

const officeLinks = [
  { path: '/admissions', label: 'Admissions & Learners', icon: Users },
  { path: '/admissions?tab=submissions', label: 'My Submissions', icon: ClipboardList },
  { path: '/letters', label: 'Print official letters', icon: FileText },
];

export function SecretaryOverview() {
  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={FileText} title="School Office" />
      <div className="grid gap-3 sm:grid-cols-2">
        {officeLinks.map(({ path, label, icon: Icon }) => (
          <Link key={path} to={path} className="workspace-panel flex items-center gap-3 text-sm font-semibold hover:text-sky-700 dark:hover:text-sky-300">
            <Icon className="size-5 text-sky-600 dark:text-sky-300" aria-hidden="true" />
            {label}
            <ArrowRight className="ml-auto size-4 text-slate-400" aria-hidden="true" />
          </Link>
        ))}
      </div>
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

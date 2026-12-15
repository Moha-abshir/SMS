import { CalendarDays } from 'lucide-react';
import { Navigate, useOutletContext } from 'react-router-dom';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import type { useApiResource } from '../../hooks/useApiResource';

interface InvigilationAssignment {
  id: string;
  subjectName: string;
  className: string;
  sessionDate: string;
  sessionTime: string;
}

export interface CurrentInvigilation {
  exam: { id: string; title: string } | null;
  assignments: InvigilationAssignment[];
}

const dateLabel = new Intl.DateTimeFormat('en-KE', { dateStyle: 'full', timeZone: 'Africa/Nairobi' });

export function PublishedExamTimetableView() {
  const { data, error, loading, refresh } = useOutletContext<ReturnType<typeof useApiResource<CurrentInvigilation>>>();
  if (!loading && !error && !data?.exam) return <Navigate to="/overview" replace />;

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={CalendarDays} title="Published Exam Timetables" description="Your invigilation assignments." />
      <section className="workspace-panel" aria-label="Invigilation assignments">
        {error && <RequestError message={error} onRetry={refresh} />}
        {loading && !data && <p role="status" className="text-sm text-slate-500">Loading your invigilation assignments…</p>}
        {data?.exam && (
          <>
            <h2 className="text-base font-semibold">{data.exam.title}</h2>
            {data.assignments.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">You have no invigilation assignments for this examination.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                {data.assignments.map((assignment) => (
                  <li key={assignment.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                    <p className="text-sm font-semibold">{assignment.subjectName} · {assignment.className}</p>
                    <p className="text-sm text-slate-700 dark:text-slate-200">
                      {dateLabel.format(new Date(assignment.sessionDate))} · {assignment.sessionTime} EAT
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}

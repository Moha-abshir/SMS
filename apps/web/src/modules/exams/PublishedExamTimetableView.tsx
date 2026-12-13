import { CalendarDays } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';

interface ExamOption {
  exam: { id: string; title: string; status: string };
}

interface ScheduledPaper {
  session: { id: string; sessionDate: string; sessionTime: string };
  subject: { name: string };
  class: { name: string } | null;
  invigilator?: { id: string; firstName: string; lastName: string } | null;
}

const dateLabel = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeZone: 'Africa/Nairobi' });

export function PublishedExamTimetableView({ userId }: { userId: string }) {
  const [params, setParams] = useSearchParams();
  const exams = useApiResource<ExamOption[]>('/api/exams?publishedOnly=true', Array.isArray);
  const examId = params.get('examId');
  const current = (examId ? exams.data?.find((row) => row.exam.id === examId) : exams.data?.[0])?.exam;
  const papers = useApiResource<ScheduledPaper[]>(current ? `/api/exams/${current.id}/sessions` : null, Array.isArray);

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={CalendarDays} title="Published Exam Timetables" description="View scheduled papers and your invigilation assignments." />
      <section className="workspace-panel space-y-3">
        <label className="block max-w-sm space-y-1 text-sm font-medium">
          <span>Examination</span>
          <select className="workspace-input w-full" value={current?.id ?? ''} onChange={(e) => setParams({ examId: e.target.value })}>
            {!current && <option value="">Select an examination</option>}
            {exams.data?.map(({ exam }) => <option key={exam.id} value={exam.id}>{exam.title}</option>)}
          </select>
        </label>
        {exams.error && <RequestError message={exams.error} onRetry={exams.refresh} />}
        {papers.error && <RequestError message={papers.error} onRetry={papers.refresh} />}
        {(exams.loading || papers.loading) && <p role="status" className="text-sm text-slate-500">Loading exam timetable…</p>}
        {!!examId && exams.data && !current && <p className="text-sm text-slate-500">This timetable is awaiting publication. Select another examination to view its timetable.</p>}
        {!examId && exams.data?.length === 0 && <p className="text-sm text-slate-500">No exam timetables have been published.</p>}
        {papers.data?.length === 0 && <p className="text-sm text-slate-500">No papers are scheduled.</p>}
        {!!papers.data?.length && (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {papers.data.map(({ session, subject, class: cohort, invigilator }) => (
              <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="text-sm font-semibold">{subject.name}{cohort ? ` · ${cohort.name}` : ''}</p>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{dateLabel.format(new Date(session.sessionDate))} · {session.sessionTime}</p>
                </div>
                {invigilator?.id === userId && <span className="rounded-md bg-sky-100 px-2 py-1 text-xs font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-300">You’re invigilating</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

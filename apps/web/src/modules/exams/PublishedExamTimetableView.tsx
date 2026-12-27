import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Clock, Printer, UserCheck } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Navigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { ExamTimetablePrintModal } from './ExamTimetablePrintModal';

interface InvigilationAssignment {
  id: string;
  subjectName: string;
  className: string;
  sessionDate: string;
  sessionTime: string;
  durationMinutes?: number;
}

export interface CurrentInvigilation {
  exam: { id: string; title: string } | null;
  assignments: InvigilationAssignment[];
}

interface PublishedPaper {
  session: {
    id: string;
    classId: string;
    examId: string;
    sessionDate: string;
    sessionTime: string;
    durationMinutes: number;
  };
  subject: { name: string; code?: string } | null;
  invigilator?: { id?: string; firstName: string; lastName: string } | null;
}

interface BreakItem {
  name: string;
  startTime: string;
  endTime: string;
}

const dateLabel = new Intl.DateTimeFormat('en-KE', { dateStyle: 'full', timeZone: 'Africa/Nairobi' });

const formatDay = (date: string, pattern = 'EEEE, d MMM yyyy') => {
  const parsed = parseISO(date);
  return Number.isNaN(parsed.getTime()) ? date : format(parsed, pattern);
};

const toStartKey = (timeSlot: string) => {
  const first = String(timeSlot || '').split(/[-–]/)[0]?.trim() || '';
  const match = first.match(/(\d{1,2}):(\d{2})/);
  if (!match) return first;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
};

export function PublishedExamTimetableView() {
  const { data, error, loading, refresh } = useOutletContext<ReturnType<typeof useApiResource<CurrentInvigilation>>>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<'classes' | 'duties'>('classes');
  const [classSelection, setClassSelection] = useState('');
  const [printOpen, setPrintOpen] = useState(false);

  const examsResource = useApiResource<any[]>('/api/exams?publishedOnly=true', Array.isArray);
  const refreshExams = examsResource.refresh;
  useEffect(() => {
    window.addEventListener('exam-invigilation', refreshExams);
    return () => window.removeEventListener('exam-invigilation', refreshExams);
  }, [refreshExams]);
  const classesResource = useApiResource<any[]>('/api/admissions/classes', Array.isArray);
  const settingsResource = useApiResource<any>('/api/settings/public');

  const exams = Array.isArray(examsResource.data) ? examsResource.data : [];
  const examParam = searchParams.get('examId') || '';

  const selectedExam = useMemo(() => {
    if (!exams.length) return null;
    if (examParam) {
      const matched = exams.find((row) => row.exam?.id === examParam);
      if (matched) return matched;
    }
    if (data?.exam?.id) {
      const current = exams.find((row) => row.exam?.id === data.exam?.id);
      if (current) return current;
    }
    return exams.find((row) => row.exam?.status === 'APPROVED') || exams[0];
  }, [exams, examParam, data?.exam?.id]);

  const selectedExamId = selectedExam?.exam?.id || data?.exam?.id || '';
  const excludedClassIds: string[] = Array.isArray(selectedExam?.exam?.excludedClassIds)
    ? selectedExam.exam.excludedClassIds
    : [];

  const classes = useMemo(
    () =>
      (Array.isArray(classesResource.data) ? classesResource.data : []).filter(
        (c) => c.name.toLowerCase() !== 'playgroup' && !excludedClassIds.includes(c.id),
      ),
    [classesResource.data, excludedClassIds],
  );

  const selectedClass = classes.find((c) => c.id === classSelection) || classes[0];
  const selectedClassId = selectedClass?.id || '';

  useEffect(() => {
    setPrintOpen(false);
  }, [selectedExamId, selectedClassId]);

  const sessionsResource = useApiResource<PublishedPaper[]>(
    selectedExamId && selectedClassId
      ? `/api/exams/${selectedExamId}/sessions?classId=${selectedClassId}`
      : null,
    Array.isArray,
  );

  const isDefaultExam = Boolean(selectedExamId && selectedExamId === data?.exam?.id);
  const selectedDutiesResource = useApiResource<CurrentInvigilation>(
    activeTab === 'duties' && selectedExamId && !isDefaultExam
      ? `/api/exams/my-invigilation?examId=${selectedExamId}`
      : null,
    (val: any) => !!val && typeof val === 'object' && Array.isArray(val.assignments),
  );

  const dutiesData = isDefaultExam ? data : selectedDutiesResource.data;
  const dutiesLoading = isDefaultExam ? loading : selectedDutiesResource.loading;
  const dutiesError = isDefaultExam ? error : selectedDutiesResource.error;
  const refreshDuties = isDefaultExam ? refresh : selectedDutiesResource.refresh;

  const breaks: BreakItem[] = useMemo(() => {
    const raw = selectedExam?.exam?.scheduleConfig?.breaks;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((b: any) => b && b.name && b.startTime && b.endTime)
      .slice()
      .sort((a: BreakItem, b: BreakItem) => a.startTime.localeCompare(b.startTime));
  }, [selectedExam]);

  const sessions = Array.isArray(sessionsResource.data) ? sessionsResource.data : [];

  const groupedSchedule = useMemo(() => {
    const map = new Map<string, PublishedPaper[]>();
    for (const s of sessions) {
      const d = s.session.sessionDate;
      if (!map.has(d)) map.set(d, []);
      map.get(d)!.push(s);
    }
    return [...map.keys()]
      .sort()
      .map((date) => {
        const dayPapers = (map.get(date) || [])
          .slice()
          .sort((a, b) => toStartKey(a.session.sessionTime).localeCompare(toStartKey(b.session.sessionTime)));

        type Row =
          | { kind: 'paper'; key: string; sortKey: string; paper: PublishedPaper }
          | { kind: 'break'; key: string; sortKey: string; brk: BreakItem };

        const items: Row[] = dayPapers.map((paper) => ({
          kind: 'paper',
          key: paper.session.id,
          sortKey: toStartKey(paper.session.sessionTime),
          paper,
        }));

        if (dayPapers.length > 0 && breaks.length > 0) {
          const firstStart = toStartKey(dayPapers[0].session.sessionTime);
          const lastStart = toStartKey(dayPapers[dayPapers.length - 1].session.sessionTime);
          for (const brk of breaks) {
            const bStart = toStartKey(brk.startTime);
            if (bStart >= firstStart && bStart <= lastStart) {
              items.push({
                kind: 'break',
                key: `${date}-brk-${brk.name}-${brk.startTime}`,
                sortKey: bStart,
                brk,
              });
            }
          }
        }

        items.sort((a, b) => {
          const cmp = a.sortKey.localeCompare(b.sortKey);
          if (cmp !== 0) return cmp;
          return a.kind === 'break' ? -1 : 1;
        });

        return { date, paperCount: dayPapers.length, items };
      });
  }, [sessions, breaks]);

  if (!loading && !error && !data?.exam && !examsResource.loading && !exams.length) {
    return <Navigate to="/overview" replace />;
  }

  const handleSelectExam = (id: string) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('examId', id);
    else next.delete('examId');
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="workspace-page space-y-4">
      <WorkspaceHeader
        icon={CalendarDays}
        title="Published Exam Timetables"
        description="Browse published class schedules, breaks, and your personal invigilation duties."
      >
        {activeTab === 'classes' && selectedExam && selectedClass && sessions.length > 0 && (
          <button
            type="button"
            className="workspace-button-secondary"
            onClick={() => setPrintOpen(true)}
          >
            <Printer className="h-4 w-4" /> Print
          </button>
        )}
      </WorkspaceHeader>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2 dark:border-slate-800" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'classes'}
          onClick={() => setActiveTab('classes')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
            activeTab === 'classes'
              ? 'bg-sky-600 text-white shadow-xs'
              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#0c1830] dark:text-slate-300'
          }`}
        >
          <CalendarDays className="h-3.5 w-3.5" /> Class Timetables
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'duties'}
          onClick={() => setActiveTab('duties')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
            activeTab === 'duties'
              ? 'bg-sky-600 text-white shadow-xs'
              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#0c1830] dark:text-slate-300'
          }`}
        >
          <UserCheck className="h-3.5 w-3.5" /> My Invigilation Duties
          {Array.isArray(dutiesData?.assignments) && dutiesData.assignments.length > 0 && (
            <span className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] ${activeTab === 'duties' ? 'bg-white/20 text-white' : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'}`}>
              {dutiesData.assignments.length}
            </span>
          )}
        </button>
      </div>

      {/* Filters */}
      <section className="workspace-panel p-4">
        <div className={`grid gap-3 ${activeTab === 'classes' ? 'sm:grid-cols-2' : 'sm:grid-cols-1 max-w-md'}`}>
          <label className="space-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
            Examination
            <select
              aria-label="Examination"
              className="workspace-input block w-full"
              value={selectedExamId}
              disabled={examsResource.loading || !exams.length}
              onChange={(e) => handleSelectExam(e.target.value)}
            >
              {!exams.length && <option value="">No published examinations</option>}
              {exams.map((row) => (
                <option key={row.exam.id} value={row.exam.id}>
                  {row.exam.title} · {row.term?.year} / Term {row.term?.termNumber}
                  {row.exam.status === 'LOCKED' ? ' (Results deployed)' : ''}
                </option>
              ))}
            </select>
          </label>
          {activeTab === 'classes' && (
            <label className="space-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
              Class
              <select
                aria-label="Class"
                className="workspace-input block w-full"
                value={selectedClassId}
                disabled={classesResource.loading || !classes.length}
                onChange={(e) => setClassSelection(e.target.value)}
              >
                {!classes.length && <option value="">No classes available</option>}
                {classes.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </section>

      {activeTab === 'classes' ? (
        <section className="workspace-panel overflow-hidden" aria-label="Class exam timetable">
          {(examsResource.error || classesResource.error || sessionsResource.error) && (
            <div className="p-4">
              <RequestError
                message={examsResource.error || classesResource.error || sessionsResource.error || 'Failed to load timetable'}
                onRetry={() => {
                  examsResource.refresh();
                  classesResource.refresh();
                  sessionsResource.refresh();
                }}
              />
            </div>
          )}
          {sessionsResource.loading && !sessionsResource.data ? (
            <p role="status" className="p-6 text-sm text-slate-500">Loading class examination timetable…</p>
          ) : groupedSchedule.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No papers are scheduled for {selectedClass?.name || 'this class'} in the selected examination.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {groupedSchedule.map((day) => (
                <div key={day.date} className="grid gap-3 p-4 lg:grid-cols-[160px_minmax(0,1fr)] lg:gap-5">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {formatDay(day.date, 'EEEE')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {formatDay(day.date, 'd MMM yyyy')}
                    </p>
                    <p className="mt-1 text-[11px] font-medium text-slate-400">
                      {day.paperCount} {day.paperCount === 1 ? 'paper' : 'papers'}
                    </p>
                  </div>
                  <div className="space-y-2">
                    {day.items.map((item) =>
                      item.kind === 'break' ? (
                        <div
                          key={item.key}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-amber-300 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200"
                        >
                          <span className="font-bold">{item.brk.name}</span>
                          <span className="font-mono font-semibold">
                            {item.brk.startTime} – {item.brk.endTime}
                          </span>
                        </div>
                      ) : (
                        <div
                          key={item.key}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/30"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 dark:text-slate-100">
                              {item.paper.subject?.name || 'Subject'}
                              {item.paper.subject?.code ? ` (${item.paper.subject.code})` : ''}
                            </p>
                            <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                              Invigilator:{' '}
                              {item.paper.invigilator
                                ? `${item.paper.invigilator.firstName} ${item.paper.invigilator.lastName}`.trim()
                                : 'Unassigned'}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 text-right shrink-0">
                            <span className="inline-flex items-center gap-1 font-mono font-bold text-sky-700 dark:text-sky-300">
                              <Clock className="h-3.5 w-3.5" />
                              {item.paper.session.sessionTime}
                            </span>
                            <span className="rounded-md bg-slate-200/70 px-2 py-0.5 font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {item.paper.session.durationMinutes || 60} min
                            </span>
                          </div>
                        </div>
                      ),
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="workspace-panel" aria-label="Invigilation assignments">
          {dutiesError && <RequestError message={dutiesError} onRetry={refreshDuties} />}
          {dutiesLoading && !dutiesData && (
            <p role="status" className="text-sm text-slate-500">Loading your invigilation assignments…</p>
          )}
          {dutiesData?.exam && (
            <>
              <h2 className="text-base font-semibold">{dutiesData.exam.title}</h2>
              {dutiesData.assignments.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">You have no invigilation assignments for this examination.</p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                  {dutiesData.assignments.map((assignment) => (
                    <li key={assignment.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                      <div>
                        <p className="text-sm font-semibold">{assignment.subjectName} · {assignment.className}</p>
                        {assignment.durationMinutes ? (
                          <p className="text-xs text-slate-500">{assignment.durationMinutes} minutes</p>
                        ) : null}
                      </div>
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
      )}

      {printOpen && selectedExam && selectedClass && (
        <ExamTimetablePrintModal
          isOpen
          onClose={() => setPrintOpen(false)}
          exam={selectedExam.exam}
          term={selectedExam.term}
          className={selectedClass.name}
          sessions={sessions}
          breaks={breaks}
          schoolSettings={settingsResource.data}
        />
      )}
    </div>
  );
}

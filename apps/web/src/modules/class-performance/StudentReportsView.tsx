import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  Printer,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { printElement } from '../../lib/printElement';
import { RequestError } from '../../components/RequestError';

interface SummativeCell {
  marksObtained: number | null;
  maxMarks: number;
  percentage: number | null;
  scoreValue: number | null;
  commentCode: string;
  isAbsent?: boolean;
}

interface SummativeLearnerRow {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  assessments: [SummativeCell | null, SummativeCell | null, SummativeCell | null];
}

interface SummativeLearner {
  id: string;
  fullName: string;
  assessmentNumber: string | null;
  admissionNumber: string | null;
  rows: SummativeLearnerRow[];
}

interface SummativeTerm {
  id: string;
  year: number;
  termNumber: number;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

interface SummativeExam {
  id: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  status: string;
}

interface SummativePayload {
  schoolName: string;
  term: SummativeTerm | null;
  nextTermStartDate: string | null;
  availableTerms: SummativeTerm[];
  classInfo: {
    id: string;
    name: string;
    levelCategory: string;
    numericOrder: number;
    isJuniorSecondary: boolean;
    classTeacherName: string;
  };
  termExams: SummativeExam[];
  pendingExam?: { id: string; title: string } | null;
  selectedExamIds: string[];
  subjects: Array<{ id: string; name: string; code: string }>;
  learners: SummativeLearner[];
}

const termWord = (num?: number | null) =>
  num === 1 ? 'ONE' : num === 2 ? 'TWO' : num === 3 ? 'THREE' : String(num ?? '—');

const formatKenyaDate = (value?: string | null) => {
  if (!value) return '';
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  return value;
};

const PRIMARY_RUBRICS = [
  '4-EE-Exceeding Expectation',
  '3-ME-Meeting Expectation',
  '2-AE-Approaching Expectation',
  '1-BE-Below Expectation',
];

const JUNIOR_RUBRICS = [
  '8-EE1 (90–100%)',
  '7-EE2 (75–89%)',
  '6-ME1 (58–74%)',
  '5-ME2 (41–57%)',
  '4-AE1 (31–40%)',
  '3-AE2 (21–30%)',
  '2-BE1 (11–20%)',
  '1-BE2 (0–10%)',
];

export const StudentReportsView: React.FC = () => {
  const navigate = useNavigate();
  const { classId: routeClassId } = useParams<{ classId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const sheetRef = useRef<HTMLDivElement>(null);
  const lastFetchedKeyRef = useRef<string>('');

  const [classId, setClassId] = useState<string>(routeClassId || searchParams.get('classId') || '');
  const [managedClasses, setManagedClasses] = useState<Array<{ classId: string; className: string; isStandIn?: boolean }>>([]);
  const [termId, setTermId] = useState<string>('');
  const [slotExamIds, setSlotExamIds] = useState<[string, string, string]>(['', '', '']);
  const [showExamPicker, setShowExamPicker] = useState(false);
  const [showPercentages, setShowPercentages] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLearnerId, setSelectedLearnerId] = useState<string>('');

  const [data, setData] = useState<SummativePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Resolve class ID from route param or teacher workstation
  useEffect(() => {
    const controller = new AbortController();
    const resolveClass = async () => {
      if (routeClassId) {
        setClassId(routeClassId);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const storedUser = localStorage.getItem('auth_user');
        const user = storedUser ? JSON.parse(storedUser) : null;
        const role = String(user?.roleName || user?.role || '');

        const res = await apiClient.get('/api/teacher/workstation', { signal: controller.signal });
        if (controller.signal.aborted) return;
        const ws = res.data?.data || res.data;
        const managed: Array<{ classId: string; className: string; isStandIn?: boolean }> = Array.isArray(ws?.managedClasses)
          ? ws.managedClasses
          : ws?.classTeacher?.classId
            ? [{ classId: ws.classTeacher.classId, className: ws.classTeacher.className || 'My Class' }]
            : [];
        setManagedClasses(managed);
        const queryClassId = searchParams.get('classId');
        if (queryClassId && (managed.some((c) => c.classId === queryClassId) || ['HEAD_TEACHER', 'DOS', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'].includes(role))) {
          setClassId(queryClassId);
        } else if (ws?.classTeacher?.classId) {
          setClassId(ws.classTeacher.classId);
        } else if (managed.length > 0) {
          setClassId(managed[0].classId);
        } else if (['HEAD_TEACHER', 'DOS', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'].includes(role)) {
          toast.info('Select a class from Schoolwide Results to open its summative reports.');
          navigate('/school-results', { replace: true });
        } else {
          toast.info('You are not currently assigned as a Class Teacher.');
          navigate('/overview', { replace: true });
        }
      } catch (err: any) {
        if (controller.signal.aborted) return;
        setError(err.response?.data?.message || 'Could not resolve your assigned class.');
        setLoading(false);
      }
    };
    void resolveClass();
    return () => controller.abort();
  }, [routeClassId, navigate]);

  const fetchReports = useCallback(
    async (opts?: { termId?: string; examIds?: string[] }) => {
      if (!classId) return;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (opts?.termId) params.set('termId', opts.termId);
        const ids = (opts?.examIds ?? []).filter(Boolean);
        if (ids.length > 0) params.set('examIds', ids.join(','));
        const qs = params.toString();
        const res = await apiClient.get(
          `/api/examinations/class-workspace/${classId}/summative-reports${qs ? `?${qs}` : ''}`,
        );
        const payload: SummativePayload = res.data?.data;
        const resolvedTermId = opts?.termId || payload?.term?.id || '';
        if (!(opts?.examIds?.length)) {
          lastFetchedKeyRef.current = `${classId}|${resolvedTermId}`;
        }
        setData(payload);
        if (!opts?.termId && payload?.term?.id) {
          setTermId(payload.term.id);
        }
        const mapped = payload?.selectedExamIds ?? [];
        setSlotExamIds([mapped[0] || '', mapped[1] || '', mapped[2] || '']);
        if ((payload?.termExams?.length ?? 0) > 3 && !(opts?.examIds?.length)) {
          setShowExamPicker(true);
        }
        setSelectedLearnerId((prev) => {
          if (prev && payload?.learners?.some((l) => l.id === prev)) return prev;
          return payload?.learners?.[0]?.id || '';
        });
      } catch (err: any) {
        setError(err.response?.data?.message || 'Could not load student summative reports.');
      } finally {
        setLoading(false);
      }
    },
    [classId],
  );

  useEffect(() => {
    if (!classId) return;
    const key = `${classId}|${termId}`;
    if (lastFetchedKeyRef.current === key) return;
    void fetchReports({ termId: termId || undefined });
  }, [classId, termId, fetchReports]);

  const filteredLearners = useMemo(() => {
    const list = data?.learners ?? [];
    if (!searchQuery.trim()) return list;
    const q = searchQuery.trim().toLowerCase();
    return list.filter(
      (l) =>
        l.fullName.toLowerCase().includes(q) ||
        (l.assessmentNumber && l.assessmentNumber.toLowerCase().includes(q)) ||
        (l.admissionNumber && l.admissionNumber.toLowerCase().includes(q)),
    );
  }, [data?.learners, searchQuery]);

  const activeIndex = useMemo(() => {
    if (!filteredLearners.length) return -1;
    const idx = filteredLearners.findIndex((l) => l.id === selectedLearnerId);
    return idx >= 0 ? idx : 0;
  }, [filteredLearners, selectedLearnerId]);

  const activeLearner = activeIndex >= 0 ? filteredLearners[activeIndex] : null;

  const goPrev = useCallback(() => {
    if (activeIndex > 0) {
      setSelectedLearnerId(filteredLearners[activeIndex - 1].id);
    }
  }, [activeIndex, filteredLearners]);

  const goNext = useCallback(() => {
    if (activeIndex >= 0 && activeIndex < filteredLearners.length - 1) {
      setSelectedLearnerId(filteredLearners[activeIndex + 1].id);
    }
  }, [activeIndex, filteredLearners]);

  // ArrowLeft / ArrowRight quick navigation for transcribing physical booklets
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goPrev, goNext]);

  const handleApplyExamSlots = () => {
    void fetchReports({ termId: termId || undefined, examIds: slotExamIds.filter(Boolean) });
  };

  const handlePrint = () => {
    if (!sheetRef.current) return;
    void printElement(
      sheetRef.current,
      `${activeLearner?.fullName || 'Student'} - Summative Report`,
    );
  };

  const selectedExams = useMemo(() => {
    if (!data) return [null, null, null] as [SummativeExam | null, SummativeExam | null, SummativeExam | null];
    const byId = new Map(data.termExams.map((e) => [e.id, e]));
    return [0, 1, 2].map((idx) => {
      const id = data.selectedExamIds[idx];
      return id ? byId.get(id) ?? null : null;
    }) as [SummativeExam | null, SummativeExam | null, SummativeExam | null];
  }, [data]);

  const isJunior = Boolean(data?.classInfo?.isJuniorSecondary);
  const rubricsKey = isJunior ? JUNIOR_RUBRICS : PRIMARY_RUBRICS;

  return (
    <div className="workspace-page mx-auto max-w-6xl space-y-4">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800 print:hidden">
        <div className="flex items-start gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white shadow-xs">
            <FileText className="size-4" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-lg">
              Student Reports{data?.classInfo?.name ? ` · ${data.classInfo.name}` : ''}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Summative booklet layout for transferring marks directly onto the physical report card. Use ← and → keys to switch learners.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handlePrint}
          disabled={!activeLearner || loading}
          className="workspace-button-primary shrink-0 disabled:opacity-50"
        >
          <Printer className="size-4" aria-hidden="true" />
          Print sheet
        </button>
      </header>

      {/* Controls Bar */}
      {data && (
        <section className="workspace-panel space-y-3 p-3 print:hidden">
          {!routeClassId && managedClasses.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-2 text-xs dark:border-slate-800">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Class:</span>
              {managedClasses.map((mc) => (
                <button
                  key={mc.classId}
                  type="button"
                  onClick={() => {
                    setClassId(mc.classId);
                    const next = new URLSearchParams(searchParams);
                    next.set('classId', mc.classId);
                    setSearchParams(next, { replace: true });
                  }}
                  className={`rounded-lg px-2.5 py-1 font-bold transition-colors ${
                    classId === mc.classId
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-sky-50 dark:border-slate-700 dark:bg-[#0c1830] dark:text-slate-200'
                  }`}
                >
                  {mc.className}{mc.isStandIn ? ' (Covering)' : ''}
                </button>
              ))}
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-[200px_1fr_auto] md:items-end">
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span>Academic Term</span>
              <select
                value={termId}
                onChange={(e) => setTermId(e.target.value)}
                className="workspace-input w-full"
              >
                {data.availableTerms.map((t) => (
                  <option key={t.id} value={t.id}>
                    Term {t.termNumber} · {t.year}
                    {t.isCurrent ? ' (Current)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span>Search learner</span>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Name or assessment no."
                    className="workspace-input w-full pl-8"
                  />
                </div>
              </label>

              <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span>Learner ({filteredLearners.length})</span>
                <select
                  value={activeLearner?.id || ''}
                  onChange={(e) => setSelectedLearnerId(e.target.value)}
                  className="workspace-input w-full"
                  disabled={!filteredLearners.length}
                >
                  {filteredLearners.length === 0 ? (
                    <option value="">No learners match</option>
                  ) : (
                    filteredLearners.map((l, idx) => (
                      <option key={l.id} value={l.id}>
                        {idx + 1}. {l.fullName}
                      </option>
                    ))
                  )}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={goPrev}
                disabled={activeIndex <= 0}
                className="workspace-button-secondary disabled:opacity-40"
                aria-label="Previous learner"
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
                Prev
              </button>
              <span className="min-w-[82px] text-center text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                {activeIndex >= 0 ? `Learner ${activeIndex + 1} of ${filteredLearners.length}` : '0 learners'}
              </span>
              <button
                type="button"
                onClick={goNext}
                disabled={activeIndex < 0 || activeIndex >= filteredLearners.length - 1}
                className="workspace-button-secondary disabled:opacity-40"
                aria-label="Next learner"
              >
                Next
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-800">
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={showPercentages}
                onChange={(e) => setShowPercentages(e.target.checked)}
                className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              />
              Show percentage (%) under rubric
            </label>

            {data.termExams.length > 0 && (
              <button
                type="button"
                onClick={() => setShowExamPicker((v) => !v)}
                className="inline-flex items-center gap-1.5 font-semibold text-sky-700 hover:text-sky-800 dark:text-sky-300"
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                {showExamPicker ? 'Hide assessment picker' : 'Choose assessments'}
                {data.termExams.length > 3 && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    {data.termExams.length} exams in term
                  </span>
                )}
              </button>
            )}
          </div>

          {showExamPicker && data.termExams.length > 0 && (
            <div className="grid gap-2.5 rounded-lg border border-sky-200 bg-sky-50/50 p-3 dark:border-sky-900 dark:bg-sky-950/30 sm:grid-cols-4 sm:items-end">
              {[0, 1, 2].map((slot) => (
                <label key={slot} className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <span>{slot === 0 ? '1st' : slot === 1 ? '2nd' : '3rd'} Assessment</span>
                  <select
                    value={slotExamIds[slot]}
                    onChange={(e) => {
                      const next: [string, string, string] = [...slotExamIds] as [string, string, string];
                      next[slot] = e.target.value;
                      setSlotExamIds(next);
                    }}
                    className="workspace-input w-full"
                  >
                    <option value="">— Blank —</option>
                    {data.termExams.map((exam) => (
                      <option key={exam.id} value={exam.id}>
                        {exam.title}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <button
                type="button"
                onClick={handleApplyExamSlots}
                className="workspace-button-primary"
              >
                Apply mapping
              </button>
            </div>
          )}
        </section>
      )}

      {/* Loading / Error */}
      {loading && (
        <div className="workspace-panel flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
          <Loader2 className="size-4 animate-spin text-sky-600" />
          Loading summative report sheets…
        </div>
      )}
      {!loading && error && (
        <RequestError message={error} onRetry={() => void fetchReports({ termId: termId || undefined })} />
      )}

      {/* Empty State when no deployed exams exist in term */}
      {!loading && !error && data && data.termExams.length === 0 && (
        <div className="workspace-panel mx-auto max-w-xl p-8 text-center space-y-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {data.pendingExam
              ? `${data.pendingExam.title} is being marked or under review`
              : 'No examination results yet'}
          </h2>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {data.pendingExam
              ? 'You will be notified once the Deputy Head deploys the results.'
              : 'Results will appear here once an examination is conducted and deployed by the Deputy Head.'}
          </p>
        </div>
      )}

      {/* Printable Physical Booklet Sheet */}
      {!loading && !error && data && data.termExams.length > 0 && activeLearner && (
        <div
          id="summative-report-sheet"
          ref={sheetRef}
          className="mx-auto max-w-4xl rounded-xl border-2 border-slate-800 bg-white p-5 text-slate-900 shadow-sm dark:border-slate-300 sm:p-7"
        >
          <div className="sr-header mb-4 text-center">
            <h2 className="text-base font-extrabold uppercase tracking-wide sm:text-lg">
              School Term Summative Report
            </h2>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              {isJunior ? 'Junior Secondary Education (8-Point Scale)' : 'CBC Pre-Primary & Primary Education'}
            </p>
          </div>

          {/* Learner Metadata Box */}
          <div className="sr-meta mb-4 border border-slate-800 text-xs sm:text-sm">
            <div className="grid grid-cols-1 border-b border-slate-800 sm:grid-cols-[190px_1fr]">
              <span className="border-b border-slate-800 bg-slate-100 px-3 py-1.5 font-semibold sm:border-b-0 sm:border-r">
                Name of the learner:
              </span>
              <span className="px-3 py-1.5 font-bold uppercase tracking-wide">
                {activeLearner.fullName}
              </span>
            </div>
            <div className="grid grid-cols-1 border-b border-slate-800 sm:grid-cols-[190px_1fr]">
              <span className="border-b border-slate-800 bg-slate-100 px-3 py-1.5 font-semibold sm:border-b-0 sm:border-r">
                Name of the school:
              </span>
              <span className="px-3 py-1.5 font-bold uppercase">
                {data.schoolName}
              </span>
            </div>
            <div className="grid grid-cols-1 border-b border-slate-800 sm:grid-cols-3">
              <div className="flex border-b border-slate-800 sm:border-b-0 sm:border-r">
                <span className="bg-slate-100 px-3 py-1.5 font-semibold">Grade:</span>
                <span className="px-3 py-1.5 font-bold uppercase">{data.classInfo.name}</span>
              </div>
              <div className="flex border-b border-slate-800 sm:border-b-0 sm:border-r">
                <span className="bg-slate-100 px-3 py-1.5 font-semibold">Term:</span>
                <span className="px-3 py-1.5 font-bold uppercase">{termWord(data.term?.termNumber)}</span>
              </div>
              <div className="flex">
                <span className="bg-slate-100 px-3 py-1.5 font-semibold">Year:</span>
                <span className="px-3 py-1.5 font-bold tabular-nums">{data.term?.year ?? '—'}</span>
              </div>
            </div>
            <div className="grid grid-cols-1 border-b border-slate-800 sm:grid-cols-[240px_1fr]">
              <span className="border-b border-slate-800 bg-slate-100 px-3 py-1.5 font-semibold sm:border-b-0 sm:border-r">
                Learner&apos;s ID/UPI/KNEC Assessment No:
              </span>
              <span className="px-3 py-1.5 font-mono font-bold">
                {activeLearner.assessmentNumber || activeLearner.admissionNumber || '—'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[190px_1fr]">
              <span className="border-b border-slate-800 bg-slate-100 px-3 py-1.5 font-semibold sm:border-b-0 sm:border-r">
                Facilitator&apos;s name:
              </span>
              <span className="px-3 py-1.5 font-bold uppercase">
                {data.classInfo.classTeacherName}
              </span>
            </div>
          </div>

          {/* Learning Areas Table */}
          <div className="overflow-x-auto">
            <table className="sr-table w-full border-collapse border border-slate-800 text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-100">
                  <th
                    rowSpan={3}
                    className="sr-col-subject border border-slate-800 px-3 py-2 text-left text-xs font-extrabold uppercase tracking-wide"
                  >
                    Learning Areas
                  </th>
                  <th
                    colSpan={6}
                    className="border border-slate-800 px-2 py-1 text-center text-[11px] font-bold"
                  >
                    {isJunior
                      ? 'Fill in appropriately with: 8 to 1'
                      : 'Fill in appropriately with: 4, 3, 2 or 1'}
                  </th>
                </tr>
                <tr className="bg-slate-50">
                  {[0, 1, 2].map((slot) => (
                    <th
                      key={slot}
                      colSpan={2}
                      className="border border-slate-800 px-2 py-1.5 text-center text-[11px] font-extrabold uppercase"
                    >
                      <div>{slot === 0 ? '1st' : slot === 1 ? '2nd' : '3rd'} Assessment</div>
                      {selectedExams[slot] && (
                        <div className="mt-0.5 text-[10px] font-medium normal-case text-slate-500">
                          {selectedExams[slot]!.title}
                        </div>
                      )}
                    </th>
                  ))}
                </tr>
                <tr className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider">
                  {[0, 1, 2].map((slot) => (
                    <React.Fragment key={slot}>
                      <th className="sr-col-level w-16 border border-slate-800 px-2 py-1 text-center">
                        {isJunior ? 'Pts' : 'Level'}
                      </th>
                      <th className="sr-col-comment w-24 border border-slate-800 px-2 py-1 text-center">
                        Comments
                      </th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeLearner.rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="border border-slate-800 px-3 py-6 text-center text-slate-500">
                      No learning areas configured for {data.classInfo.name}.
                    </td>
                  </tr>
                ) : (
                  activeLearner.rows.map((row) => (
                    <tr key={row.subjectId} className="even:bg-slate-50/40">
                      <td className="border border-slate-800 px-3 py-2 font-semibold text-slate-900">
                        {row.subjectName}
                      </td>
                      {[0, 1, 2].map((slot) => {
                        const cell = row.assessments[slot];
                        return (
                          <React.Fragment key={slot}>
                            <td className="border border-slate-800 px-2 py-1.5 text-center">
                              {cell ? (
                                cell.isAbsent ? (
                                  <span className="text-xs font-extrabold tracking-wide text-amber-700">
                                    ABS
                                  </span>
                                ) : (
                                  <div className="leading-tight">
                                    <span className="sr-score-val text-base font-extrabold tabular-nums text-sky-900">
                                      {cell.scoreValue}
                                    </span>
                                    {showPercentages && cell.percentage !== null && (
                                      <span className="block text-[10px] font-medium text-slate-500 tabular-nums">
                                        {cell.percentage}%
                                      </span>
                                    )}
                                  </div>
                                )
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            <td className="border border-slate-800 px-2 py-1.5 text-center">
                              {cell ? (
                                <span className={`sr-comment-code text-sm font-extrabold tracking-wide ${cell.isAbsent ? 'text-amber-700' : 'text-slate-900'}`}>
                                  {cell.commentCode}
                                </span>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                          </React.Fragment>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Footer: Term dates + Physical sign-off reference + Rubrics Key */}
          <div className="sr-footer mt-5 grid gap-5 sm:grid-cols-[1.45fr_1fr]">
            <div className="sr-signoffs space-y-2.5 text-xs">
              <div className="flex items-baseline gap-1.5 font-semibold">
                <span className="shrink-0">Class teacher&apos;s Comments:</span>
                <span className="flex-1 border-b border-dotted border-slate-600" />
              </div>
              <div className="flex items-baseline gap-1.5 font-semibold">
                <span className="shrink-0">Signature:</span>
                <span className="flex-1 border-b border-dotted border-slate-600" />
                <span className="shrink-0">Date:</span>
                <span className="w-20 shrink-0 border-b border-dotted border-slate-600" />
              </div>
              <div className="flex items-baseline gap-1.5 font-semibold">
                <span className="shrink-0">Head teacher&apos;s Signature:</span>
                <span className="flex-1 border-b border-dotted border-slate-600" />
                <span className="shrink-0">Date:</span>
                <span className="w-20 shrink-0 border-b border-dotted border-slate-600" />
              </div>
              <div className="flex items-baseline gap-1.5 font-semibold">
                <span className="shrink-0">Parent/Guardian&apos;s Signature:</span>
                <span className="flex-1 border-b border-dotted border-slate-600" />
                <span className="shrink-0">Date:</span>
                <span className="w-20 shrink-0 border-b border-dotted border-slate-600" />
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1.5 font-bold">
                <span>
                  Term end on: <span className="font-extrabold underline">{formatKenyaDate(data.term?.endDate) || '—'}</span>
                </span>
                <span>
                  Next term begins on:{' '}
                  <span className="font-extrabold underline">
                    {formatKenyaDate(data.nextTermStartDate) || '___________'}
                  </span>
                </span>
              </div>
              <p className="pt-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                School Stamp
              </p>
            </div>

            <div className="sr-rubrics-box rounded border border-slate-800 bg-slate-50 p-3 text-xs">
              <p className="mb-1.5 font-extrabold uppercase tracking-wide underline">
                Rubrics Key
              </p>
              <ul className={`sr-rubrics-list font-semibold text-slate-800 ${isJunior ? 'sr-rubrics-junior' : 'space-y-1'}`}>
                {rubricsKey.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {!loading && !error && data && !activeLearner && (
        <div className="workspace-panel py-12 text-center text-sm text-slate-500">
          {data.learners.length === 0
            ? `No learners found in ${data.classInfo.name} for this term.`
            : 'No learner matches your search.'}
        </div>
      )}
    </div>
  );
};

import { useMemo, useState } from 'react';
import {
  Activity,
  ChevronRight,
  ClipboardList,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { CreateCatModal } from '../marks/CreateCatModal';
import { CatMarksheetSlideOver } from '../marks/CatMarksheetSlideOver';

interface CatItem {
  id: string;
  catNumber: number;
  maxMarks: number;
  scoredStudents: number;
  absentStudents?: number;
  totalStudents: number;
  meanPct?: number | null;
  rubric?: string | null;
}

interface Allocation {
  classId: string;
  className: string;
  numericOrder: number;
  subjectId: string;
  subjectName: string;
  subjectCode?: string;
  totalStudents: number;
  runningCatAverage?: number | null;
  runningCatRubric?: string | null;
  cats: CatItem[];
}

interface CatEntryData {
  activeTerm: { id: string; year: number; termNumber: number } | null;
  allocations: Allocation[];
}

const rubricBadgeCls = (code?: string | null) => {
  if (code === 'EE') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300';
  }
  if (code === 'ME') {
    return 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300';
  }
  if (code === 'AE') {
    return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300';
  }
  return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300';
};

export function CatEntryView() {
  const { data, loading, error, refresh } = useApiResource<CatEntryData>(
    '/api/cats/teacher-allocations',
    (value) =>
      !!value &&
      typeof value === 'object' &&
      'allocations' in value &&
      Array.isArray(value.allocations),
    true,
  );

  const [grade, setGrade] = useState('');
  const [search, setSearch] = useState('');
  const [create, setCreate] = useState<Allocation | 'any' | null>(null);
  const [catId, setCatId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');

  const announce = (message: string) => {
    setStatusMessage('');
    requestAnimationFrame(() => setStatusMessage(message));
  };

  const allocations = useMemo(
    () =>
      (data?.allocations ?? [])
        .slice()
        .sort(
          (a, b) =>
            a.numericOrder - b.numericOrder ||
            a.subjectName.localeCompare(b.subjectName),
        ),
    [data?.allocations],
  );

  const classes = useMemo(
    () => [...new Map(allocations.map((row) => [row.classId, row.className]))],
    [allocations],
  );

  const totalCats = useMemo(
    () => allocations.reduce((sum, row) => sum + row.cats.length, 0),
    [allocations],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allocations.filter(
      (row) =>
        (!grade || row.classId === grade) &&
        (!q ||
          `${row.className} ${row.subjectName} ${row.subjectCode ?? ''}`
            .toLowerCase()
            .includes(q)),
    );
  }, [allocations, grade, search]);

  const hasFilters = Boolean(grade) || Boolean(search.trim());
  const showFilterControls = classes.length > 1 || allocations.length > 1;

  return (
    <div className="workspace-page pb-6">
      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      <WorkspaceHeader
        icon={ClipboardList}
        title="CAT Marksheet Entry"
        description="Create and mark continuous assessments for Grades 3, 6, and 9."
      >
        <button
          type="button"
          className="workspace-button-secondary"
          disabled={loading}
          onClick={() => {
            refresh();
            announce('CAT marksheets refreshed.');
          }}
          aria-label="Refresh CAT marksheets"
        >
          <RefreshCw
            className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>

        {allocations.length > 0 && (
          <button
            type="button"
            className="workspace-button-primary"
            onClick={() => setCreate('any')}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New CAT</span>
          </button>
        )}
      </WorkspaceHeader>

      {error && <RequestError message={error} onRetry={refresh} />}
      {loading && !data && <ContentSkeleton layout="cards" rows={2} />}

      {data && (
        <div className="space-y-3.5">
          {/* Unified Context & Filter Bar */}
          {(data.activeTerm || showFilterControls) && (
            <section
              className="workspace-panel p-3.5 sm:p-4 space-y-3"
              aria-label="CAT entry context and filters"
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {data.activeTerm ? (
                    <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300">
                      {data.activeTerm.year} · Term {data.activeTerm.termNumber}
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                      No active term
                    </span>
                  )}
                  <span className="tabular-nums text-slate-600 dark:text-slate-300">
                    {allocations.length}{' '}
                    {allocations.length === 1 ? 'learning area' : 'learning areas'}
                    <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                    {totalCats} {totalCats === 1 ? 'CAT' : 'CATs'}
                  </span>
                </div>

                {hasFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setGrade('');
                      setSearch('');
                      announce('Filters cleared.');
                    }}
                    className="rounded-lg px-2 py-1 text-xs font-medium text-sky-600 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/40 cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>

              {showFilterControls && (
                <search className="flex flex-col gap-2.5 border-t border-slate-100 pt-3 dark:border-[#162b4d] sm:flex-row sm:items-center sm:justify-between">
                  {classes.length > 1 && classes.length <= 5 ? (
                    <div
                      className="inline-flex w-fit flex-wrap items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-[#162b4d] dark:bg-[#081224]"
                      role="group"
                      aria-label="Filter by grade"
                    >
                      <button
                        type="button"
                        onClick={() => setGrade('')}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                          !grade
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-[#0f2042] dark:text-slate-100'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        All grades
                      </button>
                      {classes.map(([id, name]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setGrade(id)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                            grade === id
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#0f2042] dark:text-slate-100'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                          }`}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  ) : classes.length > 5 ? (
                    <label className="sr-only" htmlFor="cat-grade-select">
                      Grade
                    </label>
                  ) : (
                    <div />
                  )}

                  {classes.length > 5 && (
                    <select
                      id="cat-grade-select"
                      className="workspace-input h-8 text-xs sm:w-44"
                      value={grade}
                      onChange={(event) => setGrade(event.target.value)}
                    >
                      <option value="">All assigned grades</option>
                      {classes.map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  )}

                  {allocations.length > 1 && (
                    <div className="relative flex-1 sm:max-w-xs">
                      <Search
                        size={14}
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        aria-label="Search learning areas"
                        autoCorrect="off"
                        spellCheck={false}
                        className="workspace-input h-8 w-full pl-8 text-xs"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Search grade or subject…"
                      />
                    </div>
                  )}
                </search>
              )}
            </section>
          )}

          {/* Empty State */}
          {visible.length === 0 && (
            <div className="workspace-panel py-10 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
              {!data.activeTerm
                ? 'Set an academic term before creating CATs.'
                : allocations.length
                  ? 'No learning areas match your current filters.'
                  : 'No CAT learning areas are assigned to you.'}
            </div>
          )}

          {/* Learning Area Panels */}
          {visible.map((paper) => (
            <section
              key={paper.classId + ':' + paper.subjectId}
              className="workspace-panel overflow-hidden p-0"
              aria-label={`${paper.className} ${paper.subjectName}`}
            >
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-[#162b4d]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-300">
                      {paper.className}
                    </span>
                    <h2 className="break-words text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {paper.subjectName}
                    </h2>
                    {paper.subjectCode && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                        {paper.subjectCode}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    <span>{paper.totalStudents} learners</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {paper.cats.length} {paper.cats.length === 1 ? 'CAT' : 'CATs'}
                    </span>
                    {paper.runningCatAverage !== null &&
                      paper.runningCatAverage !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1.5">
                            <span>
                              Mean{' '}
                              <strong className="font-semibold text-slate-800 dark:text-slate-100">
                                {paper.runningCatAverage}%
                              </strong>
                            </span>
                            {paper.runningCatRubric && (
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${rubricBadgeCls(paper.runningCatRubric)}`}
                              >
                                {paper.runningCatRubric}
                              </span>
                            )}
                          </span>
                        </>
                      )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {paper.cats.length > 0 && (
                    <Link
                      className="workspace-button-secondary px-2.5 py-1.5 text-xs"
                      to={`/cat-performance?${new URLSearchParams({
                        classId: paper.classId,
                        subjectId: paper.subjectId,
                        ...(data?.activeTerm ? { termId: data.activeTerm.id } : {}),
                      })}`}
                    >
                      <Activity size={14} aria-hidden="true" />
                      <span>Performance</span>
                    </Link>
                  )}
                  {allocations.length > 1 && (
                    <button
                      type="button"
                      className="workspace-button-secondary px-2.5 py-1.5 text-xs"
                      onClick={() => setCreate(paper)}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Add CAT</span>
                    </button>
                  )}
                </div>
              </header>

              {paper.cats.length > 0 ? (
                <div className="cat-entry-table-wrap">
                  <table className="cat-entry-table">
                    <thead>
                      <tr>
                        <th scope="col" className="text-left">
                          Assessment
                        </th>
                        <th scope="col" className="text-left">
                          Marked
                        </th>
                        <th scope="col" className="text-left">
                          Mean
                        </th>
                        <th scope="col" className="text-right">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {paper.cats.map((cat) => {
                        const absentCount = cat.absentStudents ?? 0;
                        const accounted = cat.scoredStudents + absentCount;
                        const isComplete =
                          cat.totalStudents > 0 && accounted >= cat.totalStudents;
                        return (
                          <tr key={cat.id}>
                            <th scope="row">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                  CAT {cat.catNumber}
                                </span>
                                <span className="text-xs font-normal tabular-nums text-slate-500 dark:text-slate-400">
                                  /{cat.maxMarks} marks
                                </span>
                              </div>
                            </th>

                            <td>
                              <div className="flex items-center justify-end gap-2.5 sm:justify-start">
                                <progress
                                  className="workspace-progress w-20 shrink-0 sm:w-24"
                                  value={accounted}
                                  max={Math.max(cat.totalStudents, 1)}
                                  data-complete={isComplete ? 'true' : undefined}
                                  aria-label={`CAT ${cat.catNumber} marking progress`}
                                />
                                <span className="tabular-nums text-xs font-medium text-slate-700 dark:text-slate-300">
                                  {cat.scoredStudents}/{cat.totalStudents}
                                  {absentCount > 0 && (
                                    <span className="ml-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                                      · {absentCount} ABS
                                    </span>
                                  )}
                                </span>
                              </div>
                            </td>

                            <td>
                              {cat.meanPct !== null && cat.meanPct !== undefined ? (
                                <span className="inline-flex items-center gap-1.5 tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  <span>{cat.meanPct}%</span>
                                  {cat.rubric && (
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${rubricBadgeCls(cat.rubric)}`}
                                    >
                                      {cat.rubric}
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">—</span>
                              )}
                            </td>

                            <td className="text-right">
                              <button
                                type="button"
                                onClick={() => setCatId(cat.id)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-700 transition-colors hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-900/50 cursor-pointer"
                              >
                                <span>Open marksheet</span>
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
                  <span>No CATs created for this learning area yet.</span>
                  <button
                    type="button"
                    onClick={() => setCreate(paper)}
                    className="inline-flex items-center gap-1 font-medium text-sky-600 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Create CAT 1</span>
                  </button>
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      <CatMarksheetSlideOver
        key={catId ?? 'closed'}
        isOpen={catId !== null}
        catId={catId}
        onClose={() => setCatId(null)}
        onSaved={refresh}
        onDeleted={refresh}
      />

      <CreateCatModal
        isOpen={create !== null}
        termId={data?.activeTerm?.id}
        onClose={() => setCreate(null)}
        allocations={allocations}
        preselectedAllocation={create === 'any' ? null : create}
        onCreated={(cat) => {
          refresh();
          if (cat?.id) setCatId(cat.id);
        }}
      />
    </div>
  );
}

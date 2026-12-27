import { ContentSkeleton } from '../../components/ContentSkeleton';
import React, { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Users,
  RefreshCw,
  Search,
  Eye,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { RequestError } from '../../components/RequestError';
import { Forbidden403Page } from '../../components/Forbidden403Page';
import { useSearchParams } from 'react-router-dom';
import { Modal } from '../../components/Modal';

const percent = (value: number | null | undefined) =>
  value == null ? '—' : `${Number(value).toFixed(1)}%`;
function Pager({
  page,
  total,
  size,
  onChange,
}: {
  page: number;
  total: number;
  size: number;
  onChange: (page: number) => void;
}) {
  const count = Math.max(1, Math.ceil(total / size));
  if (count < 2) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-100 p-3 text-xs text-slate-500 dark:border-slate-800">
      <span>
        Page {page} of {count} · {total} results
      </span>
      <div className="flex gap-2">
        <button
          className="workspace-button-secondary"
          aria-label="Previous results"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          className="workspace-button-secondary"
          aria-label="Next results"
          disabled={page >= count}
          onClick={() => onChange(page + 1)}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
type CatResult = {
  id: string; className: string; subjectName: string; catNumber: number;
  maxMarks: number; mean: number | null; scored: number; enrolled: number;
};
type SubjectResult = {
  subjectId: string; subjectName: string; assessments: number; scored: number;
  missing: number; mean: number | null;
};
type LearnerTotal = {
  studentId: string; fullName: string; assessmentNumber: string | null;
  earned: number; possible: number; percentage: number | null;
  results: { catId: string; catNumber: number; maxMarks: number; marks: number | null; isAbsent?: boolean }[];
};
type Report = {
  scope?: string;
  terms: { id: string; year: number; termNumber: number; isCurrent?: boolean }[];
  selectedTerm: { id: string } | null;
  filters: {
    classes: { id: string; name: string }[];
    subjects: { id: string; name: string }[];
    catNumbers: number[];
  };
  grades: { id: string; name: string; assessments: number; enrolled: number }[];
  subjects: SubjectResult[];
  assessments: CatResult[];
  subjectLearners?: LearnerTotal[];
};

export const CatPerformanceView: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const termId = params.get('termId') || '';
  const classId = params.get('classId') || '';
  const subjectId = params.get('subjectId') || '';
  const catNumber = params.get('catNumber') || '';
  const [tab, setTab] = useState<'learners' | 'assessments'>('learners');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedCat, setSelectedCat] = useState<CatResult | null>(null);
  const [metadata, setMetadata] = useState<Pick<Report, 'terms' | 'filters' | 'selectedTerm'> | null>(null);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ termId, classId, subjectId, catNumber })) {
    if (value) query.set(key, value);
  }
  const { data, loading, error, refresh, status } = useApiResource<Report>(
    '/api/cats/performance?' + query,
    (value) => {
      const report = value as Report | undefined;
      return !!report && Array.isArray(report.grades) && Array.isArray(report.filters?.classes);
    }, true,
  );
  useEffect(() => {
    if (data) setMetadata({ terms: data.terms, filters: data.filters, selectedTerm: data.selectedTerm });
  }, [data]);
  useEffect(() => {
    setPage(1);
    setSearch('');
    setSelectedCat(null);
  }, [termId, classId, subjectId, catNumber]);
  useEffect(() => {
    if (!classId && data && data.scope !== 'SCHOOL' && data.filters.classes.length === 1) {
      setParams(new URLSearchParams({ ...(termId ? { termId } : {}), classId: data.filters.classes[0].id }), { replace: true });
    }
  }, [classId, data, setParams, termId]);

  function choose(key: string, value: string) {
    const next = new URLSearchParams(query);
    const downstream: Record<string, string[]> = {
      termId: ['subjectId', 'catNumber'], classId: ['subjectId', 'catNumber'],
      subjectId: ['catNumber'], catNumber: [],
    };
    downstream[key].forEach((filter) => next.delete(filter));
    if (value) next.set(key, value);
    else next.delete(key);
    setTab('learners');
    setParams(next);
  }

  const options = data || metadata;
  const grade = options?.filters.classes.find((row) => row.id === classId);
  const subject = options?.filters.subjects.find((row) => row.id === subjectId);
  const learners = (data?.subjectLearners ?? []).filter((row) =>
    `${row.fullName} ${row.assessmentNumber ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(learners.length / 15)));
  if (status === 403) return <Forbidden403Page requestedPath="/cat-performance" />;
  return (
    <div className="workspace-page pb-6">
      <WorkspaceHeader icon={Activity} title="CAT Performance"
        description={data?.scope === 'SUBJECT_TEACHER' ? 'Follow CAT results for the subjects and classes you teach.'
          : 'Review CATs by grade and learning area.'}>
        <button type="button" className="workspace-button-secondary" onClick={refresh} disabled={loading}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh
        </button>
      </WorkspaceHeader>

      <section className="workspace-panel grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="CAT performance filters">
        <label className="min-w-0 space-y-1 text-xs font-semibold">Academic term
          <select aria-label="CAT academic term" className="workspace-input w-full" value={termId || options?.selectedTerm?.id || ''}
            onChange={(event) => choose('termId', event.target.value)} disabled={!options?.terms.length}>
            {!options?.terms.length && <option value="">No academic terms</option>}
            {options?.terms.map((term) => <option key={term.id} value={term.id}>{term.year} · Term {term.termNumber}{term.isCurrent ? ' · Current' : ''}</option>)}
          </select>
        </label>
        <label className="min-w-0 space-y-1 text-xs font-semibold">Grade
          <select aria-label="CAT grade" className="workspace-input w-full" value={classId} onChange={(event) => choose('classId', event.target.value)}>
            <option value="">Grade overview</option>
            {options?.filters.classes.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        {classId && <label className="min-w-0 space-y-1 text-xs font-semibold">Learning area
          <select aria-label="CAT learning area" className="workspace-input w-full" value={subjectId}
            onChange={(event) => choose('subjectId', event.target.value)} disabled={!data}>
            <option value="">Learning area overview</option>
            {data?.filters.subjects.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>}
        {classId && subjectId && <label className="min-w-0 space-y-1 text-xs font-semibold">Assessment
          <select aria-label="CAT number" className="workspace-input w-full" value={catNumber} onChange={(event) => choose('catNumber', event.target.value)} disabled={!data}>
            <option value="">All CATs for this subject</option>
            {data?.filters.catNumbers.map((number) => <option key={number} value={number}>CAT {number}</option>)}
          </select>
        </label>}
      </section>

      {error && <RequestError message={error} onRetry={refresh} />}
      {loading && !data && <ContentSkeleton layout="cards" rows={3} />}
      {data && !classId && <section className="space-y-3" aria-label="CAT grades">
        <h2 className="text-base font-semibold">Choose a grade</h2>
        {data.grades.length === 0 && <p className="workspace-panel text-sm text-slate-600 dark:text-slate-400">No CAT grades are available for this term and your teaching assignments.</p>}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.grades.map((row) => <button key={row.id} type="button" className="workspace-panel flex min-w-0 items-center gap-3 text-left hover:border-sky-500 dark:hover:border-sky-500" onClick={() => choose('classId', row.id)}>
            <span className="rounded-lg bg-sky-50 p-2 text-sky-700 dark:bg-sky-950 dark:text-sky-300"><Users size={18} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1"><strong className="block">{row.name}</strong><span className="text-xs text-slate-600 dark:text-slate-400">{row.assessments} CATs · {row.enrolled} learners</span></span>
            <ChevronRight size={17} aria-hidden="true" />
          </button>)}
        </div>
      </section>}
      {data && classId && !subjectId && <section className="workspace-panel space-y-3" aria-label="CAT learning areas">
        <div><h2 className="text-base font-semibold">{grade?.name} learning areas</h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Choose a learning area to see CATs and learner totals.</p>
        </div>
        {data.subjects.length === 0 && <p className="py-3 text-sm text-slate-600 dark:text-slate-400">No CATs recorded for this grade in the selected term.</p>}
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {data.subjects.map((row) => <li key={row.subjectId}>
            <button type="button" className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60"
              onClick={() => choose('subjectId', row.subjectId)}>
              <BookOpen size={17} className="shrink-0 text-sky-600 dark:text-sky-300" aria-hidden="true" />
              <span className="min-w-0 flex-1"><strong className="block break-words text-sm">{row.subjectName}</strong>
                <span className="text-xs text-slate-600 dark:text-slate-400">{row.assessments} {row.assessments === 1 ? 'CAT' : 'CATs'} · {row.scored} marks recorded</span>
              </span>
              <span className="text-sm font-semibold">{percent(row.mean)}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </li>)}
        </ul>
      </section>}
      {data && classId && subjectId && <section className="workspace-panel space-y-4" aria-label="Learning area results">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0"><p className="text-xs font-semibold text-sky-700 dark:text-sky-300">{grade?.name}</p>
            <h2 className="mt-1 break-words text-base font-bold">{subject?.name ?? 'Learning area'}</h2>
          </div>
          <div className="flex flex-wrap gap-1 rounded-lg border border-slate-200 p-1 dark:border-slate-800" aria-label="Result view">
            {([['learners', 'Learner totals'], ['assessments', 'Individual CATs']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id}
              onClick={() => setTab(id)} className={`rounded-md px-3 py-2 text-xs font-semibold ${tab === id
                ? 'bg-sky-600 text-white' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{label}</button>)}
          </div>
        </div>
        {!data.assessments.length ? <p className="text-sm text-slate-600 dark:text-slate-400">No CATs match these filters.</p> : tab === 'learners' ? <>
          <label className="relative block max-w-md">
            <Search size={16} className="pointer-events-none absolute left-3 top-3 text-slate-500" aria-hidden="true" />
            <input aria-label="Search learner totals" type="search" className="workspace-input w-full pl-9" value={search}
              placeholder="Learner name or assessment number" onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </label>
          <p className="text-xs text-slate-600 dark:text-slate-400">Totals use marks from recorded CATs. Open a learner to check individual marks.</p>
          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {learners.slice((currentPage - 1) * 15, currentPage * 15).map((row) => <details key={row.studentId} className="group">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm [&::-webkit-details-marker]:hidden">
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <ChevronRight size={15} className="shrink-0 group-open:rotate-90" aria-hidden="true" />
                  <span className="break-words font-semibold">{row.fullName}</span>
                </span>
                <span className="shrink-0 text-right font-semibold tabular-nums">{row.possible ? `${row.earned} / ${row.possible}` : 'Not scored'}
                  {row.percentage !== null && <span className="ml-2 font-normal text-slate-600 dark:text-slate-400">{percent(row.percentage)}</span>}
                </span>
              </summary>
              <dl className="grid gap-2 px-4 pb-3 pt-1 sm:grid-cols-2">
                {row.results.map((result) => <div key={result.catId} className="flex items-center justify-between rounded-md bg-slate-50 px-2 py-1.5 text-xs dark:bg-slate-950/50">
                  <dt>CAT {result.catNumber}</dt>
                  <dd>
                    {result.isAbsent ? (
                      <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                        ABS
                      </span>
                    ) : result.marks == null ? (
                      'Not scored'
                    ) : (
                      `${result.marks} / ${result.maxMarks}`
                    )}
                  </dd>
                </div>)}
              </dl>
            </details>)}
            {learners.length === 0 && <p className="p-4 text-sm text-slate-600 dark:text-slate-400">No learners match this view.</p>}
          </div>
          <Pager page={currentPage} total={learners.length} size={15} onChange={setPage} />
        </> : <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {data.assessments.map((cat) => <li key={cat.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
            <div><p className="text-sm font-semibold">CAT {cat.catNumber} <span className="font-normal text-slate-600 dark:text-slate-400">· {cat.maxMarks} marks</span></p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{cat.scored} of {cat.enrolled} marked · Mean {percent(cat.mean)}</p></div>
            <button type="button" className="workspace-button-secondary" onClick={() => setSelectedCat(cat)}><Eye size={15} aria-hidden="true" /> View learners</button>
          </li>)}
        </ul>}
      </section>}
      {selectedCat && <CatResultModal key={selectedCat.id} cat={selectedCat} onClose={() => setSelectedCat(null)} />}
    </div>
  );
};

function CatResultModal({ cat, onClose }: { cat: CatResult; onClose: () => void }) {
  const { data, loading, error, refresh } = useApiResource<any>(
    `/api/cats/${cat.id}/marksheet`,
    (value: any) => value?.cat?.id === cat.id && Array.isArray(value.learners),
  );
  const [filter, setFilter] = useState('ALL'),
    [search, setSearch] = useState(''),
    [page, setPage] = useState(1);
  const learners = (data?.learners || []).filter(
    (row: any) =>
      row.fullName.toLowerCase().includes(search.toLowerCase()) &&
      (filter === 'ALL' ||
        (filter === 'ABSENT'
          ? Boolean(row.isAbsent)
          : filter === 'MISSING'
            ? !row.isAbsent && row.marksObtained == null
            : !row.isAbsent && row.percentage != null && row.percentage < 50)),
  );
  useEffect(() => setPage(1), [filter, search]);
  const current = Math.min(page, Math.max(1, Math.ceil(learners.length / 20)));
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`${cat.className} · ${cat.subjectName} · CAT ${cat.catNumber}`}
      maxWidth="max-w-3xl"
    >
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Read-only assessment results · Maximum{' '}
        {data?.cat?.maxMarks ?? cat.maxMarks} marks. Support threshold: below
        50%; missing scores are separate.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          className="workspace-input min-w-0 flex-1"
          aria-label="Search CAT learners"
          placeholder="Search learner…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="workspace-input"
          aria-label="Filter CAT learner results"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="ALL">All learners</option>
          <option value="SUPPORT">Needs support</option>
          <option value="ABSENT">Absent</option>
          <option value="MISSING">Missing scores</option>
        </select>
      </div>
      {error ? (
        <RequestError message={error} onRetry={refresh} />
      ) : loading ? (
        <ContentSkeleton layout="cards" rows={4}/>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {learners.slice((current - 1) * 20, current * 20).map((row: any) => (
            <div
              key={row.studentId}
              className="flex items-start justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">
                  {row.fullName}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {row.assessmentNumber || 'Assessment number not assigned'}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-sm font-semibold">
                  {row.isAbsent ? (
                    <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                      ABS
                    </span>
                  ) : row.marksObtained == null ? (
                    'Not scored'
                  ) : (
                    `${row.marksObtained} / ${data.cat.maxMarks}`
                  )}
                </p>
                <p
                  className={`mt-1 text-xs ${
                    row.isAbsent
                      ? 'text-amber-700 dark:text-amber-300'
                      : row.percentage != null && row.percentage < 50
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-500'
                  }`}
                >
                  {row.isAbsent
                    ? 'Absent'
                    : row.percentage == null
                      ? 'Missing score'
                      : `${percent(row.percentage)} · ${row.percentage < 50 ? 'Needs support' : row.rubric || 'Meeting threshold'}`}
                </p>
              </div>
            </div>
          ))}
          {!learners.length && (
            <p className="p-5 text-center text-sm text-slate-500">
              No learners match this filter.
            </p>
          )}
          <Pager
            page={current}
            total={learners.length}
            size={20}
            onChange={setPage}
          />
        </div>
      )}
    </Modal>
  );
}

import { useState } from 'react';
import { Activity, ClipboardList, Plus, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { CreateCatModal } from '../marks/CreateCatModal';
import { CatMarksheetSlideOver } from '../marks/CatMarksheetSlideOver';

interface Allocation {
  classId: string;
  className: string;
  numericOrder: number;
  subjectId: string;
  subjectName: string;
  totalStudents: number;
  cats: { id: string; catNumber: number; maxMarks: number; scoredStudents: number; totalStudents: number }[];
}
interface CatEntryData {
  activeTerm: { id: string; year: number; termNumber: number } | null;
  allocations: Allocation[];
}

export function CatEntryView() {
  const { data, loading, error, refresh } = useApiResource<CatEntryData>('/api/cats/teacher-allocations',
    (value) => !!value && typeof value === 'object' && 'allocations' in value && Array.isArray(value.allocations), true);
  const [grade, setGrade] = useState('');
  const [search, setSearch] = useState('');
  const [create, setCreate] = useState<Allocation | 'any' | null>(null);
  const [catId, setCatId] = useState<string | null>(null);
  const allocations = (data?.allocations ?? []).slice().sort(
    (a, b) => a.numericOrder - b.numericOrder || a.subjectName.localeCompare(b.subjectName),
  );
  const classes = [...new Map(allocations.map((row) => [row.classId, row.className]))];
  const visible = allocations.filter((row) => (!grade || row.classId === grade)
    && `${row.className} ${row.subjectName}`.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={ClipboardList} title="CAT Marksheet Entry"
        description="Create CATs for assigned learning areas in Grades 3, 6 and 9.">
        {allocations.length > 0 && <button type="button" className="workspace-button-primary" onClick={() => setCreate('any')}>
          <Plus size={16} aria-hidden="true" /> New CAT
        </button>}
      </WorkspaceHeader>

      {error && <RequestError message={error} onRetry={refresh} />}
      {loading && !data && <ContentSkeleton layout="cards" rows={3} />}
      {data && <section className="workspace-panel grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]" aria-label="CAT entry filters">
        <label className="min-w-0 space-y-1 text-xs font-semibold">Grade
          <select className="workspace-input w-full" value={grade} onChange={(event) => setGrade(event.target.value)}>
            <option value="">All assigned grades</option>
            {classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="min-w-0 space-y-1 text-xs font-semibold">Search learning areas
          <span className="relative block">
            <Search size={16} className="pointer-events-none absolute left-3 top-3 text-slate-500" aria-hidden="true" />
            <input type="search" className="workspace-input w-full pl-9" value={search}
              onChange={(event) => setSearch(event.target.value)} placeholder="Grade or subject" />
          </span>
        </label>
        {data.activeTerm && <p className="self-end py-2 text-sm text-slate-600 dark:text-slate-400">{data.activeTerm.year} · Term {data.activeTerm.termNumber}</p>}
      </section>}
      {data && visible.length === 0 && <p className="workspace-panel py-6 text-center text-sm text-slate-600 dark:text-slate-400">
        {!data.activeTerm ? 'Set an academic term before creating CATs.' : allocations.length ? 'No learning areas match these filters.' : 'No CAT learning areas are assigned to you.'}
      </p>}
      {visible.map((paper) => (
        <section key={paper.classId + ':' + paper.subjectId} className="workspace-panel space-y-3" aria-label={`${paper.className} ${paper.subjectName}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-sky-700 dark:text-sky-300">{paper.className}</p>
              <h2 className="mt-1 break-words text-base font-bold">{paper.subjectName}</h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{paper.totalStudents} learners · {paper.cats.length} {paper.cats.length === 1 ? 'CAT' : 'CATs'}</p>
            </div>
            <button type="button" className="workspace-button-secondary" onClick={() => setCreate(paper)}><Plus size={15} aria-hidden="true" /> Create CAT</button>
          </div>
          {paper.cats.length > 0 ? <>
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {paper.cats.map((cat) => <li key={cat.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <div><p className="text-sm font-semibold">CAT {cat.catNumber} <span className="font-normal text-slate-600 dark:text-slate-400">· {cat.maxMarks} marks</span></p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{cat.scoredStudents} of {cat.totalStudents} marked</p></div>
                <button type="button" className="workspace-button-secondary" onClick={() => setCatId(cat.id)}>Open marksheet</button>
              </li>)}
            </ul>
            <Link className="workspace-button-secondary" to={`/cat-performance?${new URLSearchParams({
              classId: paper.classId, subjectId: paper.subjectId,
              ...(data?.activeTerm ? { termId: data.activeTerm.id } : {}),
            })}`}><Activity size={15} aria-hidden="true" /> View learner performance</Link>
          </> : <p className="rounded-lg bg-slate-50 px-3 py-3 text-sm text-slate-600 dark:bg-slate-950/40 dark:text-slate-400">No CATs created for this learning area yet.</p>}
        </section>
      ))}
      <CatMarksheetSlideOver key={catId ?? 'closed'} isOpen={catId !== null} catId={catId}
        onClose={() => setCatId(null)} onSaved={refresh} onDeleted={refresh} />
      <CreateCatModal isOpen={create !== null} termId={data?.activeTerm?.id} onClose={() => setCreate(null)} allocations={allocations}
        preselectedAllocation={create === 'any' ? null : create} onCreated={(cat) => { refresh(); if (cat?.id) setCatId(cat.id); }} />
    </div>
  );
}

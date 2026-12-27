import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Lock,
  RefreshCw,
  Search,
  X,
  Eye,
  Clock,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { RequestError } from '../../components/RequestError';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

interface GradeSubjectRow {
  classId: string;
  className: string;
  shortClassName: string;
  teacherName: string | null;
  totalEnrolled: number;
  totalSat: number;
  absentCount: number;
  meanPercentage: number | null;
  meanPoints: number | null;
  rubricCode: 'EE' | 'ME' | 'AE' | 'BE' | null;
  proficiencyRate: number | null;
  remedialCount: number;
  rubricDistribution: { EE: number; ME: number; AE: number; BE: number };
  submissionStatus: string;
  isFinalized?: boolean;
}

interface SubjectRow {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  cleanCode: string;
  isJunior: boolean;
  totalEnrolled: number;
  totalSat: number;
  absentCount: number;
  classesWithMarks: number;
  totalClasses: number;
  meanPercentage: number | null;
  meanPoints: number | null;
  rubricCode: 'EE' | 'ME' | 'AE' | 'BE' | null;
  proficiencyRate: number | null;
  remedialCount: number;
  rubricDistribution: { EE: number; ME: number; AE: number; BE: number };
  classes: GradeSubjectRow[];
}

interface CategoryGroup {
  key: 'PPE' | 'LOWER_PRIMARY' | 'UPPER_PRIMARY' | 'JUNIOR';
  label: string;
  gradesLabel: string;
  isJunior: boolean;
  subjectCount: number;
  subjectsWithMarks: number;
  meanPercentage: number | null;
  meanPoints: number | null;
  proficiencyRate: number | null;
  subjects: SubjectRow[];
}

interface Payload {
  examsList: Array<{
    id: string;
    title: string;
    status: string;
    hasScores: boolean;
    termName: string;
  }>;
  selectedExam: {
    id: string;
    title: string;
    status: string;
    termName: string;
  } | null;
  pendingExam?: { id: string; title: string } | null;
  pendingExamCount?: number;
  categories: CategoryGroup[];
}

type SortKey = 'NAME' | 'MEAN_DESC' | 'MEAN_ASC' | 'PROF_ASC';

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

const proficiencyTextCls = (rate: number | null) => {
  if (rate === null) return 'text-slate-400';
  if (rate >= 75) return 'text-emerald-700 dark:text-emerald-300';
  if (rate >= 50) return 'text-sky-700 dark:text-sky-300';
  return 'text-amber-700 dark:text-amber-300';
};

export const SchoolwideSubjectResultsView: React.FC = () => {
  const drawerTitleId = useId();
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  const [initialLoading, setInitialLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('NAME');
  const [activeSubject, setActiveSubject] = useState<SubjectRow | null>(null);
  const [statusMessage, setStatusMessage] = useState('');

  const announce = (msg: string) => {
    setStatusMessage('');
    requestAnimationFrame(() => setStatusMessage(msg));
  };

  const fetchResults = async (examId?: string, notify = false) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;

    try {
      setLoading(true);
      setError(null);
      setActiveSubject(null);
      const res = await apiClient.get('/api/dos/schoolwide-subject-results', {
        signal: controller.signal,
        params: examId ? { examId } : {},
      });
      if (controller.signal.aborted) return;
      const data: Payload = res.data.data;
      setPayload(data);

      if (data.selectedExam && !examId) {
        setSelectedExamId(data.selectedExam.id);
      }

      if (data.categories.length > 0) {
        setSelectedCategoryKey((prev) => {
          if (prev && data.categories.some((c) => c.key === prev)) return prev;
          const withMarks = data.categories.find((c) => c.subjectsWithMarks > 0);
          return (withMarks || data.categories[0]).key;
        });
      } else {
        setSelectedCategoryKey('');
      }

      if (notify) {
        announce('Schoolwide subject results refreshed.');
      }
    } catch (err: any) {
      if (controller.signal.aborted) return;
      const msg =
        err.response?.data?.message || 'Failed to load schoolwide subject results.';
      setError(msg);
      toast.error(msg);
    } finally {
      if (!controller.signal.aborted) {
        setInitialLoading(false);
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchResults();
    return () => requestRef.current?.abort();
  }, []);

  // Native top-layer modal drawer sync
  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (activeSubject) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [activeSubject]);

  // Safari fallback for closedby="any" light dismiss
  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const categories = payload?.categories || [];
  const activeCategory = useMemo(
    () => categories.find((c) => c.key === selectedCategoryKey) || categories[0] || null,
    [categories, selectedCategoryKey],
  );

  const visibleSubjects = useMemo(() => {
    if (!activeCategory) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? activeCategory.subjects.filter(
          (s) =>
            s.subjectName.toLowerCase().includes(q) ||
            s.subjectCode.toLowerCase().includes(q) ||
            s.cleanCode.toLowerCase().includes(q),
        )
      : [...activeCategory.subjects];

    list.sort((a, b) => {
      if (sortBy === 'NAME') return a.subjectName.localeCompare(b.subjectName);
      if (sortBy === 'MEAN_DESC') {
        const av = a.isJunior ? a.meanPoints : a.meanPercentage;
        const bv = b.isJunior ? b.meanPoints : b.meanPercentage;
        if (av === null && bv === null) return a.subjectName.localeCompare(b.subjectName);
        if (av === null) return 1;
        if (bv === null) return -1;
        return bv - av;
      }
      if (sortBy === 'MEAN_ASC') {
        const av = a.isJunior ? a.meanPoints : a.meanPercentage;
        const bv = b.isJunior ? b.meanPoints : b.meanPercentage;
        if (av === null && bv === null) return a.subjectName.localeCompare(b.subjectName);
        if (av === null) return 1;
        if (bv === null) return -1;
        return av - bv;
      }
      if (sortBy === 'PROF_ASC') {
        if (a.proficiencyRate === null && b.proficiencyRate === null) {
          return a.subjectName.localeCompare(b.subjectName);
        }
        if (a.proficiencyRate === null) return 1;
        if (b.proficiencyRate === null) return -1;
        return a.proficiencyRate - b.proficiencyRate;
      }
      return 0;
    });
    return list;
  }, [activeCategory, searchQuery, sortBy]);

  const handleCategoryTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (categories.length === 0) return;
    const currentIndex = categories.findIndex((c) => c.key === activeCategory?.key);
    let nextIndex = -1;
    if (e.key === 'ArrowRight') nextIndex = (currentIndex + 1) % categories.length;
    else if (e.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + categories.length) % categories.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = categories.length - 1;
    if (nextIndex === -1) return;
    e.preventDefault();
    const target = categories[nextIndex];
    const btn = document.getElementById(`level-tab-${target.key}`);
    btn?.focus();
    setSelectedCategoryKey(target.key);
    setSearchQuery('');
  };

  const hasFilters = searchQuery.trim() !== '' || sortBy !== 'NAME';
  const resetFilters = () => {
    setSearchQuery('');
    setSortBy('NAME');
    announce('Filters cleared.');
  };

  const selectedExam = payload?.selectedExam || null;
  const examStatusBadge =
    selectedExam?.status === 'APPROVED'
      ? {
          label: 'Active',
          cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
          locked: false,
        }
      : {
          label: selectedExam?.status === 'LOCKED' ? 'Concluded' : 'Published',
          cls: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300',
          locked: selectedExam?.status === 'LOCKED',
        };

  return (
    <PageLoadingWrapper
      isLoading={initialLoading}
      title="Schoolwide Subject Results"
      subtitle="Aggregating subject performance by education level..."
      icon={BookOpen}
    >
      <div className="workspace-page pb-6">
        <p role="status" className="sr-only">
          {statusMessage}
        </p>

        <WorkspaceHeader
          icon={BookOpen}
          title="Schoolwide Subject Results"
          description="Compare subject performance across grades by education level."
        >
          <button
            type="button"
            className="workspace-button-secondary"
            disabled={loading || !(payload?.examsList?.length)}
            onClick={() => fetchResults(selectedExamId || undefined, true)}
            aria-label="Refresh schoolwide subject results"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </WorkspaceHeader>

        {error && (
          <RequestError
            message={error}
            onRetry={() => fetchResults(selectedExamId || undefined, true)}
          />
        )}

        {!error && !loading && !payload?.selectedExam ? (
          <div className="workspace-panel mx-auto max-w-xl p-8 text-center space-y-2.5">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
              {payload?.pendingExam ? (
                <Clock className="h-5 w-5 text-amber-500" aria-hidden="true" />
              ) : (
                <Lock className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {payload?.pendingExam
                ? `${payload.pendingExam.title} is being marked or under review`
                : 'No examination results yet'}
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {payload?.pendingExam
                ? 'You will be notified once the Deputy Head deploys the results.'
                : 'Results will appear here once an examination is conducted and deployed by the Deputy Head.'}
            </p>
          </div>
        ) : (
          !error && (
            <div className="space-y-3.5">
              {/* Unified Exam Selector & Level Category Bar */}
              <section className="workspace-panel overflow-hidden p-0">
                <div className="flex flex-col gap-3 p-3.5 sm:p-4 lg:flex-row lg:items-end lg:justify-between">
                  <label className="block w-full min-w-0 max-w-md space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Examination
                    <select
                      aria-label="Examination"
                      className="workspace-input block w-full font-normal normal-case tracking-normal"
                      value={selectedExamId}
                      disabled={loading || !(payload?.examsList?.length)}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSelectedExamId(nextId);
                        setSearchQuery('');
                        fetchResults(nextId);
                      }}
                    >
                      {(payload?.examsList || []).map((exam) => (
                        <option key={exam.id} value={exam.id}>
                          {exam.title} · {exam.termName}
                        </option>
                      ))}
                    </select>
                  </label>

                  {selectedExam && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300 lg:border-t-0 lg:pb-2 lg:pt-0">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${examStatusBadge.cls}`}
                      >
                        {examStatusBadge.locked && (
                          <Lock className="h-3 w-3" aria-hidden="true" />
                        )}
                        {examStatusBadge.label}
                      </span>

                      {!loading && activeCategory && (
                        <span className="tabular-nums text-slate-500 dark:text-slate-400">
                          {activeCategory.subjectCount}{' '}
                          {activeCategory.subjectCount === 1 ? 'subject' : 'subjects'}
                          {activeCategory.subjectsWithMarks > 0 && (
                            <>
                              <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                              <span>
                                Mean{' '}
                                <strong className="font-semibold text-slate-800 dark:text-slate-100">
                                  {activeCategory.isJunior
                                    ? `${activeCategory.meanPoints} pts`
                                    : `${activeCategory.meanPercentage}%`}
                                </strong>
                              </span>
                              <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                              <span>{activeCategory.proficiencyRate}% proficient</span>
                            </>
                          )}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* CBC Education Level Tablist */}
                {categories.length > 0 && (
                  <div className="border-t border-slate-100 px-2 sm:px-3 dark:border-slate-800">
                    <div
                      role="tablist"
                      aria-label="Education levels"
                      className="workspace-subject-tablist"
                      onKeyDown={handleCategoryTabKeyDown}
                      {...({ focusgroup: 'tablist nomemory' } as any)}
                    >
                      {categories.map((cat) => {
                        const isSelected = cat.key === activeCategory?.key;
                        return (
                          <button
                            key={cat.key}
                            type="button"
                            role="tab"
                            id={`level-tab-${cat.key}`}
                            aria-selected={isSelected}
                            tabIndex={isSelected ? 0 : -1}
                            onClick={() => {
                              setSelectedCategoryKey(cat.key);
                              setSearchQuery('');
                              announce(`Showing ${cat.label} subjects.`);
                            }}
                            className="workspace-subject-tab inline-flex items-center gap-1.5"
                            {...(isSelected ? ({ focusgroupstart: '' } as any) : {})}
                          >
                            <span>{cat.label}</span>
                            <span className="tabular-nums text-[11px] opacity-70">
                              ({cat.subjectCount})
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>

              {/* Categorized Subjects Table Panel */}
              <section
                role="tabpanel"
                aria-labelledby={activeCategory ? `level-tab-${activeCategory.key}` : undefined}
                className="workspace-panel overflow-hidden p-0"
              >
                <div className="flex flex-col gap-2.5 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {activeCategory ? `${activeCategory.label} · ${activeCategory.gradesLabel}` : 'Subjects'}
                    </h2>
                    {activeCategory && (
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-400">
                        {activeCategory.isJunior ? '8-Point Scale' : '4-Tier Rubric'}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <label className="relative">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        aria-label="Search subject"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search subject…"
                        className="workspace-input w-full pl-9 sm:w-52"
                      />
                    </label>
                    <select
                      aria-label="Sort subjects"
                      className="workspace-input"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortKey)}
                    >
                      <option value="NAME">Sort: A–Z</option>
                      <option value="MEAN_DESC">Highest mean</option>
                      <option value="MEAN_ASC">Lowest mean</option>
                      <option value="PROF_ASC">Lowest proficiency</option>
                    </select>
                    {hasFilters && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                {loading ? (
                  <div className="p-4">
                    <ContentSkeleton layout="table" rows={6} />
                  </div>
                ) : !visibleSubjects.length ? (
                  <div className="flex flex-col items-center justify-center gap-3 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    <p>
                      {activeCategory?.subjects.length
                        ? 'No subjects match your search.'
                        : 'No subjects are listed in this education level.'}
                    </p>
                    {hasFilters && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="workspace-button-secondary"
                      >
                        Clear filters
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="schoolwide-subjects-table-wrap">
                    <table className="schoolwide-subjects-table">
                      <thead>
                        <tr>
                          <th scope="col" className="text-left">
                            Subject
                          </th>
                          <th scope="col" className="w-36 text-left">
                            Mean
                          </th>
                          <th scope="col" className="w-28 text-center">
                            Proficiency
                          </th>
                          <th scope="col" className="text-left">
                            By grade
                          </th>
                          <th scope="col" className="w-28 text-right">
                            Details
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleSubjects.map((subject) => (
                          <tr key={subject.subjectId}>
                            <th scope="row">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                  {subject.subjectName}
                                </span>
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                                  {subject.subjectCode}
                                </span>
                              </div>
                            </th>

                            <td className="whitespace-nowrap">
                              {subject.totalSat > 0 ? (
                                <div className="inline-flex items-center gap-1.5 tabular-nums">
                                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                    {subject.isJunior
                                      ? `${subject.meanPoints} pts`
                                      : `${subject.meanPercentage}%`}
                                  </span>
                                  {subject.rubricCode && (
                                    <span
                                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${rubricBadgeCls(subject.rubricCode)}`}
                                    >
                                      {subject.rubricCode}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">No marks</span>
                              )}
                            </td>

                            <td className="whitespace-nowrap text-center">
                              <span
                                className={`text-xs font-semibold tabular-nums ${proficiencyTextCls(subject.proficiencyRate)}`}
                              >
                                {subject.proficiencyRate !== null
                                  ? `${subject.proficiencyRate}%`
                                  : '—'}
                              </span>
                            </td>

                            <td>
                              <div className="flex flex-wrap items-center justify-end gap-1.5 sm:justify-start">
                                {subject.classes.map((cls) => (
                                  <span
                                    key={cls.classId}
                                    title={cls.isFinalized === false ? 'Awaiting Class Teacher forwarding' : undefined}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] tabular-nums text-slate-600 dark:border-slate-700/80 dark:bg-slate-900/50 dark:text-slate-300"
                                  >
                                    <span className="font-medium text-slate-500 dark:text-slate-400">
                                      {cls.shortClassName}:
                                    </span>
                                    <span
                                      className={
                                        cls.isFinalized !== false && cls.totalSat > 0
                                          ? 'font-semibold text-slate-800 dark:text-slate-100'
                                          : 'text-slate-400'
                                      }
                                    >
                                      {cls.isFinalized !== false && cls.totalSat > 0
                                        ? subject.isJunior
                                          ? cls.meanPoints
                                          : `${Math.round(cls.meanPercentage ?? 0)}%`
                                        : '—'}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </td>

                            <td className="sm:text-right">
                              <button
                                type="button"
                                onClick={() => setActiveSubject(subject)}
                                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-transparent px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-200 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800/70 dark:hover:text-slate-100 cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>Breakdown</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )
        )}
      </div>

      {/* Native Top-Layer Modal Drawer for Grade-by-Grade Subject Breakdown */}
      <dialog
        ref={drawerRef}
        className="workspace-drawer-dialog workspace-dialog"
        aria-labelledby={drawerTitleId}
        onClose={() => setActiveSubject(null)}
        {...({ closedby: 'any' } as any)}
      >
        {activeSubject && activeCategory && (
          <>
            <header className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-4 py-3.5 sm:px-5 dark:border-[#162b4d] dark:bg-[#0c1830]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1
                    id={drawerTitleId}
                    className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg dark:text-slate-100"
                  >
                    {activeSubject.subjectName}
                  </h1>
                  <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 dark:border-slate-700 dark:bg-[#081020] dark:text-slate-400">
                    {activeSubject.subjectCode}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {activeCategory.label} ({activeCategory.gradesLabel}) · {selectedExam?.title}
                </p>
              </div>

              <button
                type="button"
                autoFocus
                onClick={() => setActiveSubject(null)}
                aria-label="Close breakdown drawer"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* Overall Subject Summary */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-[#162b4d] dark:bg-[#0c1830]">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs tabular-nums">
                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                      Mean
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {activeSubject.totalSat > 0
                        ? activeSubject.isJunior
                          ? `${activeSubject.meanPoints} pts`
                          : `${activeSubject.meanPercentage}%`
                        : '—'}
                    </span>
                    {activeSubject.rubricCode && (
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${rubricBadgeCls(activeSubject.rubricCode)}`}
                      >
                        {activeSubject.rubricCode}
                      </span>
                    )}
                  </div>

                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                      Proficiency
                    </span>
                    <span
                      className={`font-semibold ${proficiencyTextCls(activeSubject.proficiencyRate)}`}
                    >
                      {activeSubject.proficiencyRate !== null
                        ? `${activeSubject.proficiencyRate}%`
                        : '—'}
                    </span>
                  </div>

                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                      Candidacy
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {activeSubject.totalSat}/{activeSubject.totalEnrolled} sat
                    </span>
                    {activeSubject.absentCount > 0 && (
                      <span className="text-amber-700 dark:text-amber-300">
                        · {activeSubject.absentCount} absent
                      </span>
                    )}
                  </div>
                </div>

                {activeSubject.totalSat > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2.5 text-[11px] tabular-nums dark:border-[#162b4d]">
                    <span className="mr-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      Distribution
                    </span>
                    {(['EE', 'ME', 'AE', 'BE'] as const).map((code) => (
                      <span
                        key={code}
                        className={`rounded-md border px-2 py-0.5 font-medium ${rubricBadgeCls(code)}`}
                      >
                        {code}: {activeSubject.rubricDistribution[code]}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Grade-by-Grade Breakdown Table */}
              <div
                tabIndex={0}
                role="region"
                aria-label="Grade breakdown for subject"
                className="workspace-table-scroll rounded-lg border border-slate-200 dark:border-[#162b4d]"
              >
                <table className="drawer-scores-table min-w-[560px] text-xs">
                  <thead>
                    <tr>
                      <th scope="col" className="text-left">
                        Grade
                      </th>
                      <th scope="col" className="text-left">
                        Teacher
                      </th>
                      <th scope="col" className="w-24 text-center">
                        Sat
                      </th>
                      <th scope="col" className="w-28 text-center">
                        Mean
                      </th>
                      <th scope="col" className="w-24 text-center">
                        Proficiency
                      </th>
                      <th scope="col" className="w-28 text-center">
                        Needs attention
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white dark:bg-[#081020]">
                    {activeSubject.classes.map((cls) => (
                      <tr key={cls.classId}>
                        <th scope="row" className="whitespace-nowrap text-xs font-medium">
                          {cls.className}
                        </th>
                        <td className="text-slate-600 dark:text-slate-300">
                          {cls.teacherName || (
                            <span className="text-slate-400">Unassigned</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-center tabular-nums text-slate-600 dark:text-slate-300">
                          {cls.isFinalized === false ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            `${cls.totalSat}/${cls.totalEnrolled}`
                          )}
                        </td>
                        <td className="whitespace-nowrap text-center tabular-nums">
                          {cls.isFinalized === false ? (
                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                              Awaiting CT
                            </span>
                          ) : cls.totalSat > 0 ? (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                              <span>
                                {activeSubject.isJunior
                                  ? `${cls.meanPoints} pts`
                                  : `${cls.meanPercentage}%`}
                              </span>
                              {cls.rubricCode && (
                                <span
                                  className={`rounded border px-1 py-0.5 text-[10px] font-semibold ${rubricBadgeCls(cls.rubricCode)}`}
                                >
                                  {cls.rubricCode}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-center tabular-nums">
                          <span className={`font-semibold ${proficiencyTextCls(cls.proficiencyRate)}`}>
                            {cls.proficiencyRate !== null ? `${cls.proficiencyRate}%` : '—'}
                          </span>
                        </td>
                        <td className="whitespace-nowrap text-center tabular-nums">
                          {cls.totalSat > 0 ? (
                            <span
                              className={
                                cls.remedialCount > 0
                                  ? 'font-semibold text-amber-700 dark:text-amber-300'
                                  : 'text-slate-400'
                              }
                            >
                              {cls.remedialCount}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500 sm:px-5 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-400">
              <span>Read-only summary</span>
              <button
                type="button"
                onClick={() => setActiveSubject(null)}
                className="workspace-button-secondary"
              >
                Close
              </button>
            </footer>
          </>
        )}
      </dialog>
    </PageLoadingWrapper>
  );
};

export default SchoolwideSubjectResultsView;

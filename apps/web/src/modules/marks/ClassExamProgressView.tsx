import { ContentSkeleton } from '../../components/ContentSkeleton';
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Layers,
  BookOpen,
  Search,
  Eye,
  Send,
  RefreshCw,
  Lock,
  Phone,
  Clock,
  AlertCircle,
  PenLine,
  X,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { isSelfContainedClass } from '@school/shared/types';
import { apiClient } from '../../lib/apiClient';
import { getPublicSettings } from '../../lib/publicSettings';
import { useApiResource } from '../../hooks/useApiResource';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { RequestError } from '../../components/RequestError';
import { Modal } from '../../components/Modal';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';
import { MarksheetEntrySlideOver } from './MarksheetEntrySlideOver';

interface Teacher {
  firstName: string;
  lastName: string;
  email?: string;
  phoneNumber?: string | null;
}

interface Paper {
  subjectId: string;
  subjectName: string;
  subjectCode?: string;
  status: string;
  forwardedToDeputyAt?: string | null;
  submittedBy?: Teacher | null;
  allocatedTeacher?: Teacher | null;
  correctionReason?: string | null;
}

interface ClassOverview {
  class: { id: string; name: string };
  papers: Paper[];
}

const statuses: Record<string, { label: string; style: string }> = {
  NOT_STARTED: {
    label: 'Not started',
    style:
      'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300',
  },
  DRAFT: {
    label: 'In progress',
    style:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300',
  },
  SUBMITTED: {
    label: 'Submitted',
    style:
      'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300',
  },
  UNDER_REVIEW: {
    label: 'Under review',
    style:
      'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/40 dark:text-violet-300',
  },
  CORRECTION_REQUESTED: {
    label: 'Unlock requested',
    style:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300',
  },
  APPROVED: {
    label: 'Approved',
    style:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  LOCKED: {
    label: 'Locked',
    style:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
};

const submittedStatuses = new Set([
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'LOCKED',
]);

export const ClassExamProgressView: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selection, setSelection] = useState(searchParams.get('examId') || '');
  const [selectedClassId, setSelectedClassId] = useState(
    searchParams.get('classId') || '',
  );
  const [schoolSettings, setSchoolSettings] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const announce = (msg: string) => {
    setStatusMessage('');
    requestAnimationFrame(() => setStatusMessage(msg));
  };

  useEffect(() => {
    getPublicSettings()
      .then((res) => setSchoolSettings(res.data?.data || res.data || null))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const examParam = searchParams.get('examId');
    const classParam = searchParams.get('classId');
    if (examParam) setSelection(examParam);
    if (classParam) setSelectedClassId(classParam);
  }, [searchParams]);

  const ws = useApiResource<any>('/api/teacher/workstation');
  const examResource = useApiResource<any[]>(
    '/api/exams?publishedOnly=true',
    Array.isArray,
  );

  const managedClasses: any[] = useMemo(() => {
    if (
      Array.isArray(ws.data?.managedClasses) &&
      ws.data.managedClasses.length > 0
    ) {
      return ws.data.managedClasses;
    }
    return ws.data?.classTeacher ? [ws.data.classTeacher] : [];
  }, [ws.data]);

  const assignedClass =
    managedClasses.find((c) => c.classId === selectedClassId) ||
    managedClasses[0] ||
    null;

  const exams = useMemo(
    () =>
      (Array.isArray(examResource.data) ? examResource.data : []).map(
        (row) => ({ ...row.exam, term: row.term }),
      ),
    [examResource.data],
  );

  const activeExam =
    exams.find((exam) => exam.id === selection) ||
    exams.find((exam) => exam.status === 'APPROVED') ||
    exams[0];

  const examId = activeExam?.id || '';
  const classId = assignedClass?.classId;
  const isSelfContained = assignedClass
    ? isSelfContainedClass({
        levelCategory: assignedClass.levelCategory,
        numericOrder: assignedClass.numericOrder,
        name: assignedClass.className || assignedClass.name,
      })
    : false;
  const isClassExcludedFromExam = Boolean(
    classId &&
      Array.isArray(activeExam?.excludedClassIds) &&
      activeExam.excludedClassIds.includes(classId),
  );

  const overview = useApiResource<ClassOverview[]>(
    classId && examId && !isClassExcludedFromExam
      ? `/api/mark-submissions/classes-overview?${new URLSearchParams({ examId, classId })}`
      : null,
    Array.isArray,
  );

  const papers =
    overview.data?.find((row) => row.class.id === classId)?.papers ?? [];
  const error = ws.error || examResource.error || overview.error;
  const loading = ws.loading || examResource.loading;

  const submitted = papers.filter((paper) =>
    submittedStatuses.has(paper.status),
  ).length;
  const awaitingCount = papers.length - submitted;
  const corrections = papers.filter(
    (paper) => paper.status === 'CORRECTION_REQUESTED',
  ).length;
  const locked =
    papers.length > 0 && papers.every((paper) => paper.status === 'LOCKED');
  const forwarded =
    papers.length > 0 &&
    papers.every(
      (paper) =>
        (activeExam?.status === 'LOCKED' || Boolean(paper.forwardedToDeputyAt)) &&
        ['LOCKED', 'APPROVED'].includes(paper.status),
    );
  const readyToForward =
    activeExam?.status === 'APPROVED' &&
    papers.length > 0 &&
    submitted === papers.length &&
    !forwarded &&
    !error &&
    !overview.loading;
  const canSubmit = Boolean(classId) && readyToForward;
  const showForward =
    activeExam?.status === 'APPROVED' && papers.length > 0 && !forwarded;
  const percent = papers.length
    ? Math.round((submitted / papers.length) * 100)
    : 0;

  const hasActiveFilters = search.trim() !== '' || filter !== 'ALL';
  const visible = papers.filter((paper) => {
    const teacher = paper.submittedBy || paper.allocatedTeacher;
    const matches =
      `${paper.subjectName} ${paper.subjectCode || ''} ${teacher?.firstName || ''} ${teacher?.lastName || ''}`
        .toLowerCase()
        .includes(search.trim().toLowerCase());
    const hasSubmitted = submittedStatuses.has(paper.status);
    const matchesStatus =
      filter === 'ALL' ||
      paper.status === filter ||
      (filter === 'PENDING' && !hasSubmitted) ||
      (filter === 'SUBMITTED' && hasSubmitted);
    return matches && matchesStatus;
  });

  const summaryStatus = isClassExcludedFromExam
    ? {
        label: 'Excluded',
        badge:
          'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300',
      }
    : locked
      ? {
          label: 'Locked',
          badge:
            'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300',
        }
      : forwarded
        ? {
            label: 'Forwarded',
            badge:
              'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300',
          }
        : readyToForward
          ? {
              label: 'Ready to forward',
              badge:
                'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
            }
          : overview.loading
            ? {
                label: 'Loading…',
                badge:
                  'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300',
              }
            : {
                label: 'In progress',
                badge:
                  'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300',
              };

  const refreshAll = () => {
    ws.refresh();
    examResource.refresh();
    overview.refresh();
    announce('Class exam progress refreshed.');
  };

  const resetFilters = () => {
    setSearch('');
    setFilter('ALL');
    announce('Filters cleared.');
  };

  const closeSheet = () => {
    const params = new URLSearchParams(searchParams);
    ['examId', 'classId', 'subjectId'].forEach((key) => params.delete(key));
    setSearchParams(params, { replace: true });
    overview.refresh();
  };

  const openSheet = (paper: Paper) => {
    setSearchParams({ examId, classId, subjectId: paper.subjectId });
  };

  const submit = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    try {
      const response = await apiClient.put(
        `/api/mark-submissions/classes/${classId}/submit-to-deputy`,
        { examId },
      );
      const message =
        response.data?.message ||
        'Class marksheet submitted to the Deputy Head.';
      toast.success(message);
      announce(message);
      setConfirmOpen(false);
      overview.refresh();
    } catch (err: any) {
      const message =
        err.response?.data?.message || 'Could not submit class marksheet.';
      toast.error(message);
      announce(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="workspace-page pb-6">
      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      <WorkspaceHeader
        icon={Layers}
        title="Class Exam Progress"
        description="Review learning-area submissions and forward your class marksheet."
      >
        <button
          type="button"
          className="workspace-button-secondary"
          onClick={refreshAll}
          disabled={loading || overview.loading}
          aria-label="Refresh class progress"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Refresh</span>
        </button>

        {showForward && !error && assignedClass && exams.length > 0 && (
          <button
            type="button"
            className="workspace-button-primary"
            disabled={!canSubmit || submitting}
            onClick={() => setConfirmOpen(true)}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>Forward to Deputy Head</span>
          </button>
        )}
      </WorkspaceHeader>

      {error && <RequestError message={error} onRetry={refreshAll} />}

      <PageLoadingWrapper
        header={false}
        isLoading={loading}
        title="Class Exam Progress"
        icon={Layers}
      >
        {!error && !assignedClass ? (
          <div className="workspace-panel p-6 text-sm text-slate-500 dark:text-slate-400">
            <BookOpen className="mb-3 h-6 w-6 text-sky-600" aria-hidden="true" />
            You need an active class teacher assignment to review class
            submissions.
          </div>
        ) : !error && !exams.length ? (
          <div className="workspace-panel p-6 text-sm text-slate-500 dark:text-slate-400">
            No published examinations are available yet.
          </div>
        ) : (
          !error && (
            <div className="space-y-3.5">
              {/* Compact Unified Context & Progress Strip */}
              <section
                className="workspace-panel p-3.5 sm:p-4"
                aria-label="Class submission overview"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                  <div className="grid flex-1 gap-3 sm:grid-cols-[minmax(0,1.45fr)_minmax(0,0.85fr)] lg:max-w-2xl">
                    <label className="min-w-0 space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Examination
                      <select
                        aria-label="Examination"
                        className="workspace-input block w-full font-normal normal-case tracking-normal"
                        value={examId}
                        onChange={(event) => {
                          setSelection(event.target.value);
                          setFilter('ALL');
                          setSearchParams({}, { replace: true });
                        }}
                      >
                        {exams.map((exam) => (
                          <option key={exam.id} value={exam.id}>
                            {exam.title} · {exam.term?.year} / Term{' '}
                            {exam.term?.termNumber}
                          </option>
                        ))}
                      </select>
                    </label>

                    {managedClasses.length > 1 ? (
                      <label className="min-w-0 space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Class
                        <select
                          aria-label="Class"
                          className="workspace-input block w-full font-normal normal-case tracking-normal"
                          value={classId || ''}
                          onChange={(event) => {
                            setSelectedClassId(event.target.value);
                            setFilter('ALL');
                            setSearchParams(
                              { examId, classId: event.target.value },
                              { replace: true },
                            );
                          }}
                        >
                          {managedClasses.map((cls) => (
                            <option key={cls.classId} value={cls.classId}>
                              {cls.className}
                              {cls.isStandingIn ? ' (Stand-in)' : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Class
                        </span>
                        <div className="flex min-h-[2.625rem] flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-900 dark:border-slate-700/80 dark:bg-slate-900/50 dark:text-slate-100">
                          <span>{assignedClass?.className}</span>
                          {assignedClass?.isStandingIn && (
                            <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300">
                              Covering for {assignedClass.standingInFor}
                            </span>
                          )}
                          {!assignedClass?.isStandingIn && isSelfContained && (
                            <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              Self-contained
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300 lg:border-t-0 lg:pb-2 lg:pt-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${summaryStatus.badge}`}
                    >
                      {locked && <Lock className="h-3 w-3" aria-hidden="true" />}
                      {summaryStatus.label}
                    </span>

                    {!isClassExcludedFromExam &&
                      !overview.loading &&
                      papers.length > 0 && (
                        <span className="tabular-nums text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {submitted}/{papers.length}
                          </span>{' '}
                          submitted ({percent}%)
                          {awaitingCount > 0 && (
                            <>
                              <span className="mx-1.5 text-slate-300 dark:text-slate-600">
                                ·
                              </span>
                              <span>{awaitingCount} awaiting</span>
                            </>
                          )}
                        </span>
                      )}

                    {!isClassExcludedFromExam &&
                      !overview.loading &&
                      corrections > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next =
                              filter === 'CORRECTION_REQUESTED'
                                ? 'ALL'
                                : 'CORRECTION_REQUESTED';
                            setFilter(next);
                            announce(
                              next === 'CORRECTION_REQUESTED'
                                ? 'Filtered to unlock requests.'
                                : 'Showing all learning areas.',
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 transition hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300"
                        >
                          <AlertCircle className="h-3 w-3" aria-hidden="true" />
                          {corrections} unlock{' '}
                          {corrections === 1 ? 'request' : 'requests'}
                        </button>
                      )}
                  </div>
                </div>

                {!isClassExcludedFromExam &&
                  (overview.loading || papers.length > 0) && (
                    <progress
                      className="workspace-progress mt-3"
                      aria-label="Class marksheet submission progress"
                      data-complete={
                        percent === 100 && !overview.loading ? 'true' : undefined
                      }
                      value={overview.loading ? undefined : submitted}
                      max={overview.loading ? undefined : papers.length}
                    />
                  )}

                {isClassExcludedFromExam ? (
                  <p className="mt-2.5 text-xs text-amber-700 dark:text-amber-300">
                    {assignedClass?.className} is excluded from this Term 3
                    examination (national examination cohort).
                  </p>
                ) : (
                  !overview.loading &&
                  isSelfContained &&
                  !forwarded &&
                  activeExam?.status === 'APPROVED' &&
                  !readyToForward &&
                  papers.length > 0 && (
                    <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                      Enter and submit marks for each learning area below, then
                      forward to the Deputy Head.
                    </p>
                  )
                )}
              </section>

              {/* Scannable Learning Areas Table */}
              <section className="workspace-panel overflow-hidden">
                <div className="flex flex-col gap-2.5 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Learning areas
                    </h2>
                    {!overview.loading && papers.length > 0 && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {visible.length === papers.length
                          ? papers.length
                          : `${visible.length} of ${papers.length}`}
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
                        aria-label="Search learning areas or teachers"
                        className="workspace-input w-full pl-9 sm:w-56"
                        placeholder="Subject or teacher…"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                      />
                    </label>
                    <select
                      aria-label="Filter submission status"
                      className="workspace-input"
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                    >
                      <option value="ALL">All statuses</option>
                      <option value="PENDING">Awaiting submission</option>
                      <option value="SUBMITTED">Submitted</option>
                      <option value="CORRECTION_REQUESTED">
                        Unlock requested
                      </option>
                      <option value="LOCKED">Locked</option>
                    </select>
                    {hasActiveFilters && (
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

                {overview.loading ? (
                  <div className="p-4">
                    <ContentSkeleton layout="table" rows={6} />
                  </div>
                ) : !visible.length ? (
                  <div className="flex flex-col items-center justify-center gap-3 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    <p>
                      {isClassExcludedFromExam
                        ? `${assignedClass?.className} is excluded from this Term 3 examination.`
                        : papers.length
                          ? 'No learning areas match these filters.'
                          : 'No learning areas are allocated to this class for this examination.'}
                    </p>
                    {!isClassExcludedFromExam &&
                      papers.length > 0 &&
                      hasActiveFilters && (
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
                  <div className="class-progress-table-wrap">
                    <table className="class-progress-table">
                      <thead>
                        <tr>
                          <th scope="col" className="text-left">
                            Subject
                          </th>
                          <th scope="col" className="text-left">
                            Status
                          </th>
                          <th scope="col" className="text-left">
                            Teacher
                          </th>
                          <th scope="col" className="text-right">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((paper) => {
                          const teacher =
                            paper.submittedBy || paper.allocatedTeacher;
                          const status = statuses[paper.status] || {
                            label: 'Unknown status',
                            style: statuses.NOT_STARTED.style,
                          };
                          const isUnsubmitted =
                            paper.status === 'NOT_STARTED' ||
                            paper.status === 'DRAFT';
                          const canOpenUnsubmitted =
                            isSelfContained &&
                            !forwarded &&
                            activeExam?.status === 'APPROVED';

                          return (
                            <tr key={paper.subjectId}>
                              <th scope="row">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                    {paper.subjectName}
                                  </span>
                                  {paper.subjectCode && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                                      {paper.subjectCode}
                                    </span>
                                  )}
                                </div>
                                {paper.correctionReason && (
                                  <p className="mt-1 flex items-start gap-1.5 text-xs font-normal text-amber-700 dark:text-amber-300">
                                    <AlertCircle
                                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span className="break-words">
                                      {paper.correctionReason}
                                    </span>
                                  </p>
                                )}
                              </th>

                              <td>
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${status.style}`}
                                >
                                  {paper.status === 'LOCKED' && (
                                    <Lock
                                      className="h-3 w-3"
                                      aria-hidden="true"
                                    />
                                  )}
                                  {status.label}
                                </span>
                              </td>

                              <td>
                                <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5 sm:justify-start">
                                  <span
                                    className={
                                      teacher
                                        ? 'text-sm text-slate-700 dark:text-slate-200'
                                        : 'text-xs text-slate-400 dark:text-slate-500'
                                    }
                                    title={teacher?.email || undefined}
                                  >
                                    {teacher
                                      ? `${teacher.firstName} ${teacher.lastName}`
                                      : 'Unassigned'}
                                  </span>
                                  {teacher?.phoneNumber && (
                                    <a
                                      href={`tel:${teacher.phoneNumber.replace(/\s+/g, '')}`}
                                      className="inline-flex items-center gap-1 text-xs tabular-nums text-sky-600 hover:underline dark:text-sky-400"
                                    >
                                      <Phone
                                        className="h-3 w-3 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>{teacher.phoneNumber}</span>
                                    </a>
                                  )}
                                </div>
                              </td>

                              <td className="sm:text-right">
                                {isUnsubmitted && !canOpenUnsubmitted ? (
                                  <span
                                    className="inline-flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500"
                                    title="Available once the subject teacher submits marks"
                                  >
                                    <Clock
                                      className="h-3.5 w-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {paper.status === 'DRAFT'
                                        ? 'Marking in progress'
                                        : 'Awaiting marks'}
                                    </span>
                                  </span>
                                ) : isUnsubmitted && canOpenUnsubmitted ? (
                                  <button
                                    type="button"
                                    onClick={() => openSheet(paper)}
                                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-700 transition hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-900/50"
                                  >
                                    <PenLine
                                      className="h-3.5 w-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {paper.status === 'DRAFT'
                                        ? 'Continue marks'
                                        : 'Enter marks'}
                                    </span>
                                  </button>
                                ) : paper.status === 'CORRECTION_REQUESTED' ? (
                                  <button
                                    type="button"
                                    onClick={() => openSheet(paper)}
                                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 transition hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-900/50"
                                  >
                                    <Eye
                                      className="h-3.5 w-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>Review &amp; return</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openSheet(paper)}
                                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-transparent px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-200 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800/70 dark:hover:text-slate-100"
                                  >
                                    <Eye
                                      className="h-3.5 w-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>Review marks</span>
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )
        )}
      </PageLoadingWrapper>

      <MarksheetEntrySlideOver
        key={`${examId}_${classId}_${searchParams.get('subjectId')}`}
        isOpen={Boolean(
          classId &&
            searchParams.get('subjectId') &&
            searchParams.get('examId') === examId &&
            searchParams.get('classId') === classId,
        )}
        examId={examId || null}
        classId={classId || null}
        subjectId={searchParams.get('subjectId')}
        schoolSettings={schoolSettings}
        onClose={closeSheet}
        onSaved={overview.refresh}
        onSubmitted={overview.refresh}
        isClassTeacherOversight={!isSelfContained}
      />

      <Modal
        isOpen={confirmOpen}
        onClose={() => {
          if (!submitting) setConfirmOpen(false);
        }}
        title="Forward class marksheet?"
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Forward <span className="font-semibold text-slate-900 dark:text-slate-100">{assignedClass?.className}</span>{' '}
            for <span className="font-semibold text-slate-900 dark:text-slate-100">{activeExam?.title}</span>{' '}
            to the Deputy Head?
          </p>
          <ul className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
            <li>
              • All <span className="font-semibold tabular-nums">{submitted} of {papers.length}</span> learning areas are submitted.
            </li>
            <li>
              • Subject marksheets will be permanently locked and can no longer be edited or unlocked.
            </li>
            <li>
              • The Deputy Head will be notified that the class marksheet is ready for review.
            </li>
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="workspace-button-secondary"
              disabled={submitting}
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="workspace-button-primary"
              disabled={!canSubmit || submitting}
              onClick={submit}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>{submitting ? 'Submitting…' : 'Confirm & forward'}</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

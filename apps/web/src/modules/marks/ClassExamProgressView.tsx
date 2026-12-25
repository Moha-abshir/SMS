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
    style: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  },
  DRAFT: {
    label: 'In progress',
    style:
      'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
  },
  SUBMITTED: {
    label: 'Submitted',
    style: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
  },
  UNDER_REVIEW: {
    label: 'Under review',
    style:
      'bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300',
  },
  CORRECTION_REQUESTED: {
    label: 'Unlock requested',
    style:
      'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
  },
  APPROVED: {
    label: 'Approved',
    style:
      'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  LOCKED: {
    label: 'Locked',
    style:
      'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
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
  const [selectedClassId, setSelectedClassId] = useState(searchParams.get('classId') || '');
  const [schoolSettings, setSchoolSettings] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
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
    if (Array.isArray(ws.data?.managedClasses) && ws.data.managedClasses.length > 0) {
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
    classId && Array.isArray(activeExam?.excludedClassIds) && activeExam.excludedClassIds.includes(classId),
  );
  const overview = useApiResource<ClassOverview[]>(
    classId && examId && !isClassExcludedFromExam
      ? `/api/mark-submissions/classes-overview?${new URLSearchParams({ examId, classId })}`
      : null,
    Array.isArray,
  );
  const papers = overview.data?.find((row) => row.class.id === classId)?.papers ?? [];
  const error = ws.error || examResource.error || overview.error;
  const loading = ws.loading || examResource.loading;
  const submitted = papers.filter((paper) =>
    submittedStatuses.has(paper.status),
  ).length;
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
  const showForward = activeExam?.status === 'APPROVED' && papers.length > 0 && !forwarded;
  const percent = papers.length
    ? Math.round((submitted / papers.length) * 100)
    : 0;
  const visible = papers.filter((paper) => {
    const teacher = paper.submittedBy || paper.allocatedTeacher;
    const matches =
      `${paper.subjectName} ${paper.subjectCode || ''} ${teacher?.firstName || ''} ${teacher?.lastName || ''}`
        .toLowerCase()
        .includes(search.toLowerCase());
    const hasSubmitted = submittedStatuses.has(paper.status);
    const matchesStatus = filter === 'ALL' || paper.status === filter ||
      (filter === 'PENDING' && !hasSubmitted) || (filter === 'SUBMITTED' && hasSubmitted);
    return matches && matchesStatus;
  });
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
      toast.success(
        response.data?.message ||
          'Class marksheet submitted to the Deputy Head.',
      );
      setConfirmOpen(false);
      overview.refresh();
    } catch (error: any) {
      toast.error(
        error.response?.data?.message || 'Could not submit class marksheet.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="workspace-page pb-6">
      <WorkspaceHeader
        icon={Layers}
        title="Class Exam Progress"
        description="Review learning-area submissions and forward your class marksheet."
      >
        <button
          className="workspace-button-secondary"
          onClick={() => {
            ws.refresh();
            examResource.refresh();
            overview.refresh();
          }}
          disabled={loading || overview.loading}
          aria-label="Refresh class progress"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </WorkspaceHeader>
      {error && (
        <RequestError
          message={error}
          onRetry={() => {
            ws.refresh();
            examResource.refresh();
            overview.refresh();
          }}
        />
      )}
      <PageLoadingWrapper
        header={false}
        isLoading={loading}
        title="Class Exam Progress"
        icon={Layers}
      >
        {!error && !assignedClass ? (
          <div className="workspace-panel p-6 text-sm text-slate-500 dark:text-slate-400">
            <BookOpen className="mb-3 h-6 w-6 text-sky-600" />
            You need an active class teacher assignment to review class
            submissions.
          </div>
        ) : !error && !exams.length ? (
          <div className="workspace-panel p-6 text-sm text-slate-500">
            No published examinations are available yet.
          </div>
        ) : (
          !error && (
            <div className="space-y-4">
              <section className="workspace-panel p-4 sm:p-5" aria-label="Class submission overview" aria-busy={overview.loading}>
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
                  <div className="min-w-0 space-y-4">
                    <div>
                      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{assignedClass?.className}</h2>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {assignedClass?.isStandingIn
                          ? `Covering for ${assignedClass.standingInFor}`
                          : isSelfContained
                            ? 'Assigned class (enter & submit all subjects)'
                            : 'Assigned class'}
                      </p>
                    </div>
                    {managedClasses.length > 1 && (
                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Class</span>
                        <select
                          aria-label="Class"
                          className="workspace-input w-full"
                          value={classId || ''}
                          onChange={(event) => {
                            setSelectedClassId(event.target.value);
                            setFilter('ALL');
                            setSearchParams({ examId, classId: event.target.value }, { replace: true });
                          }}
                        >
                          {managedClasses.map((cls) => (
                            <option key={cls.classId} value={cls.classId}>
                              {cls.className}{cls.isStandingIn ? ' (Stand-in)' : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Examination</span>
                      <select
                        className="workspace-input w-full"
                        value={examId}
                        onChange={(event) => {
                          setSelection(event.target.value);
                          setFilter('ALL');
                          setSearchParams({}, { replace: true });
                        }}
                      >
                        {exams.map((exam) => (
                          <option key={exam.id} value={exam.id}>
                            {exam.title} · {exam.term?.year} / Term {exam.term?.termNumber}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4 dark:border-slate-800 dark:bg-slate-900/60">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {locked && <Lock className="h-4 w-4 text-slate-500" aria-hidden="true" />}
                          {isClassExcludedFromExam ? 'Excluded from this examination'
                            : locked ? 'Class marksheet locked'
                            : forwarded ? 'Forwarded for review'
                            : readyToForward ? 'Ready to forward'
                            : overview.loading ? 'Loading submissions…'
                            : 'Submission progress'}
                        </h3>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                          {isClassExcludedFromExam ? `${assignedClass?.className} is excluded from this Term 3 examination (national examination cohort).`
                            : locked ? 'Submitted marks are available to review.'
                            : forwarded ? 'The Deputy Head can review this marksheet.'
                            : readyToForward ? 'All learning areas have submitted their marks.'
                            : overview.loading ? 'Checking the selected examination.'
                            : papers.length ? (isSelfContained ? 'Enter and submit marks for each learning area, then forward to the Deputy Head.' : 'Review the learning areas awaiting submission.') : 'No learning areas are allocated for this examination.'}
                        </p>
                      </div>
                      {showForward && (
                        <button
                          className="workspace-button-primary"
                          disabled={!canSubmit || submitting}
                          onClick={() => setConfirmOpen(true)}
                        >
                          <Send className="h-4 w-4" /> Forward to Deputy Head
                        </button>
                      )}
                    </div>
                    {!overview.loading && papers.length > 0 && (
                      <div className="mt-4">
                        <div className="flex justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
                          <span>{submitted} of {papers.length} submitted</span>
                          <span>{percent}%</span>
                        </div>
                        <progress className="mt-2 block h-2 w-full accent-sky-600" aria-label="Subjects submitted" value={submitted} max={papers.length} />
                        <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                          <div className="flex items-center gap-2">
                            <Clock className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                            <div><dt className="text-slate-600 dark:text-slate-400">Awaiting submission</dt><dd className="mt-1 font-semibold">{papers.length - submitted}</dd></div>
                          </div>
                          <div className="flex items-center gap-2">
                            <AlertCircle className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                            <div><dt className="text-slate-600 dark:text-slate-400">Unlock requests</dt><dd className="mt-1 font-semibold">{corrections}</dd></div>
                          </div>
                        </dl>
                      </div>
                    )}
                  </div>
                </div>
              </section>
              <section
                className="workspace-panel overflow-hidden"
                aria-busy={overview.loading}
              >
                <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Learning areas
                  </h2>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <label className="relative">
                      <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        aria-label="Search learning areas or teachers"
                        className="workspace-input w-full pl-9"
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
                  </div>
                </div>
                {overview.loading ? (
                  <ContentSkeleton layout="cards" rows={4}/>
                ) : !visible.length ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    {isClassExcludedFromExam
                      ? `${assignedClass?.className} is excluded from this Term 3 examination.`
                      : papers.length
                      ? 'No learning areas match these filters.'
                      : 'No learning areas are allocated to this class for this examination.'}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {visible.map((paper) => {
                      const teacher =
                        paper.submittedBy || paper.allocatedTeacher;
                      const status = statuses[paper.status] || {
                        label: 'Unknown status',
                        style: statuses.NOT_STARTED.style,
                      };
                      return (
                        <article
                          key={paper.subjectId}
                          className="grid min-w-0 gap-3 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="break-words text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {paper.subjectName}
                              </h3>
                              <span className="text-[11px] text-slate-400">
                                {paper.subjectCode}
                              </span>
                            </div>
                            <span
                              className={`mt-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${status.style}`}
                            >
                              {paper.status === 'LOCKED' && (
                                <Lock className="h-3 w-3" />
                              )}
                              {status.label}
                            </span>
                          </div>
                          <div className="min-w-0 text-xs text-slate-500 dark:text-slate-400">
                            <p className="font-medium text-slate-700 dark:text-slate-200">
                              {teacher
                                ? `${teacher.firstName} ${teacher.lastName}`
                                : 'No teacher allocated'}
                            </p>
                            {teacher?.email && (
                              <p className="mt-1 break-all">{teacher.email}</p>
                            )}
                            {teacher?.phoneNumber && (
                              <a
                                href={`tel:${teacher.phoneNumber.replace(/\s+/g, '')}`}
                                className="mt-1 inline-flex min-h-8 items-center gap-1 text-sky-600 dark:text-sky-400"
                              >
                                <Phone className="h-3 w-3" />
                                {teacher.phoneNumber}
                              </a>
                            )}
                            {paper.correctionReason && (
                              <p className="mt-1 break-words text-amber-700 dark:text-amber-300">
                                {paper.correctionReason}
                              </p>
                            )}
                          </div>
                          {(() => {
                            const isUnsubmitted = paper.status === 'NOT_STARTED' || paper.status === 'DRAFT';
                            const canOpenUnsubmitted = isSelfContained && !forwarded && activeExam?.status === 'APPROVED';
                            if (isUnsubmitted && !canOpenUnsubmitted) {
                              return (
                                <button
                                  type="button"
                                  disabled
                                  title="Available once the subject teacher submits marks"
                                  className="workspace-button-secondary w-full md:w-auto opacity-50 cursor-not-allowed"
                                >
                                  <Clock className="h-4 w-4" />
                                  {paper.status === 'DRAFT' ? 'Marking in progress' : 'Awaiting marks'}
                                </button>
                              );
                            }
                            return (
                              <button
                                className="workspace-button-secondary w-full md:w-auto"
                                onClick={() => openSheet(paper)}
                              >
                                {isUnsubmitted && canOpenUnsubmitted ? (
                                  <PenLine className="h-4 w-4" />
                                ) : (
                                  <Eye className="h-4 w-4" />
                                )}
                                {isUnsubmitted && canOpenUnsubmitted
                                  ? paper.status === 'DRAFT' ? 'Continue marks' : 'Enter marks'
                                  : paper.status === 'CORRECTION_REQUESTED'
                                    ? 'Review & return'
                                    : 'Review marks'}
                              </button>
                            );
                          })()}
                        </article>
                      );
                    })}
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
          classId && searchParams.get('subjectId') &&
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
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          Forward {assignedClass?.className} for {activeExam?.title} to the
          Deputy Head. This permanently locks the subject marksheets; once
          forwarded they can no longer be edited or unlocked.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            className="workspace-button-secondary"
            disabled={submitting}
            onClick={() => setConfirmOpen(false)}
          >
            Cancel
          </button>
          <button
            className="workspace-button-primary"
            disabled={!canSubmit || submitting}
            onClick={submit}
          >
            {submitting ? 'Submitting…' : 'Confirm & forward'}
          </button>
        </div>
      </Modal>
    </div>
  );
};

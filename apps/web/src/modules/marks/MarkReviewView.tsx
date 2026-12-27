import React, { useState, useEffect, useMemo, useRef, useId } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ClipboardCheck,
  Lock,
  AlertCircle,
  Search,
  Clock,
  X,
  Eye,
  Phone,
  RefreshCw,
  Send,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { isJuniorSecondaryClass, isSelfContainedClass } from '@school/shared/types';
import { apiClient } from '../../lib/apiClient';
import { useApiResource } from '../../hooks/useApiResource';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { RequestError } from '../../components/RequestError';
import { Modal } from '../../components/Modal';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

interface ClassOverviewItem {
  class: {
    id: string;
    name: string;
    levelCategory: string;
    numericOrder: number;
  };
  classTeacher: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phoneNumber?: string | null;
  } | null;
  totalExpected: number;
  submittedCount: number;
  approvedCount: number;
  lockedCount?: number;
  underReviewCount?: number;
  correctionCount: number;
  overallStatus: 'RECEIVED' | 'AWAITING' | string;
  isSubmittedToDeputy?: boolean;
  isPermanentlyLocked?: boolean;
  papers: {
    subjectId: string;
    subjectName: string;
    subjectCode: string;
    submissionId: string | null;
    status:
      | 'NOT_STARTED'
      | 'DRAFT'
      | 'SUBMITTED'
      | 'UNDER_REVIEW'
      | 'APPROVED'
      | 'CORRECTION_REQUESTED'
      | 'LOCKED';
    submittedBy: {
      id: string;
      firstName: string;
      lastName: string;
      email: string;
      phoneNumber?: string | null;
    } | null;
    allocatedTeacher?: {
      id: string;
      firstName: string;
      lastName: string;
      email: string;
      phoneNumber?: string | null;
    } | null;
    submittedAt: string | null;
    reviewedAt: string | null;
    correctionReason: string | null;
  }[];
}

interface ScoreItem {
  studentId: string;
  admissionNumber?: string | null;
  assessmentNumber?: string | null;
  fullName: string;
  studentName?: string;
  score: number | null;
  marksObtained?: number | null;
  maxScore: number;
  percentage: number;
  isAbsent?: boolean;
  cbcRubricLevel: 'EE' | 'ME' | 'AE' | 'BE' | null;
  juniorPoints: number | null;
}

const isClassReceived = (item: ClassOverviewItem) =>
  item.overallStatus === 'RECEIVED' ||
  Boolean(item.isPermanentlyLocked) ||
  Boolean(item.isSubmittedToDeputy);

export const MarkReviewView: React.FC = () => {
  const [initialParams] = useSearchParams();
  const drawerTitleId = useId();
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const tablistRef = useRef<HTMLDivElement | null>(null);

  const [initialLoading, setInitialLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exams, setExams] = useState<any[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [classesOverview, setClassesOverview] = useState<ClassOverviewItem[]>([]);
  const [statusMessage, setStatusMessage] = useState('');
  const [confirmDeployOpen, setConfirmDeployOpen] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [currentUserRole, setCurrentUserRole] = useState('');

  useEffect(() => {
    try {
      const storedUser = localStorage.getItem('auth_user');
      if (storedUser) {
        const parsed = JSON.parse(storedUser);
        setCurrentUserRole(parsed?.roleName || parsed?.role || '');
      }
    } catch {
      // ignore invalid stored user
    }
  }, []);

  const isDeputyHead = ['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'].includes(
    String(currentUserRole).toUpperCase(),
  );

  // Filter & Search States (Strictly 2 states: RECEIVED vs AWAITING)
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'RECEIVED' | 'AWAITING'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Slide-Over Drawer State
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedClass, setSelectedClass] = useState<ClassOverviewItem | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [studentSearchQuery, setStudentSearchQuery] = useState('');

  const submissionId = selectedClass?.papers.find(
    (paper) => paper.subjectId === selectedSubjectId,
  )?.submissionId;

  const {
    data: subjectScoresData,
    loading: subjectScoresLoading,
    error: scoresError,
    refresh: refreshScores,
  } = useApiResource<any>(
    drawerOpen && submissionId
      ? `/api/mark-submissions/${submissionId}/scores`
      : null,
  );

  const overviewRequest = useRef<AbortController | null>(null);
  useEffect(() => () => overviewRequest.current?.abort(), []);

  const announce = (message: string) => {
    setStatusMessage('');
    requestAnimationFrame(() => setStatusMessage(message));
  };

  // Sync native top-layer <dialog> with React drawer state
  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (drawerOpen && selectedClass) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [drawerOpen, selectedClass]);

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

  // Scroll selected subject tab into view inside the tablist
  useEffect(() => {
    if (!drawerOpen || !selectedSubjectId) return;
    const btn = document.getElementById(`review-tab-${selectedSubjectId}`);
    if (btn) {
      btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [drawerOpen, selectedSubjectId]);

  const hasActiveExams = useMemo(
    () => exams.some((e: any) => (e.exam?.status || e.status) === 'APPROVED'),
    [exams],
  );

  const selectedExamRecord = useMemo(
    () =>
      exams.find((e: any) => (e.exam?.id || e.id) === selectedExamId) || null,
    [exams, selectedExamId],
  );
  const selectedExamStatus: string =
    selectedExamRecord?.exam?.status || selectedExamRecord?.status || '';
  const selectedExamTitle: string =
    selectedExamRecord?.exam?.title || selectedExamRecord?.title || 'Examination';

  const deployReadiness = useApiResource<{
    canDeploy?: boolean;
    canConclude?: boolean;
    reason: string;
    pendingClassIds: string[];
  }>(
    isDeputyHead && selectedExamId && selectedExamStatus === 'APPROVED'
      ? `/api/exams/${selectedExamId}/deploy-readiness`
      : null,
    (value: any) => typeof value?.reason === 'string',
  );
  const canDeploy = Boolean(
    deployReadiness.data?.canDeploy ?? deployReadiness.data?.canConclude,
  );

  const handleDeployResults = async () => {
    if (!selectedExamId || deploying || !canDeploy) return;
    setDeploying(true);
    try {
      const res = await apiClient.post(`/api/exams/${selectedExamId}/deploy-results`);
      const message =
        res.data?.message ||
        'Examination results deployed. Results are now visible across all roles.';
      toast.success(message);
      announce(message);
      setConfirmDeployOpen(false);
      // Reload exam list so status switches immediately to LOCKED (deployed)
      const examsRes = await apiClient.get('/api/exams?publishedOnly=true');
      setExams(examsRes.data.data || []);
      await fetchOverview(selectedExamId, false);
    } catch (err: any) {
      const msg =
        err.response?.data?.message || 'Failed to deploy examination results.';
      toast.error(msg);
      announce(msg);
    } finally {
      setDeploying(false);
    }
  };

  // 1. Fetch Class Overview Data
  const fetchOverview = async (examId?: string, notify = false) => {
    overviewRequest.current?.abort();
    const controller = new AbortController();
    overviewRequest.current = controller;
    setDrawerOpen(false);
    setSelectedClass(null);
    setLoadError(null);
    try {
      setLoading(true);
      const targetExamId = examId || selectedExamId;
      if (!targetExamId) {
        setClassesOverview([]);
        return;
      }
      const res = await apiClient.get('/api/mark-submissions/classes-overview', {
        signal: controller.signal,
        params: { examId: targetExamId },
      });
      if (controller.signal.aborted) return;
      const data: ClassOverviewItem[] = res.data.data || [];
      setClassesOverview(data);
      if (notify) {
        announce('Exam mark review refreshed.');
      }
    } catch (error: any) {
      if (controller.signal.aborted) return;
      const msg =
        error.response?.data?.message || 'Failed to load class review overview';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  // 2. Initial Data Loading
  useEffect(() => {
    const fetchInitialData = async () => {
      setInitialLoading(true);
      setLoading(true);
      setLoadError(null);
      try {
        const res = await apiClient.get('/api/exams?publishedOnly=true');
        const list = res.data.data || [];
        setExams(list);

        let defaultId = '';
        if (list.length > 0) {
          const active =
            list.find(
              (e: any) => (e.exam?.id || e.id) === initialParams.get('examId'),
            ) ||
            list.find(
              (e: any) =>
                e.exam?.status === 'APPROVED' || e.status === 'APPROVED',
            );
          defaultId = active
            ? active.exam?.id || active.id
            : list[0].exam?.id || list[0].id;
          setSelectedExamId(defaultId);
        }

        if (defaultId) {
          const overviewRes = await apiClient.get(
            '/api/mark-submissions/classes-overview',
            { params: { examId: defaultId } },
          );
          const rows: ClassOverviewItem[] = overviewRes.data.data || [];
          setClassesOverview(rows);
          const linkedClass = rows.find(
            (row) => row.class.id === initialParams.get('classId'),
          );
          if (linkedClass && isClassReceived(linkedClass)) {
            setSelectedClass(linkedClass);
            const paperWithSubmission =
              linkedClass.papers.find((p) => p.submissionId) ||
              linkedClass.papers[0];
            setSelectedSubjectId(paperWithSubmission?.subjectId || '');
            setStudentSearchQuery('');
            setDrawerOpen(true);
          }
        }
      } catch (error: any) {
        const msg =
          error.response?.data?.message ||
          'Failed to load examination review data';
        setLoadError(msg);
        toast.error(msg);
      } finally {
        setInitialLoading(false);
        setLoading(false);
      }
    };

    fetchInitialData();
  }, []);

  // 3. Open Slide-Over Drawer for a Class (only accessible when received/locked)
  const handleOpenDrawer = (item: ClassOverviewItem) => {
    if (!isClassReceived(item)) {
      toast.info(
        'This class marksheet is awaiting compilation and submission by the Class Teacher.',
      );
      return;
    }
    setSelectedClass(item);
    setStudentSearchQuery('');
    const paperWithSubmission =
      item.papers.find((p) => p.submissionId) || item.papers[0];
    setSelectedSubjectId(paperWithSubmission?.subjectId || '');
    setDrawerOpen(true);
  };

  const handleCloseDrawer = () => {
    setDrawerOpen(false);
  };

  const handleDialogClose = () => {
    setDrawerOpen(false);
    setSelectedClass(null);
    setSelectedSubjectId('');
    setStudentSearchQuery('');
  };

  const handleSelectSubject = (subjectId: string) => {
    setSelectedSubjectId(subjectId);
    setStudentSearchQuery('');
  };

  const handleTablistKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!selectedClass || selectedClass.papers.length === 0) return;
    const papers = selectedClass.papers;
    const currentIndex = papers.findIndex(
      (p) => p.subjectId === selectedSubjectId,
    );
    let nextIndex = -1;
    if (e.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % papers.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + papers.length) % papers.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = papers.length - 1;
    }
    if (nextIndex === -1) return;
    e.preventDefault();
    const target = papers[nextIndex];
    const btn = document.getElementById(`review-tab-${target.subjectId}`);
    btn?.focus();
  };

  // Summary Metrics strictly for 2 states: Received vs Awaiting CT
  const metrics = useMemo(() => {
    const totalClasses = classesOverview.length;
    const receivedClasses = classesOverview.filter(isClassReceived).length;
    const awaitingClasses = totalClasses - receivedClasses;
    const receivedPercent = totalClasses
      ? Math.round((receivedClasses / totalClasses) * 100)
      : 0;
    return {
      totalClasses,
      receivedClasses,
      awaitingClasses,
      receivedPercent,
    };
  }, [classesOverview]);

  const hasActiveFilters =
    searchQuery.trim() !== '' || statusFilter !== 'ALL';

  const resetFilters = () => {
    setSearchQuery('');
    setStatusFilter('ALL');
    announce('Filters cleared.');
  };

  // Filtered Classes List
  const filteredClasses = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return classesOverview.filter((item) => {
      const received = isClassReceived(item);
      if (statusFilter === 'RECEIVED' && !received) return false;
      if (statusFilter === 'AWAITING' && received) return false;
      if (query) {
        const matchesClass = item.class.name.toLowerCase().includes(query);
        const matchesTeacher = item.classTeacher
          ? `${item.classTeacher.firstName} ${item.classTeacher.lastName}`
              .toLowerCase()
              .includes(query)
          : false;
        if (!matchesClass && !matchesTeacher) return false;
      }
      return true;
    });
  }, [classesOverview, statusFilter, searchQuery]);

  // Active paper in drawer
  const activePaper = useMemo(() => {
    if (!selectedClass || !selectedSubjectId) return null;
    return (
      selectedClass.papers.find((p) => p.subjectId === selectedSubjectId) ||
      null
    );
  }, [selectedClass, selectedSubjectId]);

  // Filtered scores in drawer
  const filteredStudentScores: ScoreItem[] = useMemo(() => {
    const list: ScoreItem[] = subjectScoresData?.scores || [];
    const q = studentSearchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.fullName?.toLowerCase().includes(q) ||
        s.studentName?.toLowerCase().includes(q) ||
        s.assessmentNumber?.toLowerCase().includes(q) ||
        s.admissionNumber?.toLowerCase().includes(q),
    );
  }, [subjectScoresData, studentSearchQuery]);

  const isSelectedJunior = selectedClass
    ? isJuniorSecondaryClass(selectedClass.class)
    : false;

  const examStatusBadge =
    selectedExamStatus === 'APPROVED'
      ? {
          label: 'Active',
          cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
          locked: false,
        }
      : selectedExamStatus === 'LOCKED'
        ? {
            label: 'Results deployed',
            cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
            locked: true,
          }
        : {
            label: selectedExamStatus
              ? selectedExamStatus.toLowerCase().replace(/_/g, ' ')
              : 'Standby',
            cls: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300',
            locked: false,
          };

  const marker = activePaper?.submittedBy || activePaper?.allocatedTeacher;

  return (
    <PageLoadingWrapper
      isLoading={initialLoading}
      title="Exam Mark Review"
      subtitle="Gathering submitted class marksheets and examination records..."
      icon={ClipboardCheck}
    >
      <div className="workspace-page pb-6">
        <p role="status" className="sr-only">
          {statusMessage}
        </p>

        <WorkspaceHeader
          icon={ClipboardCheck}
          title="Exam Mark Review"
          description="Review class submissions and inspect subject marksheets."
        >
          <button
            type="button"
            className="workspace-button-secondary"
            disabled={loading || !exams.length}
            onClick={() => {
              fetchOverview(selectedExamId, true);
              deployReadiness.refresh();
            }}
            aria-label="Refresh exam mark review"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </button>

          {isDeputyHead && selectedExamStatus === 'APPROVED' && (
            <button
              type="button"
              className="workspace-button-primary"
              disabled={loading || deploying || deployReadiness.loading || !canDeploy}
              title={
                deployReadiness.data?.reason ||
                'All classes must forward marks before deploying results'
              }
              onClick={() => setConfirmDeployOpen(true)}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Deploy Results</span>
            </button>
          )}
        </WorkspaceHeader>

        {loadError && (
          <RequestError
            message={loadError}
            onRetry={() => fetchOverview(selectedExamId, true)}
          />
        )}

        {!exams.length && !loading && !loadError ? (
          <div className="workspace-panel p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No published examinations are available yet.
          </div>
        ) : (
          <div className="space-y-3.5">
            {/* Unified Context & Progress Strip */}
            <section
              className="workspace-panel p-3.5 sm:p-4"
              aria-label="Examination submission overview"
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <label className="block w-full min-w-0 max-w-md space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Examination
                  <select
                    aria-label="Examination"
                    className="workspace-input block w-full font-normal normal-case tracking-normal"
                    value={selectedExamId}
                    disabled={loading || !exams.length}
                    onChange={(event) => {
                      const nextId = event.target.value;
                      setSelectedExamId(nextId);
                      setStatusFilter('ALL');
                      fetchOverview(nextId);
                    }}
                  >
                    {exams.map((row: any) => {
                      const item = row.exam || row;
                      const term = row.term || {};
                      const title = item.title || item.name || 'Examination';
                      const yr = term.year || item.academicYear || 2026;
                      const termLabel = term.termNumber
                        ? `Term ${term.termNumber}`
                        : term.name || 'Term Exam';
                      return (
                        <option key={item.id} value={item.id}>
                          {title} · {yr} / {termLabel}
                        </option>
                      );
                    })}
                  </select>
                </label>

                {selectedExamRecord && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300 lg:border-t-0 lg:pb-2 lg:pt-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${examStatusBadge.cls}`}
                    >
                      {examStatusBadge.locked && (
                        <Lock className="h-3 w-3" aria-hidden="true" />
                      )}
                      {examStatusBadge.label}
                    </span>
                    {isDeputyHead && selectedExamStatus === 'APPROVED' && canDeploy && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Ready to deploy
                      </span>
                    )}

                    {!loading && metrics.totalClasses > 0 && (
                      <span className="tabular-nums text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {metrics.receivedClasses}/{metrics.totalClasses}
                        </span>{' '}
                        classes received ({metrics.receivedPercent}%)
                        {metrics.awaitingClasses > 0 && (
                          <>
                            <span className="mx-1.5 text-slate-300 dark:text-slate-600">
                              ·
                            </span>
                            <span>{metrics.awaitingClasses} awaiting</span>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {(loading || metrics.totalClasses > 0) && (
                <progress
                  className="workspace-progress mt-3"
                  aria-label="Class marksheets received progress"
                  data-complete={
                    metrics.receivedPercent === 100 && !loading
                      ? 'true'
                      : undefined
                  }
                  value={loading ? undefined : metrics.receivedClasses}
                  max={loading ? undefined : metrics.totalClasses}
                />
              )}

              {!loading && exams.length > 0 && !hasActiveExams && (
                <p className="mt-2.5 flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                  <Lock
                    className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>
                    All examination results have been deployed and are archived for read-only inspection.
                  </span>
                </p>
              )}
            </section>

            {/* Scannable Class Submissions Table */}
            <section className="workspace-panel overflow-hidden p-0">
              <div className="flex flex-col gap-2.5 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                {/* Compact Segmented Filter Control */}
                <div
                  role="group"
                  aria-label="Filter by submission status"
                  className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900/60"
                >
                  {(
                    [
                      ['ALL', `All (${metrics.totalClasses})`],
                      ['RECEIVED', `Received (${metrics.receivedClasses})`],
                      ['AWAITING', `Awaiting CT (${metrics.awaitingClasses})`],
                    ] as const
                  ).map(([value, label]) => {
                    const active = statusFilter === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setStatusFilter(value);
                          announce(`Showing ${label}.`);
                        }}
                        className={`shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-[#13274c] dark:text-slate-100'
                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {/* Search + Reset */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <label className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      aria-label="Search class or class teacher"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Class or class teacher…"
                      className="workspace-input w-full pl-9 sm:w-60"
                    />
                  </label>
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

              {loading ? (
                <div className="p-4">
                  <ContentSkeleton layout="table" rows={6} />
                </div>
              ) : filteredClasses.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  <ClipboardCheck
                    className="h-8 w-8 text-slate-300 dark:text-slate-600"
                    aria-hidden="true"
                  />
                  <p>
                    {classesOverview.length
                      ? 'No matching classes found for these filters.'
                      : 'No classes are assigned to this examination.'}
                  </p>
                  {classesOverview.length > 0 && hasActiveFilters && (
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
                <div className="mark-review-table-wrap">
                  <table className="mark-review-table">
                    <thead>
                      <tr>
                        <th scope="col" className="text-left">
                          Class
                        </th>
                        <th scope="col" className="text-left">
                          Class teacher
                        </th>
                        <th scope="col" className="text-left">
                          Papers
                        </th>
                        <th scope="col" className="text-left">
                          Status
                        </th>
                        <th scope="col" className="text-right">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredClasses.map((item) => {
                        const received = isClassReceived(item);
                        const selfContained = isSelfContainedClass(item.class);
                        const submittedCount =
                          typeof item.submittedCount === 'number'
                            ? item.submittedCount
                            : item.papers.filter((p) =>
                                ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'LOCKED'].includes(p.status),
                              ).length;
                        const allSubmitted =
                          item.totalExpected > 0 &&
                          submittedCount === item.totalExpected;

                        return (
                          <tr key={item.class.id}>
                            <th scope="row">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                  {item.class.name}
                                </span>
                                {selfContained && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                                    Self-contained
                                  </span>
                                )}
                              </div>
                            </th>

                            <td>
                              <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5 sm:justify-start">
                                <span
                                  className={
                                    item.classTeacher
                                      ? 'text-sm text-slate-700 dark:text-slate-200'
                                      : 'text-xs text-slate-400 dark:text-slate-500'
                                  }
                                  title={item.classTeacher?.email || undefined}
                                >
                                  {item.classTeacher
                                    ? `${item.classTeacher.firstName} ${item.classTeacher.lastName}`
                                    : 'Unassigned'}
                                </span>
                                {item.classTeacher?.phoneNumber && (
                                  <a
                                    href={`tel:${item.classTeacher.phoneNumber.replace(/\s+/g, '')}`}
                                    className="inline-flex items-center gap-1 text-xs tabular-nums text-sky-600 hover:underline dark:text-sky-400"
                                  >
                                    <Phone
                                      className="h-3 w-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>{item.classTeacher.phoneNumber}</span>
                                  </a>
                                )}
                              </div>
                            </td>

                            <td>
                              <span
                                className={`text-xs font-medium tabular-nums ${
                                  allSubmitted
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {submittedCount}/{item.totalExpected}
                              </span>
                            </td>

                            <td>
                              {received ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                                  <Lock
                                    className="h-3 w-3"
                                    aria-hidden="true"
                                  />
                                  Received &amp; locked
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                                  <Clock
                                    className="h-3 w-3"
                                    aria-hidden="true"
                                  />
                                  Awaiting CT
                                </span>
                              )}
                            </td>

                            <td className="sm:text-right">
                              {received ? (
                                <button
                                  type="button"
                                  onClick={() => handleOpenDrawer(item)}
                                  className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-700 transition hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-900/50 cursor-pointer"
                                >
                                  <Eye
                                    className="h-3.5 w-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>View marksheets</span>
                                </button>
                              ) : (
                                <span className="text-xs text-slate-400 dark:text-slate-500">
                                  Awaiting submission
                                </span>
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
        )}
      </div>

      {/* Native Top-Layer Modal Drawer for Class Marksheets Inspection */}
      <dialog
        ref={drawerRef}
        className="workspace-drawer-dialog workspace-dialog"
        aria-labelledby={drawerTitleId}
        onClose={handleDialogClose}
        {...({ closedby: 'any' } as any)}
      >
        {selectedClass && (
          <>
            {/* Drawer Header */}
            <header className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-4 py-3.5 sm:px-5 dark:border-[#162b4d] dark:bg-[#0c1830]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1
                    id={drawerTitleId}
                    className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg dark:text-slate-100"
                  >
                    {selectedClass.class.name} Marksheets
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Locked
                  </span>
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Class teacher:{' '}
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {selectedClass.classTeacher
                        ? `${selectedClass.classTeacher.firstName} ${selectedClass.classTeacher.lastName}`
                        : 'Unassigned'}
                    </span>
                  </span>
                  {selectedClass.classTeacher?.phoneNumber && (
                    <a
                      href={`tel:${selectedClass.classTeacher.phoneNumber.replace(/\s+/g, '')}`}
                      className="inline-flex items-center gap-1 tabular-nums text-sky-600 hover:underline dark:text-sky-400"
                    >
                      <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{selectedClass.classTeacher.phoneNumber}</span>
                    </a>
                  )}
                </p>
              </div>

              <button
                type="button"
                autoFocus
                onClick={handleCloseDrawer}
                aria-label="Close marksheet drawer"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </header>

            {/* Accessible Scrollable Subject Tablist */}
            <div className="border-b border-slate-200 bg-white px-2 sm:px-3 dark:border-[#162b4d] dark:bg-[#081020]">
              <div
                ref={tablistRef}
                role="tablist"
                aria-label="Learning areas"
                className="workspace-subject-tablist"
                onKeyDown={handleTablistKeyDown}
                {...({ focusgroup: 'tablist nomemory' } as any)}
              >
                {selectedClass.papers.map((p) => {
                  const isSelected = p.subjectId === selectedSubjectId;
                  return (
                    <button
                      key={p.subjectId}
                      type="button"
                      role="tab"
                      id={`review-tab-${p.subjectId}`}
                      aria-selected={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => handleSelectSubject(p.subjectId)}
                      className="workspace-subject-tab"
                      {...(isSelected ? ({ focusgroupstart: '' } as any) : {})}
                    >
                      {p.subjectName}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tabpanel Body */}
            <div
              role="tabpanel"
              aria-labelledby={
                selectedSubjectId
                  ? `review-tab-${selectedSubjectId}`
                  : undefined
              }
              className="flex-1 overflow-y-auto p-4 sm:p-5"
            >
              <div className="space-y-4">
                {activePaper && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-[#162b4d] dark:bg-[#0c1830]">
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {activePaper.subjectName}
                          </h2>
                          {activePaper.subjectCode && (
                            <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 border border-slate-200 dark:border-slate-700 dark:bg-[#081020] dark:text-slate-400">
                              {activePaper.subjectCode}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                          <span>
                            Marker:{' '}
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {marker
                                ? `${marker.firstName} ${marker.lastName}`
                                : 'Unallocated'}
                            </span>
                          </span>
                          {marker?.phoneNumber && (
                            <a
                              href={`tel:${marker.phoneNumber.replace(/\s+/g, '')}`}
                              className="inline-flex items-center gap-1 tabular-nums text-sky-600 hover:underline dark:text-sky-400"
                            >
                              <Phone
                                className="h-3 w-3 shrink-0"
                                aria-hidden="true"
                              />
                              <span>{marker.phoneNumber}</span>
                            </a>
                          )}
                        </p>
                      </div>

                      {subjectScoresData?.summary && (
                        <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                          <span>
                            Mean{' '}
                            <strong className="font-semibold text-sky-700 dark:text-sky-400">
                              {Math.round(
                                (subjectScoresData.summary.averageMark ?? 0) *
                                  10,
                              ) / 10}
                              %
                            </strong>
                          </span>
                          <span className="text-slate-300 dark:text-slate-600">
                            ·
                          </span>
                          <span>
                            Learners{' '}
                            <strong className="font-semibold text-slate-900 dark:text-slate-100">
                              {subjectScoresData.summary.scoredStudents ?? 0}/
                              {subjectScoresData.summary.totalStudents ?? 0}
                            </strong>
                          </span>
                        </div>
                      )}
                    </div>

                    {subjectScoresData?.summary?.rubricBreakdown &&
                      !isSelectedJunior && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2.5 text-[11px] tabular-nums dark:border-[#162b4d]">
                          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            Rubrics
                          </span>
                          {(
                            [
                              ['EE', 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/70'],
                              ['ME', 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/70'],
                              ['AE', 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/70'],
                              ['BE', 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/70'],
                            ] as const
                          ).map(([key, cls]) => (
                            <span
                              key={key}
                              className={`rounded-md border px-2 py-0.5 font-medium ${cls}`}
                            >
                              {key}:{' '}
                              {subjectScoresData.summary.rubricBreakdown[key] ||
                                0}
                            </span>
                          ))}
                        </div>
                      )}

                    {subjectScoresData?.summary?.pointsBreakdown &&
                      isSelectedJunior && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2.5 text-[11px] tabular-nums dark:border-[#162b4d]">
                          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            8-point scale
                          </span>
                          {(
                            [
                              [8, 'EE1', 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/70'],
                              [7, 'EE2', 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/70'],
                              [6, 'ME1', 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/70'],
                              [5, 'ME2', 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/70'],
                              [4, 'AE1', 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/70'],
                              [3, 'AE2', 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/70'],
                              [2, 'BE1', 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/70'],
                              [1, 'BE2', 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/70'],
                            ] as const
                          ).map(([pt, label, cls]) => (
                            <span
                              key={pt}
                              className={`rounded-md border px-2 py-0.5 font-medium ${cls}`}
                            >
                              {label}:{' '}
                              {subjectScoresData.summary.pointsBreakdown[pt] ||
                                0}
                            </span>
                          ))}
                        </div>
                      )}
                  </div>
                )}

                <label className="relative block">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Search learner name or assessment number"
                    value={studentSearchQuery}
                    onChange={(e) => setStudentSearchQuery(e.target.value)}
                    placeholder="Search learner or assessment no.…"
                    className="workspace-input w-full pl-9"
                  />
                </label>

                {scoresError ? (
                  <RequestError message={scoresError} onRetry={refreshScores} />
                ) : subjectScoresLoading ? (
                  <ContentSkeleton layout="table" rows={6} />
                ) : !activePaper?.submissionId ? (
                  <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50/50 py-14 text-center dark:border-[#162b4d] dark:bg-[#0c1830]">
                    <AlertCircle
                      className="h-7 w-7 text-amber-500"
                      aria-hidden="true"
                    />
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                      Marksheet not submitted yet
                    </p>
                    <p className="max-w-xs text-xs text-slate-500 dark:text-slate-400">
                      The subject teacher has not submitted scores for this
                      learning area.
                    </p>
                  </div>
                ) : filteredStudentScores.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                    No matching learners found in this marksheet.
                  </div>
                ) : (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Learner assessment scores marksheet"
                    className="workspace-table-scroll rounded-lg border border-slate-200 dark:border-[#162b4d]"
                  >
                    <table className="drawer-scores-table min-w-[560px] text-xs">
                      <thead>
                        <tr>
                          <th scope="col" className="w-10 text-center">
                            #
                          </th>
                          <th scope="col" className="w-36 text-left">
                            Assessment no.
                          </th>
                          <th scope="col" className="text-left">
                            Learner name
                          </th>
                          <th scope="col" className="w-28 text-center">
                            Score / max
                          </th>
                          <th scope="col" className="w-28 text-center">
                            {isSelectedJunior ? 'Points' : 'CBC rubric'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="bg-white dark:bg-[#081020]">
                        {filteredStudentScores.map((score, idx) => (
                          <tr key={score.studentId}>
                            <td className="text-center font-mono text-[11px] tabular-nums text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="whitespace-nowrap font-mono text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              {score.assessmentNumber ||
                                score.admissionNumber ||
                                '—'}
                            </td>
                            <th scope="row" className="whitespace-nowrap text-xs">
                              {score.fullName || score.studentName}
                            </th>
                            <td className="whitespace-nowrap text-center tabular-nums">
                              {score.isAbsent ? (
                                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                                  ABS
                                </span>
                              ) : score.score !== null ? (
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {score.score}{' '}
                                  <span className="font-normal text-slate-400">
                                    / {score.maxScore}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap text-center">
                              {score.isAbsent ? (
                                <span className="text-slate-400">—</span>
                              ) : isSelectedJunior ? (
                                score.juniorPoints ? (
                                  <span className="inline-flex items-center justify-center rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300">
                                    {score.juniorPoints} Pts
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )
                              ) : score.cbcRubricLevel ? (
                                <span
                                  className={`inline-flex items-center justify-center rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${
                                    score.cbcRubricLevel === 'EE'
                                      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                      : score.cbcRubricLevel === 'ME'
                                        ? 'bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300'
                                        : score.cbcRubricLevel === 'AE'
                                          ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                          : 'bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                                  }`}
                                >
                                  {score.cbcRubricLevel}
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
                )}
              </div>
            </div>

            {/* Drawer Footer */}
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500 sm:px-5 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-400">
              <span className="tabular-nums">
                Showing {filteredStudentScores.length} learner{' '}
                {filteredStudentScores.length === 1 ? 'record' : 'records'} ·
                Read-only
              </span>
              <button
                type="button"
                onClick={handleCloseDrawer}
                className="workspace-button-secondary"
              >
                Close
              </button>
            </footer>
          </>
        )}
      </dialog>

      <Modal
        isOpen={confirmDeployOpen}
        onClose={() => {
          if (!deploying) setConfirmDeployOpen(false);
        }}
        title="Deploy examination results?"
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Deploy results for{' '}
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {selectedExamTitle}
            </span>
            ?
          </p>
          <ul className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
            <li>
              • All <span className="font-semibold tabular-nums">{metrics.totalClasses}</span> class marksheets have been forwarded and locked.
            </li>
            <li>
              • Results will immediately go live across Schoolwide Results, Subject Results, My Subject Results, Class Results, and Student Reports.
            </li>
            <li>
              • Staff will be notified and this examination will be permanently finalized.
            </li>
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="workspace-button-secondary"
              disabled={deploying}
              onClick={() => setConfirmDeployOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="workspace-button-primary"
              disabled={deploying || !canDeploy}
              onClick={handleDeployResults}
            >
              {deploying ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{deploying ? 'Deploying…' : 'Confirm & deploy'}</span>
            </button>
          </div>
        </div>
      </Modal>
    </PageLoadingWrapper>
  );
};

export default MarkReviewView;

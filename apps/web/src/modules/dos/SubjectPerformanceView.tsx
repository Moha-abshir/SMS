import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  BookOpen,
  Search,
  Loader2,
  ShieldAlert,
  Target,
  Lock,
  Calendar,
  X,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Clock,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { calculateJuniorPoints } from '@school/shared/types';
import { apiClient } from '../../lib/apiClient';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { Modal } from '../../components/Modal';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { SubjectPerformanceSkeleton } from './SubjectPerformanceSkeleton';

type QuickFilter = 'ALL' | 'NEEDS_ATTENTION' | 'TOP_PERFORMERS' | 'DROPPED';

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

export const SubjectPerformanceView: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  // Analysis payload & filter states
  const [data, setData] = useState<any | null>(null);
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [compareExamId, setCompareExamId] = useState<string>('auto');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [selectedClassId, setSelectedClassId] = useState<string>('');

  // Target Mean Modal State
  const [showTargetModal, setShowTargetModal] = useState<boolean>(false);
  const [targetModalExamId, setTargetModalExamId] = useState<string | null>(null);
  const [targetPercentageInput, setTargetPercentageInput] = useState<string>('');
  const [targetNotesInput, setTargetNotesInput] = useState<string>('');
  const [isSavingTarget, setIsSavingTarget] = useState<boolean>(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  const announce = (msg: string) => {
    setStatusMessage('');
    requestAnimationFrame(() => setStatusMessage(msg));
  };

  const fetchPerformance = async (
    examId?: string,
    subjectId?: string,
    classId?: string,
    compareId?: string,
    notify = false,
  ) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      setLoading(true);
      setAccessDeniedMessage(null);
      const params = new URLSearchParams();
      if (examId && examId !== 'latest') params.append('examId', examId);
      if (subjectId) params.append('subjectId', subjectId);
      if (classId) params.append('classId', classId);
      if (compareId) params.append('compareExamId', compareId);

      const res = await apiClient.get(`/api/dos/subject-performance?${params.toString()}`, {
        signal: controller.signal,
      });
      const payload = res.data.data;
      setData(payload);

      if (payload?.selectedExam && !selectedExamId) {
        setSelectedExamId(payload.selectedExam.id);
      }
      if (payload?.selectedSubject) {
        setSelectedSubjectId(payload.selectedSubject.id);
      }
      if (payload?.selectedClass) {
        setSelectedClassId(payload.selectedClass.id);
      }
      if (notify) {
        announce('Subject results refreshed.');
      }
    } catch (error: any) {
      if (error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED') {
        return;
      }
      setData(null);
      if (error.response?.status === 403) {
        setAccessDeniedMessage(
          error.response?.data?.message ||
            'Access denied: You do not have an active subject teaching allocation.',
        );
      } else {
        setAccessDeniedMessage(
          error.response?.data?.message ||
            'Could not load subject performance. Please reload to retry.',
        );
        toast.error(error.response?.data?.message || 'Failed to load subject performance');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchPerformance(undefined, undefined, undefined, 'auto');
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  // Keep selected allocation tab visible in scrollable tablist
  useEffect(() => {
    if (!selectedClassId || !selectedSubjectId) return;
    const el = document.getElementById(`alloc-tab-${selectedClassId}-${selectedSubjectId}`);
    if (el) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [selectedClassId, selectedSubjectId]);

  const handleExamChange = (examId: string) => {
    if (loading) return;
    setSelectedExamId(examId);
    setQuickFilter('ALL');
    fetchPerformance(examId, selectedSubjectId || undefined, selectedClassId || undefined, compareExamId);
  };

  const handleCompareChange = (compareId: string) => {
    if (loading) return;
    setCompareExamId(compareId);
    fetchPerformance(selectedExamId || undefined, selectedSubjectId || undefined, selectedClassId || undefined, compareId);
  };

  const handleAllocationSelect = (classId: string, subjectId: string) => {
    if (loading) return;
    if (classId === selectedClassId && subjectId === selectedSubjectId) return;
    setSelectedClassId(classId);
    setSelectedSubjectId(subjectId);
    setQuickFilter('ALL');
    fetchPerformance(selectedExamId || undefined, subjectId, classId, compareExamId);
  };

  const handleAllocTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const list: any[] = data?.teacherAllocations || [];
    if (list.length === 0) return;
    const currentIndex = list.findIndex(
      (a) => a.classId === selectedClassId && a.subjectId === selectedSubjectId,
    );
    let nextIndex = -1;
    if (e.key === 'ArrowRight') nextIndex = (currentIndex + 1) % list.length;
    else if (e.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + list.length) % list.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = list.length - 1;
    if (nextIndex === -1) return;
    e.preventDefault();
    const target = list[nextIndex];
    const btn = document.getElementById(`alloc-tab-${target.classId}-${target.subjectId}`);
    btn?.focus();
  };

  const metrics = data?.subjectMetrics || {};
  const selectedSubject = data?.selectedSubject;
  const selectedClass = data?.selectedClass;
  const isJunior = selectedClass?.isJunior ?? false;
  const upcomingExam = data?.nextExam || null;

  const handleOpenTargetModal = (examId?: string) => {
    if (!data) return;
    const targetExamId = examId || data.nextExam?.id || data.selectedExam?.id;
    setTargetModalExamId(targetExamId);

    const isNext = Boolean(data.nextExam && targetExamId === data.nextExam.id);
    if (isNext) {
      if (data.nextExamTarget?.targetMeanPercentage !== null && data.nextExamTarget?.targetMeanPercentage !== undefined) {
        setTargetPercentageInput(String(data.nextExamTarget.targetMeanPercentage));
        setTargetNotesInput(data.nextExamTarget.notes || '');
      } else {
        const defaultTarget = metrics.averageScore
          ? Math.min(100, Math.round(metrics.averageScore + 2))
          : 65;
        setTargetPercentageInput(String(defaultTarget));
        setTargetNotesInput('');
      }
    } else {
      const existing = data.targetMean?.rawTargetPercentage ?? data.targetMean?.targetMeanPercentage;
      setTargetPercentageInput(existing !== null && existing !== undefined ? String(existing) : '');
      setTargetNotesInput(data.targetMean?.notes || '');
    }

    setShowTargetModal(true);
  };

  const handleSaveTargetMean = async () => {
    if (!selectedClassId || !selectedSubjectId || !targetModalExamId || !data) return;
    const targetVal = parseFloat(targetPercentageInput);
    if (isNaN(targetVal) || targetVal < 0 || targetVal > 100) {
      toast.error('Please enter a valid target mean percentage between 0 and 100');
      return;
    }

    setIsSavingTarget(true);
    try {
      const res = await apiClient.post(
        `/api/dos/subject-performance/${selectedClassId}/${selectedSubjectId}/target-mean`,
        {
          examId: targetModalExamId,
          targetMeanPercentage: targetVal,
          notes: targetNotesInput || undefined,
        },
      );

      if (res.data?.success) {
        const isNext = Boolean(data.nextExam && targetModalExamId === data.nextExam.id);
        toast.success(
          `Target mean for ${isNext ? data.nextExam.title : data.selectedExam.title} saved.`,
        );
        announce('Target mean saved.');
        setShowTargetModal(false);

        setData((prev: any) => {
          if (!prev) return prev;
          const computedPts = isJunior ? calculateJuniorPoints(targetVal, 100) : null;
          if (isNext) {
            return {
              ...prev,
              nextExamTarget: {
                targetMeanPercentage: targetVal,
                targetMeanPoints: computedPts,
                notes: targetNotesInput || null,
              },
            };
          }
          const avg = prev.subjectMetrics?.averageScore ?? 0;
          return {
            ...prev,
            targetMean: {
              ...prev.targetMean,
              targetMeanPercentage: targetVal,
              rawTargetPercentage: targetVal,
              targetMeanPoints: computedPts,
              isMet: avg >= targetVal,
              diffFromTarget: +(avg - targetVal).toFixed(1),
              notes: targetNotesInput || null,
            },
          };
        });
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save subject target mean');
    } finally {
      setIsSavingTarget(false);
    }
  };

  const activeAllocInfo = useMemo(() => {
    if (!data?.teacherAllocations) return null;
    return data.teacherAllocations.find(
      (a: any) => a.classId === selectedClassId && a.subjectId === selectedSubjectId,
    );
  }, [data?.teacherAllocations, selectedClassId, selectedSubjectId]);

  const counts = useMemo(() => {
    const list: any[] = data?.studentsMarksheet || [];
    const remedial = list.filter((s) => {
      if (s.isAbsent || s.isPending) return false;
      if (isJunior) return (s.points ?? 0) <= 4;
      return (s.marksObtained ?? 0) < 50 || s.rubric === 'BE';
    }).length;
    const top = list.filter((s) => {
      if (s.isAbsent || s.isPending) return false;
      if (isJunior) return (s.points ?? 0) >= 7;
      return (s.marksObtained ?? 0) >= 75 || s.rubric === 'EE';
    }).length;
    const dropped = list.filter(
      (s) => !s.isAbsent && !s.isPending && s.deltaMarks !== null && s.deltaMarks <= -3,
    ).length;
    return { all: list.length, remedial, top, dropped };
  }, [data?.studentsMarksheet, isJunior]);

  const filteredMarksheet = useMemo(() => {
    let list: any[] = data?.studentsMarksheet || [];
    if (quickFilter === 'NEEDS_ATTENTION') {
      list = list.filter((s) => {
        if (s.isAbsent || s.isPending) return false;
        if (isJunior) return (s.points ?? 0) <= 4;
        return (s.marksObtained ?? 0) < 50 || s.rubric === 'BE';
      });
    } else if (quickFilter === 'TOP_PERFORMERS') {
      list = list.filter((s) => {
        if (s.isAbsent || s.isPending) return false;
        if (isJunior) return (s.points ?? 0) >= 7;
        return (s.marksObtained ?? 0) >= 75 || s.rubric === 'EE';
      });
    } else if (quickFilter === 'DROPPED') {
      list = list.filter(
        (s) => !s.isAbsent && !s.isPending && s.deltaMarks !== null && s.deltaMarks <= -3,
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.studentName.toLowerCase().includes(q) ||
        (s.assessmentNumber && s.assessmentNumber.toLowerCase().includes(q)),
    );
  }, [data?.studentsMarksheet, quickFilter, searchQuery, isJunior]);

  const hasActiveFilters = searchQuery.trim() !== '' || quickFilter !== 'ALL';

  const resetFilters = () => {
    setSearchQuery('');
    setQuickFilter('ALL');
    announce('Filters cleared.');
  };

  if (loading && !data) {
    return <SubjectPerformanceSkeleton />;
  }

  if (!loading && accessDeniedMessage && !data) {
    return (
      <div className="workspace-page pb-6">
        <WorkspaceHeader
          icon={BookOpen}
          title="My Subject Results"
          description="Track your subject performance, targets, and learner progress."
        />
        <div className="workspace-panel mx-auto max-w-xl p-6 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            No Subject Allocations Found
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {accessDeniedMessage}
          </p>
        </div>
      </div>
    );
  }

  if (!loading && data && !data.selectedExam) {
    return (
      <div className="workspace-page pb-6">
        <p role="status" className="sr-only">
          {statusMessage}
        </p>
        <WorkspaceHeader
          icon={BookOpen}
          title="My Subject Results"
          description="Track your subject performance, targets, and learner progress."
        >
          <button
            type="button"
            disabled={loading}
            onClick={() => fetchPerformance(undefined, undefined, undefined, 'auto', true)}
            className="workspace-button-secondary"
            aria-label="Refresh subject results"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </WorkspaceHeader>
        <div className="workspace-panel mx-auto max-w-xl p-8 text-center space-y-2.5">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
            {data.pendingExam ? (
              <Clock className="h-5 w-5 text-amber-500" aria-hidden="true" />
            ) : (
              <Lock className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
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
      </div>
    );
  }

  const targetDisplay = upcomingExam
    ? data?.nextExamTarget?.targetMeanPercentage
    : data?.targetMean?.wasSetBeforeExamStarted
      ? data?.targetMean?.targetMeanPercentage
      : null;

  const meanRubricCode =
    metrics.totalSat > 0
      ? isJunior
        ? (metrics.juniorPointsAvg ?? 0) >= 7
          ? 'EE'
          : (metrics.juniorPointsAvg ?? 0) >= 5
            ? 'ME'
            : (metrics.juniorPointsAvg ?? 0) >= 3
              ? 'AE'
              : 'BE'
        : (metrics.averageScore ?? 0) >= 75
          ? 'EE'
          : (metrics.averageScore ?? 0) >= 50
            ? 'ME'
            : (metrics.averageScore ?? 0) >= 30
              ? 'AE'
              : 'BE'
      : null;

  const rubricPct = metrics.rubricPercentages || { EE: 0, ME: 0, AE: 0, BE: 0 };

  const filterOptions: Array<[QuickFilter, string]> = [
    ['ALL', `All (${counts.all})`],
    ['NEEDS_ATTENTION', `Needs attention (${counts.remedial})`],
    ['TOP_PERFORMERS', `Top performers (${counts.top})`],
  ];
  if (counts.dropped > 0) {
    filterOptions.push(['DROPPED', `Dropped (${counts.dropped})`]);
  }

  const isNextModal = Boolean(data?.nextExam && targetModalExamId === data.nextExam.id);
  const modalExam = isNextModal ? data?.nextExam : data?.selectedExam;
  const isModalExamStarted = Boolean(modalExam?.hasStarted);

  return (
    <div className="workspace-page pb-6">
      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      <WorkspaceHeader
        icon={BookOpen}
        title="My Subject Results"
        description="Track your subject performance, targets, and learner progress."
      >
        <button
          type="button"
          disabled={loading || !data}
          onClick={() => handleOpenTargetModal(upcomingExam ? upcomingExam.id : data?.selectedExam?.id)}
          className="workspace-button-secondary"
        >
          <Target className="h-4 w-4" aria-hidden="true" />
          <span>
            {targetDisplay !== null && targetDisplay !== undefined
              ? `Target: ${targetDisplay}%`
              : 'Set target'}
          </span>
        </button>

        <button
          type="button"
          disabled={loading}
          onClick={() =>
            fetchPerformance(
              selectedExamId || undefined,
              selectedSubjectId || undefined,
              selectedClassId || undefined,
              compareExamId,
              true,
            )
          }
          className="workspace-button-secondary"
          aria-label="Refresh subject results"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </WorkspaceHeader>

      <div className="space-y-3.5">
        {/* Unified Control, Switcher & Quiet Summary Strip */}
        <section className="workspace-panel overflow-hidden p-0">
          <div className="space-y-3 p-3.5 sm:p-4">
            {/* Row 1: Selectors + Badges */}
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
                <label className="min-w-0 space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Examination
                  <select
                    aria-label="Examination"
                    className="workspace-input block w-full font-normal normal-case tracking-normal"
                    value={selectedExamId}
                    disabled={loading || !(data?.examsList?.length > 0)}
                    onChange={(e) => handleExamChange(e.target.value)}
                  >
                    {(data?.examsList || []).map((exam: any) => (
                      <option key={exam.id} value={exam.id}>
                        {exam.title} · {exam.termName}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="min-w-0 space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Compare with
                  <select
                    aria-label="Compare with baseline examination"
                    className="workspace-input block w-full font-normal normal-case tracking-normal"
                    value={compareExamId}
                    disabled={loading}
                    onChange={(e) => handleCompareChange(e.target.value)}
                  >
                    <option value="auto">Auto (Preceding exam)</option>
                    <option value="none">No comparison</option>
                    {(data?.examsList || [])
                      .filter((e: any) => e.id !== selectedExamId)
                      .map((exam: any) => (
                        <option key={exam.id} value={exam.id}>
                          {exam.title}
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 text-[11px] lg:border-t-0 lg:pb-2 lg:pt-0 dark:border-slate-800">
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
                  {isJunior ? '8-Point Scale' : '4-Tier Rubric'}
                </span>
                {metrics.submissionStatus && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold capitalize ${
                      metrics.submissionStatus === 'LOCKED' || metrics.submissionStatus === 'SUBMITTED'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : metrics.submissionStatus === 'DRAFT'
                          ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300'
                          : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300'
                    }`}
                  >
                    {metrics.submissionStatus === 'LOCKED' && (
                      <Lock className="h-3 w-3" aria-hidden="true" />
                    )}
                    {String(metrics.submissionStatus).toLowerCase()}
                  </span>
                )}
                {data?.selectedExam?.status === 'LOCKED' && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Concluded
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Row 2: Scrollable Allocation Tablist */}
          {data?.teacherAllocations && data.teacherAllocations.length > 0 && (
            <div className="border-t border-slate-100 px-2 sm:px-3 dark:border-slate-800">
              <div
                role="tablist"
                aria-label="Your allocated classes and subjects"
                className="workspace-subject-tablist"
                onKeyDown={handleAllocTabKeyDown}
                {...({ focusgroup: 'tablist nomemory' } as any)}
              >
                {data.teacherAllocations.map((alloc: any) => {
                  const isSelected =
                    alloc.classId === selectedClassId && alloc.subjectId === selectedSubjectId;
                  return (
                    <button
                      key={alloc.allocationId}
                      type="button"
                      role="tab"
                      id={`alloc-tab-${alloc.classId}-${alloc.subjectId}`}
                      aria-selected={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => handleAllocationSelect(alloc.classId, alloc.subjectId)}
                      className="workspace-subject-tab inline-flex items-center gap-1.5"
                      {...(isSelected ? ({ focusgroupstart: '' } as any) : {})}
                    >
                      <span>
                        {alloc.className} · {alloc.subjectCode}
                      </span>
                      {alloc.hasMarks && (
                        <span className="tabular-nums text-[11px] opacity-75">
                          {alloc.isJunior ? `${alloc.juniorPointsAvg} pts` : `${alloc.averageScore}%`}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Row 3: Compact Inline Metrics */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-[#091326]/50">
            <div className="inline-flex items-center gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                Mean
              </span>
              {metrics.totalSat > 0 ? (
                <>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {isJunior ? `${metrics.juniorPointsAvg} pts` : `${metrics.averageScore}%`}
                  </span>
                  {meanRubricCode && (
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${rubricBadgeCls(meanRubricCode)}`}
                    >
                      {meanRubricCode}
                    </span>
                  )}
                  {metrics.deltaScore !== null && metrics.deltaScore !== undefined && (
                    <span
                      className={`text-[11px] font-medium tabular-nums ${
                        metrics.deltaScore > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : metrics.deltaScore < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {metrics.deltaScore > 0 ? '+' : ''}
                      {metrics.deltaScore}%
                    </span>
                  )}
                </>
              ) : (
                <span className="text-slate-400">No marks</span>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                Proficiency
              </span>
              <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {metrics.totalSat > 0 ? `${metrics.proficiencyRate}%` : '—'}
              </span>
              {metrics.totalSat > 0 && (
                <span className="text-[11px] text-slate-400">
                  ({isJunior ? '5+ pts' : 'EE + ME'})
                </span>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                Candidacy
              </span>
              <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {metrics.totalSat ?? 0}/{metrics.totalEnrolled ?? 0} sat
              </span>
              {(metrics.absentCount ?? 0) > 0 && metrics.totalSat > 0 && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  · {metrics.absentCount} absent
                </span>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                Target
              </span>
              {data?.targetMean?.wasSetBeforeExamStarted &&
              data?.targetMean?.targetMeanPercentage !== null ? (
                <>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {data.targetMean.targetMeanPercentage}%
                  </span>
                  {data.targetMean.isMet !== null && (
                    <span
                      className={`text-[11px] font-medium tabular-nums ${
                        data.targetMean.isMet
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {data.targetMean.isMet
                        ? 'Met'
                        : `${data.targetMean.diffFromTarget}%`}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-slate-400">Not set</span>
              )}
            </div>

            {metrics.totalSat > 0 && (
              <div
                className="ml-auto inline-flex items-center gap-2"
                title={`EE ${rubricPct.EE}% · ME ${rubricPct.ME}% · AE ${rubricPct.AE}% · BE ${rubricPct.BE}%`}
              >
                <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                  Spread
                </span>
                <div className="flex h-2 w-28 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  {rubricPct.EE > 0 && (
                    <div
                      className="h-full bg-emerald-500"
                      style={{ width: `${rubricPct.EE}%` }}
                    />
                  )}
                  {rubricPct.ME > 0 && (
                    <div
                      className="h-full bg-sky-500"
                      style={{ width: `${rubricPct.ME}%` }}
                    />
                  )}
                  {rubricPct.AE > 0 && (
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${rubricPct.AE}%` }}
                    />
                  )}
                  {rubricPct.BE > 0 && (
                    <div
                      className="h-full bg-rose-500"
                      style={{ width: `${rubricPct.BE}%` }}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
          {(data?.pendingAllocationsCount ?? 0) > 0 && (
            <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {data.pendingAllocationsCount} other allocated{' '}
              {data.pendingAllocationsCount === 1 ? 'class is' : 'classes are'} awaiting Class Teacher forwarding.
            </p>
          )}
        </section>

        {/* Learner Results Table Panel */}
        <section className="workspace-panel overflow-hidden p-0">
          <div className="flex flex-col gap-2.5 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div
              role="group"
              aria-label="Filter learners"
              className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900/60"
            >
              {filterOptions.map(([value, label]) => {
                const active = quickFilter === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setQuickFilter(value);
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

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <label className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search learner or assessment number"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Learner or assessment no.…"
                  className="workspace-input w-full pl-9 sm:w-56"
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
          ) : filteredMarksheet.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              <p>
                {data?.studentsMarksheet?.length
                  ? 'No learners match the selected filter.'
                  : 'No learners found for this subject.'}
              </p>
              {hasActiveFilters && (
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
            <div className="subject-results-table-wrap">
              <table className="subject-results-table">
                <thead>
                  <tr>
                    <th scope="col" className="w-20 text-center">
                      Rank
                    </th>
                    <th scope="col" className="text-left">
                      Learner
                    </th>
                    <th scope="col" className="w-28 text-center">
                      Score
                    </th>
                    <th scope="col" className="w-28 text-center">
                      vs Prev
                    </th>
                    <th scope="col" className="w-40 text-left">
                      Rating
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMarksheet.map((student: any) => (
                    <tr key={student.studentId}>
                      <td className="whitespace-nowrap text-center font-mono text-xs tabular-nums">
                        {student.isPending || student.isAbsent ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-100">
                            <span>#{student.rank}</span>
                            {student.deltaRank !== null && student.deltaRank !== 0 && (
                              <span
                                className={`text-[10px] ${
                                  student.deltaRank > 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                                title={`Rank change: ${student.deltaRank > 0 ? '+' : ''}${student.deltaRank}`}
                              >
                                {student.deltaRank > 0
                                  ? `▲${student.deltaRank}`
                                  : `▼${Math.abs(student.deltaRank)}`}
                              </span>
                            )}
                          </span>
                        )}
                      </td>

                      <th scope="row">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {student.studentName}
                        </div>
                        <div className="font-mono text-[11px] font-normal text-slate-400">
                          {student.assessmentNumber || '—'}
                        </div>
                      </th>

                      <td className="whitespace-nowrap text-center tabular-nums">
                        {student.isPending ? (
                          <span className="text-slate-400">—</span>
                        ) : student.isAbsent ? (
                          <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                            ABS
                          </span>
                        ) : (
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {student.marksObtained}%
                          </span>
                        )}
                      </td>

                      <td className="whitespace-nowrap text-center tabular-nums">
                        {!student.isPending && !student.isAbsent && student.deltaMarks !== null ? (
                          <span
                            className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                              student.deltaMarks > 0
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : student.deltaMarks < 0
                                  ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300'
                                  : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400'
                            }`}
                          >
                            {student.deltaMarks > 0 ? '+' : ''}
                            {student.deltaMarks}%
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap">
                        {student.isPending || student.isAbsent ? (
                          <span className="text-slate-400">—</span>
                        ) : isJunior ? (
                          <div className="inline-flex items-center gap-1.5 text-xs">
                            <span className="rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300">
                              {student.points} pts
                            </span>
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {student.pointsLabel?.split('·')[1]?.trim() || ''}
                            </span>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 text-xs">
                            <span
                              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${rubricBadgeCls(student.rubric)}`}
                            >
                              {student.rubric}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {student.rubricLabel}
                            </span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Target Mean Modal */}
      <Modal
        isOpen={showTargetModal}
        onClose={() => {
          if (!isSavingTarget) setShowTargetModal(false);
        }}
        title="Subject Target Mean"
      >
        <div className="space-y-4">
          {data?.nextExam && (
            <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs dark:border-slate-800 dark:bg-slate-900/60">
              <button
                type="button"
                onClick={() => handleOpenTargetModal(data.nextExam.id)}
                className={`flex-1 rounded-md px-2 py-1.5 font-medium transition-colors cursor-pointer ${
                  isNextModal
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#13274c] dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Next ({data.nextExam.title.replace(' Examination', '')})
              </button>
              <button
                type="button"
                onClick={() => handleOpenTargetModal(data.selectedExam.id)}
                className={`flex-1 rounded-md px-2 py-1.5 font-medium transition-colors cursor-pointer ${
                  !isNextModal
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#13274c] dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Current ({data.selectedExam.title.replace(' Examination', '')})
              </button>
            </div>
          )}

          {isModalExamStarted ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Examination has started (locked)</p>
                <p className="mt-0.5 opacity-90">
                  Target means can only be set or edited before an examination begins.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300">
              <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Upcoming: <strong>{modalExam?.title}</strong>
                {modalExam?.startDate ? ` (starts ${modalExam.startDate})` : ''}
              </span>
            </div>
          )}

          <p className="text-xs text-slate-600 dark:text-slate-400">
            Target percentage for{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {activeAllocInfo?.subjectName || selectedSubject?.name}
            </strong>{' '}
            in{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {activeAllocInfo?.className || selectedClass?.name}
            </strong>
            .
          </p>

          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Target Mean Percentage (%)
              </span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                disabled={isModalExamStarted}
                value={targetPercentageInput}
                onChange={(e) => setTargetPercentageInput(e.target.value)}
                placeholder="e.g. 68.0"
                className="workspace-input block w-full font-semibold tabular-nums"
              />
            </label>

            {!isModalExamStarted && (
              <div className="flex flex-wrap gap-1.5">
                {[60, 65, 70, 75].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTargetPercentageInput(String(preset))}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:border-sky-700 dark:hover:text-sky-300 cursor-pointer"
                  >
                    {preset}% ({preset >= 75 ? 'EE' : 'ME'})
                  </button>
                ))}
              </div>
            )}

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Notes / Strategy (Optional)
              </span>
              <textarea
                rows={2}
                disabled={isModalExamStarted}
                value={targetNotesInput}
                onChange={(e) => setTargetNotesInput(e.target.value)}
                placeholder="Brief plan for reaching this target…"
                className="workspace-input block w-full resize-none text-xs"
              />
            </label>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              className="workspace-button-secondary"
              disabled={isSavingTarget}
              onClick={() => setShowTargetModal(false)}
            >
              {isModalExamStarted ? 'Close' : 'Cancel'}
            </button>
            {!isModalExamStarted && (
              <button
                type="button"
                className="workspace-button-primary"
                disabled={isSavingTarget}
                onClick={handleSaveTargetMean}
              >
                {isSavingTarget ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Save target</span>
              </button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

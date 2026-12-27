import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Award,
  CheckCircle2,
  AlertCircle,
  Search,
  RefreshCw,
  Sparkles,
  Lock,
  ChevronRight,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { isJuniorSecondaryClass, isSubjectTeacherClass } from '@school/shared/types';
import { ExamMarkingAllocationSlideOver } from './ExamMarkingAllocationSlideOver';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';

type LevelFilter = 'ALL' | 'UPPER_PRIMARY' | 'JUNIOR_SECONDARY';

export const MarkingAllocationView: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [markingList, setMarkingList] = useState<any[]>([]);
  const [exams, setExams] = useState<any[]>([]);
  const [subjectsList, setSubjectsList] = useState<any[]>([]);
  const [classesList, setClassesList] = useState<any[]>([]);
  const [teachersList, setTeachersList] = useState<any[]>([]);

  // Filters
  const [searchGrade, setSearchGrade] = useState('');
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('ALL');
  const [selectedExamId, setSelectedExamId] = useState('');
  const [autoAssigning, setAutoAssigning] = useState(false);
  const [autoAssignPrompt, setAutoAssignPrompt] = useState<{
    classId?: string;
    label: string;
    existingCount: number;
  } | null>(null);

  // Deep-linkable Slide-Over URL search params
  const [searchParams, setSearchParams] = useSearchParams();
  const activeClassId = searchParams.get('classId');

  const announce = (message: string) => {
    setStatusMessage('');
    requestAnimationFrame(() => setStatusMessage(message));
  };

  const fetchData = async (showLoading = false, notify = false) => {
    setLoadError(null);
    try {
      if (showLoading) {
        setLoading(true);
      } else if (notify) {
        setRefreshing(true);
      }
      const [mrkRes, exRes, sbRes, clsRes, stfRes] = await Promise.all([
        apiClient.get('/api/academic-allocations/marking'),
        apiClient.get('/api/exams'),
        apiClient.get('/api/subjects'),
        apiClient.get('/api/admissions/classes'),
        apiClient.get('/api/staff'),
      ]);

      const staffData = stfRes.data.data;
      setMarkingList(mrkRes.data.data || []);
      setExams(exRes.data.data || []);
      setSubjectsList(sbRes.data.data || []);
      setClassesList(clsRes.data.data || []);
      setTeachersList(Array.isArray(staffData) ? staffData : (staffData?.staff || []));
      if (notify) {
        announce('Marking allocations refreshed.');
      }
    } catch (error: any) {
      setLoadError(error.response?.data?.message || 'Failed to load marking allocations');
    } finally {
      if (showLoading) setLoading(false);
      if (notify) setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData(true);
  }, []);

  // Determine active exam (selected by user, else APPROVED -> DRAFT -> LOCKED)
  const activeExam = useMemo(() => {
    if (exams.length === 0) return null;
    if (selectedExamId) {
      const chosen = exams.find((e: any) => (e.exam?.id || e.id) === selectedExamId);
      if (chosen) return chosen;
    }
    const approved = exams.find((e: any) => (e.exam?.status || e.status) === 'APPROVED');
    const draft = exams.find((e: any) => (e.exam?.status || e.status) === 'DRAFT');
    return approved || draft || exams[0];
  }, [exams, selectedExamId]);

  const activeExamStatus = activeExam?.exam?.status || activeExam?.status || '';
  const isExamLocked = !activeExam || activeExamStatus === 'LOCKED';
  const hasActiveExams = exams.some((e: any) => (e.exam?.status || e.status) === 'APPROVED');

  const activeExamId = activeExam?.exam?.id || activeExam?.id || '';
  const activeExamName =
    activeExam?.exam?.title ||
    activeExam?.exam?.name ||
    activeExam?.title ||
    activeExam?.name ||
    'No Examination';

  const excludedClassIds: string[] = Array.isArray(activeExam?.exam?.excludedClassIds)
    ? activeExam.exam.excludedClassIds
    : [];

  // Open slide-over for a grade
  const handleOpenSlideOver = (classId: string) => {
    const newParams = new URLSearchParams(searchParams);
    newParams.set('classId', classId);
    setSearchParams(newParams);
  };

  // Close slide-over
  const handleCloseSlideOver = () => {
    const newParams = new URLSearchParams(searchParams);
    newParams.delete('classId');
    setSearchParams(newParams);
  };

  // Assign examiner handler (with optimistic update and seamless reassignment)
  const handleAssignExaminer = async (
    classId: string,
    subjectId: string,
    teacherId: string,
    previousAllocationId?: string
  ) => {
    if (!activeExamId) {
      toast.error('No active examination found');
      return;
    }
    if (isExamLocked) {
      toast.error("This examination's results have been deployed and cannot be modified.");
      return;
    }

    const prevMarkingList = markingList;
    const targetTeacher = teachersList.find((t) => t.id === teacherId);
    const targetSubject = subjectsList.find((s) => s.id === subjectId);
    const targetClassRow = classesList.find((c) => (c.class?.id || c.id) === classId);
    const targetClass = targetClassRow?.class || targetClassRow;

    const existingIndex = prevMarkingList.findIndex(
      (m) =>
        (m.class?.id || m.classId) === classId &&
        (m.subject?.id || m.subjectId) === subjectId &&
        (m.exam?.id || m.examId) === activeExamId
    );

    const existingAlloc = existingIndex >= 0 ? prevMarkingList[existingIndex] : null;
    const existingAllocId =
      previousAllocationId ||
      existingAlloc?.allocation?.id ||
      existingAlloc?.id;

    const tempId = existingAllocId || `temp-${Date.now()}`;

    const optimisticRecord = {
      allocation: {
        id: tempId,
        examId: activeExamId,
        subjectId,
        classId,
        teacherId,
      },
      exam: activeExam?.exam || activeExam,
      subject: targetSubject || { id: subjectId, name: 'Subject', code: '', levelCategory: '' },
      class: targetClass || { id: classId, name: 'Class', levelCategory: '' },
      teacher: {
        id: teacherId,
        firstName: targetTeacher?.firstName || 'Assigned',
        lastName: targetTeacher?.lastName || 'Teacher',
        email: targetTeacher?.email || '',
      },
    };

    const nextMarking = [...prevMarkingList];
    if (existingIndex >= 0) {
      nextMarking[existingIndex] = optimisticRecord;
    } else {
      nextMarking.push(optimisticRecord);
    }

    setMarkingList(nextMarking);

    try {
      await apiClient.post('/api/academic-allocations/marking', {
        examId: activeExamId,
        subjectId,
        classId,
        teacherId,
      });

      const teacherLabel = targetTeacher
        ? `${targetTeacher.firstName} ${targetTeacher.lastName}`
        : 'Examiner';
      const subjectLabel = targetSubject?.name || 'Subject';

      toast.success(`${subjectLabel}: Assigned to ${teacherLabel}`, { autoClose: 1500 });
      announce(`${subjectLabel} assigned to ${teacherLabel}.`);

      await fetchData(false);
    } catch (err: any) {
      setMarkingList(prevMarkingList);
      toast.error(err.response?.data?.message || 'Failed to assign examiner');
      throw err;
    }
  };

  // Remove examiner handler (with optimistic update)
  const handleRemoveExaminer = async (allocationId: string) => {
    if (isExamLocked) {
      toast.error("This examination's results have been deployed and cannot be modified.");
      return;
    }
    const prevMarkingList = markingList;
    const targetAlloc = prevMarkingList.find(
      (m) => (m.allocation?.id || m.id) === allocationId
    );

    setMarkingList((prev) =>
      prev.filter((m) => (m.allocation?.id || m.id) !== allocationId)
    );

    try {
      await apiClient.delete(`/api/academic-allocations/marking/${allocationId}`);
      const subjectLabel = targetAlloc?.subject?.name || 'Subject';
      toast.info(`${subjectLabel}: Examiner allocation removed`, { autoClose: 1500 });
      announce(`${subjectLabel} examiner allocation removed.`);
      await fetchData(false);
    } catch (err: any) {
      setMarkingList(prevMarkingList);
      toast.error(err.response?.data?.message || 'Failed to remove allocation');
      throw err;
    }
  };

  const executeAutoAssign = async (targetClassId: string | undefined, overwrite: boolean) => {
    if (!activeExamId || isExamLocked || autoAssigning) return;
    setAutoAssigning(true);
    setAutoAssignPrompt(null);
    try {
      const res = await apiClient.post('/api/academic-allocations/marking/auto-assign', {
        examId: activeExamId,
        classId: targetClassId,
        overwrite,
      });
      const summary = res.data?.message || 'Auto-assignment completed.';
      const result = res.data?.data;
      if (result?.skippedOnLeave > 0) {
        const leaveNames = (result.onLeaveDetails || [])
          .slice(0, 3)
          .map((d: any) => `${d.teacherName} (${d.className} ${d.subjectName})`)
          .join(', ');
        toast.warning(
          `${summary}${leaveNames ? ` — On leave: ${leaveNames}${result.onLeaveDetails.length > 3 ? '…' : ''}` : ''}`,
          { autoClose: 6000 }
        );
      } else {
        toast.success(summary, { autoClose: 4500 });
      }
      announce(summary);
      await fetchData(false);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to auto-assign subject teachers');
    } finally {
      setAutoAssigning(false);
    }
  };

  const triggerAutoAssign = (targetClassId?: string) => {
    if (!activeExamId || isExamLocked || autoAssigning) return;
    const existingCount = markingList.filter((m) => {
      const cId = m.class?.id || m.classId;
      const exId = m.exam?.id || m.examId;
      if (exId !== activeExamId) return false;
      if (targetClassId) return cId === targetClassId;
      return isSubjectTeacherClass(m.class) && !excludedClassIds.includes(cId);
    }).length;
    if (existingCount > 0) {
      const clsRow = targetClassId
        ? classesList.find((c) => (c.class?.id || c.id) === targetClassId)
        : null;
      const clsName = clsRow?.class?.name || clsRow?.name || 'this class';
      setAutoAssignPrompt({
        classId: targetClassId,
        label: targetClassId ? clsName : activeExamName,
        existingCount,
      });
      return;
    }
    void executeAutoAssign(targetClassId, false);
  };

  const eligibleUpperClasses = useMemo(
    () =>
      classesList.filter((c) => {
        const cls = c.class || c;
        return isSubjectTeacherClass(cls) && !excludedClassIds.includes(cls.id);
      }),
    [classesList, excludedClassIds],
  );

  const upperPrimaryCount = useMemo(
    () =>
      eligibleUpperClasses.filter((c) => !isJuniorSecondaryClass(c.class || c)).length,
    [eligibleUpperClasses],
  );

  const juniorSecondaryCount = useMemo(
    () =>
      eligibleUpperClasses.filter((c) => isJuniorSecondaryClass(c.class || c)).length,
    [eligibleUpperClasses],
  );

  const filteredUpperClasses = useMemo(() => {
    const q = searchGrade.trim().toLowerCase();
    return eligibleUpperClasses.filter((c) => {
      const cls = c.class || c;
      const isJunior = isJuniorSecondaryClass(cls);
      if (levelFilter === 'UPPER_PRIMARY' && isJunior) return false;
      if (levelFilter === 'JUNIOR_SECONDARY' && !isJunior) return false;
      if (q && !String(cls.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [eligibleUpperClasses, levelFilter, searchGrade]);

  const excludedClassNames = useMemo(
    () =>
      classesList
        .map((c) => c.class || c)
        .filter((cls) => excludedClassIds.includes(cls.id))
        .map((cls) => cls.name),
    [classesList, excludedClassIds],
  );

  // Overall metrics for Upper Primary & Junior Secondary
  const totalUpperSubjects = useMemo(() => {
    let count = 0;
    eligibleUpperClasses.forEach((c) => {
      const cls = c.class || c;
      count += subjectsList.filter((s) => s.levelCategory === cls.levelCategory).length;
    });
    return count;
  }, [eligibleUpperClasses, subjectsList]);

  const allocatedUpperSubjects = useMemo(() => {
    if (!activeExamId) return 0;
    return markingList.filter((m) => {
      const cls = m.class;
      const clsId = cls?.id || m.classId;
      const exId = m.exam?.id || m.examId;
      return isSubjectTeacherClass(cls) && exId === activeExamId && !excludedClassIds.includes(clsId);
    }).length;
  }, [markingList, activeExamId, excludedClassIds]);

  const overallPercent =
    totalUpperSubjects > 0
      ? Math.round((allocatedUpperSubjects / totalUpperSubjects) * 100)
      : 0;
  const isOverallComplete =
    totalUpperSubjects > 0 && allocatedUpperSubjects >= totalUpperSubjects;

  const examStatusBadge =
    activeExamStatus === 'APPROVED'
      ? {
          label: 'Published',
          cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
          locked: false,
        }
      : activeExamStatus === 'LOCKED'
        ? {
            label: 'Results deployed',
            cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
            locked: true,
          }
        : {
            label: activeExamStatus === 'DRAFT' ? 'Draft' : 'Standby',
            cls: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300',
            locked: false,
          };

  const hasFilters = Boolean(searchGrade.trim()) || levelFilter !== 'ALL';

  if (loadError && !loading) {
    return <RequestError message={loadError} onRetry={() => fetchData(true)} />;
  }

  return (
    <PageLoadingWrapper
      isLoading={loading}
      title="Marking Allocations"
      subtitle="Loading examiner assignments, paper schedules, and marking quotas..."
      icon={Award}
    >
      <div className="workspace-page pb-6">
        <p role="status" className="sr-only">
          {statusMessage}
        </p>

        <WorkspaceHeader
          icon={Award}
          title="Marking Allocations"
          description="Assign specialist examiners for Upper Primary and Junior Secondary papers (Grades 4–9)."
        >
          <button
            type="button"
            className="workspace-button-secondary"
            disabled={loading || refreshing}
            onClick={() => void fetchData(false, true)}
            aria-label="Refresh marking allocations"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          {!isExamLocked && Boolean(activeExamId) && (
            <button
              type="button"
              className="workspace-button-primary"
              disabled={autoAssigning}
              onClick={() => triggerAutoAssign()}
              title="Automatically assign each active qualified subject teacher to the papers they teach"
            >
              <Sparkles
                className={`h-4 w-4 ${autoAssigning ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>
                {autoAssigning ? 'Auto-Assigning...' : 'Auto-Assign Subject Teachers'}
              </span>
            </button>
          )}
        </WorkspaceHeader>

        <div className="space-y-3.5">
          {/* Unified Context & Progress Strip */}
          <section
            className="workspace-panel p-3.5 sm:p-4"
            aria-label="Examination marking allocation overview"
          >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <label className="block w-full min-w-0 max-w-md space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Examination
                <select
                  aria-label="Examination"
                  value={activeExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  disabled={exams.length === 0}
                  className="workspace-input block w-full font-normal normal-case tracking-normal"
                >
                  {exams.length === 0 && <option value="">No examinations</option>}
                  {exams.map((row: any) => {
                    const ex = row.exam || row;
                    const term = row.term || {};
                    const title = ex.title || ex.name || 'Examination';
                    const statusTag =
                      ex.status === 'LOCKED'
                        ? 'Deployed'
                        : ex.status === 'APPROVED'
                          ? 'Published'
                          : 'Draft';
                    const yr = term.year || ex.academicYear;
                    const termLabel = term.termNumber
                      ? `Term ${term.termNumber}`
                      : term.name;
                    const label =
                      yr && termLabel
                        ? `${title} · ${yr} / ${termLabel}`
                        : `${title} (${statusTag})`;
                    return (
                      <option key={ex.id} value={ex.id}>
                        {label}
                      </option>
                    );
                  })}
                </select>
              </label>

              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                {activeExam && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${examStatusBadge.cls}`}
                  >
                    {examStatusBadge.locked && (
                      <Lock className="h-3 w-3" aria-hidden="true" />
                    )}
                    {examStatusBadge.label}
                  </span>
                )}
                <span className="tabular-nums text-slate-600 dark:text-slate-300">
                  {allocatedUpperSubjects} of {totalUpperSubjects} papers allocated
                </span>
                <span className="tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {overallPercent}%
                </span>
              </div>
            </div>

            <progress
              className="workspace-progress mt-3"
              value={allocatedUpperSubjects}
              max={Math.max(totalUpperSubjects, 1)}
              data-complete={isOverallComplete ? 'true' : undefined}
              aria-label="Overall examiner allocation progress"
            />

            {(excludedClassNames.length > 0 ||
              activeExamStatus === 'LOCKED' ||
              (!hasActiveExams && activeExamStatus === 'DRAFT')) && (
              <div className="mt-3 flex flex-col gap-1.5">
                {excludedClassNames.length > 0 && (
                  <p className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Excluded from {activeExamName} (national exams):{' '}
                      {excludedClassNames.join(', ')}
                    </span>
                  </p>
                )}

                {activeExamStatus === 'LOCKED' && (
                  <p className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-300">
                    <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Results for {activeExamName} have been deployed. Examiner allocations
                      are read-only.
                    </span>
                  </p>
                )}

                {!hasActiveExams && activeExamStatus === 'DRAFT' && (
                  <p className="flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/70 px-2.5 py-1.5 text-xs text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Draft examination selected — you can prepare examiner allocations before
                      publishing.
                    </span>
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Container-Responsive Grade Table */}
          <section className="workspace-panel overflow-hidden p-0">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 dark:border-[#162b4d] sm:flex-row sm:items-center sm:justify-between">
              <div
                className="inline-flex w-fit flex-wrap items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-[#162b4d] dark:bg-[#081224]"
                role="group"
                aria-label="Filter grades by level"
              >
                {(
                  [
                    { key: 'ALL', label: `All (${eligibleUpperClasses.length})` },
                    { key: 'UPPER_PRIMARY', label: `Upper Primary (${upperPrimaryCount})` },
                    {
                      key: 'JUNIOR_SECONDARY',
                      label: `Junior Secondary (${juniorSecondaryCount})`,
                    },
                  ] as const
                ).map((tab) => {
                  const active = levelFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setLevelFilter(tab.key)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-[#0f2042] dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:flex-initial">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchGrade}
                    onChange={(e) => setSearchGrade(e.target.value)}
                    placeholder="Search grade…"
                    aria-label="Search grade"
                    className="workspace-input h-8 w-full pl-8 text-xs sm:w-56"
                  />
                </div>
                {hasFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchGrade('');
                      setLevelFilter('ALL');
                    }}
                    className="rounded-lg px-2 py-1 text-xs font-medium text-sky-600 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/40 cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="marking-alloc-table-wrap">
              <table className="marking-alloc-table">
                <thead>
                  <tr>
                    <th scope="col" className="text-left">
                      Grade
                    </th>
                    <th scope="col" className="text-left">
                      Papers
                    </th>
                    <th scope="col" className="text-left">
                      Coverage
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
                  {filteredUpperClasses.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                      >
                        No matching Upper Primary or Junior Secondary grades found.
                      </td>
                    </tr>
                  ) : (
                    filteredUpperClasses.map((cRow) => {
                      const cls = cRow.class || cRow;
                      const isJunior = isJuniorSecondaryClass(cls);
                      const levelLabel = isJunior ? 'Junior Secondary' : 'Upper Primary';

                      const classSubjects = subjectsList.filter(
                        (s) => s.levelCategory === cls.levelCategory,
                      );
                      const totalCount = classSubjects.length;

                      const classAllocations = markingList.filter((m) => {
                        const cId = m.class?.id || m.classId;
                        const exId = m.exam?.id || m.examId;
                        return cId === cls.id && exId === activeExamId;
                      });
                      const allocatedCount = classAllocations.length;
                      const pendingCount = Math.max(0, totalCount - allocatedCount);
                      const isComplete = totalCount > 0 && allocatedCount >= totalCount;
                      const percent =
                        totalCount > 0 ? Math.round((allocatedCount / totalCount) * 100) : 0;
                      const isCurrentActive = activeClassId === cls.id;

                      return (
                        <tr
                          key={cls.id}
                          className={
                            isCurrentActive
                              ? 'bg-sky-50/60 dark:bg-sky-950/25'
                              : undefined
                          }
                        >
                          <th scope="row">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {cls.name}
                              </span>
                              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-400">
                                {levelLabel}
                              </span>
                            </div>
                          </th>

                          <td>
                            <span className="tabular-nums text-xs text-slate-700 dark:text-slate-300">
                              {totalCount} {totalCount === 1 ? 'paper' : 'papers'}
                            </span>
                          </td>

                          <td>
                            <div className="flex items-center justify-end gap-2.5 sm:justify-start">
                              <progress
                                className="workspace-progress w-20 shrink-0 sm:w-24"
                                value={allocatedCount}
                                max={Math.max(totalCount, 1)}
                                data-complete={isComplete ? 'true' : undefined}
                                aria-label={`${cls.name} examiner coverage`}
                              />
                              <span className="tabular-nums text-xs font-medium text-slate-700 dark:text-slate-300">
                                {allocatedCount}/{totalCount} ({percent}%)
                              </span>
                            </div>
                          </td>

                          <td>
                            {isComplete ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                Fully allocated
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                                {pendingCount} pending
                              </span>
                            )}
                          </td>

                          <td className="text-right">
                            <button
                              type="button"
                              onClick={() => handleOpenSlideOver(cls.id)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-700 transition-colors hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-900/50 cursor-pointer"
                            >
                              <span>
                                {isExamLocked ? 'View examiners' : 'Allocate examiners'}
                              </span>
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Native Top-Layer Modal Drawer for Selected Grade */}
        <ExamMarkingAllocationSlideOver
          isOpen={Boolean(activeClassId) && !excludedClassIds.includes(activeClassId || '')}
          onClose={handleCloseSlideOver}
          classId={activeClassId}
          classes={eligibleUpperClasses}
          subjects={subjectsList}
          teachers={teachersList}
          markingAllocations={markingList}
          activeExam={activeExam}
          isExamLocked={isExamLocked}
          onAssignExaminer={handleAssignExaminer}
          onRemoveExaminer={handleRemoveExaminer}
          onAutoAssignClass={(cId) => triggerAutoAssign(cId)}
          autoAssigning={autoAssigning}
        />

        {/* Auto-Assign Overwrite Confirmation Modal */}
        <Modal
          isOpen={Boolean(autoAssignPrompt)}
          onClose={() => setAutoAssignPrompt(null)}
          title="Existing Marking Allocations Found"
        >
          {autoAssignPrompt && (
            <div className="space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                <strong>{autoAssignPrompt.label}</strong> already has{' '}
                <strong className="tabular-nums">{autoAssignPrompt.existingCount}</strong>{' '}
                marking allocation(s). How would you like to auto-assign subject teachers?
              </p>
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                Teachers on approved unreturned leave during the exam dates are skipped
                automatically. Papers that already have entered marks are never overwritten.
              </p>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setAutoAssignPrompt(null)}
                  className="workspace-button-secondary justify-center"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={autoAssigning}
                  onClick={() => void executeAutoAssign(autoAssignPrompt.classId, true)}
                  className="inline-flex items-center justify-center rounded-lg border border-amber-300 bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-50 cursor-pointer dark:border-amber-700"
                >
                  Reset &amp; Overwrite All
                </button>
                <button
                  type="button"
                  disabled={autoAssigning}
                  onClick={() => void executeAutoAssign(autoAssignPrompt.classId, false)}
                  className="workspace-button-primary justify-center"
                >
                  Fill Unassigned Only
                </button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </PageLoadingWrapper>
  );
};

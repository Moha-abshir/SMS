import React, { useState, useEffect, useMemo, useRef, useId } from 'react';
import {
  X,
  CheckCircle2,
  Trash2,
  Search,
  Sparkles,
  Lock,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { useApiResource } from '../../hooks/useApiResource';
import { RequestError } from '../../components/RequestError';
import { SearchableSelect, SearchableSelectOption } from '../../components/SearchableSelect';
import { isJuniorSecondaryClass } from '@school/shared/types';

interface SubjectItem {
  id: string;
  name: string;
  code: string;
  levelCategory: string;
}

interface TeacherMeta {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  priority: number;
  qualificationReason: string;
  isBestMatch: boolean;
  isQualified: boolean;
}

interface MarkingAllocationItem {
  allocation: {
    id: string;
    examId: string;
    subjectId: string;
    classId: string;
    teacherId: string;
  };
  exam: {
    id: string;
    name: string;
    academicYear: number;
  };
  subject: SubjectItem;
  class: {
    id: string;
    name: string;
    levelCategory: string;
  };
  teacher: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  };
}

interface ExamMarkingAllocationSlideOverProps {
  isOpen: boolean;
  onClose: () => void;
  classId: string | null;
  classes: any[];
  subjects: SubjectItem[];
  teachers?: any[];
  markingAllocations: MarkingAllocationItem[];
  activeExam: any | null;
  isExamLocked?: boolean;
  onAssignExaminer: (
    classId: string,
    subjectId: string,
    teacherId: string,
    previousAllocationId?: string
  ) => Promise<void>;
  onRemoveExaminer: (allocationId: string) => Promise<void>;
  onAutoAssignClass?: (classId: string) => void;
  autoAssigning?: boolean;
}

export const ExamMarkingAllocationSlideOver: React.FC<ExamMarkingAllocationSlideOverProps> = ({
  isOpen,
  onClose,
  classId,
  classes,
  subjects,
  markingAllocations,
  activeExam,
  isExamLocked = false,
  onAssignExaminer,
  onRemoveExaminer,
  onAutoAssignClass,
  autoAssigning = false,
}) => {
  const titleId = useId();
  const drawerRef = useRef<HTMLDialogElement | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'ALLOCATED' | 'UNALLOCATED'>('ALL');
  const [savingSubjectIds, setSavingSubjectIds] = useState<Record<string, boolean>>({});
  const [removingAllocationIds, setRemovingAllocationIds] = useState<Record<string, boolean>>({});

  const targetExamId = activeExam?.exam?.id || activeExam?.id || '';

  // Reset filters when switching classes
  useEffect(() => {
    setSearchQuery('');
    setFilterMode('ALL');
  }, [classId]);

  // Cache eligible teachers by subject ID
  const {
    data: eligibleData,
    loading: isLoadingBatch,
    error: eligibleError,
    refresh: refreshEligible,
  } = useApiResource<{ bySubject: Record<string, TeacherMeta[]> }>(
    isOpen && classId
      ? `/api/academic-allocations/marking/eligible-teachers?classId=${classId}${targetExamId ? `&examId=${targetExamId}` : ''}`
      : null,
    (value: any) =>
      value?.bySubject &&
      typeof value.bySubject === 'object' &&
      !Array.isArray(value.bySubject) &&
      Object.values(value.bySubject).every(Array.isArray)
  );
  const eligibleTeachersCache = eligibleData?.bySubject || {};

  // Target class metadata
  const targetClassRow = useMemo(
    () => classes.find((c) => (c.class?.id || c.id) === classId) || null,
    [classes, classId]
  );
  const targetClass = targetClassRow?.class || targetClassRow || null;

  // Sync native top-layer <dialog> with React drawer state
  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (isOpen && targetClass) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, targetClass]);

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

  // Subjects taught in this class's level tier
  const classSubjects = useMemo(() => {
    if (!targetClass) return [];
    return subjects.filter((s) => s.levelCategory === targetClass.levelCategory);
  }, [subjects, targetClass]);

  // Allocations for this class and active exam
  const classAllocations = useMemo(() => {
    if (!classId || !activeExam) return [];
    const examId = activeExam.exam?.id || activeExam.id;
    return markingAllocations.filter(
      (m) =>
        (m.class?.id || (m as any).classId) === classId &&
        (m.exam?.id || (m as any).examId) === examId
    );
  }, [markingAllocations, classId, activeExam]);

  // Map allocations by subject ID
  const allocationBySubjectId = useMemo(() => {
    const map = new Map<string, MarkingAllocationItem>();
    classAllocations.forEach((alloc) => {
      map.set(alloc.subject?.id || (alloc as any).subjectId, alloc);
    });
    return map;
  }, [classAllocations]);

  // Progress counts
  const totalCount = classSubjects.length;
  const allocatedCount = classAllocations.length;
  const pendingCount = Math.max(0, totalCount - allocatedCount);
  const progressPercent = totalCount > 0 ? Math.round((allocatedCount / totalCount) * 100) : 0;
  const isComplete = totalCount > 0 && allocatedCount >= totalCount;

  const filteredSubjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classSubjects.filter((subj) => {
      const isAllocated = allocationBySubjectId.has(subj.id);

      if (filterMode === 'ALLOCATED' && !isAllocated) return false;
      if (filterMode === 'UNALLOCATED' && isAllocated) return false;

      if (!q) return true;
      return (
        subj.name.toLowerCase().includes(q) ||
        subj.code.toLowerCase().includes(q)
      );
    });
  }, [classSubjects, allocationBySubjectId, searchQuery, filterMode]);

  const handleSave = async (
    subjectId: string,
    teacherId: string,
    previousAllocationId?: string
  ) => {
    if (!classId || !teacherId) return;
    try {
      setSavingSubjectIds((prev) => ({ ...prev, [subjectId]: true }));
      await onAssignExaminer(classId, subjectId, teacherId, previousAllocationId);
    } finally {
      setSavingSubjectIds((prev) => ({ ...prev, [subjectId]: false }));
    }
  };

  const handleRemove = async (allocationId: string) => {
    if (removingAllocationIds[allocationId]) return;
    try {
      setRemovingAllocationIds((prev) => ({ ...prev, [allocationId]: true }));
      await onRemoveExaminer(allocationId);
    } catch (err: any) {
      toast.error(err.message || 'Failed to remove allocation');
    } finally {
      setRemovingAllocationIds((prev) => ({ ...prev, [allocationId]: false }));
    }
  };

  const examName =
    activeExam?.exam?.title ||
    activeExam?.exam?.name ||
    activeExam?.title ||
    activeExam?.name ||
    'Active Examination';
  const examYear =
    activeExam?.term?.year ||
    activeExam?.exam?.academicYear ||
    activeExam?.academicYear ||
    2026;
  const levelLabel = targetClass
    ? isJuniorSecondaryClass(targetClass)
      ? 'Junior Secondary'
      : 'Upper Primary'
    : '';

  return (
    <dialog
      ref={drawerRef}
      className="workspace-drawer-dialog workspace-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as any)}
      onClose={() => {
        if (isOpen) onClose();
      }}
    >
      {targetClass && (
        <div className="flex h-full flex-col">
          {/* Header */}
          <header className="shrink-0 space-y-3 border-b border-slate-200 px-5 py-4 dark:border-[#162b4d]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1
                    id={titleId}
                    className="truncate text-base font-semibold text-slate-900 dark:text-slate-100"
                  >
                    {targetClass.name} · Marking Allocations
                  </h1>
                  <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-400">
                    {levelLabel}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                  {examName} ({examYear}) · {totalCount} {totalCount === 1 ? 'paper' : 'papers'}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {!isExamLocked && onAutoAssignClass && classId && (
                  <button
                    type="button"
                    disabled={autoAssigning}
                    onClick={() => onAutoAssignClass(classId)}
                    className="workspace-button-secondary px-2.5 py-1.5 text-xs"
                    title="Auto-assign allocated subject teachers for this class"
                  >
                    <Sparkles
                      className={`h-3.5 w-3.5 ${autoAssigning ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span className="hidden sm:inline">
                      {autoAssigning ? 'Assigning…' : 'Auto-assign'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  autoFocus
                  onClick={onClose}
                  aria-label="Close drawer"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#13274c] dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Coverage Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  Examiner coverage
                </span>
                <span
                  className={`tabular-nums font-medium ${
                    isComplete
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {allocatedCount} of {totalCount} ({progressPercent}%)
                </span>
              </div>
              <progress
                className="workspace-progress"
                value={allocatedCount}
                max={Math.max(totalCount, 1)}
                data-complete={isComplete ? 'true' : undefined}
                aria-label="Grade examiner allocation progress"
              />
            </div>

            {/* Search & Segmented Filter */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search subject or code…"
                  aria-label="Search subject or code"
                  className="workspace-input h-8 w-full pl-8 text-xs"
                />
              </div>

              <div
                className="inline-flex w-fit shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-[#162b4d] dark:bg-[#081224]"
                role="group"
                aria-label="Filter subjects by allocation status"
              >
                {(
                  [
                    { key: 'ALL', label: `All (${totalCount})` },
                    { key: 'ALLOCATED', label: `Allocated (${allocatedCount})` },
                    { key: 'UNALLOCATED', label: `Pending (${pendingCount})` },
                  ] as const
                ).map((tab) => {
                  const active = filterMode === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setFilterMode(tab.key)}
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
            </div>
          </header>

          {/* Scrollable Subjects Roster */}
          <div className="flex-1 overflow-y-auto px-5 py-4 pb-40 space-y-2">
            {isExamLocked && (
              <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-300">
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Results for this examination have been deployed (read-only). Marking
                  allocations cannot be modified.
                </span>
              </div>
            )}

            {eligibleError && (
              <RequestError message={eligibleError} onRetry={refreshEligible} />
            )}

            {filteredSubjects.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                No subjects found matching your filter.
              </div>
            ) : (
              filteredSubjects.map((subj) => {
                const currentAlloc = allocationBySubjectId.get(subj.id);
                const eligibleList = (eligibleTeachersCache[subj.id] || []).filter(
                  (t) => t.isQualified !== false
                );
                const isLoadingTeachers = isLoadingBatch;
                const isSaving = Boolean(savingSubjectIds[subj.id]);
                const isRemoving = Boolean(
                  currentAlloc && removingAllocationIds[currentAlloc.allocation.id]
                );

                const currentAllocTeacher = currentAlloc?.teacher;
                const isCurrentInList =
                  currentAllocTeacher &&
                  eligibleList.some((t) => t.id === currentAllocTeacher.id);

                const examinerOptions: SearchableSelectOption[] = [
                  ...(currentAlloc
                    ? [{ value: '', label: '-- Unassign / Remove Examiner --' }]
                    : []),
                  ...(currentAllocTeacher && !isCurrentInList
                    ? [
                        {
                          value: currentAllocTeacher.id,
                          label: `${currentAllocTeacher.firstName} ${currentAllocTeacher.lastName}`,
                          sublabel: 'Currently Assigned Examiner',
                          badge: 'Assigned',
                        },
                      ]
                    : []),
                  ...eligibleList.map((t) => ({
                    value: t.id,
                    label: `${t.firstName} ${t.lastName}`,
                    sublabel: t.qualificationReason,
                    badge: t.isBestMatch
                      ? '⭐ Best Match'
                      : t.priority === 2
                        ? '⭐ Specialist'
                        : 'Qualified',
                  })),
                ];

                return (
                  <div
                    key={subj.id}
                    className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-3 transition-colors dark:border-[#162b4d] dark:bg-[#091326]"
                  >
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      {/* Subject Info */}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                            {subj.name}
                          </span>
                          <span className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-400">
                            {subj.code}
                          </span>
                          {currentAlloc ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Assigned
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                              Pending
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Examiner Selector & Actions */}
                      <div className="flex shrink-0 items-center gap-1.5 sm:w-72 lg:w-80">
                        <div className="relative min-w-0 flex-1">
                          <SearchableSelect
                            value={currentAlloc?.teacher.id || ''}
                            onChange={(newTeacherId) => {
                              if (newTeacherId) {
                                if (newTeacherId !== currentAlloc?.teacher.id) {
                                  void handleSave(
                                    subj.id,
                                    newTeacherId,
                                    currentAlloc?.allocation?.id
                                  );
                                }
                              } else if (currentAlloc) {
                                void handleRemove(currentAlloc.allocation.id);
                              }
                            }}
                            disabled={
                              isExamLocked ||
                              isSaving ||
                              isRemoving ||
                              isLoadingTeachers ||
                              (!currentAlloc && examinerOptions.length === 0)
                            }
                            placeholder={
                              isLoadingTeachers
                                ? 'Loading subject teachers...'
                                : examinerOptions.length === 0
                                  ? 'No teachers teach this subject'
                                  : '-- Assign Examiner --'
                            }
                            searchPlaceholder="Search teacher..."
                            options={examinerOptions}
                          />
                        </div>

                        {isSaving && (
                          <div
                            className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-sky-500 border-t-transparent"
                            title="Saving allocation..."
                          />
                        )}

                        {currentAlloc && !isSaving && !isExamLocked && (
                          <button
                            type="button"
                            onClick={() => void handleRemove(currentAlloc.allocation.id)}
                            disabled={isRemoving}
                            aria-label={`Remove examiner for ${subj.name}`}
                            title="Remove examiner"
                            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                          >
                            {isRemoving ? (
                              <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-rose-500 border-t-transparent" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          <footer className="flex shrink-0 items-center justify-between border-t border-slate-200 px-5 py-3 dark:border-[#162b4d]">
            <span className="tabular-nums text-xs text-slate-500 dark:text-slate-400">
              {allocatedCount} of {totalCount} papers assigned
            </span>
            <button
              type="button"
              onClick={onClose}
              className="workspace-button-secondary px-3 py-1.5 text-xs"
            >
              Close
            </button>
          </footer>
        </div>
      )}
    </dialog>
  );
};

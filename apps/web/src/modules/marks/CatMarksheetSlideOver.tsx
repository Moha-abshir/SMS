import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Pencil,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiClient } from '../../lib/apiClient';
import { RequestError } from '../../components/RequestError';
import { PageLoadingProgress } from '../../components/PageLoadingProgress';
import { calculateCbcRubric, calculateJuniorPoints } from '@school/shared/types';

interface LearnerScoreItem {
  studentId: string;
  admissionNumber?: string;
  assessmentNumber?: string;
  fullName: string;
  gender: string;
  marksObtained: number | null;
  isAbsent?: boolean;
  percentage: number | null;
  rubric: 'EE' | 'ME' | 'AE' | 'BE' | null;
  juniorPoints: number | null;
}

interface CatMarksheetData {
  cat: {
    id: string;
    termId: string;
    classId: string;
    className: string;
    isJuniorSecondary: boolean;
    subjectId: string;
    subjectName: string;
    subjectCode: string;
    catNumber: number;
    maxMarks: number;
    createdAt: string;
    academicYear: number;
    termNumber: number;
  };
  learners: LearnerScoreItem[];
  summary: {
    totalStudents: number;
    scoredStudents: number;
    absentCount?: number;
    averagePct: number | null;
    highestPct: number | null;
    lowestPct: number | null;
    rubricBreakdown: { EE: number; ME: number; AE: number; BE: number };
  };
}

interface CatMarksheetSlideOverProps {
  isOpen: boolean;
  onClose: () => void;
  catId: string | null;
  onSaved?: () => void;
  onDeleted?: () => void;
}

const rubricBadgeCls = (rubric: string) => {
  if (rubric === 'EE') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300';
  }
  if (rubric === 'ME') {
    return 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300';
  }
  if (rubric === 'AE') {
    return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300';
  }
  return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300';
};

export const CatMarksheetSlideOver: React.FC<CatMarksheetSlideOverProps> = ({
  isOpen,
  onClose,
  catId,
  onSaved,
  onDeleted,
}) => {
  const titleId = useId();
  const unsavedMsgId = useId();
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const keepEditingRef = useRef<HTMLButtonElement | null>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [editingMaxMarks, setEditingMaxMarks] = useState(false);
  const [maxMarksDraft, setMaxMarksDraft] = useState('');
  const [savingMaxMarks, setSavingMaxMarks] = useState(false);
  const [data, setData] = useState<CatMarksheetData | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [scoresState, setScoresState] = useState<
    Record<string, { marksObtained: string; isAbsent: boolean }>
  >({});
  const [isDirty, setIsDirty] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const requestRef = useRef<AbortController | null>(null);
  const activeCat = useRef<string | null>(null);
  activeCat.current = isOpen ? catId : null;

  const fetchMarksheet = async (id: string) => {
    if (activeCat.current !== id) return;
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setLoadError(null);
    setData(null);
    setScoresState({});
    setIsDirty(false);
    setShowDiscardConfirm(false);
    try {
      setLoading(true);
      const res = await apiClient.get(`/api/cats/${id}/marksheet`, {
        signal: request.signal,
      });
      const payload: CatMarksheetData = res.data?.data || res.data;
      if (request.signal.aborted) return;
      if (payload?.cat?.id !== id || !Array.isArray(payload?.learners)) {
        throw new Error('The server returned an unexpected CAT marksheet.');
      }
      setData(payload);

      const initialMap: Record<string, { marksObtained: string; isAbsent: boolean }> = {};
      for (const l of payload.learners) {
        const isAbsent = Boolean(l.isAbsent);
        initialMap[l.studentId] = {
          marksObtained:
            !isAbsent && l.marksObtained !== null && l.marksObtained !== undefined
              ? String(l.marksObtained)
              : '',
          isAbsent,
        };
      }
      setScoresState(initialMap);
      setEditingMaxMarks(false);
      setIsDirty(false);
    } catch (err: any) {
      if (request.signal.aborted) return;
      setLoadError(
        err.response?.data?.message || err.message || 'Failed to load CAT marksheet',
      );
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && catId) {
      void fetchMarksheet(catId);
    } else {
      setData(null);
      setScoresState({});
      setIsDirty(false);
      setShowDeleteConfirm(false);
      setShowDiscardConfirm(false);
      setEditingMaxMarks(false);
    }
    return () => requestRef.current?.abort();
  }, [isOpen, catId]);

  // Sync native top-layer <dialog>
  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  // Safari fallback for closedby="any" when clean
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
      if (!isDirty && pressedOutside && isOutside(e) && dialog.open) {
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
  }, [isDirty]);

  // Focus safe button when discard confirmation opens
  useEffect(() => {
    if (showDiscardConfirm) {
      keepEditingRef.current?.focus();
    }
  }, [showDiscardConfirm]);

  const requestClose = () => {
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    onClose();
  };

  const handleDiscardAndClose = () => {
    setIsDirty(false);
    setShowDiscardConfirm(false);
    onClose();
  };

  const handleScoreChange = (studentId: string, val: string) => {
    if (data && val !== '') {
      const num = parseFloat(val);
      if (!isNaN(num) && num > data.cat.maxMarks) {
        toast.warn(`Score cannot exceed maximum marks (${data.cat.maxMarks})`);
        return;
      }
      if (!isNaN(num) && num < 0) {
        return;
      }
    }

    setScoresState((prev) => ({
      ...prev,
      [studentId]: {
        marksObtained: val,
        isAbsent: false,
      },
    }));
    setIsDirty(true);
    setShowDiscardConfirm(false);
  };

  const handleToggleAbsent = (studentId: string) => {
    setScoresState((prev) => {
      const current = prev[studentId] || { marksObtained: '', isAbsent: false };
      const nextAbsent = !current.isAbsent;
      return {
        ...prev,
        [studentId]: {
          marksObtained: nextAbsent ? '' : current.marksObtained,
          isAbsent: nextAbsent,
        },
      };
    });
    setIsDirty(true);
    setShowDiscardConfirm(false);
  };

  const handleSaveMaxMarks = async () => {
    if (!catId || !data) return;
    const nextMax = Number(maxMarksDraft);
    if (!Number.isInteger(nextMax) || nextMax < 5 || nextMax > 1000) {
      toast.error('Maximum marks must be a whole number between 5 and 1000.');
      return;
    }
    let highestEntered = 0;
    for (const entry of Object.values(scoresState)) {
      if (entry.isAbsent || entry.marksObtained === '') continue;
      const num = Number(entry.marksObtained);
      if (Number.isFinite(num) && num > highestEntered) highestEntered = num;
    }
    if (highestEntered > nextMax) {
      toast.error(
        `Cannot lower maximum marks to ${nextMax} because a learner has a score of ${highestEntered}. Lower or clear exceeding scores first.`,
      );
      return;
    }

    try {
      setSavingMaxMarks(true);
      await apiClient.patch(`/api/cats/${catId}`, { maxMarks: nextMax });
      toast.success(`Maximum marks updated to /${nextMax}.`);
      setEditingMaxMarks(false);
      if (onSaved) onSaved();
      if (!isDirty) {
        await fetchMarksheet(catId);
      } else {
        setData((prev) =>
          prev ? { ...prev, cat: { ...prev.cat, maxMarks: nextMax } } : prev,
        );
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to update maximum marks');
    } finally {
      setSavingMaxMarks(false);
    }
  };

  const handleSave = async () => {
    if (!catId || !data) return;

    try {
      setSaving(true);
      const scoresPayload = Object.entries(scoresState).map(([studentId, item]) => ({
        studentId,
        marksObtained: item.isAbsent
          ? null
          : item.marksObtained !== ''
            ? Number(item.marksObtained)
            : null,
        isAbsent: item.isAbsent,
      }));

      await apiClient.put(`/api/cats/${catId}/scores`, { scores: scoresPayload });
      toast.success('CAT marks saved successfully.');
      setIsDirty(false);
      setShowDiscardConfirm(false);
      if (onSaved) onSaved();
      await fetchMarksheet(catId);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save marks');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!catId) return;
    try {
      setDeleting(true);
      await apiClient.delete(`/api/cats/${catId}`);
      toast.success('Assessment deleted successfully.');
      setIsDirty(false);
      if (onDeleted) onDeleted();
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to delete assessment');
    } finally {
      setDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  const filteredLearners = useMemo(() => {
    const list = data?.learners || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (l) =>
        l.fullName.toLowerCase().includes(q) ||
        (l.admissionNumber && l.admissionNumber.toLowerCase().includes(q)) ||
        (l.assessmentNumber && l.assessmentNumber.toLowerCase().includes(q)),
    );
  }, [data?.learners, searchQuery]);

  const liveStats = useMemo(() => {
    if (!data) {
      return {
        scored: 0,
        absent: 0,
        total: 0,
        mean: null as number | null,
        rawMean: null as number | null,
        rubricBreakdown: { EE: 0, ME: 0, AE: 0, BE: 0 },
      };
    }
    let scored = 0;
    let absent = 0;
    let sumRaw = 0;
    let sumPct = 0;
    const breakdown = { EE: 0, ME: 0, AE: 0, BE: 0 };

    for (const l of data.learners) {
      const entry = scoresState[l.studentId];
      if (!entry) continue;
      if (entry.isAbsent) {
        absent++;
        continue;
      }
      if (entry.marksObtained !== '' && !isNaN(Number(entry.marksObtained))) {
        const mark = Number(entry.marksObtained);
        const pct = data.cat.maxMarks > 0 ? (mark / data.cat.maxMarks) * 100 : mark;
        scored++;
        sumRaw += mark;
        sumPct += pct;
        const rub = calculateCbcRubric(pct).code;
        breakdown[rub]++;
      }
    }

    return {
      scored,
      absent,
      total: data.learners.length,
      mean: scored > 0 ? +(sumPct / scored).toFixed(1) : null,
      rawMean: scored > 0 ? +(sumRaw / scored).toFixed(1) : null,
      rubricBreakdown: breakdown,
    };
  }, [data, scoresState]);

  const accounted = liveStats.scored + liveStats.absent;
  const isComplete = liveStats.total > 0 && accounted >= liveStats.total;
  const pctComplete =
    liveStats.total > 0 ? Math.round((accounted / liveStats.total) * 100) : 0;

  return (
    <dialog
      ref={drawerRef}
      className="workspace-drawer-dialog workspace-dialog"
      aria-labelledby={titleId}
      {...({ closedby: isDirty ? 'none' : 'any' } as any)}
      onCancel={(e) => {
        if (isDirty) {
          e.preventDefault();
          setShowDiscardConfirm(true);
        }
      }}
      onClose={() => {
        if (isOpen && !isDirty) {
          onClose();
        }
      }}
    >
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
                  {data?.cat.subjectName || 'CAT Marksheet'}
                </h1>
                {data && (
                  <>
                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-300">
                      {data.cat.className}
                    </span>
                    <span className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300">
                      CAT {data.cat.catNumber}
                    </span>
                  </>
                )}
              </div>
              {data ? (
                editingMaxMarks ? (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                    <label className="sr-only" htmlFor="cat-edit-max-marks">
                      Maximum marks
                    </label>
                    <span className="text-slate-500 dark:text-slate-400">Max:</span>
                    <input
                      id="cat-edit-max-marks"
                      type="number"
                      inputMode="numeric"
                      min={5}
                      max={1000}
                      autoFocus
                      value={maxMarksDraft}
                      onChange={(e) => setMaxMarksDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSaveMaxMarks();
                        } else if (e.key === 'Escape') {
                          e.stopPropagation();
                          setEditingMaxMarks(false);
                        }
                      }}
                      className="workspace-input h-7 w-20 px-2 text-center text-xs font-semibold tabular-nums"
                    />
                    <div className="flex flex-wrap items-center gap-1">
                      {[20, 30, 40, 50, 100].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setMaxMarksDraft(String(preset))}
                          className={`rounded border px-1.5 py-0.5 text-[11px] font-medium tabular-nums cursor-pointer ${
                            Number(maxMarksDraft) === preset
                              ? 'border-sky-500 bg-sky-500 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-sky-300 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-300'
                          }`}
                        >
                          /{preset}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={savingMaxMarks}
                      onClick={() => void handleSaveMaxMarks()}
                      className="workspace-button-primary px-2.5 py-1 text-[11px] disabled:opacity-50"
                    >
                      {savingMaxMarks ? 'Saving…' : 'Save'}
                    </button>
                    <button
                      type="button"
                      disabled={savingMaxMarks}
                      onClick={() => setEditingMaxMarks(false)}
                      className="workspace-button-secondary px-2 py-1 text-[11px]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    <span>/{data.cat.maxMarks} marks</span>
                    <button
                      type="button"
                      onClick={() => {
                        setMaxMarksDraft(String(data.cat.maxMarks));
                        setEditingMaxMarks(true);
                      }}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-sky-600 transition-colors hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/40 cursor-pointer"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                      <span>Edit max</span>
                    </button>
                    <span aria-hidden="true">·</span>
                    <span>
                      {data.cat.academicYear} · Term {data.cat.termNumber}
                    </span>
                  </p>
                )
              ) : (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Loading assessment details…
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {data && (
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(true)}
                  aria-label="Delete CAT assessment"
                  title="Delete CAT assessment"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={requestClose}
                aria-label="Close drawer"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#13274c] dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Live Completion Bar & Inline Stats */}
          {data && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                <span className="text-slate-600 dark:text-slate-300">
                  {liveStats.scored}/{liveStats.total} marked ({pctComplete}%)
                  {liveStats.absent > 0 && (
                    <span className="ml-1.5 font-medium text-amber-700 dark:text-amber-300">
                      · {liveStats.absent} ABS
                    </span>
                  )}
                  <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                  Mean{' '}
                  <strong className="font-semibold text-slate-900 dark:text-slate-100">
                    {liveStats.rawMean !== null
                      ? `${liveStats.rawMean}/${data.cat.maxMarks} (${liveStats.mean}%)`
                      : '—'}
                  </strong>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  <strong className="text-emerald-600 dark:text-emerald-400">
                    {liveStats.rubricBreakdown.EE} EE
                  </strong>{' '}
                  ·{' '}
                  <strong className="text-sky-600 dark:text-sky-400">
                    {liveStats.rubricBreakdown.ME} ME
                  </strong>{' '}
                  ·{' '}
                  <strong className="text-amber-600 dark:text-amber-400">
                    {liveStats.rubricBreakdown.AE} AE
                  </strong>{' '}
                  ·{' '}
                  <strong className="text-rose-600 dark:text-rose-400">
                    {liveStats.rubricBreakdown.BE} BE
                  </strong>
                </span>
              </div>
              <progress
                className="workspace-progress"
                value={accounted}
                max={Math.max(liveStats.total, 1)}
                data-complete={isComplete ? 'true' : undefined}
                aria-label="CAT marking completion"
              />
            </div>
          )}

          {/* Search Row */}
          {data && (
            <search className="flex items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search learners"
                  autoCorrect="off"
                  spellCheck={false}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search learner, Adm No, or Assessment No…"
                  className="workspace-input h-8 w-full pl-8 text-xs"
                />
              </div>
              <span className="shrink-0 tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                {filteredLearners.length} of {data.learners.length}
              </span>
            </search>
          )}
        </header>

        {/* Inline Unsaved-Changes Confirmation Bar */}
        {showDiscardConfirm && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
            <span id={unsavedMsgId} className="font-medium">
              You have unsaved CAT marks. Discard changes and close?
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleDiscardAndClose}
                className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 cursor-pointer"
              >
                Discard changes
              </button>
              <button
                ref={keepEditingRef}
                type="button"
                aria-describedby={unsavedMsgId}
                onClick={() => setShowDiscardConfirm(false)}
                className="workspace-button-secondary px-2.5 py-1 text-xs"
              >
                Keep editing
              </button>
            </div>
          </div>
        )}

        {/* Inline Delete Confirmation Bar */}
        {showDeleteConfirm && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-5 py-2.5 text-xs text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Delete <strong>CAT {data?.cat.catNumber}</strong> and all recorded marks?
                This cannot be undone.
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="workspace-button-secondary px-2.5 py-1 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? 'Deleting…' : 'Confirm delete'}
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Scores Table */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loadError ? (
            <RequestError
              message={loadError}
              onRetry={() => catId && void fetchMarksheet(catId)}
            />
          ) : loading ? (
            <div className="py-12 text-center">
              <PageLoadingProgress isLoading={true} />
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#162b4d]">
              <table className="drawer-scores-table text-xs">
                <thead>
                  <tr>
                    <th scope="col" className="w-12 text-center">
                      #
                    </th>
                    <th scope="col" className="text-left">
                      Learner
                    </th>
                    <th scope="col" className="w-40 text-center">
                      Score (/{data?.cat.maxMarks || 100})
                    </th>
                    <th scope="col" className="w-28 text-center">
                      {data?.cat.isJuniorSecondary ? 'Scale' : 'Rubric'}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLearners.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                      >
                        No learners match your search.
                      </td>
                    </tr>
                  ) : (
                    filteredLearners.map((learner, idx) => {
                      const entry = scoresState[learner.studentId] || {
                        marksObtained: '',
                        isAbsent: false,
                      };
                      const isAbsent = Boolean(entry.isAbsent);
                      const rawVal = entry.marksObtained;
                      const hasVal = !isAbsent && rawVal !== '' && !isNaN(Number(rawVal));
                      const markNum = hasVal ? Number(rawVal) : null;
                      const max = data?.cat.maxMarks || 100;
                      const pct =
                        markNum !== null && max > 0
                          ? +((markNum / max) * 100).toFixed(1)
                          : null;
                      const rubric = pct !== null ? calculateCbcRubric(pct).code : null;
                      const points =
                        pct !== null && data?.cat.isJuniorSecondary
                          ? calculateJuniorPoints(pct)
                          : null;

                      return (
                        <tr key={learner.studentId}>
                          <td className="text-center tabular-nums text-[11px] text-slate-400">
                            {idx + 1}
                          </td>
                          <th scope="row">
                            <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                              {learner.fullName}
                            </p>
                            {(learner.admissionNumber || learner.assessmentNumber) && (
                              <p className="font-mono text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                {[
                                  learner.admissionNumber
                                    ? `Adm: ${learner.admissionNumber}`
                                    : null,
                                  learner.assessmentNumber
                                    ? `Assess: ${learner.assessmentNumber}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
                          </th>
                          <td className="text-center">
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <input
                                ref={(el) => {
                                  inputRefs.current[learner.studentId] = el;
                                }}
                                type="number"
                                inputMode="decimal"
                                min={0}
                                max={data?.cat.maxMarks || 100}
                                step="any"
                                disabled={isAbsent}
                                aria-label={`Score for ${learner.fullName}`}
                                value={isAbsent ? '' : rawVal}
                                onChange={(e) =>
                                  handleScoreChange(learner.studentId, e.target.value)
                                }
                                onKeyDown={(e) => {
                                  if (
                                    (e.key === 'Enter' && !e.nativeEvent.isComposing) ||
                                    e.key === 'ArrowDown'
                                  ) {
                                    const nextStudent = filteredLearners[idx + 1];
                                    if (nextStudent) {
                                      e.preventDefault();
                                      inputRefs.current[nextStudent.studentId]?.focus();
                                    }
                                  } else if (e.key === 'ArrowUp') {
                                    const prevStudent = filteredLearners[idx - 1];
                                    if (prevStudent) {
                                      e.preventDefault();
                                      inputRefs.current[prevStudent.studentId]?.focus();
                                    }
                                  }
                                }}
                                placeholder={isAbsent ? 'ABS' : '—'}
                                className={`h-8 w-20 rounded-lg border px-2 text-center text-xs font-semibold tabular-nums transition-colors focus:outline-hidden focus:ring-2 focus:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-60 ${
                                  isAbsent
                                    ? 'border-amber-300 bg-amber-50/70 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-300'
                                    : hasVal
                                      ? 'border-sky-300 bg-sky-50/50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-100'
                                      : 'border-slate-200 bg-white text-slate-800 dark:border-[#162b4d] dark:bg-[#081024] dark:text-slate-200'
                                }`}
                              />
                              <button
                                type="button"
                                aria-pressed={isAbsent}
                                aria-label={
                                  isAbsent
                                    ? `Clear absent status for ${learner.fullName}`
                                    : `Mark ${learner.fullName} absent`
                                }
                                onClick={() => handleToggleAbsent(learner.studentId)}
                                className={`h-8 rounded-lg border px-2 text-[10px] font-bold tracking-wide transition-colors cursor-pointer ${
                                  isAbsent
                                    ? 'border-amber-500 bg-amber-500 text-white hover:bg-amber-600'
                                    : 'border-slate-200 bg-slate-50 text-slate-500 hover:border-amber-300 hover:text-amber-700 dark:border-[#162b4d] dark:bg-[#0c1830] dark:text-slate-400 dark:hover:border-amber-700 dark:hover:text-amber-300'
                                }`}
                              >
                                ABS
                              </button>
                            </div>
                          </td>
                          <td className="text-center tabular-nums">
                            {isAbsent ? (
                              <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                                ABS
                              </span>
                            ) : rubric ? (
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${rubricBadgeCls(rubric)}`}
                              >
                                {points !== null ? `${rubric} (${points} pts)` : rubric}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 px-5 py-3 dark:border-[#162b4d]">
          <div className="text-xs">
            {isDirty ? (
              <span className="font-medium text-amber-600 dark:text-amber-400">
                Unsaved changes
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>All scores saved</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={requestClose}
              className="workspace-button-secondary px-3 py-1.5 text-xs"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || loading || !data || Boolean(loadError)}
              className="workspace-button-primary px-4 py-1.5 text-xs disabled:opacity-50"
            >
              {saving ? (
                <span>Saving…</span>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save CAT marks</span>
                </>
              )}
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
};

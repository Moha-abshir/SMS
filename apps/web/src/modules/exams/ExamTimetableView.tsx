import { useSearchParams } from 'react-router-dom';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Sparkles,
  Printer,
  RefreshCw,
  Clock,
  ArrowLeftRight,
  Archive,
  Power,
  CheckCircle2,
  X,
  BookOpen,
  Settings,
  Lock,
  UserCheck,
  Plus,
  Trash2,
  MoreVertical,
  ChevronDown,
} from 'lucide-react';
import { toast } from 'react-toastify';
import {
  parseISO,
  format,
  isWeekend,
  eachDayOfInterval,
  differenceInCalendarDays,
} from 'date-fns';
import { apiClient } from '../../lib/apiClient';
import { useApiResource } from '../../hooks/useApiResource';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { RequestError } from '../../components/RequestError';
import { Modal } from '../../components/Modal';
import { PageLoadingWrapper } from '../../components/PageLoadingProgress';
import { ExamTimetableWizardModal } from './ExamTimetableWizardModal';
import {
  ExamPaperScheduleModal,
  ExamScheduleSettingsModal,
} from './ExamPaperScheduleModal';
import { ExamTimetablePrintModal } from './ExamTimetablePrintModal';

interface Paper {
  session: {
    id: string;
    classId: string;
    examId: string;
    sessionDate: string;
    sessionTime: string;
    durationMinutes: number;
  };
  subject: { name: string; code?: string } | null;
  invigilator?: { id?: string; firstName: string; lastName: string } | null;
}

interface AvailableInvigilator {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  roleName?: string | null;
  allocationId: string | null;
  assignedToThisSession: boolean;
  isAvailable: boolean;
  conflictReason: string | null;
}

const dateLabel = (date: string, pattern = 'EEE, d MMM') => {
  const parsed = parseISO(date);
  return Number.isNaN(parsed.getTime()) ? date : format(parsed, pattern);
};

const supportsNativePopover = () =>
  typeof HTMLElement !== 'undefined' &&
  Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'popover');

const supportsFocusGroup = () =>
  typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;

const supportsAnchorPositioning = () =>
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area', 'block-end');

export const ExamTimetableView: React.FC = () => {
  const examsResource = useApiResource<any[]>('/api/exams', Array.isArray);
  const classesResource = useApiResource<any[]>(
    '/api/admissions/classes',
    Array.isArray,
  );
  const settings = useApiResource<any>('/api/settings/public');
  const [searchParams] = useSearchParams();
  const [examSelection, setExamSelection] = useState(searchParams.get('examId') || '');
  useEffect(() => {
    const id = searchParams.get('examId');
    if (id) setExamSelection(id);
  }, [searchParams]);

  const [classSelection, setClassSelection] = useState('');
  const [wizardMode, setWizardMode] = useState<'new' | 'regenerate' | null>(null);
  const [invigPaper, setInvigPaper] = useState<Paper | null>(null);
  const [invigSearch, setInvigSearch] = useState('');
  const [printOpen, setPrintOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [terminateOpen, setTerminateOpen] = useState(false);
  const [movingPaper, setMovingPaper] = useState<Paper | null>(null);
  const [swapPaper, setSwapPaper] = useState<Paper | null>(null);
  const [busy, setBusy] = useState(false);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [moveDate, setMoveDate] = useState<string | undefined>();
  const [statusMessage, setStatusMessage] = useState('');

  // Popover overflow menu IDs & refs
  const reactId = useId().replace(/:/g, '');
  const moreBtnId = `exam-more-btn-${reactId}`;
  const moreMenuId = `exam-more-menu-${reactId}`;
  const tableCaptionId = `exam-table-caption-${reactId}`;
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreFocusGroupRef = useRef<HTMLDivElement>(null);
  const [menuExpanded, setMenuExpanded] = useState(false);
  const [fallbackMenuOpen, setFallbackMenuOpen] = useState(false);
  const nativePopover = useMemo(() => supportsNativePopover(), []);

  const announce = (msg: string) => {
    setStatusMessage('');
    requestAnimationFrame(() => setStatusMessage(msg));
  };

  const closeMoreMenu = (restoreFocus = false) => {
    if (nativePopover) {
      try {
        if (moreMenuRef.current?.matches(':popover-open')) {
          (moreMenuRef.current as any).hidePopover?.();
        }
      } catch {
        // Ignore if popover API throws when already closed
      }
    } else {
      setFallbackMenuOpen(false);
      setMenuExpanded(false);
    }
    if (restoreFocus) moreBtnRef.current?.focus();
  };

  // Position menu fallback when CSS Anchor Positioning isn't supported + sync aria-expanded + focusgroup fallback
  useEffect(() => {
    const menu = moreMenuRef.current;
    const trigger = moreBtnRef.current;
    const group = moreFocusGroupRef.current;
    if (!menu || !trigger || !group) return;

    const positionFallback = () => {
      if (supportsAnchorPositioning()) return;
      const t = trigger.getBoundingClientRect();
      const m = menu.getBoundingClientRect();
      const below = t.bottom + m.height + 8 <= window.innerHeight;
      menu.style.top = `${Math.max(8, below ? t.bottom + 6 : t.top - m.height - 6)}px`;
      menu.style.left = `${Math.max(8, Math.min(t.right - m.width, window.innerWidth - m.width - 8))}px`;
    };

    const onToggle = (event: Event) => {
      const open = (event as any).newState === 'open';
      setMenuExpanded(open);
      if (open) {
        positionFallback();
        if (document.activeElement === trigger) {
          requestAnimationFrame(() => {
            const first = group.querySelector<HTMLButtonElement>('button:not([disabled]):not([aria-disabled="true"])');
            if (menu.dataset.keyboardOpen === 'true') {
              first?.focus({ preventScroll: true });
              delete menu.dataset.keyboardOpen;
            }
          });
        }
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!supportsFocusGroup()) {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const items = Array.from(group.querySelectorAll<HTMLButtonElement>('button'))
          .filter((el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true');
        if (!items.length) return;
        const idx = items.indexOf(document.activeElement as HTMLButtonElement);
        if (idx < 0) return;
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (idx + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
        event.preventDefault();
        event.stopPropagation();
        items[next]?.focus({ preventScroll: true });
      }
    };

    if (!supportsFocusGroup()) {
      group.setAttribute('role', 'menu');
      group.querySelectorAll('button:not([role])').forEach((btn) => btn.setAttribute('role', 'menuitem'));
    }

    menu.addEventListener('toggle', onToggle);
    group.addEventListener('keydown', onKeyDown, true);
    return () => {
      menu.removeEventListener('toggle', onToggle);
      group.removeEventListener('keydown', onKeyDown, true);
    };
  }, [nativePopover]);

  // Fallback outside-click & Escape handling only when native popover is unavailable
  useEffect(() => {
    if (nativePopover || !fallbackMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (moreMenuRef.current?.contains(target) || moreBtnRef.current?.contains(target)) return;
      closeMoreMenu(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeMoreMenu(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [nativePopover, fallbackMenuOpen]);

  const handleMoreTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      if (moreMenuRef.current) {
        moreMenuRef.current.dataset.keyboardOpen = 'true';
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (nativePopover) {
          moreBtnRef.current?.click();
        } else {
          setFallbackMenuOpen(true);
          setMenuExpanded(true);
          requestAnimationFrame(() => {
            const first = moreFocusGroupRef.current?.querySelector<HTMLButtonElement>(
              'button:not([disabled]):not([aria-disabled="true"])',
            );
            first?.focus({ preventScroll: true });
          });
        }
      }
    }
  };

  const exams = Array.isArray(examsResource.data) ? examsResource.data : [];
  const allNonPlaygroupClasses = useMemo(
    () =>
      (Array.isArray(classesResource.data) ? classesResource.data : []).filter(
        (row) => row.name.toLowerCase() !== 'playgroup',
      ),
    [classesResource.data],
  );
  const selectedExam =
    exams.find((row) => row.exam.id === examSelection) ||
    exams.find((row) => row.exam.status === 'APPROVED') ||
    exams[0];
  const excludedClassIds: string[] = Array.isArray(selectedExam?.exam?.excludedClassIds)
    ? selectedExam.exam.excludedClassIds
    : [];
  const classes = useMemo(
    () => allNonPlaygroupClasses.filter((row) => !excludedClassIds.includes(row.id)),
    [allNonPlaygroupClasses, excludedClassIds],
  );
  const excludedClassNames = useMemo(
    () => allNonPlaygroupClasses.filter((row) => excludedClassIds.includes(row.id)).map((row) => row.name),
    [allNonPlaygroupClasses, excludedClassIds],
  );
  const selectedClass =
    classes.find((row) => row.id === classSelection) || classes[0];
  const examId = selectedExam?.exam.id;
  const classId = selectedClass?.id;
  useEffect(() => {
    if (examId && !examSelection) setExamSelection(examId);
  }, [examId, examSelection]);

  const timetable = useApiResource<Paper[]>(
    examId && classId
      ? `/api/exams/${examId}/sessions?classId=${classId}`
      : null,
    (value: any) =>
      Array.isArray(value) &&
      value.every(
        (row) =>
          row.session?.examId === examId &&
          row.session?.classId === classId &&
          typeof row.session?.sessionDate === 'string' &&
          typeof row.session?.sessionTime === 'string',
      ),
  );
  const sessions = Array.isArray(timetable.data) ? timetable.data : [];
  const error = examsResource.error || classesResource.error || timetable.error;
  const concluded = selectedExam?.exam.status === 'LOCKED';
  const published = selectedExam?.exam.status === 'APPROVED';
  const isDraft = selectedExam?.exam.status === 'DRAFT';
  const readiness = useApiResource<{ canConclude: boolean; reason: string }>(
    examId && !concluded ? `/api/exams/${examId}/termination-readiness` : null,
    (value: any) => typeof value?.canConclude === 'boolean' && typeof value?.reason === 'string',
  );
  const availableInvigilators = useApiResource<AvailableInvigilator[]>(
    invigPaper
      ? `/api/academic-allocations/invigilators/available?examSessionId=${invigPaper.session.id}`
      : null,
    Array.isArray,
  );
  const filteredInvigilators = useMemo(() => {
    const list = Array.isArray(availableInvigilators.data) ? availableInvigilators.data : [];
    const q = invigSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        `${t.firstName} ${t.lastName}`.toLowerCase().includes(q) ||
        (t.email || '').toLowerCase().includes(q),
    );
  }, [availableInvigilators.data, invigSearch]);
  const currentInvigAlloc = useMemo(
    () =>
      (Array.isArray(availableInvigilators.data) ? availableInvigilators.data : []).find(
        (t) => t.assignedToThisSession,
      ) || null,
    [availableInvigilators.data],
  );
  const byDate = useMemo(() => {
    const groups = new Map<string, Paper[]>();
    for (const paper of sessions) {
      const date = paper.session.sessionDate;
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date)!.push(paper);
    }
    for (const group of groups.values())
      group.sort((a, b) =>
        a.session.sessionTime.localeCompare(b.session.sessionTime),
      );
    return groups;
  }, [sessions]);
  const dates = useMemo(() => {
    const result = new Set(byDate.keys());
    const start =
      selectedExam?.exam.startDate && parseISO(selectedExam.exam.startDate);
    const end =
      selectedExam?.exam.endDate && parseISO(selectedExam.exam.endDate);
    if (
      start &&
      end &&
      !isNaN(start.getTime()) &&
      !isNaN(end.getTime()) &&
      start <= end &&
      differenceInCalendarDays(end, start) <= 366
    ) {
      for (const date of eachDayOfInterval({ start, end }))
        if (!isWeekend(date)) result.add(format(date, 'yyyy-MM-dd'));
    }
    return [...result].sort();
  }, [byDate, selectedExam]);

  useEffect(() => {
    setSwapPaper(null);
    setMovingPaper(null);
    setInvigPaper(null);
    setInvigSearch('');
    setHoursOpen(false);
    setMoveDate(undefined);
    setPrintOpen(false);
    setPublishConfirmOpen(false);
  }, [examId, classId]);

  const refresh = () => {
    examsResource.refresh();
    classesResource.refresh();
    timetable.refresh();
    readiness.refresh();
    announce('Exam timetable refreshed.');
  };

  const action = async (
    request: () => Promise<unknown>,
    message: string,
    done?: () => void,
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      await request();
      toast.success(message);
      announce(message);
      done?.();
      timetable.refresh();
      readiness.refresh();
    } catch (err: any) {
      const msg =
        err.response?.data?.message ||
        err.message ||
        'The change could not be saved.';
      toast.error(msg);
      announce(msg);
    } finally {
      setBusy(false);
    }
  };

  const move = (paper: Paper, date?: string) => {
    if (!isDraft) return;
    if (!selectedExam?.exam.scheduleConfig) {
      setHoursOpen(true);
      return;
    }
    setMoveDate(date);
    setMovingPaper(paper);
  };

  const swap = (paper: Paper) => {
    if (!isDraft) return;
    if (!selectedExam?.exam.scheduleConfig) {
      setHoursOpen(true);
      return;
    }
    if (!swapPaper) {
      setSwapPaper(paper);
      announce(`Selected ${paper.subject?.name || 'paper'} for swapping.`);
      return;
    }
    if (swapPaper.session.id === paper.session.id) {
      setSwapPaper(null);
      announce('Swap cancelled.');
      return;
    }
    if (swapPaper.session.durationMinutes !== paper.session.durationMinutes) {
      toast.error('Choose a paper with the same duration to swap.');
      announce('Cannot swap papers with different durations.');
      return;
    }
    action(
      () =>
        apiClient.post('/api/exams/sessions/swap', {
          sessionAId: swapPaper.session.id,
          sessionBId: paper.session.id,
        }),
      'Examination papers swapped.',
      () => setSwapPaper(null),
    );
  };

  const statusLabel = published
    ? 'Published'
    : concluded
      ? 'Concluded'
      : selectedExam?.exam.status
        ? selectedExam.exam.status.toLowerCase().replaceAll('_', ' ')
        : 'Draft';

  const statusBadgeClass = published
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300'
    : concluded
      ? 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300'
      : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300';

  const dateRangeLabel = selectedExam?.exam.startDate
    ? `${dateLabel(selectedExam.exam.startDate)} – ${dateLabel(selectedExam.exam.endDate || selectedExam.exam.startDate)}`
    : 'Dates unset';

  return (
    <div className="workspace-page pb-6">
      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      <WorkspaceHeader
        icon={Calendar}
        title="Exam Timetabling"
        description="Plan exam days, adjust papers, and publish class schedules."
      >
        {sessions.length > 0 && (
          <button
            type="button"
            className="workspace-button-secondary"
            onClick={() => setPrintOpen(true)}
            disabled={busy || timetable.loading}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print</span>
          </button>
        )}

        <button
          type="button"
          className={selectedExam && isDraft && sessions.length > 0 ? 'workspace-button-secondary' : 'workspace-button-primary'}
          onClick={() => setWizardMode('new')}
          disabled={busy}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New exam</span>
        </button>

        {selectedExam && isDraft && sessions.length > 0 && (
          <button
            type="button"
            className="workspace-button-primary"
            disabled={busy || timetable.loading}
            onClick={() => setPublishConfirmOpen(true)}
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>Publish</span>
          </button>
        )}

        {/* Native Popover Overflow Menu for secondary actions */}
        <div className="relative">
          <button
            ref={moreBtnRef}
            id={moreBtnId}
            type="button"
            aria-label="More actions"
            title="More actions"
            aria-haspopup="menu"
            aria-expanded={menuExpanded}
            aria-controls={moreMenuId}
            onKeyDown={handleMoreTriggerKeyDown}
            onClick={
              nativePopover
                ? undefined
                : () => {
                    const next = !fallbackMenuOpen;
                    setFallbackMenuOpen(next);
                    setMenuExpanded(next);
                    if (next && moreMenuRef.current && moreBtnRef.current) {
                      requestAnimationFrame(() => {
                        if (!moreMenuRef.current || !moreBtnRef.current) return;
                        const t = moreBtnRef.current.getBoundingClientRect();
                        const m = moreMenuRef.current.getBoundingClientRect();
                        const below = t.bottom + m.height + 8 <= window.innerHeight;
                        moreMenuRef.current.style.top = `${Math.max(8, below ? t.bottom + 6 : t.top - m.height - 6)}px`;
                        moreMenuRef.current.style.left = `${Math.max(8, Math.min(t.right - m.width, window.innerWidth - m.width - 8))}px`;
                      });
                    }
                  }
            }
            {...(nativePopover ? ({ popovertarget: moreMenuId } as any) : {})}
            className="workspace-button-secondary px-2.5"
          >
            <MoreVertical className="h-4 w-4" aria-hidden="true" />
          </button>
          <div
            ref={moreMenuRef}
            id={moreMenuId}
            className="workspace-popover-menu"
            data-fallback-open={!nativePopover && fallbackMenuOpen ? 'true' : undefined}
            {...(nativePopover ? ({ popover: 'auto' } as any) : {})}
          >
            <div
              ref={moreFocusGroupRef}
              aria-labelledby={moreBtnId}
              {...({ focusgroup: 'menu nomemory' } as any)}
            >
              {selectedExam && isDraft && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    className="workspace-popover-item"
                    onClick={() => {
                      closeMoreMenu(true);
                      setWizardMode('regenerate');
                    }}
                  >
                    <Sparkles className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                    <span>Regenerate timetable</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="workspace-popover-item"
                    onClick={() => {
                      closeMoreMenu(true);
                      setHoursOpen(true);
                    }}
                  >
                    <Settings className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                    <span>Hours &amp; breaks</span>
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={busy}
                className="workspace-popover-item"
                onClick={() => {
                  closeMoreMenu(true);
                  setArchiveOpen(true);
                }}
              >
                <Archive className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                <span>Exam archive</span>
              </button>
              <button
                type="button"
                disabled={busy || examsResource.loading || timetable.loading}
                className="workspace-popover-item"
                onClick={() => {
                  closeMoreMenu(true);
                  refresh();
                }}
              >
                <RefreshCw className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                <span>Refresh</span>
              </button>
              {selectedExam && !concluded && (
                <>
                  <hr aria-hidden="true" className="my-1 border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    aria-disabled={busy || readiness.loading || !readiness.data?.canConclude}
                    disabled={busy || readiness.loading || !readiness.data?.canConclude}
                    className="workspace-popover-item flex-col items-start gap-0.5 py-2"
                    onClick={() => {
                      if (busy || readiness.loading || !readiness.data?.canConclude) return;
                      closeMoreMenu(true);
                      setTerminateOpen(true);
                    }}
                  >
                    <span className="flex items-center gap-2 font-medium text-rose-700 dark:text-rose-300">
                      <Power className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Conclude examination
                    </span>
                    {!readiness.data?.canConclude && (
                      <span className="pl-6 text-[10px] font-normal text-slate-500 dark:text-slate-400">
                        {readiness.loading ? 'Checking readiness…' : 'Not yet ready to conclude'}
                      </span>
                    )}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </WorkspaceHeader>

      {error && <RequestError message={error} onRetry={refresh} />}

      <PageLoadingWrapper
        header={false}
        isLoading={examsResource.loading || classesResource.loading}
        title="Exam Timetabling"
        icon={Calendar}
        variant="timetable"
      >
        {!error && (
          <div className="space-y-3.5">
            {/* Unified Filter & Quiet Metadata Strip */}
            <section className="workspace-panel p-3.5 sm:p-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div className="grid flex-1 gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)] lg:max-w-2xl">
                  <label className="min-w-0 space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Examination
                    <select
                      aria-label="Examination"
                      className="workspace-input block w-full font-normal normal-case tracking-normal"
                      value={examId || ''}
                      disabled={busy || !exams.length}
                      onChange={(event) => setExamSelection(event.target.value)}
                    >
                      {!exams.length && (
                        <option value="">No examinations yet</option>
                      )}
                      {exams.map((row) => (
                        <option key={row.exam.id} value={row.exam.id}>
                          {row.exam.title} · {row.term?.year} / Term{' '}
                          {row.term?.termNumber}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="min-w-0 space-y-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Class
                    <select
                      aria-label="Class"
                      className="workspace-input block w-full font-normal normal-case tracking-normal"
                      value={classId || ''}
                      disabled={busy || !classes.length}
                      onChange={(event) => setClassSelection(event.target.value)}
                    >
                      {!classes.length && (
                        <option value="">No classes available</option>
                      )}
                      {classes.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {selectedExam && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300 lg:border-t-0 lg:pb-2 lg:pt-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${statusBadgeClass}`}
                    >
                      {concluded && <Lock className="h-3 w-3" aria-hidden="true" />}
                      {statusLabel}
                    </span>
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">
                      {dateRangeLabel}
                      <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                      {dates.length} {dates.length === 1 ? 'day' : 'days'}
                      <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                      {timetable.loading ? '—' : sessions.length}{' '}
                      {sessions.length === 1 ? 'paper' : 'papers'}
                    </span>
                  </div>
                )}
              </div>

              {excludedClassNames.length > 0 && (
                <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
                  Excluded from this Term 3 examination (national exams):{' '}
                  <strong>{excludedClassNames.join(', ')}</strong>
                </p>
              )}
            </section>

            {selectedExam && (
              <>
                {/* Main Scannable Schedule Table */}
                <section
                  className="workspace-panel overflow-hidden p-0 sm:p-0"
                  aria-busy={timetable.loading}
                >
                  {swapPaper && (
                    <div className="flex items-center justify-between gap-3 border-b border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
                      <p className="min-w-0">
                        Swapping <strong>{swapPaper.subject?.name || 'Paper'}</strong>{' '}
                        <span className="font-mono text-[11px] opacity-80">
                          ({swapPaper.session.durationMinutes} min)
                        </span>{' '}
                        — choose <strong>“Swap here”</strong> on a matching paper or move it to an open day.
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setSwapPaper(null);
                          announce('Swap cancelled.');
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-sky-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-100 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-200"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        Cancel
                      </button>
                    </div>
                  )}

                  {timetable.loading ? (
                    <div className="p-4">
                      <ContentSkeleton layout="timetable" rows={4} />
                    </div>
                  ) : !sessions.length ? (
                    <div className="px-6 py-10 text-center">
                      <BookOpen className="mx-auto mb-3 h-7 w-7 text-slate-400" aria-hidden="true" />
                      <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                        No papers scheduled for {selectedClass?.name || 'this class'}
                      </h2>
                      <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        Generate a timetable to arrange learning areas across the examination period.
                      </p>
                      <button
                        type="button"
                        className="workspace-button-primary mx-auto mt-4"
                        onClick={() => setWizardMode(isDraft ? 'regenerate' : 'new')}
                      >
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        {isDraft ? 'Generate timetable' : 'New examination'}
                      </button>
                    </div>
                  ) : (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-labelledby={tableCaptionId}
                      className="exam-schedule-table-wrap workspace-table-scroll rounded-none"
                    >
                      <table className="exam-schedule-table text-xs">
                        <caption id={tableCaptionId} className="sr-only">
                          {selectedExam.exam.title} timetable for {selectedClass?.name || 'selected class'}
                        </caption>
                        <thead>
                          <tr>
                            <th scope="col" className="w-40 text-left">Day</th>
                            <th scope="col" className="w-36 text-left">Time</th>
                            <th scope="col" className="text-left">Subject</th>
                            <th scope="col" className="w-52 text-left">Invigilator</th>
                            <th scope="col" className="w-32 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dates.map((date, dayIdx) => {
                            const papers = byDate.get(date) || [];
                            if (!papers.length) {
                              return (
                                <tr
                                  key={date}
                                  data-day-start="true"
                                  data-empty-day="true"
                                  className="text-slate-500 dark:text-slate-400"
                                >
                                  <th scope="row">
                                    <div className="flex items-center gap-2">
                                      <span className="font-semibold text-slate-600 dark:text-slate-300">
                                        {dateLabel(date, 'EEE, d MMM')}
                                      </span>
                                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                        Day {dayIdx + 1}
                                      </span>
                                    </div>
                                  </th>
                                  <td colSpan={3} className="italic text-slate-400 dark:text-slate-500">
                                    No papers scheduled — open day
                                  </td>
                                  <td className="text-right">
                                    {swapPaper && isDraft && (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => move(swapPaper, date)}
                                        className="inline-flex min-h-8 items-center rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
                                      >
                                        Move here
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            }

                            return papers.map((paper, pIdx) => {
                              const isFirstOfDay = pIdx === 0;
                              const isSwapSource = swapPaper?.session.id === paper.session.id;
                              const canSwapTarget =
                                Boolean(swapPaper) &&
                                !isSwapSource &&
                                swapPaper?.session.durationMinutes === paper.session.durationMinutes;

                              return (
                                <tr
                                  key={paper.session.id}
                                  data-day-start={isFirstOfDay ? 'true' : undefined}
                                  data-day-continuation={!isFirstOfDay ? 'true' : undefined}
                                  className={
                                    isSwapSource
                                      ? 'bg-sky-50/90 dark:bg-sky-950/35'
                                      : undefined
                                  }
                                >
                                  <th scope="row">
                                    <div className="flex items-center gap-2">
                                      <span className="whitespace-nowrap font-semibold">
                                        {dateLabel(date, 'EEE, d MMM')}
                                      </span>
                                      <span
                                        data-day-pill=""
                                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                          isFirstOfDay
                                            ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300'
                                            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                        }`}
                                      >
                                        Day {dayIdx + 1}
                                      </span>
                                    </div>
                                  </th>

                                  <td>
                                    <div className="flex flex-col sm:items-start items-end">
                                      <span className="whitespace-nowrap font-mono text-xs font-semibold text-sky-700 dark:text-sky-300">
                                        {paper.session.sessionTime}
                                      </span>
                                      <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                        {paper.session.durationMinutes} min
                                      </span>
                                    </div>
                                  </td>

                                  <td>
                                    <div className="flex flex-wrap items-center gap-2 sm:justify-start justify-end">
                                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                                        {paper.subject?.name || 'Learning area'}
                                      </span>
                                      {paper.subject?.code && (
                                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                          {paper.subject.code}
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  <td>
                                    {!concluded ? (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                          setInvigSearch('');
                                          setInvigPaper(paper);
                                        }}
                                        className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-slate-100 dark:hover:bg-[#13274c] disabled:opacity-50 ${
                                          paper.invigilator
                                            ? 'text-slate-700 dark:text-slate-200'
                                            : 'font-medium text-amber-700 dark:text-amber-300'
                                        }`}
                                        title="Click to reassign invigilator"
                                      >
                                        <span className="truncate">
                                          {paper.invigilator
                                            ? `${paper.invigilator.firstName} ${paper.invigilator.lastName}`
                                            : 'Unassigned'}
                                        </span>
                                      </button>
                                    ) : (
                                      <span
                                        className={
                                          paper.invigilator
                                            ? 'text-slate-700 dark:text-slate-200'
                                            : 'text-amber-700 dark:text-amber-300'
                                        }
                                      >
                                        {paper.invigilator
                                          ? `${paper.invigilator.firstName} ${paper.invigilator.lastName}`
                                          : 'Unassigned'}
                                      </span>
                                    )}
                                  </td>

                                  <td className="text-right">
                                    {concluded ? (
                                      <span className="text-[11px] text-slate-400">Locked</span>
                                    ) : swapPaper ? (
                                      isSwapSource ? (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => swap(paper)}
                                          className="inline-flex min-h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                        >
                                          Cancel
                                        </button>
                                      ) : canSwapTarget ? (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => swap(paper)}
                                          className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-sky-600 px-2.5 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                                        >
                                          <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
                                          Swap here
                                        </button>
                                      ) : (
                                        <span
                                          className="text-xs text-slate-300 dark:text-slate-600"
                                          title="Different duration"
                                        >
                                          —
                                        </span>
                                      )
                                    ) : (
                                      <div
                                        role="toolbar"
                                        aria-label={`Actions for ${paper.subject?.name || 'paper'}`}
                                        className="inline-flex items-center justify-end gap-0.5"
                                      >
                                        {isDraft && (
                                          <>
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() => move(paper)}
                                              aria-label={`Change date or time for ${paper.subject?.name || 'paper'}`}
                                              title="Change date / time"
                                              className="exam-row-icon-btn"
                                            >
                                              <Clock className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() => swap(paper)}
                                              aria-label={`Swap ${paper.subject?.name || 'paper'}`}
                                              title="Swap paper"
                                              className="exam-row-icon-btn"
                                            >
                                              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => {
                                            setInvigSearch('');
                                            setInvigPaper(paper);
                                          }}
                                          aria-label={`Reassign invigilator for ${paper.subject?.name || 'paper'}`}
                                          title="Reassign invigilator"
                                          className="exam-row-icon-btn"
                                        >
                                          <UserCheck className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            });
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Collapsible Lifecycle Footer */}
                {concluded ? (
                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#0c1830] dark:text-slate-400">
                    <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Examination concluded · Timetable is locked for reference and printing.
                    </span>
                  </div>
                ) : (
                  <details className="exam-lifecycle-details workspace-panel px-4 py-2.5 sm:px-4 sm:py-2.5">
                    <summary className="flex cursor-pointer items-center justify-between gap-3 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <span className="flex items-center gap-2">
                        Examination period lifecycle
                      </span>
                      <span className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            readiness.data?.canConclude
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300'
                          }`}
                        >
                          {readiness.loading
                            ? 'Checking…'
                            : readiness.data?.canConclude
                              ? 'Ready to conclude'
                              : 'In progress'}
                        </span>
                        <ChevronDown
                          className="exam-lifecycle-chevron h-4 w-4 text-slate-400 transition-transform"
                          aria-hidden="true"
                        />
                      </span>
                    </summary>
                    <div className="mt-3 flex flex-col items-start justify-between gap-3 border-t border-slate-100 pt-3 sm:flex-row sm:items-center dark:border-slate-800">
                      <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        {readiness.error
                          ? 'Could not check class forwarding. Refresh to try again.'
                          : readiness.data?.reason || 'Checking publication and class forwarding…'}
                      </p>
                      <button
                        type="button"
                        className="workspace-button-secondary w-full shrink-0 sm:w-auto"
                        disabled={busy || readiness.loading || !readiness.data?.canConclude}
                        onClick={() => setTerminateOpen(true)}
                      >
                        <Power className="h-4 w-4" aria-hidden="true" />
                        Conclude examination
                      </button>
                    </div>
                  </details>
                )}
              </>
            )}

            {!selectedExam && (
              <div className="workspace-panel px-6 py-10 text-center">
                <Calendar className="mx-auto mb-3 h-7 w-7 text-slate-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  No examinations yet
                </h2>
                <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                  Create your first examination timetable to get started.
                </p>
                <button
                  type="button"
                  className="workspace-button-primary mx-auto mt-4"
                  onClick={() => setWizardMode('new')}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  New examination
                </button>
              </div>
            )}
          </div>
        )}
      </PageLoadingWrapper>

      {/* Modals (unchanged workflows) */}
      <Modal
        isOpen={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        title="Examination archive"
        maxWidth="max-w-xl"
      >
        <div className="space-y-2">
          {exams.map((row) => (
            <button
              key={row.exam.id}
              type="button"
              className="flex w-full items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-left text-xs hover:border-sky-300 dark:border-slate-800"
              onClick={() => {
                setExamSelection(row.exam.id);
                setArchiveOpen(false);
              }}
            >
              <span>
                <strong className="block text-slate-800 dark:text-slate-100">
                  {row.exam.title}
                </strong>
                <span className="mt-1 block text-slate-500">
                  {row.term?.year} · Term {row.term?.termNumber}
                </span>
              </span>
              <span className="text-slate-500">{row.exam.status}</span>
            </button>
          ))}
          {!exams.length && (
            <p className="text-sm text-slate-500">No examinations available.</p>
          )}
        </div>
      </Modal>

      {movingPaper && (
        <ExamPaperScheduleModal
          key={`${movingPaper.session.id}_${moveDate || ''}`}
          paper={movingPaper}
          exam={selectedExam.exam}
          dates={dates}
          sessions={sessions}
          targetDate={moveDate}
          onClose={() => setMovingPaper(null)}
          onSaved={() => {
            setSwapPaper(null);
            timetable.refresh();
          }}
        />
      )}

      {hoursOpen && selectedExam && (
        <ExamScheduleSettingsModal
          key={examId}
          exam={selectedExam.exam}
          onClose={() => setHoursOpen(false)}
          onSaved={examsResource.refresh}
        />
      )}

      <Modal
        isOpen={publishConfirmOpen && Boolean(selectedExam) && isDraft}
        onClose={() => {
          if (!busy) setPublishConfirmOpen(false);
        }}
        title="Publish examination timetable?"
        maxWidth="max-w-lg"
        preventClose={busy}
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-sky-100 bg-sky-50/70 px-3.5 py-2.5 text-xs dark:border-sky-900/60 dark:bg-sky-950/30">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              {selectedExam?.exam.title}
            </p>
            <p className="mt-0.5 tabular-nums text-slate-600 dark:text-slate-300">
              {dateRangeLabel} · {dates.length} {dates.length === 1 ? 'day' : 'days'}
            </p>
          </div>

          <ul className="space-y-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>
                <strong className="text-slate-900 dark:text-slate-100">Staff will be notified immediately</strong>{' '}
                and the timetable will appear under <strong>Published Exam Timetables</strong> along with teachers&apos; invigilation duties.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>
                <strong className="text-slate-900 dark:text-slate-100">The schedule becomes final</strong> — it cannot be returned to draft, regenerated, or have paper dates, times, swaps, or hours/breaks modified.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>
                <strong className="text-slate-900 dark:text-slate-100">Invigilator changes stay open</strong> — you can still reassign invigilators on any paper until the examination period is concluded.
              </span>
            </li>
          </ul>

          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              disabled={busy}
              className="workspace-button-secondary"
              onClick={() => setPublishConfirmOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !examId}
              className="workspace-button-primary"
              onClick={() =>
                action(
                  () =>
                    apiClient.put(`/api/exams/${examId}/status`, {
                      status: 'APPROVED',
                    }),
                  'Examination timetable published.',
                  () => {
                    setPublishConfirmOpen(false);
                    examsResource.refresh();
                  },
                )
              }
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {busy ? 'Publishing…' : 'Publish timetable'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={terminateOpen}
        onClose={() => {
          if (!busy) setTerminateOpen(false);
        }}
        title="Conclude examination period?"
      >
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          This locks active examination papers and switches workstations to
          continuous assessment (CAT) mode.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            className="workspace-button-secondary"
            onClick={() => setTerminateOpen(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !readiness.data?.canConclude}
            className="workspace-button-primary"
            onClick={() =>
              action(
                () => apiClient.post('/api/exams/terminate-period', { examId }),
                'Examination period concluded.',
                () => {
                  setTerminateOpen(false);
                  examsResource.refresh();
                },
              )
            }
          >
            {busy ? 'Concluding…' : 'Conclude & switch to CATs'}
          </button>
        </div>
      </Modal>

      {invigPaper && (
        <Modal
          isOpen
          onClose={() => {
            if (!busy) setInvigPaper(null);
          }}
          title={`Reassign invigilator · ${invigPaper.subject?.name || 'Paper'}`}
          maxWidth="max-w-lg"
        >
          <div className="space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedClass?.name} · {dateLabel(invigPaper.session.sessionDate, 'EEE, d MMM yyyy')} · {invigPaper.session.sessionTime}
            </p>
            {currentInvigAlloc && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs dark:border-emerald-800/70 dark:bg-emerald-950/30">
                <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                  Current: {currentInvigAlloc.firstName} {currentInvigAlloc.lastName}
                </span>
                {currentInvigAlloc.allocationId && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      action(
                        () => apiClient.delete(`/api/academic-allocations/invigilators/${currentInvigAlloc.allocationId}`),
                        'Invigilator removed from paper.',
                        () => {
                          availableInvigilators.refresh();
                          setInvigPaper(null);
                        },
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" /> Remove
                  </button>
                )}
              </div>
            )}
            <input
              type="text"
              placeholder="Search staff by name or email..."
              value={invigSearch}
              onChange={(e) => setInvigSearch(e.target.value)}
              className="workspace-input w-full"
            />
            {availableInvigilators.error && (
              <RequestError message={availableInvigilators.error} onRetry={availableInvigilators.refresh} />
            )}
            {availableInvigilators.loading && !availableInvigilators.data ? (
              <p className="py-4 text-center text-xs text-slate-500">Checking teacher availability…</p>
            ) : (
              <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {filteredInvigilators.length === 0 ? (
                  <p className="p-4 text-center text-xs text-slate-500">No matching staff found.</p>
                ) : (
                  filteredInvigilators.map((teacher) => {
                    const blocked = !teacher.isAvailable && !teacher.assignedToThisSession;
                    return (
                      <div key={teacher.id} className="flex items-center justify-between gap-3 p-3 text-xs">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                            {teacher.firstName} {teacher.lastName}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {teacher.conflictReason ? (
                              <span className="font-semibold text-amber-700 dark:text-amber-300">{teacher.conflictReason}</span>
                            ) : teacher.assignedToThisSession ? (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-300">Currently assigned</span>
                            ) : (
                              'Available'
                            )}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busy || blocked || teacher.assignedToThisSession}
                          onClick={() =>
                            action(
                              () =>
                                apiClient.post('/api/academic-allocations/invigilators', {
                                  examSessionId: invigPaper.session.id,
                                  classId: invigPaper.session.classId,
                                  teacherId: teacher.id,
                                  replace: true,
                                }),
                              `Assigned ${teacher.firstName} ${teacher.lastName} as invigilator.`,
                              () => {
                                availableInvigilators.refresh();
                                setInvigPaper(null);
                              },
                            )
                          }
                          className="shrink-0 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-bold text-sky-800 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200"
                        >
                          {teacher.assignedToThisSession ? 'Assigned' : 'Assign'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </Modal>
      )}

      {wizardMode && (
        <ExamTimetableWizardModal
          isOpen
          onClose={() => setWizardMode(null)}
          existingExamId={wizardMode === 'regenerate' && !concluded ? examId : undefined}
          onGenerated={(id) => {
            if (id) setExamSelection(id);
            examsResource.refresh();
            timetable.refresh();
            readiness.refresh();
          }}
        />
      )}

      {printOpen && (
        <ExamTimetablePrintModal
          isOpen
          onClose={() => setPrintOpen(false)}
          exam={selectedExam?.exam}
          term={selectedExam?.term}
          className={selectedClass?.name || 'Class'}
          sessions={sessions}
          breaks={selectedExam?.exam.scheduleConfig?.breaks || []}
          schoolSettings={settings.data}
        />
      )}
    </div>
  );
};

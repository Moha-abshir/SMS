import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Send } from 'lucide-react';
import type { ExamSmsProgress } from '@school/shared/types';
import { Modal } from '../../../components/Modal';
import { apiClient } from '../../../lib/apiClient';

const buttonClass = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50';

export function ExamResultSmsPanel({ examId, examTitle }: { examId: string; examTitle: string }) {
  const [progress, setProgress] = useState<ExamSmsProgress | null>();
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [revision, setRevision] = useState(0);
  const url = `/api/examinations/schoolwide-overview/exams/${examId}/result-sms`;

  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function loadProgress() {
      try {
        const { data } = await apiClient.get(url, { signal: abort.signal });
        if (abort.signal.aborted) return;
        const next: ExamSmsProgress | null = data.data;
        setProgress(next);
        setError('');
      } catch (error: any) {
        if (abort.signal.aborted) return;
        setError(error.response?.data?.message || 'Could not load SMS progress.');
      }
    }
    const handleProgress = (event: Event) => {
      const target = (event as CustomEvent<string | null>).detail;
      if (target && target !== examId) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void loadProgress(), 300);
    };
    window.addEventListener('staff-sms-progress', handleProgress);
    void loadProgress();
    return () => {
      abort.abort();
      if (timer) clearTimeout(timer);
      window.removeEventListener('staff-sms-progress', handleProgress);
    };
  }, [url, examId, revision]);

  async function start() {
    if (starting) return;
    setStarting(true);
    setError('');
    try {
      const { data } = await apiClient.post(url);
      setProgress(data.data);
      setConfirming(false);
      setRevision((value) => value + 1);
    } catch (error: any) {
      setError(error.response?.data?.message || 'Could not start SMS dispatch.');
      setConfirming(false);
    } finally {
      setStarting(false);
    }
  }

  const skippedCount = progress?.grades.reduce((sum, grade) => sum + grade.skipped, 0) ?? 0;
  const issueCount = progress?.grades.reduce((sum, grade) => sum + grade.skipped + grade.unconfirmed, 0) ?? 0;
  const total = progress?.grades.reduce((sum, grade) => sum + grade.total, 0) ?? 0;
  const dispatched = progress?.grades.reduce((sum, grade) => sum + grade.submitted, 0) ?? 0;
  const canRetrySkipped = Boolean(
    progress && ((progress.state === 'COMPLETED' && skippedCount > 0) || progress.state === 'FAILED'),
  );
  return (
    <section className="workspace-panel space-y-3" aria-label="Exam results SMS">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Exam results SMS</h2>
          {progress === null && <p className="text-xs text-slate-600 dark:text-slate-400">Send results to primary guardians in grade order.</p>}
          {progress === undefined && !error && <p role="status" className="text-xs text-slate-600 dark:text-slate-400">Checking dispatch status…</p>}
          {progress && <p aria-live="polite" className="text-xs text-slate-600 dark:text-slate-400">
            {progress.state === 'QUEUED' ? 'Queued. Preparing learner results…'
              : progress.state === 'FAILED' ? 'The examination is unavailable for dispatch.'
              : progress.state === 'COMPLETED' && total === 0 ? 'No learners were eligible for this examination.'
              : `Dispatched ${dispatched}/${total} messages${issueCount ? ` · ${issueCount} need review` : ''}${progress.state === 'COMPLETED' ? ' · Finished' : ''}`}
          </p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {progress && <button type="button" className="workspace-button-secondary" onClick={() => setRevision((value) => value + 1)}>Refresh progress</button>}
          {canRetrySkipped && (
            <button type="button" className={buttonClass} onClick={() => setConfirming(true)}>
              <Send size={14} aria-hidden="true" /> Retry skipped SMS{skippedCount > 0 ? ` (${skippedCount})` : ''}
            </button>
          )}
          {progress === null && <button type="button" className={buttonClass} onClick={() => setConfirming(true)}>
            <Send size={14} aria-hidden="true" /> Send results to guardians
          </button>}
        </div>
      </div>

      {error && <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
        <span>{error}</span>
        {progress !== null && <button type="button" className="font-semibold underline" onClick={() => setRevision((value) => value + 1)}>Refresh progress</button>}
      </div>}

      {!!progress?.grades.length && <>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Progress by grade">
          {progress.grades.map((grade) => {
            const problems = grade.skipped + grade.unconfirmed;
            const done = grade.submitted + problems === grade.total;
            const active = progress.activeClassId === grade.classId;
            const label = active ? 'Sending' : !done ? 'Waiting' : problems ? 'Needs review' : 'Complete';
            return <li key={grade.classId} className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-700">
              <div className="flex items-center justify-between gap-2 text-xs">
                <strong>{grade.className}</strong>
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  {active ? <Loader2 className="animate-spin motion-reduce:animate-none text-sky-600" size={14} aria-hidden="true" />
                    : done && problems ? <AlertCircle size={14} aria-hidden="true" className="text-amber-600" />
                    : done ? <CheckCircle2 size={14} aria-hidden="true" className="text-emerald-600" /> : null}
                  {label}
                </span>
              </div>
              <progress className="mt-2 h-1.5 w-full accent-sky-600" max={grade.total} value={grade.submitted + problems} aria-label={`${grade.className} progress`} />
              <p className="mt-1 text-xs tabular-nums text-slate-600 dark:text-slate-400">
                Dispatched {grade.submitted}/{grade.total} messages{problems > 0 ? ` · ${problems} need review` : ''}
              </p>
            </li>;
          })}
        </ul>
        <p className="text-xs text-slate-500 dark:text-slate-400">Dispatched means HostPinnacle accepted the SMS for delivery.</p>
      </>}

      {!!progress?.issues.length && <details className="text-xs text-slate-700 dark:text-slate-300">
        <summary className="cursor-pointer font-semibold">Review skipped or unconfirmed messages</summary>
        <ul className="mt-2 space-y-1.5 pl-4">
          {progress.issues.map((issue) => <li key={issue.studentId}>
            <strong>{issue.className} · {issue.studentName}</strong> · {issue.issue}
          </li>)}
        </ul>
        {issueCount > progress.issues.length && <p className="mt-2">Showing the first {progress.issues.length} of {issueCount} messages needing review.</p>}
      </details>}

      <Modal isOpen={confirming} onClose={() => { if (!starting) setConfirming(false); }} title={canRetrySkipped ? 'Retry skipped exam SMS' : 'Send exam results by SMS'}>
        <div className="space-y-4">
          {canRetrySkipped ? (
            <>
              <p className="text-sm">Retry skipped messages for <strong>{examTitle}</strong> using the latest guardian contacts and scores?</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">Already-sent and unconfirmed guardians will not be messaged again.</p>
            </>
          ) : (
            <>
              <p className="text-sm">Send <strong>{examTitle}</strong> results to primary guardians? The queue works through grades in order and continues after you leave this page.</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">Each message uses one SMS where possible and up to two for longer results.</p>
            </>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700" disabled={starting} onClick={() => setConfirming(false)}>Cancel</button>
            <button type="button" className={buttonClass} disabled={starting} onClick={() => void start()}>{starting ? 'Queuing…' : canRetrySkipped ? 'Retry skipped' : 'Start dispatch'}</button>
          </div>
        </div>
      </Modal>
    </section>
  );
}

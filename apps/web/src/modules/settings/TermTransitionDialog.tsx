import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { TermTransitionPeriod, TermTransitionReview } from '@school/shared/types';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { formatDate } from '../../lib/formatters';

function termLabel(term: TermTransitionPeriod) {
  return `Term ${term.termNumber}, ${term.year}`;
}

export function TermTransitionDialog({ termId, onClose, onConfirmed }: {
  termId: string;
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const { data: review, loading, error, refresh } = useApiResource<TermTransitionReview>(
    `/api/academic-terms/${termId}/transition-review`,
    (value) => !!value && typeof value === 'object' && 'reviewToken' in value && typeof value.reviewToken === 'string',
  );
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmationError, setConfirmationError] = useState('');
  const byClass = new Map<string, TermTransitionReview['missedRegisters']>();
  for (const register of review?.missedRegisters ?? []) {
    const previous = byClass.get(register.classId) ?? [];
    previous.push(register);
    byClass.set(register.classId, previous);
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review || saving || (review.requiresReason && !reason.trim())) return;
    setSaving(true);
    setConfirmationError('');
    try {
      await apiClient.put(`/api/academic-terms/${termId}`, {
        isCurrent: true,
        reviewToken: review.reviewToken,
        reason: reason.trim(),
      });
      onConfirmed();
    } catch (failure: any) {
      setConfirmationError(failure.response?.data?.message || 'Could not switch the current term. Try again.');
      if (failure.response?.status === 409) refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen title="Review term transition" maxWidth="max-w-xl" onClose={() => { if (!saving) onClose(); }}>
      {loading && <p role="status" className="text-sm text-slate-600">Checking term-end items…</p>}
      {error && <RequestError message={error} onRetry={refresh} />}
      {confirmationError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{confirmationError}</p>}
      {review && (
        <form onSubmit={confirm} className="space-y-4">
          <dl className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-slate-500">Current term</dt>
              <dd className="font-semibold">{review.from ? termLabel(review.from) : 'None selected'}</dd>
              {review.from && <dd className="text-xs text-slate-600">Ends {formatDate(review.from.endDate)}</dd>}
            </div>
            <div>
              <dt className="text-xs text-slate-500">Incoming term</dt>
              <dd className="font-semibold">{termLabel(review.to)}</dd>
              <dd className="text-xs text-slate-600">{formatDate(review.to.startDate)} to {formatDate(review.to.endDate)}</dd>
            </div>
          </dl>

          {(review.beforeOutgoingEnds || review.beforeIncomingStarts) && (
            <ul className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              {review.beforeOutgoingEnds && <li>The current term is still within its scheduled dates.</li>}
              {review.beforeIncomingStarts && <li>The incoming term has yet to reach its scheduled start date.</li>}
            </ul>
          )}

          {review.from && (
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 px-3">
              <div className="space-y-1 py-3">
                <h4 className="text-sm font-semibold">Missed class registers</h4>
                {byClass.size === 0 ? <p className="text-xs text-slate-600">No missed registers.</p> : (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-sky-700">
                      {review.missedRegisters.length} across {byClass.size} {byClass.size === 1 ? 'class' : 'classes'}
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {[...byClass.values()].map((registers) => (
                        <li key={registers[0].classId}>
                          <span className="font-medium">{registers[0].className}</span>
                          <ul className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                            {registers.map(({ date }) => (
                              <li key={date}><Link className="text-sky-700 underline" to={`/attendance?date=${date}`}>{formatDate(date)}</Link></li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>

              <div className="space-y-1 py-3">
                <h4 className="text-sm font-semibold">Examinations still open</h4>
                {review.openExams.length === 0 ? <p className="text-xs text-slate-600">No open examinations.</p> : (
                  <ul className="space-y-1 text-sm">
                    {review.openExams.map((exam) => (
                      <li key={exam.id}>
                        {exam.status === 'APPROVED'
                          ? <Link className="text-sky-700 underline" to={`/school-results?examId=${exam.id}`}>{exam.title}</Link>
                          : <span>{exam.title} <span className="text-xs text-slate-600">· Awaiting DOS review</span></span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-1 py-3">
                <h4 className="text-sm font-semibold">Fee carry-forwards</h4>
                {review.pendingCarryForwards === 0
                  ? <p className="text-xs text-slate-600 dark:text-slate-400">No requests awaiting a decision.</p>
                  : <Link className="text-sm text-sky-700 underline dark:text-sky-300" to="/learner-balances?tab=carry">
                      Review {review.pendingCarryForwards} pending {review.pendingCarryForwards === 1 ? 'request' : 'requests'}
                    </Link>}
              </div>

              <div className="space-y-1 py-3">
                <h4 className="text-sm font-semibold">Pending fee payment intakes</h4>
                {!review.pendingIntakes
                  ? <p className="text-xs text-slate-600 dark:text-slate-400">No office payment submissions awaiting bursar review.</p>
                  : <p className="text-sm text-amber-800 dark:text-amber-200">
                      {review.pendingIntakes} pending {review.pendingIntakes === 1 ? 'submission' : 'submissions'} in the bursar intake queue.
                    </p>}
              </div>
            </div>
          )}

          {review.requiresReason && (
            <label className="block space-y-1 text-sm font-medium">
              <span>Reason for proceeding</span>
              <textarea className="workspace-input w-full" rows={2} required maxLength={1000} value={reason}
                onChange={(event) => setReason(event.target.value)} disabled={saving} />
            </label>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button className="workspace-button-secondary" type="button" onClick={onClose} disabled={saving}>Cancel</button>
            <button className="workspace-button-primary" type="submit" disabled={saving || (review.requiresReason && !reason.trim())}>
              {saving ? 'Switching term…' : 'Confirm term switch'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

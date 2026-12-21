import { useState, type FormEvent } from 'react';
import type { PromotionPreview } from '@school/shared/types';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { apiClient } from '../../lib/apiClient';
import { useApiResource } from '../../hooks/useApiResource';

const path = '/api/academic-terms/year-end-promotion';

export function YearEndPromotionDialog({ onClose, onConfirmed }: {
  onClose: () => void;
  onConfirmed: (summary: string) => void;
}) {
  const { data, error, loading, refresh } = useApiResource<PromotionPreview>(path);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const graduation = data?.graduationSummary;
  const hasLeaving = !!data?.groups.some(group => group.leavingSchool && group.learners > 0);
  const canApply = !!data && !data.blockers.length && confirmed;

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !canApply || saving) return;
    setSaving(true);
    setFailure('');
    try {
      const { data: response } = await apiClient.post(path, {
        fromYear: data.fromYear, token: data.token,
      });
      const { promoted, graduated = 0, pendingGraduation = 0, toYear } = response.data;
      const parts = [`${promoted} promoted`, `${graduated} graduated`];
      if (pendingGraduation > 0) parts.push(`${pendingGraduation} held pending graduation fee clearance`);
      onConfirmed(`${parts.join(', ')}. Term 1, ${toYear} is now current.`);
    } catch (err: any) {
      setFailure(err.response?.data?.message || 'Could not complete the promotion.');
      if (err.response?.status === 409) {
        setConfirmed(false);
        refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen title="Year-end promotion" maxWidth="max-w-2xl" onClose={() => { if (!saving) onClose(); }}>
      {loading && <p role="status" className="text-sm">Preparing the promotion preview…</p>}
      {error && <RequestError message={error} onRetry={refresh} />}
      {failure && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{failure}</p>}
      {data && (
        <form onSubmit={apply} className="space-y-4 text-sm">
          <div>
            <h4 className="font-semibold">{data.fromYear} → {data.toYear}</h4>
            {data.nextTermStarts && <p className="text-slate-600 dark:text-slate-400">Incoming Term 1 starts {data.nextTermStarts}.</p>}
          </div>
          {!!data.blockers.length && <ul className="list-disc rounded-lg border border-amber-400/50 bg-amber-50 py-2 pl-7 pr-3 dark:bg-amber-950/40">
            {data.blockers.map(item => <li key={item}>{item}</li>)}
          </ul>}
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-700">
            {data.groups.map(group => (
              <li key={group.classId} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 py-2.5">
                <span className="font-medium">{group.className} → {group.destinationName || (group.leavingSchool ? 'Graduation (Grade 9)' : 'Destination needed')}</span>
                <span>{group.learners} learners</span>
                <span className="col-span-2 text-xs text-slate-600 dark:text-slate-400">
                  {group.leavingSchool
                    ? 'Graduating cohort — class teacher will be unlinked'
                    : group.teacherName
                      ? `${group.teacherName} will be unlinked (suggested for ${group.destinationName || 'next grade'})`
                      : 'Class teacher unassigned'}
                </span>
              </li>
            ))}
          </ul>

          {hasLeaving && graduation && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs dark:border-slate-700 dark:bg-slate-900/50">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  {graduation.clearedCount} Grade 9 learner{graduation.clearedCount === 1 ? '' : 's'} cleared &amp; ready to graduate
                </span>
                {graduation.unpaidCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 font-bold text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                    {graduation.unpaidCount} with outstanding fees
                  </span>
                )}
              </div>

              {graduation.unpaidCount > 0 && (
                <div className="space-y-2">
                  <p className="text-amber-900 dark:text-amber-200">
                    Learners cannot graduate with outstanding fees. The learners below will be placed on{' '}
                    <strong>Pending Graduation</strong> (not billed for {data.toYear}) and can be graduated once their balances are cleared.
                  </p>
                  <div className="max-h-48 overflow-x-auto overflow-y-auto rounded-lg border border-amber-200 bg-white dark:border-amber-800/60 dark:bg-[#091326]">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-amber-50 font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                        <tr>
                          <th className="p-2">Learner</th>
                          <th className="p-2">Assessment No</th>
                          <th className="p-2">Guardian</th>
                          <th className="p-2 text-right">Balance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {graduation.unpaidLearners.map((learner) => (
                          <tr key={learner.id}>
                            <td className="p-2 font-semibold">{learner.fullName}</td>
                            <td className="p-2 font-mono">{learner.assessmentNumber || '—'}</td>
                            <td className="p-2">{learner.guardianName} ({learner.guardianPhone})</td>
                            <td className="p-2 text-right font-mono font-bold text-amber-700 dark:text-amber-300">
                              KES {Number(learner.outstandingBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {!!data.staffingGaps.length && (
            <p className="rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-200">
              All classes will be unlinked from their previous class teachers on promotion. The Deputy Head will be notified to assign class teachers for {data.toYear} with previous-year suggestions.
            </p>
          )}
          {!!data.futureAdmissions && <p>{data.futureAdmissions} learners admitted after the outgoing term keep their current placements.</p>}
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={saving || !!data.blockers.length} />
            <span>I reviewed these moves and want to open Term 1, {data.toYear}, now.</span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="workspace-button-secondary" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="workspace-button-primary" disabled={!canApply || saving}>{saving ? 'Promoting…' : 'Promote now'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

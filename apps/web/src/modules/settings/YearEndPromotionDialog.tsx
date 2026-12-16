import { useState, type FormEvent } from 'react';
import type { CompletionStatus, PromotionPreview } from '@school/shared/types';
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
  const [completionStatus, setCompletionStatus] = useState<CompletionStatus | ''>('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const leaving = !!data?.groups.some(group => group.leavingSchool && group.learners > 0);
  const canApply = !!data && !data.blockers.length && confirmed && (!leaving || !!completionStatus);

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !canApply || saving) return;
    setSaving(true);
    setFailure('');
    try {
      const { data: response } = await apiClient.post(path, {
        fromYear: data.fromYear, token: data.token, completionStatus: completionStatus || undefined,
      });
      const { promoted, completed, toYear } = response.data;
      onConfirmed(`${promoted} promoted, ${completed} leaving school. Term 1, ${toYear} is now current.`);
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
            {data.nextTermStarts && <p className="text-slate-600">Incoming Term 1 starts {data.nextTermStarts}.</p>}
          </div>
          {!!data.blockers.length && <ul className="list-disc rounded-lg border border-amber-400/50 bg-amber-50 py-2 pl-7 pr-3 dark:bg-amber-950/40">
            {data.blockers.map(item => <li key={item}>{item}</li>)}
          </ul>}
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 px-3">
            {data.groups.map(group => (
              <li key={group.classId} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 py-2.5">
                <span className="font-medium">{group.className} → {group.destinationName || (group.leavingSchool ? 'Leaving school' : 'Destination needed')}</span>
                <span>{group.learners} learners</span>
                <span className="col-span-2 text-xs text-slate-600">
                  {group.leavingSchool ? 'No destination class for this teacher' : group.teacherName ? `${group.teacherName} follows the cohort` : 'Class teacher unassigned'}
                </span>
              </li>
            ))}
          </ul>
          {!!data.staffingGaps.length && <p>Classes needing a teacher after promotion: {data.staffingGaps.join(', ')}.</p>}
          {!!data.futureAdmissions && <p>{data.futureAdmissions} learners admitted after the outgoing term keep their current placements.</p>}
          {leaving && <label className="block">
            <span className="mb-1 block font-medium">Outcome for learners leaving school</span>
            <select className="workspace-input w-full" value={completionStatus} onChange={event => setCompletionStatus(event.target.value as CompletionStatus | '')} disabled={saving} required>
              <option value="">Choose an outcome</option>
              <option value="GRADUATED">Mark as graduated</option>
              <option value="TRANSFERRED">Mark as transferred</option>
            </select>
          </label>}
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

import { BookmarkPlus, Users } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import type { SchoolEventContact, SchoolEventParentGroup, SchoolEventParentGroupSelection } from '@school/shared/types';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';

const url = '/api/school-events/parent-groups';

export function EventParentGroupsPicker({ selected, onLoad, onBusyChange }: {
  selected: SchoolEventContact[];
  onLoad: (contacts: SchoolEventContact[]) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const groups = useApiResource<SchoolEventParentGroup[]>(url, Array.isArray, true);
  const [groupId, setGroupId] = useState('');
  const [showName, setShowName] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; failed?: boolean } | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    onBusyChange(false);
  }, [onBusyChange]);

  async function run(task: (signal: AbortSignal) => Promise<void>, fallback: string) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    onBusyChange(true);
    setFeedback(null);
    try {
      await task(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setFeedback({ message: (isAxiosError(error) && error.response?.data?.message) || fallback, failed: true });
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onBusyChange(false);
      }
    }
  }

  function load() {
    void run(async (signal) => {
      const { data } = await apiClient.get<{ data: SchoolEventParentGroupSelection }>(`${url}/${groupId}`, { signal });
      if (signal.aborted) return;
      const { contacts, unavailableCount, sharedMobileCount } = data.data;
      onLoad(contacts);
      const status = contacts.length ? 'Group loaded into the recipient list.' : 'No eligible mobile numbers in this group.';
      const skipped = unavailableCount ? ` ${unavailableCount} unavailable or missing a valid number.` : '';
      const shared = sharedMobileCount ? ` ${sharedMobileCount} shared mobile ${sharedMobileCount === 1 ? 'entry merged' : 'entries merged'}.` : '';
      setFeedback({ message: status + skipped + shared });
    }, 'Could not load the parent group.');
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !selected.length) return;
    void run(async (signal) => {
      const { data } = await apiClient.post<{ data: SchoolEventParentGroup }>(url, {
        name: name.trim(), guardianIds: selected.map((contact) => contact.id),
      }, { signal });
      if (signal.aborted) return;
      setGroupId(data.data.id);
      setShowName(false);
      setName('');
      setFeedback({ message: `Saved ${data.data.name}.` });
      groups.refresh();
    }, 'Could not save the parent group.');
  }

  return (
    <section aria-label="Saved parent groups" className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold"><Users size={15} className="text-sky-600 dark:text-sky-400" aria-hidden="true" /> Saved parent groups</h4>
        <button type="button" className="workspace-button-secondary" aria-expanded={showName} disabled={busy || !selected.length}
          onClick={() => { setShowName(!showName); setFeedback(null); }}>
          <BookmarkPlus size={15} aria-hidden="true" /> Save as group
        </button>
      </div>
      {groups.error && <RequestError message={groups.error} onRetry={groups.refresh} />}
      {groups.loading && !groups.data && <p role="status" className="text-xs text-slate-600 dark:text-slate-400">Loading groups…</p>}
      {!!groups.data?.length && <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-36 flex-1 space-y-1 text-xs font-semibold"><span>Parent group</span>
          <select className="workspace-input w-full font-normal" value={groupId} disabled={busy} onChange={(event) => {
            setGroupId(event.target.value);
            setFeedback(null);
          }}>
            <option value="">Choose a group</option>
            {groups.data.map((group) => <option key={group.id} value={group.id}>{group.name} · {group.memberCount}</option>)}
          </select>
        </label>
        <button type="button" className="workspace-button-secondary" disabled={busy || !groupId} onClick={load}>Add group to recipients</button>
      </div>}
      {groups.data?.length === 0 && !showName && <p className="text-xs text-slate-600 dark:text-slate-400">Select parents to save them as a reusable group.</p>}
      {showName && <form className="flex flex-wrap items-end gap-2" onSubmit={save}>
        <label className="min-w-36 flex-1 space-y-1 text-xs font-semibold"><span>Group name</span>
          <input className="workspace-input w-full font-normal" placeholder="e.g. Parent committee" maxLength={100} required autoFocus
            value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
        </label>
        <button type="submit" className="workspace-button-primary" disabled={busy || !selected.length || !name.trim()}>Save group</button>
      </form>}
      {feedback && <p role={feedback.failed ? 'alert' : 'status'} className={`text-xs ${feedback.failed ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-400'}`}>{feedback.message}</p>}
    </section>
  );
}

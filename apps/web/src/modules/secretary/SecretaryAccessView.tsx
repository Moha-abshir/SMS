import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { SecretaryActivity, SecretaryActivityId, SecretarySelections } from '@school/shared/types';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';

type Secretary = { id: string; firstName: string; lastName: string; email: string };
type Settings = { version: number; selections: SecretarySelections };

export function SecretaryAccessView() {
  const directory = useApiResource<{ secretaries: Secretary[]; activities: SecretaryActivity[] }>('/api/secretary-access');
  const [selected, setSelected] = useState('');
  const userId = selected || directory.data?.secretaries[0]?.id;
  const settings = useApiResource<Settings>(userId ? `/api/secretary-access/${userId}` : null);

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={ShieldCheck} title="Secretary Activities" description="Choose activities and approval rules for each Secretary." />
      {directory.loading && <ContentSkeleton layout="cards" />}
      {directory.error && <LoadError message={directory.error} retry={directory.refresh} />}
      {directory.data && (
        directory.data.secretaries.length === 0 ? (
          <p className="workspace-panel text-sm">There are no active Secretary accounts. Add a Secretary in Staff Management to assign activities.</p>
        ) : (
          <>
            <label className="workspace-panel block max-w-lg space-y-1.5 text-sm">
              <span>Secretary</span>
              <select className="workspace-input w-full" value={userId} onChange={(event) => setSelected(event.target.value)}>
                {directory.data.secretaries.map(({ id, firstName, lastName, email }) => <option key={id} value={id}>{firstName} {lastName} ({email})</option>)}
              </select>
            </label>
            {settings.loading && <ContentSkeleton layout="cards" />}
            {settings.error && <LoadError message={settings.error} retry={settings.refresh} />}
            {userId && settings.data && (
              <SecretaryActivityForm key={userId} userId={userId} initialSettings={settings.data} activities={directory.data.activities} reload={settings.refresh} />
            )}
          </>
        )
      )}
    </div>
  );
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="workspace-panel space-y-3 text-sm">
      <p role="alert">{message}</p>
      <button type="button" className="workspace-button-secondary" onClick={retry}>Try again</button>
    </div>
  );
}

function SecretaryActivityForm({ userId, initialSettings, activities, reload }: {
  userId: string; initialSettings: Settings; activities: SecretaryActivity[]; reload: () => void;
}) {
  const [saved, setSaved] = useState(initialSettings);
  const [selections, setSelections] = useState(saved.selections);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const groups = Array.from(new Set(activities.map(({ group }) => group)));
  const changed = activities.some(({ id }) => selections[id] !== saved.selections[id]);

  function setMode(id: SecretaryActivityId, mode: SecretarySelections[SecretaryActivityId]) {
    setSelections((previous) => {
      const next = { ...previous };
      if (mode) next[id] = mode;
      else delete next[id];
      return next;
    });
    setMessage('');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !changed || conflict) return;
    setSaving(true);
    setError('');
    try {
      const response = await apiClient.put<{ data: Settings }>(`/api/secretary-access/${userId}`, { version: saved.version, selections });
      setSaved(response.data.data);
      setSelections(response.data.data.selections);
      setMessage('Secretary activities saved.');
    } catch (error: any) {
      setConflict(error.response?.status === 409);
      setError(error.response?.data?.message || 'Could not save Secretary activities. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3">
      <p className="text-sm text-slate-600 dark:text-slate-400">Allow an activity to delegate it. Activities that require approval go to the Head Teacher unless automatic approval is selected. Choices for planned activities are saved and take effect when the workflow becomes available.</p>
      <fieldset disabled={saving || conflict} className="space-y-3">
        {groups.map((group) => (
          <section key={group} className="workspace-panel !p-0 overflow-hidden">
            <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold dark:border-slate-800">{group}</h2>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {activities.filter((activity) => activity.group === group).map((activity) => {
                const { id, label, available, approval } = activity;
                const mode = selections[id];
                return (
                  <div key={id} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_7rem_11rem] sm:items-center">
                    <div>
                      <p className="text-sm">{label}</p>
                      {!available && <p className="text-xs text-slate-500 dark:text-slate-400">{id === 'attendance.staff_reports' ? 'Future development' : 'Planned'}</p>}
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" aria-label={`Allow ${label}`} checked={Boolean(mode)} onChange={(event) => setMode(id, event.target.checked ? (approval ? 'review' : 'direct') : undefined)} className="size-4 accent-sky-600" />
                      Allow
                    </label>
                    {approval ? (
                      <label className="flex items-center gap-2 text-sm has-[:disabled]:opacity-60">
                        <input type="checkbox" aria-label={`Automatically approve ${label}`} checked={mode === 'automatic'} disabled={!mode} onChange={(event) => setMode(id, event.target.checked ? 'automatic' : 'review')} className="size-4 accent-sky-600" />
                        Automatic approval
                      </label>
                    ) : <span className="text-xs text-slate-500 dark:text-slate-400">No approval needed</span>}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </fieldset>
      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-white px-3 py-3 dark:border-slate-800 dark:bg-[#0d182d]">
        <button className="workspace-button-primary" type="submit" disabled={!changed || saving || conflict}>{saving ? 'Saving…' : 'Save activities'}</button>
        {conflict && <button type="button" className="workspace-button-secondary" onClick={reload}>Reload latest settings</button>}
        {error && <span role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</span>}
        {message && <span role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{message}</span>}
      </div>
    </form>
  );
}

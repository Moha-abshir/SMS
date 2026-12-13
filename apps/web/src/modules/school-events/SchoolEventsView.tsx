import { useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import { CalendarDays, Clock, MapPin, Plus } from 'lucide-react';
import { schoolEventTypes, type SchoolEvent, type SchoolEventType } from '@school/shared/types';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { EventAnnouncements } from './EventAnnouncements';
import { EventSmsComposer } from './EventSmsComposer';
import { displayEventDate, eventLabels } from './schoolEventUi';

const emptyEvent = {
  id: '', title: '', eventType: 'SCHOOL_EVENT' as SchoolEventType, eventDate: '',
  startTime: '', endTime: '', location: '', description: '',
};

function SelectedEvent({ event }: { event: SchoolEvent }) {
  const [newNotice, setNewNotice] = useState<string | null>(null);
  return (
    <div className="min-w-0 space-y-4">
      <section className="workspace-panel space-y-2" aria-label="Event details">
        <p className="text-xs font-semibold text-sky-700 dark:text-sky-300">{eventLabels[event.eventType] || event.eventType}</p>
        <h2 className="break-words text-lg font-semibold">{event.title}</h2>
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-slate-600 dark:text-slate-300">
          <li className="flex items-center gap-1.5"><CalendarDays size={15} aria-hidden="true" />{displayEventDate(event.eventDate)}</li>
          {event.startTime && <li className="flex items-center gap-1.5"><Clock size={15} aria-hidden="true" />{event.startTime}{event.endTime ? `–${event.endTime}` : ''} EAT</li>}
          {event.location && <li className="flex min-w-0 items-center gap-1.5"><MapPin size={15} className="shrink-0" aria-hidden="true" /><span className="break-words">{event.location}</span></li>}
        </ul>
        {event.description && <p className="whitespace-pre-wrap break-words text-sm text-slate-600 dark:text-slate-300">{event.description}</p>}
      </section>
      <EventSmsComposer event={event} onQueued={setNewNotice} />
      <EventAnnouncements eventId={event.id} newNoticeId={newNotice} />
    </div>
  );
}

export function SchoolEventsView() {
  const events = useApiResource<SchoolEvent[]>('/api/school-events', Array.isArray);
  const [searchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('eventId'));
  const [draft, setDraft] = useState(emptyEvent);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState('');
  const selected = events.data?.find((event) => event.id === selectedId) ?? events.data?.[0];

  async function createEvent() {
    if (saving) return;
    setSaving(true);
    setCreateError('');
    try {
      const { data } = await apiClient.post('/api/school-events', {
        ...draft, title: draft.title.trim(), startTime: draft.startTime || null, endTime: draft.endTime || null,
        location: draft.location.trim() || null, description: draft.description.trim() || null,
      });
      setSelectedId(data.data.id);
      setCreating(false);
      events.refresh();
    } catch (error: any) {
      setCreateError(error.response?.data?.message || 'Could not create the event.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={CalendarDays} title="School Events" description="Create school events and send SMS announcements to selected staff and parents.">
        <button className="workspace-button-primary" type="button" onClick={() => {
          setDraft({ ...emptyEvent, id: crypto.randomUUID() });
          setCreateError('');
          setCreating(true);
        }}><Plus size={16} aria-hidden="true" /> Create event</button>
      </WorkspaceHeader>
      {events.error && <RequestError message={events.error} onRetry={events.refresh} />}
      {events.loading && <p role="status" className="workspace-panel text-sm">Loading events…</p>}
      {events.data?.length === 0 && <div className="workspace-panel py-8 text-center text-sm text-slate-600 dark:text-slate-400">No school events yet.</div>}
      {!!selected && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(12rem,0.65fr)_minmax(0,2fr)]">
          <section aria-label="School event list" className="workspace-panel min-w-0 space-y-2">
            <h2 className="text-sm font-semibold">Events</h2>
            <ul className="max-h-[35rem] space-y-1 overflow-auto">
              {events.data?.map((event) => <li key={event.id}>
                <button type="button" aria-pressed={selected.id === event.id} onClick={() => setSelectedId(event.id)}
                  className="w-full rounded-lg border border-transparent p-2.5 text-left text-sm hover:bg-slate-100 aria-pressed:border-sky-200 aria-pressed:bg-sky-50 dark:hover:bg-slate-800 dark:aria-pressed:border-sky-900 dark:aria-pressed:bg-sky-950/50">
                  <span className="block break-words font-semibold">{event.title}</span>
                  <span className="block text-xs text-slate-600 dark:text-slate-400">{displayEventDate(event.eventDate)}</span>
                </button>
              </li>)}
            </ul>
          </section>
          <SelectedEvent key={selected.id} event={selected} />
        </div>
      )}

      <Modal title="Create school event" maxWidth="max-w-xl" isOpen={creating} onClose={() => { if (!saving) setCreating(false); }}>
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void createEvent(); }}>
          <label className="block space-y-1 text-sm"><span>Event title</span>
            <input className="workspace-input w-full" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} required maxLength={200} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block min-w-0 space-y-1 text-sm"><span>Event type</span>
              <select className="workspace-input w-full" value={draft.eventType} onChange={(event) => setDraft({ ...draft, eventType: event.target.value as SchoolEventType })}>
                {schoolEventTypes.map((type) => <option key={type} value={type}>{eventLabels[type]}</option>)}
              </select>
            </label>
            <label className="block min-w-0 space-y-1 text-sm"><span>Event date</span>
              <input className="workspace-input w-full" type="date" value={draft.eventDate} onChange={(event) => setDraft({ ...draft, eventDate: event.target.value })} required />
            </label>
            <label className="block min-w-0 space-y-1 text-sm"><span>Start time (EAT)</span>
              <input className="workspace-input w-full" type="time" value={draft.startTime} onChange={(event) => setDraft({ ...draft, startTime: event.target.value })} required={!!draft.endTime} />
            </label>
            <label className="block min-w-0 space-y-1 text-sm"><span>End time (EAT)</span>
              <input className="workspace-input w-full" type="time" value={draft.endTime} onChange={(event) => setDraft({ ...draft, endTime: event.target.value })} />
            </label>
          </div>
          <label className="block space-y-1 text-sm"><span>Venue</span>
            <input className="workspace-input w-full" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} maxLength={150} />
          </label>
          <label className="block space-y-1 text-sm"><span>Notes</span>
            <textarea className="workspace-input w-full" rows={2} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} maxLength={2000} />
          </label>
          {createError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{createError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="workspace-button-secondary" disabled={saving} onClick={() => setCreating(false)}>Cancel</button>
            <button type="submit" className="workspace-button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save event'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

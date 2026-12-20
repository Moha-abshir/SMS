import { useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { CalendarDays, ChevronRight, Clock, MapPin, Plus } from 'lucide-react';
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

function SelectedEvent({ event, canManage }: { event: SchoolEvent; canManage: boolean }) {
  const [newNotice, setNewNotice] = useState<string | null>(null);
  return (
    <div className="min-w-0 space-y-4">
      <section className="relative overflow-hidden rounded-xl border border-sky-200 bg-gradient-to-br from-sky-50 via-white to-white p-4 sm:p-5 dark:border-slate-800 dark:from-sky-950/60 dark:via-slate-900 dark:to-slate-900" aria-label="Event details">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-sky-200 bg-white text-sky-700 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300">
            <CalendarDays size={21} aria-hidden="true" />
          </span>
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-sky-800 dark:text-sky-300">{eventLabels[event.eventType] || event.eventType}</p>
            <h2 className="break-words text-xl font-bold leading-tight">{event.title}</h2>
          </div>
        </div>
        <dl className="mt-4 flex flex-wrap gap-2 text-sm text-slate-700 dark:text-slate-200">
          <div className="rounded-lg bg-white/90 px-3 py-1.5 dark:bg-slate-950/50">
            <dt className="sr-only">Date</dt>
            <dd>{displayEventDate(event.eventDate)}</dd>
          </div>
          {event.startTime && <div className="rounded-lg bg-white/90 px-3 py-1.5 dark:bg-slate-950/50">
            <dt className="sr-only">Time</dt>
            <dd className="flex items-center gap-1.5"><Clock size={15} aria-hidden="true" />{event.startTime}{event.endTime ? `–${event.endTime}` : ''} EAT</dd>
          </div>}
          {event.location && <div className="min-w-0 rounded-lg bg-white/90 px-3 py-1.5 dark:bg-slate-950/50">
            <dt className="sr-only">Venue</dt>
            <dd className="flex items-center gap-1.5"><MapPin size={15} className="shrink-0" aria-hidden="true" /><span className="break-words">{event.location}</span></dd>
          </div>}
        </dl>
        {event.description && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-slate-600 dark:text-slate-300">{event.description}</p>}
        {!canManage && (
          <p className="mt-4 border-t border-sky-100 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            School events and SMS announcements are managed by the School Secretary.
          </p>
        )}
      </section>
      {canManage && (
        <>
          <EventSmsComposer event={event} onQueued={setNewNotice} />
          <EventAnnouncements eventId={event.id} newNoticeId={newNotice} />
        </>
      )}
    </div>
  );
}

export function SchoolEventsView({ canManage = false }: { canManage?: boolean }) {
  const events = useApiResource<SchoolEvent[]>('/api/school-events', Array.isArray, true);
  const [searchParams] = useSearchParams();
  const eventIdParam = searchParams.get('eventId');
  const [selectedId, setSelectedId] = useState<string | null>(eventIdParam);
  const [draft, setDraft] = useState(emptyEvent);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState('');
  const selected = events.data?.find((event) => event.id === selectedId) ?? events.data?.[0];

  useEffect(() => {
    if (eventIdParam) setSelectedId(eventIdParam);
  }, [eventIdParam]);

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
      <WorkspaceHeader
        icon={CalendarDays}
        title="School Events"
        description={canManage ? 'Plan events and send SMS announcements to staff or parents.' : 'View school events, dates, venues, and schedule notes.'}
      >
        {canManage && (
          <button className="workspace-button-primary" type="button" onClick={() => {
            setDraft({ ...emptyEvent, id: crypto.randomUUID() });
            setCreateError('');
            setCreating(true);
          }}><Plus size={16} aria-hidden="true" /> Create event</button>
        )}
      </WorkspaceHeader>
      {events.error && <RequestError message={events.error} onRetry={events.refresh} />}
      {events.loading && <p role="status" className="workspace-panel text-sm">Loading events…</p>}
      {events.data?.length === 0 && <div className="workspace-panel py-8 text-center text-sm text-slate-600 dark:text-slate-400">No school events yet.</div>}
      {!!selected && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(11rem,0.55fr)_minmax(0,2fr)]">
          <section aria-label="School event list" className="workspace-panel min-w-0 space-y-2">
            <label className="block space-y-2 text-sm font-semibold lg:hidden">
              <span>Choose an event</span>
              <select className="workspace-input w-full font-normal" value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
                {events.data?.map((event) => <option key={event.id} value={event.id}>{event.title} · {displayEventDate(event.eventDate)}</option>)}
              </select>
            </label>
            <h2 className="hidden px-1 text-sm font-semibold lg:block">Events</h2>
            <ul className="hidden max-h-[35rem] space-y-1 overflow-auto lg:block">
              {events.data?.map((event) => <li key={event.id}>
                <button type="button" aria-pressed={selected.id === event.id} onClick={() => setSelectedId(event.id)}
                  className="flex w-full min-w-0 items-center gap-2 rounded-lg border border-transparent p-2.5 text-left text-sm hover:bg-slate-100 aria-pressed:border-sky-200 aria-pressed:bg-sky-50 dark:hover:bg-slate-800 dark:aria-pressed:border-sky-900 dark:aria-pressed:bg-sky-950/50">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-semibold">{event.title}</span>
                    <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">{displayEventDate(event.eventDate)}</span>
                  </span>
                  <ChevronRight size={15} className="shrink-0 text-slate-500" aria-hidden="true" />
                </button>
              </li>)}
            </ul>
          </section>
          <SelectedEvent key={selected.id} event={selected} canManage={canManage} />
        </div>
      )}

      {canManage && (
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
      )}
    </div>
  );
}

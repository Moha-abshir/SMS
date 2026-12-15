import { useRef, useState } from 'react';
import { Check, MessageSquare, Search, Send, UserPlus, Users, X } from 'lucide-react';
import {
  measureSms, type SchoolEvent, type SchoolEventContact, type SchoolEventParentAudience,
} from '@school/shared/types';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { EventParentGroupsPicker } from './EventParentGroupsPicker';
import { contactLabels, displayEventDate } from './schoolEventUi';

const api = '/api/school-events';
type AudienceGroup = 'staff' | 'parents';

function recipientCount(total: number) {
  return `${total} ${total === 1 ? 'recipient' : 'recipients'}`;
}

export function EventSmsComposer({ event, onQueued }: { event: SchoolEvent; onQueued: (id: string) => void }) {
  const defaultMessage = `Please join us for ${event.title} on ${displayEventDate(event.eventDate)}${event.startTime ? ` at ${event.startTime} EAT` : ''}${event.location ? ` at ${event.location}` : ''}.`;
  const [message, setMessage] = useState(defaultMessage);
  const [selected, setSelected] = useState<SchoolEventContact[]>([]);
  const [group, setGroup] = useState<AudienceGroup>('staff');
  const [allParents, setAllParents] = useState(false);
  const [groupBusy, setGroupBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [addingStaff, setAddingStaff] = useState(false);
  const [externalName, setExternalName] = useState('');
  const [externalPhone, setExternalPhone] = useState('');
  const [staffFeedback, setStaffFeedback] = useState('');
  const [savingStaff, setSavingStaff] = useState(false);
  const [queuing, setQueuing] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; failed?: boolean } | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);

  const staffMode = group === 'staff';
  const bulkParents = group === 'parents' && allParents;
  const staff = useApiResource<SchoolEventContact[]>(staffMode ? `${api}/contacts?kind=STAFF` : null, Array.isArray, true);
  const external = useApiResource<SchoolEventContact[]>(staffMode ? `${api}/contacts?kind=EXTERNAL_STAFF` : null, Array.isArray, true);
  const parents = useApiResource<SchoolEventContact[]>(!staffMode && !bulkParents && submittedQuery
    ? `${api}/contacts?${new URLSearchParams({ q: submittedQuery, kind: 'PARENT' })}` : null, Array.isArray);
  const parentAudience = useApiResource<SchoolEventParentAudience>(bulkParents ? `${api}/parent-audience` : null);
  const staffFilter = query.trim().toLowerCase();
  const directory = [...(staff.data ?? []), ...(external.data ?? [])].filter((contact) =>
    `${contact.name} ${contact.context?.replace(/_/g, ' ') ?? contactLabels[contact.kind]} ${contact.phone}`.toLowerCase().includes(staffFilter),
  );
  const visible = staffMode ? directory : parents.data ?? [];
  const loading = staffMode ? staff.loading || external.loading : parents.loading;
  const hasResults = staffMode ? staff.data || external.data : parents.data;
  const directoryError = staffMode ? staff.error || external.error : parents.error;
  const selectedIds = new Set(selected.map((contact) => contact.id));
  const selectedNumbers = new Set(selected.map((contact) => contact.phone));
  const hasUnselectedStaff = directory.some((contact) => contact.phone && !selectedNumbers.has(contact.phone));

  const body = message.trim();
  const estimate = measureSms(body);
  const total = bulkParents ? parentAudience.data?.total ?? 0 : selected.length;
  const canReview = !groupBusy && total > 0 && estimate.segments === 1 && (!bulkParents || !parentAudience.loading);
  const audienceLabel = staffMode ? 'Selected staff' : bulkParents ? 'All parents' : 'Selected parents';

  function changeGroup(next: AudienceGroup) {
    if (next === group) return;
    setGroup(next);
    setSelected([]);
    setQuery('');
    setSubmittedQuery('');
    setFeedback(null);
  }

  function include(contacts: SchoolEventContact[]) {
    setSelected((previous) => {
      const numbers = new Set(previous.map((contact) => contact.phone));
      const next = [...previous];
      for (const contact of contacts) {
        if (!contact.phone || numbers.has(contact.phone)) continue;
        numbers.add(contact.phone);
        next.push(contact);
      }
      return next;
    });
    setFeedback(null);
  }

  function remove(contact: SchoolEventContact) {
    setSelected((previous) => previous.filter((item) => item.id !== contact.id));
    setFeedback(null);
  }

  async function addStaff() {
    if (savingStaff) return;
    setSavingStaff(true);
    setStaffFeedback('');
    try {
      const { data } = await apiClient.post(`${api}/external-staff`, { name: externalName.trim(), phone: externalPhone.trim() });
      const contact: SchoolEventContact = data.data;
      external.refresh();
      if (selectedNumbers.has(contact.phone)) {
        setStaffFeedback('This mobile number is already selected. The external staff contact has been saved.');
        return;
      }
      include([contact]);
      setAddingStaff(false);
      setExternalName('');
      setExternalPhone('');
    } catch (error: any) {
      setStaffFeedback(error.response?.data?.message || 'Could not save the external staff contact.');
    } finally {
      setSavingStaff(false);
    }
  }

  async function queueAnnouncement() {
    if (queuing || !canReview) return;
    const audience = bulkParents && parentAudience.data
      ? { allParents: parentAudience.data.fingerprint }
      : { contacts: selected.map(({ id, kind, name, phone }) => ({ id, kind, name, phone })) };
    const payload = { message: body, ...audience };
    const key = JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setQueuing(true);
    setFeedback(null);
    try {
      const { data } = await apiClient.post(`${api}/${event.id}/notices`, { ...payload, requestId: request.current.id });
      setFeedback({ message: `Announcement queued for ${recipientCount(total)}.` });
      setSelected([]);
      setAllParents(false);
      request.current = null;
      onQueued(data.data.id);
    } catch (error: any) {
      setFeedback({ message: error.response?.data?.message || 'Could not confirm submission. Check announcements before retrying.', failed: true });
      if (error.response?.status === 409) {
        if (bulkParents) parentAudience.refresh();
        else if (staffMode) { staff.refresh(); external.refresh(); }
        else if (submittedQuery) parents.refresh();
      }
    } finally {
      setConfirming(false);
      setQueuing(false);
    }
  }

  return (
    <section className="workspace-panel overflow-hidden p-0 sm:p-0" aria-labelledby="announce-event">
      <div className="border-b border-slate-200 px-4 py-3 sm:px-5 dark:border-slate-800">
        <h3 id="announce-event" className="flex items-center gap-2 text-base font-semibold"><Send size={17} className="text-sky-600 dark:text-sky-400" aria-hidden="true" /> Announce event</h3>
      </div>
      <div className="grid min-w-0 gap-0 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3 p-4 sm:p-5">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Audience</legend>
            <div className="grid grid-cols-2 gap-2">
              {(['staff', 'parents'] as const).map((option) => (
                <label key={option} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-semibold has-[:checked]:border-sky-400 has-[:checked]:bg-sky-50 dark:border-slate-700 dark:has-[:checked]:border-sky-700 dark:has-[:checked]:bg-sky-950/60">
                  <input type="radio" name="event-audience" className="accent-sky-600" checked={group === option} onChange={() => changeGroup(option)} disabled={queuing} />
                  {option === 'staff' ? 'Staff' : 'Parents'}
                </label>
              ))}
            </div>
          </fieldset>
          {!staffMode && <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <legend className="sr-only">Parent recipients</legend>
            <label className="flex items-center gap-2"><input type="radio" name="parent-audience" checked={!allParents} className="accent-sky-600" onChange={() => { setAllParents(false); setFeedback(null); }} /> Selected parents</label>
            <label className="flex items-center gap-2"><input type="radio" name="parent-audience" checked={allParents} className="accent-sky-600" onChange={() => { setAllParents(true); setFeedback(null); }} /> All parents</label>
          </fieldset>}

          {!staffMode && !bulkParents && <EventParentGroupsPicker selected={selected} onLoad={include} onBusyChange={setGroupBusy} />}

          {bulkParents ? (
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 text-sm dark:border-sky-900 dark:bg-sky-950/30">
              {parentAudience.loading && <p role="status">Counting parent mobile numbers…</p>}
              {parentAudience.error && <RequestError message={parentAudience.error} onRetry={parentAudience.refresh} />}
              {parentAudience.data && <div className="space-y-1">
                <p className="font-semibold">{total} unique mobile {total === 1 ? 'number' : 'numbers'}</p>
                <p className="text-slate-600 dark:text-slate-300">Primary guardians of active learners receive one SMS per mobile number.</p>
                {parentAudience.data.missingMobile > 0 && <p className="text-amber-800 dark:text-amber-300">{parentAudience.data.missingMobile} without a valid mobile number will be skipped.</p>}
                {parentAudience.data.sharedMobile > 0 && <p className="text-slate-600 dark:text-slate-300">{parentAudience.data.sharedMobile} shared mobile {parentAudience.data.sharedMobile === 1 ? 'entry merged' : 'entries merged'}.</p>}
              </div>}
            </div>
          ) : (
            <>
              <form className="flex flex-wrap gap-2" onSubmit={(event) => {
                event.preventDefault();
                if (staffMode || query.trim().length < 2) return;
                if (query.trim() === submittedQuery) parents.refresh();
                else setSubmittedQuery(query.trim());
              }}>
                <div className="relative min-w-40 flex-1">
                  <Search size={15} className="pointer-events-none absolute left-3 top-3 text-slate-500" aria-hidden="true" />
                  <input type="search" aria-label={staffMode ? 'Filter staff' : 'Find parents'} className="workspace-input w-full pl-9" value={query} maxLength={100}
                    placeholder={staffMode ? 'Filter by name, role or mobile' : 'Parent or learner name'}
                    onChange={(event) => { setQuery(event.target.value); setSubmittedQuery(''); }} />
                </div>
                {!staffMode && <button className="workspace-button-secondary" disabled={query.trim().length < 2} type="submit">Search</button>}
              </form>
              {staffMode && <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="workspace-button-secondary" disabled={loading || !hasUnselectedStaff} onClick={() => include(directory)}>{staffFilter ? 'Select matching staff' : 'Select all listed staff'}</button>
                <button type="button" className="workspace-button-secondary" onClick={() => { setStaffFeedback(''); setAddingStaff(true); }}>
                  <UserPlus size={15} aria-hidden="true" /> Add external staff
                </button>
              </div>}
              {loading && <p className="text-sm text-slate-500" role="status">{staffMode ? 'Loading staff directory…' : 'Searching for parents…'}</p>}
              {directoryError && <RequestError message={directoryError} onRetry={() => {
                if (staffMode) { staff.refresh(); external.refresh(); }
                else parents.refresh();
              }} />}
              {hasResults && !loading && visible.length === 0 && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">No matching {staffMode ? 'staff' : 'parents'}.</p>}
              {visible.length > 0 && <ul aria-label={staffMode ? 'Staff directory' : 'Matching parents'} className="max-h-64 divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {visible.map((contact) => {
                  const checked = selectedIds.has(contact.id);
                  const sharedNumber = !checked && selectedNumbers.has(contact.phone);
                  return <li key={contact.id}>
                    <label className="flex min-w-0 cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-slate-50 has-[:checked]:bg-sky-50/70 dark:hover:bg-slate-800 dark:has-[:checked]:bg-sky-950/40">
                      <input type="checkbox" className="size-4 shrink-0 accent-sky-600" checked={checked} disabled={!contact.phone || sharedNumber}
                        onChange={() => { if (checked) remove(contact); else include([contact]); }} />
                      <span className="min-w-0">
                        <span className="block break-words text-sm font-semibold">{contact.name}</span>
                        <span className="block break-words text-xs text-slate-600 dark:text-slate-400">
                          {contact.context?.replace(/_/g, ' ').toLowerCase() ?? contactLabels[contact.kind]} · {contact.phone || 'No valid mobile'}{sharedNumber ? ' · Number already selected' : ''}
                        </span>
                      </span>
                    </label>
                  </li>;
                })}
              </ul>}
            </>
          )}
        </div>

        <div className="min-w-0 space-y-4 border-t border-slate-200 bg-slate-50/70 p-4 sm:p-5 xl:border-l xl:border-t-0 dark:border-slate-800 dark:bg-slate-950/30">
          <label className="block space-y-2 text-sm font-semibold">
            <span className="flex items-center gap-2"><MessageSquare size={16} className="text-sky-600 dark:text-sky-400" aria-hidden="true" /> SMS message</span>
            <textarea className="workspace-input w-full font-normal" rows={4} maxLength={480} value={message} disabled={queuing} aria-describedby="event-sms-size"
              onChange={(event) => setMessage(event.target.value)} />
          </label>
          <p id="event-sms-size" aria-live="polite" className={`text-xs ${estimate.segments > 1 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-400'}`}>
            {estimate.units}/{estimate.singleLimit} SMS units{estimate.segments > 1 ? ' · Shorten the message to fit one SMS.' : ''}
          </p>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-semibold"><Users size={15} className="text-slate-500" aria-hidden="true" /> {audienceLabel}</p>
              <span aria-live="polite" className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-200">{recipientCount(total)}</span>
            </div>
            {!bulkParents && selected.length > 0 && <ul className="max-h-32 space-y-1 overflow-auto" aria-label="Selected recipients">
              {selected.map((contact) => <li key={contact.id} className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1 text-xs dark:bg-slate-800/80">
                <span className="min-w-0 break-words">{contact.name}{contact.kind === 'EXTERNAL_STAFF' ? ' · External staff' : ''}</span>
                <button type="button" className="shrink-0 rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-700" aria-label={`Remove ${contact.name}`} onClick={() => remove(contact)}><X size={14} aria-hidden="true" /></button>
              </li>)}
            </ul>}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {!bulkParents && selected.length > 0 && <button type="button" className="workspace-button-secondary" onClick={() => { setSelected([]); setFeedback(null); }}>Clear selection</button>}
            <button type="button" className="workspace-button-primary" disabled={!canReview || queuing} onClick={() => setConfirming(true)}>Review announcement</button>
          </div>
          {feedback && <p role={feedback.failed ? 'alert' : 'status'} className={`text-sm ${feedback.failed ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>{feedback.message}</p>}
        </div>
      </div>

      <Modal title="Add external staff" isOpen={addingStaff} onClose={() => { if (!savingStaff) setAddingStaff(false); }}>
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void addStaff(); }}>
          <label className="block space-y-1 text-sm"><span>Full name</span>
            <input autoComplete="off" className="workspace-input w-full" maxLength={150} required value={externalName} onChange={(event) => setExternalName(event.target.value)} />
          </label>
          <label className="block space-y-1 text-sm"><span>Mobile number</span>
            <input type="tel" className="workspace-input w-full" maxLength={20} required value={externalPhone} onChange={(event) => setExternalPhone(event.target.value)} />
          </label>
          <p className="text-xs text-slate-600 dark:text-slate-400">Saved contacts appear in the staff directory for future announcements.</p>
          {staffFeedback && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{staffFeedback}</p>}
          <button type="submit" className="workspace-button-primary" disabled={savingStaff}>{savingStaff ? 'Saving…' : 'Save and select'}</button>
        </form>
      </Modal>

      <Modal title="Confirm event announcement" maxWidth="max-w-lg" isOpen={confirming} onClose={() => { if (!queuing) setConfirming(false); }}>
        <div className="space-y-3">
          <p className="text-sm"><strong>{audienceLabel}</strong> · {recipientCount(total)} · One SMS per mobile number</p>
          <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800" aria-label="SMS preview">{body}</p>
          {!bulkParents && <ul className="max-h-44 divide-y divide-slate-200 overflow-auto dark:divide-slate-800" aria-label="Recipients to contact">
            {selected.map((contact) => <li key={contact.id} className="flex flex-wrap items-center justify-between gap-1 py-2 text-sm">
              <span>{contact.name}</span><span className="text-xs text-slate-600 dark:text-slate-400">{contact.phone}</span>
            </li>)}
          </ul>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="workspace-button-secondary" disabled={queuing} onClick={() => setConfirming(false)}>Back to draft</button>
            <button type="button" className="workspace-button-primary" disabled={queuing || !canReview} onClick={() => void queueAnnouncement()}>
              <Check size={16} aria-hidden="true" /> {queuing ? 'Queuing…' : 'Send SMS announcement'}
            </button>
          </div>
        </div>
      </Modal>
    </section>
  );
}

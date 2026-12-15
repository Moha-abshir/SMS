import { useRef, useState } from 'react';
import { Check, MessageSquare, Search, Send, UserPlus, Users, X } from 'lucide-react';
import {
  measureSms, type SchoolEvent, type SchoolEventCombinedAudience, type SchoolEventContact, type SchoolEventParentAudience,
} from '@school/shared/types';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { EventParentGroupsPicker } from './EventParentGroupsPicker';
import { contactLabels, displayEventDate } from './schoolEventUi';

const api = '/api/school-events';
type RecipientDetails = Pick<SchoolEventContact, 'id' | 'kind' | 'name' | 'phone'>;
type AnnouncementReview = {
  message: string;
  total: number;
  contacts: RecipientDetails[];
  allParents?: string;
  sharedWithStaff?: number;
};

function recipientCount(total: number) {
  return `${total} ${total === 1 ? 'recipient' : 'recipients'}`;
}

export function EventSmsComposer({ event, onQueued }: { event: SchoolEvent; onQueued: (id: string) => void }) {
  const defaultMessage = `Please join us for ${event.title} on ${displayEventDate(event.eventDate)}${event.startTime ? ` at ${event.startTime} EAT` : ''}${event.location ? ` at ${event.location}` : ''}.`;
  const [message, setMessage] = useState(defaultMessage);
  const [selected, setSelected] = useState<SchoolEventContact[]>([]);
  const [staffEnabled, setStaffEnabled] = useState(true);
  const [parentsEnabled, setParentsEnabled] = useState(false);
  const [allParents, setAllParents] = useState(false);
  const [groupBusy, setGroupBusy] = useState(false);
  const [staffQuery, setStaffQuery] = useState('');
  const [parentQuery, setParentQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [review, setReview] = useState<AnnouncementReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [addingStaff, setAddingStaff] = useState(false);
  const [externalName, setExternalName] = useState('');
  const [externalPhone, setExternalPhone] = useState('');
  const [staffFeedback, setStaffFeedback] = useState('');
  const [savingStaff, setSavingStaff] = useState(false);
  const [queuing, setQueuing] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; failed?: boolean } | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);

  const bulkParents = parentsEnabled && allParents;
  const staff = useApiResource<SchoolEventContact[]>(staffEnabled ? `${api}/contacts?kind=STAFF` : null, Array.isArray, true);
  const external = useApiResource<SchoolEventContact[]>(staffEnabled ? `${api}/contacts?kind=EXTERNAL_STAFF` : null, Array.isArray, true);
  const parents = useApiResource<SchoolEventContact[]>(parentsEnabled && !bulkParents && submittedQuery
    ? `${api}/contacts?${new URLSearchParams({ q: submittedQuery, kind: 'PARENT' })}` : null, Array.isArray);
  const parentAudience = useApiResource<SchoolEventParentAudience>(bulkParents ? `${api}/parent-audience` : null);
  const staffFilter = staffQuery.trim().toLowerCase();
  const directory = [...(staff.data ?? []), ...(external.data ?? [])].filter((contact) =>
    `${contact.name} ${contact.context?.replace(/_/g, ' ') ?? contactLabels[contact.kind]} ${contact.phone}`.toLowerCase().includes(staffFilter),
  );
  const selectedStaff = selected.filter((contact) => contact.kind !== 'PARENT');
  const selectedParents = selected.filter((contact) => contact.kind === 'PARENT');
  const includedStaff = staffEnabled ? selectedStaff : [];
  const includedParents = parentsEnabled && !bulkParents ? selectedParents : [];
  const explicit = [...new Map([...includedParents, ...includedStaff].map((contact) => [contact.phone, contact])).values()];
  const sharedExplicit = includedStaff.length + includedParents.length - explicit.length;
  const parentReach = parentAudience.data;
  const needsCombinedReview = bulkParents && includedStaff.length > 0;
  const body = message.trim();
  const estimate = measureSms(body);
  const total = explicit.length + (parentReach?.total ?? 0);
  const canReview = !reviewing && !queuing && !groupBusy && total > 0 && estimate.segments === 1
    && (!bulkParents || !!parentReach && !parentAudience.loading && !parentAudience.error);

  function changeParents(enabled: boolean) {
    setParentsEnabled(enabled);
    if (!enabled) {
      setParentQuery('');
      setSubmittedQuery('');
    }
  }

  function clearStaff() {
    setSelected((previous) => previous.filter((contact) => contact.kind === 'PARENT'));
    setFeedback(null);
  }

  function include(contacts: SchoolEventContact[]) {
    setSelected((previous) => {
      const recipientKey = (contact: SchoolEventContact) => `${contact.kind === 'PARENT' ? 'parent' : 'staff'}:${contact.phone}`;
      const numbers = new Set(previous.map(recipientKey));
      const next = [...previous];
      for (const contact of contacts) {
        if (!contact.phone || numbers.has(recipientKey(contact))) continue;
        numbers.add(recipientKey(contact));
        next.push(contact);
      }
      return next;
    });
    setFeedback(null);
  }

  function remove(contact: SchoolEventContact) {
    setSelected((previous) => previous.filter((item) => item.id !== contact.id || item.kind !== contact.kind));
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
      if (selectedStaff.some((item) => item.phone === contact.phone)) {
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

  function refreshAudience() {
    if (bulkParents) parentAudience.refresh();
    if (staffEnabled) { staff.refresh(); external.refresh(); }
    if (parentsEnabled && !bulkParents && submittedQuery) parents.refresh();
  }

  async function reviewAnnouncement() {
    if (!canReview) return;
    const contacts = explicit.map(({ id, kind, name, phone }) => ({ id, kind, name, phone }));
    if (!bulkParents || !parentReach) {
      setReview({ message: body, contacts, total });
      return;
    }
    if (!needsCombinedReview) {
      setReview({ message: body, contacts, total, allParents: parentReach.fingerprint });
      return;
    }
    setReviewing(true);
    setFeedback(null);
    try {
      const { data: { data } } = await apiClient.post<{ data: SchoolEventCombinedAudience }>(`${api}/parent-audience`, { contacts });
      if (data.parents.fingerprint !== parentReach.fingerprint) {
        setFeedback({ message: 'The parent audience changed. Review the updated counts before sending.', failed: true });
        parentAudience.refresh();
        return;
      }
      setReview({ message: body, contacts, total: data.total, allParents: data.parents.fingerprint, sharedWithStaff: data.sharedWithStaff });
    } catch (error: any) {
      setFeedback({ message: error.response?.data?.message || 'Could not review the combined audience.', failed: true });
      if (error.response?.status === 409) refreshAudience();
    } finally {
      setReviewing(false);
    }
  }

  async function queueAnnouncement() {
    if (queuing || !review) return;
    const { message, contacts, allParents, total } = review;
    const audience = allParents ? { allParents, ...(contacts.length ? { contacts } : {}) } : { contacts };
    const payload = { message, ...audience };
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
      if (error.response?.status === 409) refreshAudience();
    } finally {
      setReview(null);
      setQueuing(false);
    }
  }

  function contactList(contacts: SchoolEventContact[], selection: SchoolEventContact[], label: string) {
    const keys = new Set(selection.map((contact) => `${contact.kind}:${contact.id}`));
    const numbers = new Set(selection.map((contact) => contact.phone));
    return contacts.length > 0 && <ul aria-label={label} className="max-h-64 divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
      {contacts.map((contact) => {
        const key = `${contact.kind}:${contact.id}`;
        const checked = keys.has(key);
        const sharedNumber = !checked && numbers.has(contact.phone);
        return <li key={key}>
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
    </ul>;
  }

  return (
    <section className="workspace-panel overflow-hidden p-0 sm:p-0" aria-labelledby="announce-event">
      <div className="border-b border-slate-200 px-4 py-3 sm:px-5 dark:border-slate-800">
        <h3 id="announce-event" className="flex items-center gap-2 text-base font-semibold"><Send size={17} className="text-sky-600 dark:text-sky-400" aria-hidden="true" /> Announce event</h3>
      </div>
      <fieldset disabled={reviewing || queuing} className="grid min-w-0 gap-0 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3 p-4 sm:p-5">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Audience</legend>
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Staff', enabled: staffEnabled, change: setStaffEnabled },
                { label: 'Parents', enabled: parentsEnabled, change: changeParents },
              ].map(({ label, enabled, change }) => (
                <label key={label} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-semibold has-[:checked]:border-sky-400 has-[:checked]:bg-sky-50 dark:border-slate-700 dark:has-[:checked]:border-sky-700 dark:has-[:checked]:bg-sky-950/60">
                  <input type="checkbox" className="accent-sky-600" checked={enabled} onChange={(event) => { change(event.target.checked); setFeedback(null); }} />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>

          {staffEnabled && <section aria-label="Manage staff" className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">Staff directory</h4>
              <span className="text-xs text-slate-600 dark:text-slate-400">{selectedStaff.length} selected</span>
            </div>
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute left-3 top-3 text-slate-500" aria-hidden="true" />
              <input type="search" aria-label="Filter staff" className="workspace-input w-full pl-9" value={staffQuery} maxLength={100}
                placeholder="Filter by name, role or mobile" onChange={(event) => setStaffQuery(event.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="workspace-button-secondary" disabled={staff.loading || !staff.data?.some((contact) => contact.phone)} onClick={() => include(staff.data ?? [])}>Select all staff</button>
              {selectedStaff.length > 0 && <button type="button" className="workspace-button-secondary" onClick={clearStaff}>Clear staff</button>}
              <button type="button" className="workspace-button-secondary" onClick={() => { setStaffFeedback(''); setAddingStaff(true); }}>
                <UserPlus size={15} aria-hidden="true" /> Add external staff
              </button>
            </div>
            {(staff.loading || external.loading) && <p className="text-sm text-slate-500" role="status">Loading staff directory…</p>}
            {(staff.error || external.error) && <RequestError message={staff.error || external.error || ''} onRetry={() => { staff.refresh(); external.refresh(); }} />}
            {staff.data && external.data && directory.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No matching staff.</p>}
            {contactList(directory, selectedStaff, 'Staff directory')}
          </section>}

          {parentsEnabled && <section aria-label="Manage parents" className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <legend className="mb-2 text-sm font-semibold">Parent recipients</legend>
              <label className="flex items-center gap-2"><input type="radio" name="parent-audience" checked={!allParents} className="accent-sky-600" onChange={() => { setAllParents(false); setFeedback(null); }} /> Selected parents</label>
              <label className="flex items-center gap-2"><input type="radio" name="parent-audience" checked={allParents} className="accent-sky-600" onChange={() => { setAllParents(true); setFeedback(null); }} /> All parents</label>
            </fieldset>
            {bulkParents ? <p className="text-xs text-slate-600 dark:text-slate-400">Includes primary guardians of active learners who have a valid mobile number.</p> : (
              <>
                {selectedParents.length > 0 && <button type="button" className="workspace-button-secondary" onClick={() => {
                  setSelected((previous) => previous.filter((contact) => contact.kind !== 'PARENT'));
                  setFeedback(null);
                }}>Clear parents</button>}
                <EventParentGroupsPicker selected={selectedParents} onLoad={include} onBusyChange={setGroupBusy} />
                <form className="flex flex-wrap gap-2" onSubmit={(event) => {
                  event.preventDefault();
                  if (parentQuery.trim().length < 2) return;
                  if (parentQuery.trim() === submittedQuery) parents.refresh();
                  else setSubmittedQuery(parentQuery.trim());
                }}>
                  <div className="relative min-w-40 flex-1">
                    <Search size={15} className="pointer-events-none absolute left-3 top-3 text-slate-500" aria-hidden="true" />
                    <input type="search" aria-label="Find parents" className="workspace-input w-full pl-9" value={parentQuery} maxLength={100}
                      placeholder="Parent or learner name" onChange={(event) => { setParentQuery(event.target.value); setSubmittedQuery(''); }} />
                  </div>
                  <button className="workspace-button-secondary" disabled={parentQuery.trim().length < 2} type="submit">Search</button>
                </form>
                {parents.loading && <p className="text-sm text-slate-500" role="status">Searching for parents…</p>}
                {parents.error && <RequestError message={parents.error} onRetry={parents.refresh} />}
                {parents.data?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No matching parents.</p>}
                {contactList(parents.data ?? [], selectedParents, 'Matching parents')}
              </>
            )}
          </section>}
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

          <section aria-label="Delivery summary" className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900/80">
            <h4 className="flex items-center gap-2 text-sm font-semibold"><Users size={15} aria-hidden="true" /> Delivery summary</h4>
            <dl className="space-y-1 text-xs" aria-live="polite">
              {staffEnabled && <div className="flex justify-between gap-2"><dt>Staff selected</dt><dd>{includedStaff.length}</dd></div>}
              {parentsEnabled && !bulkParents && <div className="flex justify-between gap-2"><dt>Parents selected</dt><dd>{includedParents.length}</dd></div>}
              {sharedExplicit > 0 && <div className="flex justify-between gap-2"><dt>Shared staff and parent numbers</dt><dd>{sharedExplicit}</dd></div>}
              {bulkParents && parentReach && <>
                <div className="flex justify-between gap-2"><dt>Linked parent contacts</dt><dd>{parentReach.guardianCount}</dd></div>
                <div className="flex justify-between gap-2"><dt>Unique parent mobile numbers</dt><dd>{parentReach.total}</dd></div>
                {parentReach.sharedMobile > 0 && <div className="flex justify-between gap-2"><dt>Duplicate parent numbers</dt><dd>{parentReach.sharedMobile}</dd></div>}
                {parentReach.missingMobile > 0 && <div className="flex justify-between gap-2 text-amber-800 dark:text-amber-300">
                  <dt>Parent contacts needing a valid number</dt><dd>{parentReach.missingMobile}</dd>
                </div>}
              </>}
              {!needsCombinedReview && (!bulkParents || parentReach) &&
                <div className="flex justify-between gap-2 border-t border-slate-200 pt-2 font-semibold dark:border-slate-800"><dt>SMS to send</dt><dd>{total}</dd></div>}
            </dl>
            {bulkParents && parentAudience.loading && <p role="status" className="text-xs">Checking parent mobile numbers…</p>}
            {bulkParents && parentAudience.error && <RequestError message={parentAudience.error} onRetry={parentAudience.refresh} />}
            {bulkParents && !!parentReach?.missingMobile && <p className="text-xs text-slate-600 dark:text-slate-400">Update missing or invalid guardian numbers in Admissions before including them in an SMS.</p>}
            {needsCombinedReview && <p className="text-xs text-slate-600 dark:text-slate-400">Review the final SMS count after shared staff and parent numbers are merged.</p>}
            {explicit.length > 0 && <ul className="max-h-32 space-y-1 overflow-auto" aria-label="Selected recipients">
              {[...includedStaff, ...includedParents].map((contact) => <li key={`${contact.kind}:${contact.id}`} className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1 text-xs dark:bg-slate-800/80">
                <span className="min-w-0 break-words">{contact.name} · {contactLabels[contact.kind]}</span>
                <button type="button" className="shrink-0 rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-700" aria-label={`Remove ${contact.name}`} onClick={() => remove(contact)}><X size={14} aria-hidden="true" /></button>
              </li>)}
            </ul>}
          </section>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" className="workspace-button-primary" disabled={!canReview} onClick={() => void reviewAnnouncement()}>
              {reviewing ? 'Checking recipients…' : 'Review announcement'}
            </button>
          </div>
          {feedback && <p role={feedback.failed ? 'alert' : 'status'} className={`text-sm ${feedback.failed ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>{feedback.message}</p>}
        </div>
      </fieldset>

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

      <Modal title="Confirm event announcement" maxWidth="max-w-lg" isOpen={!!review} onClose={() => { if (!queuing) setReview(null); }}>
        {review && <div className="space-y-3">
          <p className="text-sm"><strong>{recipientCount(review.total)}</strong> · One SMS per mobile number</p>
          {review.allParents && <p className="text-xs text-slate-600 dark:text-slate-400">Includes parents with valid mobile numbers{review.sharedWithStaff ? `. ${review.sharedWithStaff} shared staff and parent numbers merged.` : '.'}</p>}
          <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800" aria-label="SMS preview">{review.message}</p>
          {review.contacts.length > 0 && <ul className="max-h-44 divide-y divide-slate-200 overflow-auto dark:divide-slate-800" aria-label="Recipients to contact">
            {review.contacts.map((contact) => <li key={contact.id} className="flex flex-wrap items-center justify-between gap-1 py-2 text-sm">
              <span>{contact.name}</span><span className="text-xs text-slate-600 dark:text-slate-400">{contact.phone}</span>
            </li>)}
          </ul>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="workspace-button-secondary" disabled={queuing} onClick={() => setReview(null)}>Back to draft</button>
            <button type="button" className="workspace-button-primary" disabled={queuing} onClick={() => void queueAnnouncement()}>
              <Check size={16} aria-hidden="true" /> {queuing ? 'Queuing…' : 'Send SMS announcement'}
            </button>
          </div>
        </div>}
      </Modal>
    </section>
  );
}

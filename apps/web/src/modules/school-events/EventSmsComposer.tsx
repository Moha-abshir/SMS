import { useRef, useState } from 'react';
import { Search, UserPlus, X } from 'lucide-react';
import {
  measureSms, personalizeEventSms, schoolEventAudienceLimit, schoolEventRecipientKinds,
  type SchoolEvent, type SchoolEventContact, type SchoolEventRecipientKind,
} from '@school/shared/types';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { contactLabels, displayEventDate } from './schoolEventUi';

export function EventSmsComposer({ event, onQueued }: { event: SchoolEvent; onQueued: (id: string) => void }) {
  const defaultMessage = `Hello {name}, please join us for ${event.title} on ${displayEventDate(event.eventDate)}${event.startTime ? ` at ${event.startTime}` : ''}${event.location ? ` at ${event.location}` : ''}.`;
  const [template, setTemplate] = useState(defaultMessage);
  const [audience, setAudience] = useState<SchoolEventContact[]>([]);
  const [kind, setKind] = useState<SchoolEventRecipientKind>('STAFF');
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

  const results = useApiResource<SchoolEventContact[]>(submittedQuery
    ? `/api/school-events/contacts?${new URLSearchParams({ q: submittedQuery, kind })}` : null, Array.isArray);
  const previews = audience.map((contact) => ({
    contact, text: personalizeEventSms(template, contact.name),
  }));
  const oversized = previews.find(({ text }) => measureSms(text).segments > 1);
  const canReview = previews.length > 0 && previews.every(({ text }) => measureSms(text).segments === 1);
  const sample = previews[0]?.text ?? personalizeEventSms(template, 'Recipient');
  const estimate = measureSms(sample);

  function select(contact: SchoolEventContact) {
    if (!contact.phone || audience.some((item) => item.phone === contact.phone) || audience.length >= schoolEventAudienceLimit) return;
    setAudience((previous) => [...previous, contact]);
    setFeedback(null);
  }

  async function addStaff() {
    if (savingStaff) return;
    setSavingStaff(true);
    setStaffFeedback('');
    try {
      const { data } = await apiClient.post('/api/school-events/external-staff', { name: externalName.trim(), phone: externalPhone.trim() });
      const contact: SchoolEventContact = data.data;
      if (audience.some((item) => item.phone === contact.phone)) {
        setStaffFeedback('This mobile number is already selected. The external staff contact has been saved.');
        return;
      }
      select(contact);
      setAddingStaff(false);
      setExternalName('');
      setExternalPhone('');
      if (kind === 'EXTERNAL_STAFF') results.refresh();
    } catch (error: any) {
      setStaffFeedback(error.response?.data?.message || 'Could not save the external staff contact.');
    } finally {
      setSavingStaff(false);
    }
  }

  async function queueAnnouncement() {
    if (queuing || !canReview) return;
    const contacts = audience.map(({ id, kind, name, phone }) => ({ id, kind, name, phone }));
    const payload = { template: template.trim(), contacts };
    const key = JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setQueuing(true);
    setFeedback(null);
    try {
      const { data } = await apiClient.post(`/api/school-events/${event.id}/notices`, { ...payload, requestId: request.current.id });
      setFeedback({ message: `Announcement queued for ${audience.length} ${audience.length === 1 ? 'recipient' : 'recipients'}.` });
      setAudience([]);
      request.current = null;
      onQueued(data.data.id);
    } catch (error: any) {
      setFeedback({ message: error.response?.data?.message || 'Could not confirm submission. Check announcements before retrying.', failed: true });
    } finally {
      setConfirming(false);
      setQueuing(false);
    }
  }

  return (
    <section className="workspace-panel space-y-4" aria-label="Announce event">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Announce event</h3>
        <button type="button" className="workspace-button-secondary" onClick={() => { setStaffFeedback(''); setAddingStaff(true); }} disabled={queuing || audience.length >= schoolEventAudienceLimit}>
          <UserPlus size={16} aria-hidden="true" /> Add external staff
        </button>
      </div>
      <form className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)_auto] sm:items-end" onSubmit={(event) => {
        event.preventDefault();
        if (query.trim() === submittedQuery) results.refresh();
        else setSubmittedQuery(query.trim());
      }}>
        <label className="space-y-1 text-xs font-semibold">
          <span>Recipient type</span>
          <select className="workspace-input w-full" value={kind} onChange={(event) => { setKind(event.target.value as SchoolEventRecipientKind); setSubmittedQuery(''); setQuery(''); }}>
            {schoolEventRecipientKinds.map((item) => <option key={item} value={item}>{contactLabels[item]}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs font-semibold">
          <span>Find recipients</span>
          <input type="search" className="workspace-input w-full" value={query} maxLength={100} onChange={(event) => { setQuery(event.target.value); setSubmittedQuery(''); }}
            placeholder={kind === 'PARENT' ? 'Parent or learner name' : 'Staff name'} />
        </label>
        <button className="workspace-button-secondary" disabled={query.trim().length < 2} type="submit"><Search size={15} aria-hidden="true" /> Search</button>
      </form>
      {results.loading && <p className="text-xs text-slate-500" role="status">Searching…</p>}
      {results.error && <RequestError message={results.error} onRetry={results.refresh} />}
      {results.data?.length === 0 && <p role="status" className="text-xs text-slate-600 dark:text-slate-400">No contacts found.</p>}
      {!!results.data?.length && <ul aria-label="Matching contacts" className="max-h-52 divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
        {results.data.map((contact) => {
          const selected = audience.some((item) => item.phone === contact.phone);
          return <li key={contact.id}>
            <button type="button" className="block w-full px-3 py-2.5 text-left text-sm hover:bg-sky-50 disabled:opacity-60 dark:hover:bg-slate-800"
              onClick={() => select(contact)} disabled={!contact.phone || selected || queuing || audience.length >= schoolEventAudienceLimit}>
              <span className="block font-medium">{contact.name}</span>
              <span className="block text-xs text-slate-600 dark:text-slate-400">
                {contact.phone || 'No valid mobile'}{contact.context ? ` · ${contact.context.replace(/_/g, ' ').toLowerCase()}` : ''}{selected ? ' · Selected number' : ''}
              </span>
            </button>
          </li>;
        })}
      </ul>}

      <div className="space-y-2">
        <p className="text-xs font-semibold">Recipients ({audience.length}/{schoolEventAudienceLimit})</p>
        {audience.length === 0 ? <p className="text-xs text-slate-500 dark:text-slate-400">Search for staff or parents, or add external staff.</p>
          : <ul className="max-h-40 space-y-1.5 overflow-auto" aria-label="Selected recipients">
            {audience.map((contact) => <li key={contact.phone} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-800">
              <p className="min-w-0 break-words"><strong>{contact.name}</strong> · {contactLabels[contact.kind]} · {contact.phone}</p>
              <button type="button" className="shrink-0 rounded p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Remove ${contact.name}`}
                disabled={queuing} onClick={() => setAudience((selected) => selected.filter((item) => item.phone !== contact.phone))}><X size={14} /></button>
            </li>)}
          </ul>}
      </div>

      <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
        <label className="block space-y-1 text-xs font-semibold">
          <span>SMS message</span>
          <textarea className="workspace-input w-full" rows={3} maxLength={480} value={template} disabled={queuing} aria-describedby="event-sms-size"
            onChange={(event) => setTemplate(event.target.value)} />
        </label>
        <p className="text-xs text-slate-600 dark:text-slate-400">Use <code>{'{name}'}</code> to include each recipient’s name.</p>
        <p id="event-sms-size" aria-live="polite" className={`text-xs ${oversized || estimate.segments > 1 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-400'}`}>
          {estimate.units}/{estimate.singleLimit} SMS units in the preview.
          {oversized ? ` Shorten the message for ${oversized.contact.name} to fit one SMS.` : estimate.segments > 1 ? ' Shorten the message to fit one SMS.' : ''}
        </p>
        <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-2.5 text-sm dark:bg-slate-800" aria-label="SMS preview">{sample || 'Your message preview'}</p>
        <button type="button" className="workspace-button-primary" disabled={!canReview || queuing} onClick={() => setConfirming(true)}>Review announcement</button>
        {feedback && <p role={feedback.failed ? 'alert' : 'status'} className={`text-xs ${feedback.failed ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>{feedback.message}</p>}
      </div>

      <Modal title="Add external staff" isOpen={addingStaff} onClose={() => { if (!savingStaff) setAddingStaff(false); }}>
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void addStaff(); }}>
          <label className="block space-y-1 text-sm"><span>Full name</span>
            <input autoComplete="off" className="workspace-input w-full" maxLength={150} required value={externalName} onChange={(event) => setExternalName(event.target.value)} />
          </label>
          <label className="block space-y-1 text-sm"><span>Mobile number</span>
            <input type="tel" className="workspace-input w-full" maxLength={20} required value={externalPhone} onChange={(event) => setExternalPhone(event.target.value)} />
          </label>
          <p className="text-xs text-slate-600 dark:text-slate-400">This saves a contact for future announcements.</p>
          {staffFeedback && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{staffFeedback}</p>}
          <button type="submit" className="workspace-button-primary" disabled={savingStaff}>{savingStaff ? 'Saving…' : 'Save and select'}</button>
        </form>
      </Modal>

      <Modal title="Confirm event announcement" maxWidth="max-w-lg" isOpen={confirming} onClose={() => { if (!queuing) setConfirming(false); }}>
        <div className="space-y-3">
          <p className="text-sm">Send an SMS about <strong>{event.title}</strong> to {audience.length} {audience.length === 1 ? 'recipient' : 'recipients'}?</p>
          <ul className="max-h-64 divide-y divide-slate-200 overflow-auto dark:divide-slate-800" aria-label="Messages to send">
            {previews.map(({ contact, text }) => <li key={contact.phone} className="space-y-1 py-2 text-sm">
              <p className="font-semibold">{contact.name} · {contact.phone}</p>
              <p className="whitespace-pre-wrap break-words text-xs text-slate-600 dark:text-slate-300">{text}</p>
            </li>)}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="workspace-button-secondary" disabled={queuing} onClick={() => setConfirming(false)}>Cancel</button>
            <button type="button" className="workspace-button-primary" disabled={queuing || !canReview} onClick={() => void queueAnnouncement()}>{queuing ? 'Queuing…' : 'Send SMS announcement'}</button>
          </div>
        </div>
      </Modal>
    </section>
  );
}

import { useRef, useState } from 'react';
import { MessageSquare, Search } from 'lucide-react';
import { measureSms, parentSmsReasons, type ParentSmsReason } from '@school/shared/types';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';

const labels: Record<ParentSmsReason, string> = {
  ACADEMIC: 'Academic performance',
  FEES: 'Fees',
  ATTENDANCE: 'Attendance',
  MEETING: 'Meeting or callback',
  ADMISSIONS: 'Admissions and documents',
};

interface Recipient {
  studentId: string;
  studentName: string;
  studentStatus: 'ACTIVE' | 'PENDING';
  className: string;
  guardianId: string;
  guardianName: string;
  phoneNumber: string;
}

interface SearchResult {
  learners: Recipient[];
  schoolName: string;
}

interface Message {
  id: string;
  reason: ParentSmsReason;
  guardianName: string;
  phoneNumber: string;
  message: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  deliveryStatus: string | null;
  createdAt: string;
  sentByName: string;
}

const inputClass = 'w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const primaryButton = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50';
const secondaryButton = 'inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';
const dateDisplay = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });

function starterMessage(reason: ParentSmsReason, schoolName: string, learnerName: string) {
  const followUp: Record<ParentSmsReason, string> = {
    ACADEMIC: `Please contact the school office for an update on ${learnerName}'s academic progress.`,
    FEES: `Please contact the school office regarding ${learnerName}'s school fees.`,
    ATTENDANCE: `Please contact the school office regarding ${learnerName}'s attendance.`,
    MEETING: `Please call the school office to arrange a meeting regarding ${learnerName}.`,
    ADMISSIONS: `Please contact the school office regarding ${learnerName}'s admission documents.`,
  };
  return `${schoolName}: ${followUp[reason]}`;
}

function messageStatus(entry: Message) {
  if (entry.deliveryStatus === 'DELIVERED') return 'Delivered';
  if (entry.deliveryStatus === 'FAILED') return 'Delivery failed';
  if (entry.status === 'FAILED') return 'Submission unconfirmed';
  if (entry.status === 'PENDING') return 'Awaiting confirmation';
  return 'Submitted for delivery';
}

export function ParentCommunicationView() {
  const [reason, setReason] = useState<ParentSmsReason>('ACADEMIC');
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [draft, setDraft] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const sendInProgress = useRef(false);
  const smsLength = measureSms(draft.trim());

  const search = useApiResource<SearchResult>(submittedQuery
    ? `/api/parent-communication/learners?q=${encodeURIComponent(submittedQuery)}&reason=${reason}` : null,
  (value) => Array.isArray((value as SearchResult | null)?.learners));
  const history = useApiResource<Message[]>(recipient ? `/api/parent-communication/learners/${recipient.studentId}/messages` : null, Array.isArray);

  const chooseRecipient = (learner: Recipient) => {
    setRecipient(learner);
    setDraft(starterMessage(reason, search.data!.schoolName, learner.studentName));
    setFeedback(null);
    setConfirming(false);
  };

  async function sendMessage() {
    if (sendInProgress.current || !recipient || smsLength.segments !== 1) return;
    const payload = {
      studentId: recipient.studentId,
      guardianId: recipient.guardianId,
      phoneNumber: recipient.phoneNumber,
      reason,
      message: draft.trim(),
    };
    const key = JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    sendInProgress.current = true;
    setSending(true);
    setFeedback(null);
    try {
      const { data } = await apiClient.post('/api/parent-communication/messages', { ...payload, requestId: request.current.id });
      if (data.data?.status === 'SENT') {
        setFeedback({ text: 'SMS submitted for delivery.' });
        setDraft('');
        request.current = null;
      } else {
        setFeedback({ text: 'This send was already submitted. Review its status in message history.', error: true });
      }
    } catch (error: any) {
      setFeedback({ text: error.response?.data?.message || 'Could not confirm SMS submission. Check the message history before trying again.', error: true });
    } finally {
      setConfirming(false);
      setSending(false);
      sendInProgress.current = false;
      history.refresh();
    }
  }

  async function checkDelivery(id: string) {
    setCheckingId(id);
    setFeedback(null);
    try {
      await apiClient.post(`/api/parent-communication/messages/${id}/check-delivery`);
      history.refresh();
    } catch (error: any) {
      setFeedback({ text: error.response?.data?.message || 'Could not check delivery. Try again later.', error: true });
    } finally {
      setCheckingId(null);
    }
  }

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={MessageSquare} title="Parent Communication" description="Send an SMS to a learner’s primary guardian and check its delivery." />
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="workspace-panel min-w-0 space-y-4" aria-label="Compose parent message">
          <div className="space-y-1.5">
            <label className="block text-sm font-semibold" htmlFor="parent-sms-reason">Reason for contacting</label>
            <select id="parent-sms-reason" className={inputClass} value={reason} disabled={sending} onChange={(event) => {
              setReason(event.target.value as ParentSmsReason);
              setRecipient(null);
              setDraft('');
              setFeedback(null);
            }}>
              {parentSmsReasons.map((item) => <option key={item} value={item}>{labels[item]}</option>)}
            </select>
          </div>
          <form className="space-y-1.5" onSubmit={(event) => {
            event.preventDefault();
            if (query.trim() === submittedQuery) search.refresh();
            else setSubmittedQuery(query.trim());
          }}>
            <label className="block text-sm font-semibold" htmlFor="parent-sms-learner">Find a learner or guardian</label>
            <div className="flex gap-2">
              <input id="parent-sms-learner" type="search" className={inputClass} value={query} maxLength={100} disabled={sending}
                placeholder="Learner name, assessment number, or guardian" onChange={(event) => {
                  setQuery(event.target.value);
                  setSubmittedQuery('');
                }} />
              <button type="submit" className={secondaryButton} disabled={query.trim().length < 2 || sending}>
                <Search size={16} aria-hidden="true" /> <span className="ml-1">Search</span>
              </button>
            </div>
          </form>
          {search.loading && <p role="status" className="text-sm text-slate-500">Searching…</p>}
          {search.error && <RequestError message={search.error} onRetry={search.refresh} />}
          {search.data?.learners.length === 0 && <p role="status" className="text-sm text-slate-500">No matching learners or guardians found.</p>}
          {!!search.data?.learners.length && (
            <ul className="max-h-60 divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200 dark:divide-slate-700 dark:border-slate-700" aria-label="Matching learners">
              {search.data.learners.map((learner) => (
                <li key={learner.studentId}>
                  <button type="button" aria-pressed={recipient?.studentId === learner.studentId} disabled={sending}
                    className="block w-full px-3 py-2.5 text-left text-sm hover:bg-sky-50 aria-pressed:bg-sky-100 dark:hover:bg-slate-800 dark:aria-pressed:bg-sky-950"
                    onClick={() => chooseRecipient(learner)}>
                    <span className="block font-semibold">{learner.studentName} · {learner.className}{learner.studentStatus === 'PENDING' ? ' · Pending admission' : ''}</span>
                    <span className="block text-xs text-slate-600 dark:text-slate-400">{learner.guardianName} · {learner.phoneNumber}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {recipient && (
            <form className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700" onSubmit={(event) => {
              event.preventDefault();
              if (smsLength.segments === 1) setConfirming(true);
            }}>
              <p className="text-sm"><strong>To</strong> {recipient.guardianName} · {recipient.phoneNumber}</p>
              <div className="space-y-1.5">
                <label className="block text-sm font-semibold" htmlFor="parent-sms-message">Message</label>
                <textarea id="parent-sms-message" className={inputClass} rows={5} maxLength={480} value={draft} disabled={sending}
                  onChange={(event) => setDraft(event.target.value)} aria-describedby="parent-sms-length" />
                <p id="parent-sms-length" aria-live="polite" className={`text-xs tabular-nums ${smsLength.segments > 1 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-400'}`}>
                  {smsLength.units} / {smsLength.singleLimit} SMS units{smsLength.segments > 1 ? ' · Shorten this message to fit one SMS.' : ''}
                </p>
              </div>
              <button type="submit" className={primaryButton} disabled={sending || smsLength.segments !== 1}>Review SMS</button>
            </form>
          )}
          {feedback && <p role={feedback.error ? 'alert' : 'status'} className={`text-sm ${feedback.error ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>{feedback.text}</p>}
        </section>

        <section className="workspace-panel min-w-0 space-y-3" aria-label="Recent messages">
          <h2 className="text-base font-semibold">Recent messages</h2>
          {!recipient && <p className="text-sm text-slate-600 dark:text-slate-400">Select a learner to view their message history.</p>}
          {history.loading && <p role="status" className="text-sm text-slate-500">Loading messages…</p>}
          {history.error && <RequestError message={history.error} onRetry={history.refresh} />}
          {history.data?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No office messages for this learner yet.</p>}
          {history.data?.map((entry) => (
            <article key={entry.id} className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <h3 className="text-sm font-semibold">{labels[entry.reason]}</h3>
                <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium dark:bg-slate-800">{messageStatus(entry)}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">{entry.guardianName} · {entry.phoneNumber} · {dateDisplay.format(new Date(entry.createdAt))}</p>
              <p className="whitespace-pre-wrap break-words text-sm">{entry.message}</p>
              <p className="text-xs text-slate-600 dark:text-slate-400">Sent by {entry.sentByName}</p>
              {entry.status === 'SENT' && !['DELIVERED', 'FAILED'].includes(entry.deliveryStatus || '') && (
                <button type="button" className={secondaryButton} disabled={checkingId !== null} onClick={() => void checkDelivery(entry.id)}>
                  {checkingId === entry.id ? 'Checking…' : 'Check delivery'}
                </button>
              )}
            </article>
          ))}
        </section>
      </div>
      <Modal isOpen={confirming && !!recipient} onClose={() => { if (!sending) setConfirming(false); }} title="Confirm parent SMS">
        <div className="space-y-4">
          <p className="text-sm">Send to <strong>{recipient?.guardianName}</strong> at {recipient?.phoneNumber}?</p>
          <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">{draft.trim()}</p>
          <div className="flex justify-end gap-2">
            <button type="button" className={secondaryButton} onClick={() => setConfirming(false)} disabled={sending}>Cancel</button>
            <button type="button" className={primaryButton} onClick={() => void sendMessage()} disabled={sending}>{sending ? 'Sending…' : 'Send SMS'}</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

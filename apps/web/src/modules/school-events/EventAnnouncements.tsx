import { useEffect, useState } from 'react';
import { schoolEventHistoryPageSize, type SchoolEventMessage, type SchoolEventNotice } from '@school/shared/types';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { contactLabels } from './schoolEventUi';

type Message = SchoolEventMessage & { message: string };
const dateFormat = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });

function outcome(message: Message) {
  if (message.deliveryStatus === 'DELIVERED') return 'Delivered';
  if (message.deliveryStatus === 'FAILED') return 'Delivery failed';
  if (message.state === 'SUBMITTED') return 'Submitted for delivery';
  if (message.state === 'SKIPPED') return 'Skipped';
  if (message.state === 'UNCONFIRMED') return 'Submission unconfirmed';
  return message.state === 'SENDING' ? 'Sending' : 'Queued';
}

export function EventAnnouncements({ eventId, newNoticeId }: { eventId: string; newNoticeId: string | null }) {
  const notices = useApiResource<SchoolEventNotice[]>(`/api/school-events/${eventId}/notices`, Array.isArray);
  const [selectedNotice, setSelectedNotice] = useState<string>();
  const [pagination, setPagination] = useState<{ noticeId: string; offset: number }>();
  const [checking, setChecking] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; failed?: boolean } | null>(null);
  const noticeId = selectedNotice ?? newNoticeId ?? notices.data?.[0]?.id;
  const offset = pagination && pagination.noticeId === noticeId ? pagination.offset : 0;
  const total = notices.data?.find((notice) => notice.id === noticeId)?.total ?? 0;
  const messages = useApiResource<Message[]>(noticeId ? `/api/school-events/notices/${noticeId}/messages?offset=${offset}` : null, Array.isArray, true);
  const refreshNotices = notices.refresh;
  const refreshMessages = messages.refresh;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handleProgress = (event: Event) => {
      const target = (event as CustomEvent<string | null>).detail;
      if (target && target !== eventId) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { refreshNotices(); refreshMessages(); }, 300);
    };
    window.addEventListener('staff-sms-progress', handleProgress);
    return () => {
      window.removeEventListener('staff-sms-progress', handleProgress);
      if (timer) clearTimeout(timer);
    };
  }, [eventId, refreshNotices, refreshMessages]);
  useEffect(() => {
    if (!newNoticeId) return;
    setSelectedNotice(undefined);
    setPagination(undefined);
    refreshNotices();
  }, [newNoticeId, refreshNotices]);

  async function checkDelivery(id: string) {
    setChecking(id);
    setFeedback(null);
    try {
      await apiClient.post(`/api/school-events/messages/${id}/check-delivery`);
      refreshNotices();
      refreshMessages();
      setFeedback({ message: 'Delivery status checked.' });
    } catch (error: any) {
      setFeedback({ message: error.response?.data?.message || 'Could not check delivery.', failed: true });
    } finally {
      setChecking(null);
    }
  }

  return (
    <section aria-label="Announcements" className="workspace-panel space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-sm font-semibold">Announcements</h3>
        <button className="workspace-button-secondary" type="button" onClick={() => { refreshNotices(); refreshMessages(); }}>Refresh status</button>
      </div>
      {notices.error && <RequestError message={notices.error} onRetry={refreshNotices} />}
      {notices.loading && <p className="text-xs text-slate-500" role="status">Loading announcements…</p>}
      {notices.data?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No announcements for this event yet.</p>}
      {!!notices.data?.length && <label className="block space-y-1 text-xs font-semibold">
        <span>Announcement</span>
        <select className="workspace-input w-full" value={noticeId ?? ''} onChange={(event) => { setSelectedNotice(event.target.value); setPagination(undefined); setFeedback(null); }}>
          {notices.data.map((notice) => <option key={notice.id} value={notice.id}>
            {dateFormat.format(new Date(notice.createdAt))} · {notice.submitted}/{notice.total} submitted{notice.pending ? ` · ${notice.pending} pending` : ''}{notice.issues ? ` · ${notice.issues} to review` : ''}
          </option>)}
        </select>
      </label>}
      {messages.error && <RequestError message={messages.error} onRetry={refreshMessages} />}
      {feedback && <p role={feedback.failed ? 'alert' : 'status'} className="text-xs">{feedback.message}</p>}
      {!!messages.data?.length && <ul className="max-h-80 divide-y divide-slate-200 overflow-auto dark:divide-slate-800" aria-label="Recipient status">
        {messages.data.map((message) => <li key={message.id} className="space-y-1.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <p><strong>{message.name}</strong> <span className="text-slate-600 dark:text-slate-400">· {contactLabels[message.kind]} · {message.phone}</span></p>
            <span className="rounded bg-slate-100 px-2 py-1 dark:bg-slate-800">{outcome(message)}</span>
          </div>
          {message.issue && <p className="text-xs text-amber-700 dark:text-amber-300">{message.issue}</p>}
          <details className="text-xs">
            <summary className="cursor-pointer text-sky-700 dark:text-sky-300">View SMS</summary>
            <p className="mt-1 whitespace-pre-wrap break-words">{message.message}</p>
          </details>
          {message.state === 'SUBMITTED' && !['DELIVERED', 'FAILED'].includes(message.deliveryStatus || '') &&
            <button type="button" className="text-xs font-semibold text-sky-700 underline dark:text-sky-300" disabled={checking !== null} onClick={() => void checkDelivery(message.id)}>
              {checking === message.id ? 'Checking…' : 'Check delivery'}
            </button>}
        </li>)}
      </ul>}
      {noticeId && total > schoolEventHistoryPageSize && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Recipients {offset + 1}–{Math.min(offset + schoolEventHistoryPageSize, total)} of {total}
        </p>
        <div className="flex gap-2">
          <button type="button" className="workspace-button-secondary" disabled={offset === 0} onClick={() =>
            setPagination({ noticeId, offset: Math.max(0, offset - schoolEventHistoryPageSize) })}>Previous</button>
          <button type="button" className="workspace-button-secondary" disabled={offset + schoolEventHistoryPageSize >= total} onClick={() =>
            setPagination({ noticeId, offset: offset + schoolEventHistoryPageSize })}>Next</button>
        </div>
      </div>}
    </section>
  );
}

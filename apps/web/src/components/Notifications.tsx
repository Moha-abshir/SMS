import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, Check, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { NotificationInbox, StaffNotification } from '@school/shared/types';
import { apiClient } from '../lib/apiClient';
import { Modal } from './Modal';

const inboxPath = '/api/notifications';
const empty: NotificationInbox = { items: [], unread: 0, nextBefore: null };
const NotificationsContext = createContext({ open: false, unread: 0, show: () => {} });
const dateLabel = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });

export function NotificationsButton() {
  const { open, unread, show } = useContext(NotificationsContext);
  return (
    <button type="button" className="relative grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:text-sky-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-slate-800 dark:bg-[#0c1830] dark:text-slate-300 dark:hover:text-sky-300"
      aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-haspopup="dialog" aria-expanded={open} onClick={show}>
      <Bell size={18} aria-hidden="true" />
      {unread > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-4 rounded-full bg-sky-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>}
    </button>
  );
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [inbox, setInbox] = useState(empty);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const navigate = useNavigate();

  const load = useCallback(async (before?: string) => {
    const sequence = ++request.current;
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get<{ data: NotificationInbox }>(inboxPath, { params: before ? { before } : undefined });
      const next = response.data?.data;
      if (sequence !== request.current || !next || !Array.isArray(next.items)) return;
      setInbox((previous) => before
        ? { ...next, items: [...previous.items, ...next.items.filter((item) => !previous.items.some((old) => old.id === item.id))] }
        : next);
    } catch {
      if (sequence === request.current) setError('Could not load notifications. Try again.');
    } finally {
      if (sequence === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let controller: AbortController | undefined;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let connectedBefore = false;

    function invalidate() {
      if (refresh) clearTimeout(refresh);
      refresh = setTimeout(() => { if (!disposed) void load(); }, 100);
    }

    async function connect(failures = 0) {
      if (controller || disposed || navigator.onLine === false) return;
      const token = localStorage.getItem('auth_token');
      if (!token) return;
      if (reconnect) clearTimeout(reconnect);
      controller = new AbortController();
      const signal = controller.signal;
      let establishedAt: number | undefined;
      let retry = true;
      try {
        const res = await fetch(apiClient.getUri({ url: inboxPath + '/stream' }), {
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
          signal,
        });
        if (!res.ok || !res.body || !res.headers.get('content-type')?.startsWith('text/event-stream')) {
          retry = res.status >= 500;
          return;
        }
        establishedAt = Date.now();
        if (connectedBefore) {
          invalidate();
          window.dispatchEvent(new CustomEvent('staff-sms-progress', { detail: null }));
          window.dispatchEvent(new CustomEvent('staff-chat', { detail: null }));
        }
        connectedBefore = true;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        try {
          let buffer = '';
          while (!disposed) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value;
            let end = buffer.indexOf('\n\n');
            while (end !== -1) {
              const frame = buffer.slice(0, end);
              if (frame.startsWith('event: inbox\n')) invalidate();
              for (const [eventName, domEvent] of [['sms-progress', 'staff-sms-progress'], ['staff-chat', 'staff-chat']]) {
                const prefix = `event: ${eventName}\ndata: `;
                if (!frame.startsWith(prefix)) continue;
                const detail: unknown = JSON.parse(frame.slice(prefix.length));
                if (detail === null || typeof detail === 'string') window.dispatchEvent(new CustomEvent(domEvent, { detail }));
              }
              buffer = buffer.slice(end + 2);
              end = buffer.indexOf('\n\n');
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      } catch {
        // The inbox can still be opened on demand during a network outage.
      } finally {
        controller = undefined;
        const wasStable = establishedAt != null && Date.now() - establishedAt >= 15_000;
        if (!disposed && retry && (wasStable || failures < 3)) {
          const next = wasStable ? 0 : failures + 1;
          reconnect = setTimeout(() => void connect(next), next === 0 ? 1200 : 1000 * 2 ** next);
        }
      }
    }

    const resume = () => { if (document.visibilityState === 'visible') void connect(); };
    void load();
    void connect();
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      request.current++;
      controller?.abort();
      if (refresh) clearTimeout(refresh);
      if (reconnect) clearTimeout(reconnect);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [load]);

  async function markRead(id: string) {
    setMutating(true);
    setError('');
    try {
      await apiClient.patch(`${inboxPath}/${id}/read`);
      const readAt = new Date().toISOString();
      setInbox((current) => ({
        ...current,
        unread: id === 'all' ? 0 : Math.max(0, current.unread - Number(current.items.some((item) => item.id === id && !item.readAt))),
        items: current.items.map((item) => (id === 'all' || item.id === id) && !item.readAt ? { ...item, readAt } : item),
      }));
    } catch {
      setError('Could not mark the notification as read.');
    } finally {
      setMutating(false);
    }
  }

  function select(item: StaffNotification) {
    if (!item.readAt) void markRead(item.id);
    if (item.href?.startsWith('/') && !item.href.startsWith('//') && !item.href.includes('\\')) {
      setOpen(false);
      navigate(item.href, { state: { notificationId: item.id } });
    }
  }

  return (
    <NotificationsContext.Provider value={{ open, unread: inbox.unread, show: () => { setOpen(true); void load(); } }}>
      {children}
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Notifications" maxWidth="max-w-lg">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-slate-600 dark:text-slate-400">{inbox.unread ? `${inbox.unread} unread` : 'You’re caught up'}</p>
            <button type="button" className="workspace-button-secondary" disabled={!inbox.unread || mutating} onClick={() => void markRead('all')}>
              <Check size={15} aria-hidden="true" /> Mark all as read
            </button>
          </div>
          {error && <div role="alert" className="flex items-center justify-between gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
            {error}<button type="button" className="underline" onClick={() => void load()}>Retry</button>
          </div>}
          {loading && !inbox.items.length && <p role="status" className="p-4 text-center text-sm text-slate-500">Loading notifications…</p>}
          {!loading && !error && !inbox.items.length && <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
            No notifications yet.
          </div>}
          {!!inbox.items.length && <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {inbox.items.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => select(item)} disabled={mutating} className={`flex w-full min-w-0 items-start gap-3 p-3 text-left hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-500 dark:hover:bg-slate-800 ${item.readAt ? '' : 'bg-sky-50/70 dark:bg-sky-950/40'}`}>
                  <span aria-label={item.readAt ? 'Read' : 'Unread'} className={`mt-1.5 size-2 shrink-0 rounded-full ${item.readAt ? 'bg-transparent' : 'bg-sky-500'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold text-slate-900 dark:text-slate-100">{item.title}</span>
                    <span className="mt-0.5 block break-words text-sm text-slate-600 dark:text-slate-300">{item.message}</span>
                    <time dateTime={item.createdAt} className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{dateLabel.format(new Date(item.createdAt))}</time>
                  </span>
                  {item.href && <ChevronRight size={16} className="mt-1 shrink-0 text-slate-500" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>}
          {inbox.nextBefore && <button type="button" className="workspace-button-secondary w-full" disabled={loading} onClick={() => void load(inbox.nextBefore!)}>Load older notifications</button>}
        </div>
      </Modal>
    </NotificationsContext.Provider>
  );
}

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Bell, Check, ChevronRight, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { isStaffChatChange, type NotificationInbox, type StaffNotification } from '@school/shared/types';
import { apiClient } from '../lib/apiClient';
import { createPortal } from 'react-dom';

const inboxPath = '/api/notifications';
const empty: NotificationInbox = { items: [], unread: 0, nextBefore: null };
const NotificationsContext = createContext<{
  anchor: HTMLButtonElement | null;
  unread: number;
  panelId: string;
  toggle: (button: HTMLButtonElement) => void;
} | null>(null);
const dateLabel = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });
const HIDDEN_TAB_PAUSE_MS = 60_000;

function fallbackCtaLabel(href: string): string {
  if (href.startsWith('/admissions?tab=transfers')) return 'Approve transfer';
  if (href.startsWith('/admissions?tab=pending')) return 'Review & approve';
  if (href.startsWith('/admissions?tab=submissions')) return 'View submissions';
  if (href.startsWith('/fee-intake-review')) return 'Verify payment';
  if (href.startsWith('/fee-intake?tab=submissions')) return 'View submissions';
  if (href.startsWith('/learner-balances?tab=carry')) return 'Review & approve';
  if (href.startsWith('/class-register')) return 'Submit register';
  if (href.startsWith('/mark-review')) return 'Review marks';
  if (href.startsWith('/marks-entry')) return 'Enter marks';
  if (href.startsWith('/class-exam-progress')) return 'Review marks';
  if (href.startsWith('/school-results')) return 'View results';
  if (href.startsWith('/exam-timetables')) return 'View timetable';
  if (href.startsWith('/inventory')) return 'View inventory';
  if (href.startsWith('/attendance')) return 'View attendance';
  if (href.startsWith('/exams')) return 'Open exams';
  return 'Open';
}

export function NotificationsButton() {
  const inbox = useContext(NotificationsContext);
  const button = useRef<HTMLButtonElement>(null);
  if (!inbox) return null;
  const { anchor, unread, panelId, toggle } = inbox;
  const open = anchor !== null && anchor === button.current;
  return (
    <button ref={button} type="button" className="relative grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:text-sky-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-slate-800 dark:bg-[#0c1830] dark:text-slate-300 dark:hover:text-sky-300"
      aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={(event) => toggle(event.currentTarget)}>
      <Bell size={18} aria-hidden="true" />
      {unread > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-4 rounded-full bg-sky-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>}
    </button>
  );
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [inbox, setInbox] = useState(empty);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [position, setPosition] = useState({ top: 0, right: 0 });
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();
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
    let hiddenPause: ReturnType<typeof setTimeout> | undefined;
    let pausedWhileHidden = false;
    let disposed = false;
    let connectedBefore = false;

    function invalidate() {
      if (refresh) clearTimeout(refresh);
      refresh = setTimeout(() => { if (!disposed) void load(); }, 100);
    }

    async function connect(failures = 0) {
      if (controller || disposed || pausedWhileHidden || navigator.onLine === false) return;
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
          window.dispatchEvent(new Event('exam-invigilation'));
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
              if (frame.startsWith('event: exam-invigilation\n')) window.dispatchEvent(new Event('exam-invigilation'));
              for (const [eventName, domEvent] of [['sms-progress', 'staff-sms-progress'], ['staff-chat', 'staff-chat']]) {
                const prefix = `event: ${eventName}\ndata: `;
                if (!frame.startsWith(prefix)) continue;
                const detail: unknown = JSON.parse(frame.slice(prefix.length));
                if (detail === null || typeof detail === 'string' || (eventName === 'staff-chat' && isStaffChatChange(detail))) window.dispatchEvent(new CustomEvent(domEvent, { detail }));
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
        if (!disposed && !pausedWhileHidden && retry && (wasStable || failures < 3)) {
          const next = wasStable ? 0 : failures + 1;
          reconnect = setTimeout(() => void connect(next), next === 0 ? 1200 : 1000 * 2 ** next);
        }
      }
    }

    const resume = () => {
      if (document.visibilityState === 'hidden') {
        if (hiddenPause) clearTimeout(hiddenPause);
        // Pause SSE for idle hidden tabs so Neon compute can auto-suspend overnight.
        hiddenPause = setTimeout(() => {
          hiddenPause = undefined;
          if (disposed || document.visibilityState !== 'hidden') return;
          pausedWhileHidden = true;
          if (reconnect) {
            clearTimeout(reconnect);
            reconnect = undefined;
          }
          controller?.abort();
        }, HIDDEN_TAB_PAUSE_MS);
        return;
      }
      if (hiddenPause) {
        clearTimeout(hiddenPause);
        hiddenPause = undefined;
      }
      const wasPaused = pausedWhileHidden;
      pausedWhileHidden = false;
      if (wasPaused) {
        void load();
      }
      void connect();
    };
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
      if (hiddenPause) clearTimeout(hiddenPause);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [load]);

  useLayoutEffect(() => {
    if (!anchor) return;
    function place() {
      if (!anchor?.getClientRects().length) {
        setAnchor(null);
        return;
      }
      const rect = anchor.getBoundingClientRect();
      setPosition({ top: rect.bottom + 8, right: Math.max(12, document.documentElement.clientWidth - rect.right) });
    }
    place();
    panel.current?.focus();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor]);

  useEffect(() => {
    if (!anchor) return;
    function dismiss(event: PointerEvent) {
      const target = event.target as Node;
      if (!anchor?.contains(target) && !panel.current?.contains(target)) setAnchor(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !panel.current?.contains(document.activeElement)) return;
      event.stopPropagation();
      setAnchor(null);
      anchor?.focus();
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [anchor]);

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
      setAnchor(null);
      navigate(item.href, { state: { notificationId: item.id } });
    }
  }

  return (
    <NotificationsContext.Provider value={{ anchor, unread: inbox.unread, panelId, toggle: (button) => {
      setAnchor(anchor === button ? null : button);
      if (anchor !== button) void load();
    } }}>
      {children}
      {anchor && createPortal(
        <section ref={panel} id={panelId} role="dialog" aria-labelledby={panelId + '-title'} tabIndex={-1}
          style={{ top: position.top, '--inbox-right': position.right + 'px', maxHeight: `min(36rem, calc(100dvh - ${position.top + 8}px))` } as React.CSSProperties}
          className="fixed inset-x-0 z-[45] flex flex-col overflow-hidden rounded-b-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl outline-none sm:left-auto sm:right-[var(--inbox-right)] sm:w-96 sm:rounded-2xl dark:border-slate-700 dark:bg-[#0c1830] dark:text-slate-100">
          <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300"><Bell size={17} aria-hidden="true" /></span>
            <h2 id={panelId + '-title'} className="flex-1 text-sm font-bold">Notifications</h2>
            <button type="button" aria-label="Close notifications" className="workspace-button-secondary" onClick={() => { setAnchor(null); anchor.focus(); }}>
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-3">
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
                <button type="button" onClick={() => select(item)} disabled={mutating} className={`group flex w-full min-w-0 items-start gap-3 p-3 text-left hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-500 dark:hover:bg-slate-800 ${item.readAt ? '' : 'bg-sky-50/70 dark:bg-sky-950/40'}`}>
                  <span aria-label={item.readAt ? 'Read' : 'Unread'} className={`mt-1.5 size-2 shrink-0 rounded-full ${item.readAt ? 'bg-transparent' : 'bg-sky-500'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold text-slate-900 dark:text-slate-100">{item.title}</span>
                    <span className="mt-0.5 block break-words text-sm text-slate-600 dark:text-slate-300">{item.message}</span>
                    <time dateTime={item.createdAt} className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{dateLabel.format(new Date(item.createdAt))}</time>
                    {item.href && (
                      <span className="mt-2 inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-sky-700 transition-colors group-hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                        {item.actionLabel || fallbackCtaLabel(item.href)}
                        <ArrowRight size={12} aria-hidden="true" />
                      </span>
                    )}
                  </span>
                  {item.href && <ChevronRight size={16} className="mt-1 shrink-0 text-slate-500" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>}
          {inbox.nextBefore && <button type="button" className="workspace-button-secondary w-full" disabled={loading} onClick={() => void load(inbox.nextBefore!)}>Load older notifications</button>}
          </div>
        </section>,
        document.body,
      )}
    </NotificationsContext.Provider>
  );
}

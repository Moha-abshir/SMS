import { ArrowDown, ArrowLeft, Bell, CheckCheck, MessageSquare, Pencil, Search, Send, Trash2 } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isStaffChatChange, staffChatRoles, type StaffChatContact, type StaffChatMessage, type StaffChatRole } from '@school/shared/types';
import { isAxiosError } from 'axios';
import { useApiResource } from '../hooks/useApiResource';
import { apiClient } from '../lib/apiClient';
import { Modal } from './Modal';
import { RequestError } from './RequestError';

const api = '/api/staff-chat';
const roleLabels: Record<StaffChatRole, string> = {
  HEAD_TEACHER: 'Head Teacher',
  DEPUTY_HEAD: 'Deputy Head',
  DEPUTY_HEAD_TEACHER: 'Deputy Head',
  BURSAR: 'Bursar',
  SECRETARY: 'Secretary',
  TEACHER: 'Teacher',
  CLASS_TEACHER: 'Class Teacher',
  SUBJECT_TEACHER: 'Subject Teacher',
  DOS: 'Director of Studies',
};
const timestamp = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });
const dayLabel = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeZone: 'Africa/Nairobi' });
const timeLabel = new Intl.DateTimeFormat('en-KE', { timeStyle: 'short', timeZone: 'Africa/Nairobi' });
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join('').toUpperCase();
}

function SeenReceipt({ value }: { value: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const date = new Date(value);
  const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60_000));
  const label = minutes === 0 ? 'just now' : minutes < 60 ? relative.format(-minutes, 'minute')
    : minutes < 1440 ? relative.format(-Math.floor(minutes / 60), 'hour') : relative.format(-Math.floor(minutes / 1440), 'day');
  return <time dateTime={date.toISOString()} title={timestamp.format(date)} className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300">
    <CheckCheck size={13} aria-hidden="true" /> Seen {label}
  </time>;
}

const ChatContext = createContext<{ unread: number; open: boolean; show: () => void } | null>(null);

export function StaffChatButton() {
  const chat = useContext(ChatContext);
  if (!chat) return null;
  return (
    <button type="button" aria-label={chat.unread ? `Staff Messages, ${chat.unread} unread` : 'Staff Messages'} aria-expanded={chat.open}
      aria-haspopup="dialog" onClick={chat.show}
      className="relative grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:text-sky-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-slate-800 dark:bg-[#0c1830] dark:text-slate-300 dark:hover:text-sky-300">
      <MessageSquare size={18} aria-hidden="true" />
      {chat.unread > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-4 rounded-full bg-sky-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">{chat.unread > 99 ? '99+' : chat.unread}</span>}
    </button>
  );
}

export function StaffChatProvider({ user, children }: { user: { id?: string; roleName?: string; role?: string }; children: ReactNode }) {
  if (!user.id || !staffChatRoles.some((role) => role === (user.roleName || user.role))) return <>{children}</>;
  return <OfficeChat key={user.id} userId={user.id}>{children}</OfficeChat>;
}

function OfficeChat({ userId, children }: { userId: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const contacts = useApiResource<StaffChatContact[]>(api + '/contacts', Array.isArray, true);
  const refreshContacts = contacts.refresh;
  const peer = contacts.data?.find((row) => row.id === selected);
  const unread = contacts.data?.reduce((total, row) => total + row.unread, 0) ?? 0;

  const visibleContacts = (contacts.data ?? [])
    .filter((row) => `${row.name} ${roleLabels[row.role]}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(a.notificationOnly) - Number(b.notificationOnly) || b.unread - a.unread || a.name.localeCompare(b.name));

  useEffect(() => {
    window.addEventListener('staff-chat', refreshContacts);
    return () => window.removeEventListener('staff-chat', refreshContacts);
  }, [refreshContacts]);

  return (
    <ChatContext.Provider value={{ open, unread, show: () => { refreshContacts(); setOpen(true); } }}>
      {children}
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Staff Messages" drawer maxWidth="sm:max-w-[44rem]">
        <div className="flex h-full min-h-0 min-w-0 gap-3">
          <section aria-label="Staff contacts" className={`${peer ? 'hidden sm:flex' : 'flex'} min-w-0 flex-1 flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-2 sm:max-w-60 dark:border-slate-800 dark:bg-slate-950/20`}>
            <label className="relative block shrink-0">
              <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-slate-500" />
              <input type="search" aria-label="Search staff" placeholder="Search staff" value={search} onChange={(event) => setSearch(event.target.value)}
                className="workspace-input w-full pl-9" />
            </label>
            {contacts.loading && !contacts.data && <p role="status" className="px-2 text-sm text-slate-500">Loading contacts…</p>}
            {contacts.error && <RequestError message="Could not load staff contacts." onRetry={refreshContacts} />}
            {contacts.data && !visibleContacts.length && <p className="px-2 text-sm text-slate-500 dark:text-slate-400">No matching staff.</p>}
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain">
              {visibleContacts.map((row) => (
                <li key={row.id}>
                  <button type="button" onClick={() => setSelected(row.id)} aria-pressed={selected === row.id}
                    className={`flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-2.5 text-left focus-visible:outline focus-visible:outline-sky-500 ${selected === row.id ? 'bg-sky-100 dark:bg-sky-950/80' : 'hover:bg-white dark:hover:bg-slate-800'}`}>
                    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-100 text-xs font-bold text-sky-800 dark:bg-sky-900/60 dark:text-sky-200">{initials(row.name)}</span>
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-sm">{row.name}</strong>
                      <span className="block truncate text-xs text-slate-600 dark:text-slate-400">{roleLabels[row.role]}</span>
                      {row.lastMessage && <span className="mt-1 block truncate text-xs text-slate-500 dark:text-slate-400">{row.lastMessage}</span>}
                    </span>
                    {row.unread > 0 && <span aria-label={`${row.unread} unread`} className="rounded-full bg-sky-700 px-1.5 text-[10px] font-bold leading-5 text-white">{row.unread > 99 ? '99+' : row.unread}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          {open && peer ? <Conversation key={peer.id} contact={peer} userId={userId} goBack={() => setSelected(null)} /> : (
            <section className="hidden min-w-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-200 text-center dark:border-slate-700 sm:flex">
              <MessageSquare size={24} className="text-sky-600 dark:text-sky-300" aria-hidden="true" />
              <p className="text-sm text-slate-600 dark:text-slate-400">Select a staff member to open a conversation.</p>
            </section>
          )}
        </div>
      </Modal>
    </ChatContext.Provider>
  );
}

type MessageAction = { kind: 'edit'; id: string; body: string } | { kind: 'unsend'; id: string };

interface MessagePage { items: StaffChatMessage[]; nextBefore: string | null }

function Conversation({ contact, userId, goBack }: {
  contact: StaffChatContact; userId: string; goBack: () => void;
}) {
  const url = `${api}/threads/${contact.id}`;
  const { data, loading, error, refresh } = useApiResource<MessagePage>(url, undefined, true);
  const [recent, setRecent] = useState<StaffChatMessage[]>([]);
  const [older, setOlder] = useState<MessagePage | null>(null);
  const [draft, setDraft] = useState('');
  const [changes, setChanges] = useState(new Map<string, StaffChatMessage | null>());
  const [menuId, setMenuId] = useState<string | null>(null);
  const [action, setAction] = useState<MessageAction | null>(null);
  const [applying, setApplying] = useState(false);
  const reconnectRevision = useRef(0);
  const [sending, setSending] = useState(false);
  const [paging, setPaging] = useState(false);
  const [actionError, setActionError] = useState('');
  const attempt = useRef<{ body: string; requestId: string } | null>(null);
  const acknowledged = useRef(new Set<string>());
  const nearBottom = useRef(true);
  const latestRef = useRef<string | undefined>(undefined);
  const pagePosition = useRef<{ height: number; top: number } | null>(null);
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const cursor = older ? older.nextBefore : data?.nextBefore;

  function applyChange(id: string, message: StaffChatMessage | null) {
    setChanges((previous) => {
      const current = previous.get(id);
      if (message && (current === null || (current?.editedAt && current.editedAt > (message.editedAt ?? '')))) {
        return previous;
      }
      return new Map(previous).set(id, message);
    });
  }

  useEffect(() => {
    let disposed = false;
    const resetPages = () => {
      reconnectRevision.current++;
      setRecent([]);
      setOlder(null);
      setPaging(false);
      pagePosition.current = null;
      refresh();
    };
    const onUpdate = (event: Event) => {
      const detail: unknown = (event as CustomEvent).detail;
      if (detail === null) {
        resetPages();
      } else if (detail === contact.id) {
        refresh();
      } else if (isStaffChatChange(detail) && detail.peerId === contact.id) {
        if (detail.deleted) {
          applyChange(detail.messageId, null);
          refresh();
          return;
        }
        void apiClient.get<{ data: StaffChatMessage }>(`${url}/messages/${detail.messageId}`)
          .then(({ data: response }) => { if (!disposed) applyChange(detail.messageId, response.data); })
          .catch((error: unknown) => {
            if (disposed) return;
            if (isAxiosError(error) && error.response?.status === 404) applyChange(detail.messageId, null);
            resetPages();
          });
      }
    };
    window.addEventListener('staff-chat', onUpdate);
    return () => {
      disposed = true;
      window.removeEventListener('staff-chat', onUpdate);
    };
  }, [contact.id, refresh, url]);

  const items = [...new Map([...(older?.items ?? []), ...recent, ...(data?.items ?? [])].map((row) => [row.id, row])).values()]
    .flatMap((row) => {
      const changed = changes.get(row.id);
      if (changed === null) return [];
      if (!changed || (changed.editedAt ?? '') < (row.editedAt ?? '')) return [row];
      return [{ ...changed, readAt: row.readAt ?? changed.readAt }];
    })
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  const latest = items[items.length - 1];
  const latestKey = latest && latest.createdAt + latest.id;
  const latestOutgoing = items.slice().reverse().find((row) => row.senderId === userId);
  const latestSeen = items.slice().reverse().find((row) => row.senderId === userId && row.readAt);
  const olderLength = older?.items.length;

  function jumpToLatest() {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
    nearBottom.current = true;
    setHasNewMessages(false);
  }

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    if (pagePosition.current) {
      node.scrollTop = pagePosition.current.top + node.scrollHeight - pagePosition.current.height;
      pagePosition.current = null;
    }
    if (!latestKey || latestKey === latestRef.current) return;
    const arrived = !latestRef.current || latestKey > latestRef.current;
    latestRef.current = latestKey;
    if (nearBottom.current) jumpToLatest();
    else if (arrived) setHasNewMessages(true);
  }, [latestKey, olderLength]);

  useEffect(() => {
    const root = scroller.current;
    if (!root || contact.notificationOnly) return;
    const visible = new Set<string>();
    let stillMounted = true;
    let scheduled = false;

    function markRead() {
      if (scheduled || document.visibilityState !== 'visible') return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (!stillMounted || document.visibilityState !== 'visible') return;
        const ids = [...visible].filter((id) => !acknowledged.current.has(id));
        for (let index = 0; index < ids.length; index += 40) {
          const batch = ids.slice(index, index + 40);
          batch.forEach((id) => acknowledged.current.add(id));
          void apiClient.patch(url + '/read', { ids: batch }).catch(() => {
            batch.forEach((id) => acknowledged.current.delete(id));
          });
        }
      });
    }

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.unreadId!;
        if (entry.isIntersecting) visible.add(id);
        else visible.delete(id);
      }
      markRead();
    }, { root });
    root.querySelectorAll('[data-unread-id]').forEach((node) => observer.observe(node));
    document.addEventListener('visibilitychange', markRead);
    return () => {
      stillMounted = false;
      visible.clear();
      observer.disconnect();
      document.removeEventListener('visibilitychange', markRead);
    };
  }, [changes, contact.notificationOnly, data, older, url]);

  async function loadOlder() {
    if (!cursor || paging) return;
    setPaging(true);
    const revision = reconnectRevision.current;
    setActionError('');
    try {
      const { data: response } = await apiClient.get<{ data: MessagePage }>(url, { params: { before: cursor } });
      if (revision !== reconnectRevision.current) return;
      const node = scroller.current;
      if (node) pagePosition.current = { height: node.scrollHeight, top: node.scrollTop };
      setOlder((previous) => ({ ...response.data, items: [...(previous?.items ?? []), ...response.data.items] }));
    } catch {
      if (revision === reconnectRevision.current) setActionError('Could not load older messages. Try again.');
    } finally {
      if (revision === reconnectRevision.current) setPaging(false);
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setActionError('');
    try {
      if (attempt.current?.body !== body) attempt.current = { body, requestId: crypto.randomUUID() };
      const { data: response } = await apiClient.post<{ data: StaffChatMessage }>(url, attempt.current);
      jumpToLatest();
      setRecent((previous) => [...previous, response.data]);
      setDraft('');
      attempt.current = null;
    } catch {
      setActionError('Could not confirm the send. Try again.');
    } finally {
      setSending(false);
    }
  }

  function chooseAction(next: MessageAction) {
    setMenuId(null);
    setActionError('');
    setAction(next);
  }

  async function applyAction(event: FormEvent) {
    event.preventDefault();
    if (!action || applying) return;
    const messageUrl = `${url}/messages/${action.id}`;
    setApplying(true);
    setActionError('');
    try {
      if (action.kind === 'edit') {
        const { data: response } = await apiClient.patch<{ data: StaffChatMessage }>(messageUrl, { body: action.body.trim() });
        applyChange(action.id, response.data);
      } else {
        await apiClient.delete(messageUrl);
        applyChange(action.id, null);
        refresh();
      }
      setAction(null);
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 404) {
        applyChange(action.id, null);
        setAction(null);
        if (action.kind === 'edit') setActionError('This message is unavailable.');
      } else {
        setActionError(action.kind === 'edit' ? 'Could not save the edit. Try again.' : 'Could not confirm the message was unsent. Try again.');
      }
    } finally {
      setApplying(false);
    }
  }

  return (
    <section aria-label={`Conversation with ${contact.name}`} className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
      <header className="flex shrink-0 items-center gap-2.5 border-b border-slate-200 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <button type="button" aria-label="Back to contacts" onClick={goBack} className="workspace-button-secondary sm:hidden"><ArrowLeft size={17} aria-hidden="true" /></button>
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-100 text-xs font-bold text-sky-800 dark:bg-sky-950 dark:text-sky-200">{initials(contact.name)}</span>
        <div className="min-w-0">
          <h4 className="truncate text-sm font-semibold">{contact.name}</h4>
          <p className="truncate text-xs text-slate-600 dark:text-slate-400">{roleLabels[contact.role]}</p>
        </div>
      </header>
      {contact.notificationOnly && <p className="flex shrink-0 items-center gap-2 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950/50 dark:text-sky-200">
        <Bell size={14} className="shrink-0" aria-hidden="true" /> Messages appear in this staff member’s notifications.
      </p>}
      <div className="relative flex min-h-0 flex-1">
        <div ref={scroller} onKeyDown={(event) => {
          if (event.key === 'Escape' && menuId) {
            event.stopPropagation();
            setMenuId(null);
          }
        }} onScroll={(event) => {
          const node = event.currentTarget;
          nearBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 72;
          if (nearBottom.current) setHasNewMessages(false);
        }} className="min-h-0 w-full space-y-2 overflow-y-auto overscroll-contain bg-slate-50/70 p-3 [overflow-anchor:none] dark:bg-[#091225]" role="log" aria-label="Messages">
          {cursor && <button type="button" disabled={paging} className="workspace-button-secondary mx-auto flex" onClick={() => void loadOlder()}>Load older messages</button>}
          {loading && !items.length && <p role="status" className="text-center text-sm text-slate-500">Loading conversation…</p>}
          {error && <RequestError message="Could not load this conversation." onRetry={refresh} />}
          {data && !items.length && <p className="pt-4 text-center text-sm text-slate-600 dark:text-slate-400">Send a message to {contact.name}.</p>}
          {items.map((row, index) => {
            const outgoing = row.senderId === userId;
            const date = new Date(row.createdAt);
            const day = dayLabel.format(date);
            const previousDay = index > 0 ? dayLabel.format(new Date(items[index - 1].createdAt)) : null;
            return <div key={row.id}>
              {day !== previousDay && <p className="mx-auto mb-3 mt-1 w-fit rounded-full bg-slate-200/70 px-2.5 py-0.5 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">{day}</p>}
              <div className={`flex ${outgoing ? 'justify-end' : 'justify-start'}`}>
                <div className="min-w-0 max-w-[88%]">
                  {outgoing ? (
                    <div className="group relative">
                      <button type="button" aria-label={`Message actions for ${row.body}`} aria-expanded={menuId === row.id}
                        onClick={() => setMenuId(menuId === row.id ? null : row.id)} disabled={Boolean(action)}
                        className="block w-full rounded-2xl rounded-br-md bg-sky-100 px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:bg-sky-900/70">
                        <span className="block whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{row.body}</span>
                        <span className="mt-1 flex justify-end gap-1 text-[10px] tabular-nums text-slate-600 dark:text-slate-300">
                          {row.editedAt && <span>Edited ·</span>}
                          <time dateTime={row.createdAt} title={timestamp.format(date)}>{timeLabel.format(date)}</time>
                        </span>
                      </button>
                      {!action && <div aria-label="Message actions" className={`absolute bottom-full right-0 z-10 w-max pb-0.5 ${menuId === row.id ? 'visible' : 'invisible [@media(hover:hover)]:group-hover:visible'}`}>
                        <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5 shadow-md dark:border-slate-700 dark:bg-slate-900">
                          <button type="button" onClick={() => chooseAction({ kind: 'edit', id: row.id, body: row.body })}
                            className="inline-flex min-h-8 items-center gap-1 rounded px-2 text-xs font-semibold hover:bg-slate-100 focus-visible:outline focus-visible:outline-sky-500 dark:hover:bg-slate-800"><Pencil size={13} aria-hidden="true" /> Edit</button>
                          <button type="button" onClick={() => chooseAction({ kind: 'unsend', id: row.id })}
                            className="inline-flex min-h-8 items-center gap-1 rounded px-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 focus-visible:outline focus-visible:outline-sky-500 dark:text-rose-300 dark:hover:bg-rose-950/50"><Trash2 size={13} aria-hidden="true" /> Unsend</button>
                        </div>
                      </div>}
                    </div>
                  ) : (
                    <div data-unread-id={!row.readAt ? row.id : undefined}
                      className="rounded-2xl rounded-bl-md border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
                      <p className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{row.body}</p>
                      <div className="mt-1 flex justify-end gap-1 text-[10px] tabular-nums text-slate-600 dark:text-slate-300">
                        {row.editedAt && <span>Edited ·</span>}
                        <time dateTime={row.createdAt} title={timestamp.format(date)}>{timeLabel.format(date)}</time>
                      </div>
                    </div>
                  )}
                  {(row.id === latestSeen?.id || row.id === latestOutgoing?.id) && <div className="mt-1 flex justify-end pr-1 text-[11px] text-slate-600 dark:text-slate-400">
                    {row.readAt ? <SeenReceipt value={row.readAt} /> : 'Sent'}
                  </div>}
                </div>
              </div>
            </div>;
          })}
        </div>
        {hasNewMessages && <button type="button" onClick={jumpToLatest} className="workspace-button-secondary absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap bg-white shadow-md dark:bg-slate-900">
          <ArrowDown size={14} aria-hidden="true" /> New messages
        </button>}
      </div>
      {action ? <form className="shrink-0 space-y-2 border-t border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900" onSubmit={applyAction}>
        {action.kind === 'edit' ? <label className="block text-sm font-semibold">
          Edit message
          <textarea className="workspace-input mt-1 w-full resize-none font-normal" autoFocus rows={2} maxLength={2000} value={action.body}
            disabled={applying} onChange={(event) => setAction({ ...action, body: event.target.value })} />
        </label> : <p className="text-sm">Unsend this message for everyone?</p>}
        {actionError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{actionError}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="workspace-button-secondary" disabled={applying} onClick={() => { setAction(null); setActionError(''); }}>Cancel</button>
          <button type="submit" className={action.kind === 'edit' ? 'workspace-button-primary' : 'min-h-10 rounded-lg bg-rose-700 px-3 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50'}
            disabled={applying || (action.kind === 'edit' && !action.body.trim())}>
            {action.kind === 'edit' ? 'Save edit' : 'Unsend for everyone'}
          </button>
        </div>
      </form> : <form className="shrink-0 space-y-2 border-t border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900" onSubmit={send}>
        {actionError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{actionError}</p>}
        <div className="flex items-end gap-2">
          <textarea aria-label="Message" placeholder="Write a message" className="workspace-input min-w-0 flex-1 resize-none" rows={2} maxLength={2000}
            value={draft} onChange={(event) => setDraft(event.target.value)} disabled={sending} />
          <button type="submit" aria-label="Send message" disabled={sending || !draft.trim()} className="workspace-button-primary"><Send size={17} aria-hidden="true" /></button>
        </div>
      </form>}
    </section>
  );
}

import { ArrowLeft, MessageSquare, Send } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { staffChatRoles, type StaffChatContact, type StaffChatMessage, type StaffChatRole } from '@school/shared/types';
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
};
const timestamp = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });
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
  const contacts = useApiResource<StaffChatContact[]>(api + '/contacts', Array.isArray, true);
  const refreshContacts = contacts.refresh;
  const peer = contacts.data?.find((row) => row.id === selected);
  const unread = contacts.data?.reduce((total, row) => total + row.unread, 0) ?? 0;

  useEffect(() => {
    window.addEventListener('staff-chat', refreshContacts);
    return () => window.removeEventListener('staff-chat', refreshContacts);
  }, [refreshContacts]);

  return (
    <ChatContext.Provider value={{ open, unread, show: () => { refreshContacts(); setOpen(true); } }}>
      {children}
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Staff Messages" drawer maxWidth="max-w-lg">
        <div className="flex h-full min-h-0 min-w-0 flex-col">
          {open && peer ? <Conversation key={peer.id} contact={peer} userId={userId} goBack={() => setSelected(null)} refreshContacts={refreshContacts} /> : (
            <section aria-label="Office contacts" className="space-y-3">
              {contacts.loading && <p role="status" className="text-sm text-slate-500">Loading contacts…</p>}
              {contacts.error && <RequestError message="Could not load office contacts." onRetry={refreshContacts} />}
              {contacts.data?.length === 0 && <p className="text-sm text-slate-500">No office contacts are available.</p>}
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {contacts.data?.map((row) => (
                  <li key={row.id}>
                    <button type="button" onClick={() => setSelected(row.id)} className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-sky-50 focus-visible:outline focus-visible:outline-sky-500 dark:hover:bg-slate-800">
                      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-sky-100 text-sm font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-300">{row.name.charAt(0).toUpperCase()}</span>
                      <span className="min-w-0 flex-1">
                        <strong className="block text-sm">{roleLabels[row.role]}</strong>
                        <span className="block truncate text-xs text-slate-600 dark:text-slate-300">{row.name}</span>
                        {row.lastMessage && <span className="mt-0.5 block truncate text-xs text-slate-500 dark:text-slate-400">{row.lastMessage}</span>}
                      </span>
                      {row.unread > 0 && <span className="rounded-full bg-sky-600 px-2 py-0.5 text-xs font-semibold text-white">{row.unread} unread</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </Modal>
    </ChatContext.Provider>
  );
}

interface MessagePage { items: StaffChatMessage[]; nextBefore: string | null }

function Conversation({ contact, userId, goBack, refreshContacts }: {
  contact: StaffChatContact; userId: string; goBack: () => void; refreshContacts: () => void;
}) {
  const url = `${api}/threads/${contact.id}`;
  const { data, loading, error, refresh } = useApiResource<MessagePage>(url, undefined, true);
  const [recent, setRecent] = useState<StaffChatMessage[]>([]);
  const [older, setOlder] = useState<MessagePage | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [paging, setPaging] = useState(false);
  const [actionError, setActionError] = useState('');
  const attempt = useRef<{ body: string; requestId: string } | null>(null);
  const acknowledged = useRef(new Set<string>());
  const end = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const cursor = older ? older.nextBefore : data?.nextBefore;

  useEffect(() => {
    const onUpdate = (event: Event) => {
      const peer = (event as CustomEvent<string | null>).detail;
      if (peer === null || peer === contact.id) refresh();
    };
    window.addEventListener('staff-chat', onUpdate);
    return () => window.removeEventListener('staff-chat', onUpdate);
  }, [contact.id, refresh]);

  useEffect(() => {
    function markRead() {
      if (document.visibilityState !== 'visible') return;
      const messages = [...(data?.items ?? []), ...(older?.items ?? [])];
      const ids = [...new Set(messages.filter((row) => row.senderId !== userId && !row.readAt && !acknowledged.current.has(row.id)).map((row) => row.id))];
      for (let index = 0; index < ids.length; index += 40) {
        const batch = ids.slice(index, index + 40);
        batch.forEach((id) => acknowledged.current.add(id));
        void apiClient.patch(url + '/read', { ids: batch }).then(refreshContacts).catch(() => {
          batch.forEach((id) => acknowledged.current.delete(id));
        });
      }
    }
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => document.removeEventListener('visibilitychange', markRead);
  }, [data, older, refreshContacts, url, userId]);

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [data?.items[0]?.id, recent.length]);

  async function loadOlder() {
    if (!cursor || paging) return;
    setPaging(true);
    setActionError('');
    const height = scroller.current?.scrollHeight;
    const position = scroller.current?.scrollTop ?? 0;
    try {
      const { data: response } = await apiClient.get<{ data: MessagePage }>(url, { params: { before: cursor } });
      setOlder((previous) => ({ ...response.data, items: [...(previous?.items ?? []), ...response.data.items] }));
      requestAnimationFrame(() => {
        if (scroller.current && height !== undefined) scroller.current.scrollTop = position + scroller.current.scrollHeight - height;
      });
    } catch {
      setActionError('Could not load older messages. Try again.');
    } finally {
      setPaging(false);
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
      setRecent((previous) => [...previous, response.data]);
      setDraft('');
      attempt.current = null;
      refreshContacts();
    } catch {
      setActionError('Could not confirm the send. Try again.');
    } finally {
      setSending(false);
    }
  }

  const items = [...new Map([...(older?.items ?? []), ...recent, ...(data?.items ?? [])].map((row) => [row.id, row])).values()]
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));

  return (
    <section aria-label={`Conversation with the ${roleLabels[contact.role]}`} className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <button type="button" aria-label="Back to contacts" onClick={goBack} className="workspace-button-secondary"><ArrowLeft size={17} aria-hidden="true" /></button>
        <div><h4 className="text-sm font-semibold">{roleLabels[contact.role]}</h4><p className="text-xs text-slate-500 dark:text-slate-400">{contact.name}</p></div>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain py-3" role="log" aria-label="Messages">
        {cursor && <button type="button" disabled={paging} className="workspace-button-secondary mx-auto flex" onClick={() => void loadOlder()}>Load older messages</button>}
        {loading && !items.length && <p role="status" className="text-center text-sm text-slate-500">Loading conversation…</p>}
        {error && <RequestError message="Could not load this conversation." onRetry={refresh} />}
        {data && !items.length && <p className="pt-4 text-center text-sm text-slate-500">Start the conversation with a message.</p>}
        {items.map((row) => <div key={row.id} className={`flex ${row.senderId === userId ? 'justify-end' : 'justify-start'}`}>
          <div className={`max-w-[85%] rounded-xl px-3 py-2 ${row.senderId === userId ? 'rounded-br-sm bg-sky-100 dark:bg-sky-950' : 'rounded-bl-sm bg-slate-100 dark:bg-slate-800'}`}>
            <p className="whitespace-pre-wrap break-words text-sm">{row.body}</p>
            <time dateTime={row.createdAt} className="mt-1 block text-right text-[11px] text-slate-600 dark:text-slate-400">{timestamp.format(new Date(row.createdAt))}</time>
          </div>
        </div>)}
        <div ref={end} />
      </div>
      <form className="shrink-0 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800" onSubmit={send}>
        {actionError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{actionError}</p>}
        <div className="flex items-end gap-2">
          <textarea aria-label="Message" placeholder="Write a message" className="workspace-input min-w-0 flex-1 resize-none" rows={2} maxLength={2000}
            value={draft} onChange={(event) => setDraft(event.target.value)} disabled={sending} />
          <button type="submit" aria-label="Send message" disabled={sending || !draft.trim()} className="workspace-button-primary"><Send size={17} aria-hidden="true" /></button>
        </div>
      </form>
    </section>
  );
}

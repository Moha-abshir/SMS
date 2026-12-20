import React, { useEffect, useState } from 'react';
import {
  BookUser,
  CalendarDays,
  Clock,
  LogOut,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';

interface VisitorEntry {
  id: string;
  fullName: string;
  phoneNumber: string;
  purpose: string;
  visitDate: string;
  idNumber: string | null;
  organization: string | null;
  personVisited: string | null;
  timeIn: string | null;
  timeOut: string | null;
  notes: string | null;
  recordedByName: string | null;
  createdAt: string;
}

interface VisitorListResponse {
  items: VisitorEntry[];
  total: number;
  today: string;
  summary: {
    todayCount: number;
    signedInCount: number;
  };
}

const nairobiToday = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date());

const nairobiNowTime = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());

const formatVisitDate = (date: string) => {
  const parsed = new Date(`${date}T00:00:00+03:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat('en-KE', {
    dateStyle: 'medium',
    timeZone: 'Africa/Nairobi',
  }).format(parsed);
};

interface FormState {
  fullName: string;
  phoneNumber: string;
  purpose: string;
  visitDate: string;
  idNumber: string;
  organization: string;
  personVisited: string;
  timeIn: string;
  timeOut: string;
  notes: string;
}

const createInitialForm = (): FormState => ({
  fullName: '',
  phoneNumber: '',
  purpose: '',
  visitDate: nairobiToday(),
  idNumber: '',
  organization: '',
  personVisited: '',
  timeIn: nairobiNowTime(),
  timeOut: '',
  notes: '',
});

export const VisitorLogbookView: React.FC<{ readOnly?: boolean }> = ({ readOnly = false }) => {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSearchQuery(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const params = new URLSearchParams();
  if (searchQuery) params.set('search', searchQuery);
  if (fromDate) params.set('fromDate', fromDate);
  if (toDate) params.set('toDate', toDate);
  const qs = params.toString();

  const resource = useApiResource<VisitorListResponse>(
    `/api/visitors${qs ? `?${qs}` : ''}`,
    (val: any) => Array.isArray(val?.items),
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<VisitorEntry | null>(null);
  const [form, setForm] = useState<FormState>(createInitialForm);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingEntry(null);
    setForm(createInitialForm());
    setModalOpen(true);
  };

  const openEditModal = (entry: VisitorEntry) => {
    setEditingEntry(entry);
    setForm({
      fullName: entry.fullName,
      phoneNumber: entry.phoneNumber,
      purpose: entry.purpose,
      visitDate: entry.visitDate,
      idNumber: entry.idNumber || '',
      organization: entry.organization || '',
      personVisited: entry.personVisited || '',
      timeIn: entry.timeIn || '',
      timeOut: entry.timeOut || '',
      notes: entry.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const payload = {
        fullName: form.fullName.trim(),
        phoneNumber: form.phoneNumber.trim(),
        purpose: form.purpose.trim(),
        visitDate: form.visitDate,
        idNumber: form.idNumber.trim() || null,
        organization: form.organization.trim() || null,
        personVisited: form.personVisited.trim() || null,
        timeIn: form.timeIn.trim() || null,
        timeOut: form.timeOut.trim() || null,
        notes: form.notes.trim() || null,
      };
      if (editingEntry) {
        await apiClient.patch(`/api/visitors/${editingEntry.id}`, payload);
        toast.success('Visitor entry updated.');
      } else {
        await apiClient.post('/api/visitors', payload);
        toast.success('Visitor logged in the school logbook.');
      }
      setModalOpen(false);
      resource.refresh();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not save visitor entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckout = async (entry: VisitorEntry) => {
    if (busyId) return;
    setBusyId(entry.id);
    try {
      await apiClient.post(`/api/visitors/${entry.id}/checkout`);
      toast.success(`${entry.fullName} signed out.`);
      resource.refresh();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not sign out visitor.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (entry: VisitorEntry) => {
    if (busyId) return;
    if (!window.confirm(`Remove visitor log entry for ${entry.fullName}?`)) return;
    setBusyId(entry.id);
    try {
      await apiClient.delete(`/api/visitors/${entry.id}`);
      toast.success('Visitor entry removed.');
      resource.refresh();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not delete visitor entry.');
    } finally {
      setBusyId(null);
    }
  };

  const items = resource.data?.items ?? [];
  const summary = resource.data?.summary ?? { todayCount: 0, signedInCount: 0 };
  const total = resource.data?.total ?? 0;

  return (
    <div className="workspace-page mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <WorkspaceHeader
          icon={BookUser}
          title="Visitor Logbook"
          description={
            readOnly
              ? 'View school visitors, contact details, purpose of visit, and sign-in/out times (read-only).'
              : 'Record special school visitors, their contact details, purpose of visit, and sign-in/out times.'
          }
        />
        {!readOnly && (
          <button type="button" onClick={openCreateModal} className="workspace-button-primary shrink-0">
            <Plus className="size-4" aria-hidden="true" />
            Log Visitor
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="workspace-panel flex items-center gap-3 p-3.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300">
            <CalendarDays className="size-4" aria-hidden="true" />
          </span>
          <div>
            <dt className="text-xs font-semibold text-slate-500 dark:text-slate-400">Visitors Today</dt>
            <dd className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {summary.todayCount}
            </dd>
          </div>
        </div>
        <div className="workspace-panel flex items-center gap-3 p-3.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
            <UserCheck className="size-4" aria-hidden="true" />
          </span>
          <div>
            <dt className="text-xs font-semibold text-slate-500 dark:text-slate-400">Currently Signed In</dt>
            <dd className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {summary.signedInCount}
            </dd>
          </div>
        </div>
        <div className="workspace-panel flex items-center gap-3 p-3.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <BookUser className="size-4" aria-hidden="true" />
          </span>
          <div>
            <dt className="text-xs font-semibold text-slate-500 dark:text-slate-400">Matching Records</dt>
            <dd className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {total}
            </dd>
          </div>
        </div>
      </dl>

      {/* Filters */}
      <section className="workspace-panel grid gap-3 p-3.5 sm:grid-cols-[1fr_160px_160px_auto] sm:items-end">
        <label className="space-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
          <span>Search visitors</span>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Name, phone, purpose, organization, or host…"
              className="workspace-input w-full pl-8"
            />
          </div>
        </label>
        <label className="space-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
          <span>From date</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="workspace-input w-full"
          />
        </label>
        <label className="space-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
          <span>To date</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="workspace-input w-full"
          />
        </label>
        <button
          type="button"
          onClick={() => {
            setSearchInput('');
            setSearchQuery('');
            setFromDate('');
            setToDate('');
          }}
          className="workspace-button-secondary"
          disabled={!searchInput && !fromDate && !toDate}
        >
          Reset
        </button>
      </section>

      {/* Table */}
      <section className="workspace-panel overflow-hidden">
        {resource.error && (
          <div className="p-4">
            <RequestError message={resource.error} onRetry={resource.refresh} />
          </div>
        )}
        {resource.loading && !resource.data && (
          <p role="status" className="p-8 text-center text-sm text-slate-500">
            Loading visitor logbook…
          </p>
        )}
        {!resource.loading && !resource.error && items.length === 0 && (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {readOnly ? (
              'No visitor records found for the selected filters.'
            ) : (
              <>
                No visitor records found. Click <strong>Log Visitor</strong> to record a school visitor.
              </>
            )}
          </div>
        )}
        {items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-3.5 py-2.5">Date &amp; Time</th>
                  <th className="px-3.5 py-2.5">Visitor</th>
                  <th className="px-3.5 py-2.5">Phone</th>
                  <th className="px-3.5 py-2.5">Purpose &amp; Host</th>
                  <th className="px-3.5 py-2.5">Status</th>
                  {!readOnly && <th className="px-3.5 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {items.map((entry) => {
                  const signedOut = Boolean(entry.timeOut);
                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-sky-50/40 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="whitespace-nowrap px-3.5 py-3">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {formatVisitDate(entry.visitDate)}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <Clock className="size-3" aria-hidden="true" />
                          {entry.timeIn || '—'} → {entry.timeOut || 'On site'}
                        </p>
                      </td>
                      <td className="px-3.5 py-3">
                        <p className="font-bold text-slate-900 dark:text-slate-100">{entry.fullName}</p>
                        {(entry.organization || entry.idNumber) && (
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {[entry.organization, entry.idNumber ? `ID: ${entry.idNumber}` : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3 font-medium text-slate-700 dark:text-slate-300">
                        <a
                          href={`tel:${entry.phoneNumber.replace(/\s+/g, '')}`}
                          className="inline-flex items-center gap-1 hover:text-sky-600 hover:underline"
                        >
                          <Phone className="size-3 text-slate-400" aria-hidden="true" />
                          {entry.phoneNumber}
                        </a>
                      </td>
                      <td className="px-3.5 py-3">
                        <p className="font-medium text-slate-800 dark:text-slate-200">{entry.purpose}</p>
                        {entry.personVisited && (
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Visited: <strong className="font-semibold">{entry.personVisited}</strong>
                          </p>
                        )}
                        {entry.notes && (
                          <p className="mt-0.5 text-[11px] italic text-slate-500 dark:text-slate-400">
                            {entry.notes}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            signedOut
                              ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}
                        >
                          {signedOut ? 'Signed Out' : 'Signed In'}
                        </span>
                      </td>
                      {!readOnly && (
                      <td className="whitespace-nowrap px-3.5 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {!signedOut && (
                            <button
                              type="button"
                              onClick={() => void handleCheckout(entry)}
                              disabled={busyId === entry.id}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                            >
                              <LogOut className="size-3" aria-hidden="true" />
                              Sign Out
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(entry)}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            aria-label={`Edit ${entry.fullName}`}
                            title="Edit entry"
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(entry)}
                            disabled={busyId === entry.id}
                            className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                            aria-label={`Remove ${entry.fullName}`}
                            title="Remove entry"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add / Edit Visitor Modal */}
      {!readOnly && (
      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
        title={editingEntry ? 'Edit Visitor Record' : 'Log School Visitor'}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>Full Name *</span>
              <input
                type="text"
                required
                maxLength={150}
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="e.g. Hon. Ibrahim Hassan"
                className="workspace-input w-full"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>Phone Number *</span>
              <input
                type="tel"
                required
                maxLength={30}
                value={form.phoneNumber}
                onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })}
                placeholder="e.g. 0712 345 678"
                className="workspace-input w-full"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>Date of Visit *</span>
              <input
                type="date"
                required
                value={form.visitDate}
                onChange={(e) => setForm({ ...form, visitDate: e.target.value })}
                className="workspace-input w-full"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>ID / Passport No. (optional)</span>
              <input
                type="text"
                maxLength={50}
                value={form.idNumber}
                onChange={(e) => setForm({ ...form, idNumber: e.target.value })}
                placeholder="National ID or Passport"
                className="workspace-input w-full"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>Organization / Affiliation (optional)</span>
              <input
                type="text"
                maxLength={150}
                value={form.organization}
                onChange={(e) => setForm({ ...form, organization: e.target.value })}
                placeholder="e.g. Ministry of Education, Parent"
                className="workspace-input w-full"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>Person / Office Visited (optional)</span>
              <input
                type="text"
                maxLength={150}
                value={form.personVisited}
                onChange={(e) => setForm({ ...form, personVisited: e.target.value })}
                placeholder="e.g. Head Teacher's Office"
                className="workspace-input w-full"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>Time In (optional)</span>
              <input
                type="time"
                value={form.timeIn}
                onChange={(e) => setForm({ ...form, timeIn: e.target.value })}
                className="workspace-input w-full"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>Time Out (optional)</span>
              <input
                type="time"
                value={form.timeOut}
                onChange={(e) => setForm({ ...form, timeOut: e.target.value })}
                className="workspace-input w-full"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <span>Purpose of Visit *</span>
            <textarea
              rows={2}
              required
              maxLength={1000}
              value={form.purpose}
              onChange={(e) => setForm({ ...form, purpose: e.target.value })}
              placeholder="Briefly state the reason for the visit…"
              className="workspace-input w-full"
            />
          </label>

          <label className="block space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <span>Additional Notes (optional)</span>
            <textarea
              rows={2}
              maxLength={1500}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Any follow-up details or visitor badge notes…"
              className="workspace-input w-full"
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              disabled={saving}
              className="workspace-button-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="workspace-button-primary">
              {saving ? 'Saving…' : editingEntry ? 'Save Changes' : 'Log Visitor'}
            </button>
          </div>
        </form>
      </Modal>
      )}
    </div>
  );
};

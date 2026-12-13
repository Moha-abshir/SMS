import { useRef, useState, type ComponentProps, type FormEvent } from 'react';
import { ClipboardCheck, Search, Wallet } from 'lucide-react';
import type { FeeIntakeBalance, FeeIntakeEntry, FeeIntakeLearner, FeeIntakeStatus, IntakePaymentMethod } from '@school/shared/types';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { FeeReceiptModal } from './FeeReceiptModal';

const pageSize = 25;
const currency = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' });
const formatMoney = (amount: string) => currency.format(Number(amount));
const dateFormat = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeZone: 'Africa/Nairobi' });
const schoolDate = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date());
const displayDate = (date: string) => dateFormat.format(new Date(date));
const methodLabel = { CASH: 'Cash', MANUAL_MPESA: 'M-Pesa' };
const statusLabel = { PENDING: 'Awaiting bursar review', POSTED: 'Posted', DECLINED: 'Declined' };

function BalanceDetails({ balance }: { balance: FeeIntakeBalance }) {
  if (!balance.recordsConsistent) {
    return <p className="text-sm text-amber-700 dark:text-amber-300">This account needs reconciliation. Ask the bursar to confirm the balance.</p>;
  }
  return (
    <div className="space-y-2">
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        <div><dt className="text-xs text-slate-600 dark:text-slate-400">Outstanding balance</dt><dd className="font-semibold">{balance.balanceComplete ? formatMoney(balance.outstanding) : 'Unavailable'}</dd></div>
        <div><dt className="text-xs text-slate-600 dark:text-slate-400">Previous balance</dt><dd className="font-semibold">{formatMoney(balance.previousBalance)}</dd></div>
        <div><dt className="text-xs text-slate-600 dark:text-slate-400">Current term balance</dt><dd className="font-semibold">{balance.balanceComplete ? formatMoney(balance.currentBalance) : 'Unavailable'}</dd></div>
      </dl>
      <p className="text-xs text-slate-600 dark:text-slate-400">{balance.term.year} · Term {balance.term.termNumber}</p>
      {!balance.balanceComplete && <p className="text-xs text-amber-700 dark:text-amber-300">The school has yet to configure current fees for this learner.</p>}
    </div>
  );
}

export function FeePaymentIntakeView() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [learner, setLearner] = useState<FeeIntakeLearner | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const learners = useApiResource<FeeIntakeLearner[]>(search ? `/api/fee-intake/learners?q=${encodeURIComponent(search)}` : null, Array.isArray);
  const balance = useApiResource<FeeIntakeBalance>(learner ? `/api/fee-intake/learners/${learner.id}/balance` : null);

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={Wallet} title="Fee Enquiries & Payment Intake" description="Look up a learner’s fees and submit payment details for bursar review." />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <section aria-label="Fee enquiry" className="workspace-panel min-w-0 space-y-4">
          <form onSubmit={(event) => {
            event.preventDefault();
            if (query.trim() === search) learners.refresh();
            else setSearch(query.trim());
          }} className="space-y-1.5">
            <label htmlFor="fee-intake-search" className="block text-sm font-semibold">Find a learner</label>
            <div className="flex gap-2">
              <input className="workspace-input min-w-0 flex-1" type="search" id="fee-intake-search" value={query}
                onChange={(event) => { setQuery(event.target.value); setSearch(''); }} placeholder="Name, admission or assessment number" maxLength={100} />
              <button type="submit" className="workspace-button-secondary" disabled={query.trim().length < 2}><Search size={16} aria-hidden="true" /> Search</button>
            </div>
          </form>
          {learners.loading && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">Searching…</p>}
          {learners.error && <RequestError message={learners.error} onRetry={learners.refresh} />}
          {learners.data?.length === 0 && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">No matching learners found.</p>}
          {!!learners.data?.length && <ul className="max-h-60 divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800" aria-label="Matching learners">
            {learners.data.map((item) => <li key={item.id}>
              <button type="button" className="block w-full px-3 py-2.5 text-left text-sm hover:bg-sky-50 aria-pressed:bg-sky-100 dark:hover:bg-slate-800 dark:aria-pressed:bg-sky-950"
                aria-pressed={learner?.id === item.id} onClick={() => setLearner(item)}>
                <span className="block font-semibold">{item.learnerName} · {item.className}</span>
                {item.assessmentNumber && <span className="block text-xs text-slate-600 dark:text-slate-400">{item.assessmentNumber}</span>}
              </button>
            </li>)}
          </ul>}
          {balance.loading && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">Loading fees…</p>}
          {balance.error && <RequestError message={balance.error} onRetry={balance.refresh} />}
          {balance.data && <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
            <h2 className="font-semibold">{balance.data.learner.learnerName} · {balance.data.learner.className}</h2>
            <BalanceDetails balance={balance.data} />
            <IntakeForm key={balance.data.learner.id + balance.data.term.id} balance={balance.data} onSubmitted={() => setHistoryVersion((v) => v + 1)} />
          </div>}
        </section>
        <IntakeHistory key={historyVersion} mode="office" />
      </div>
    </div>
  );
}

function IntakeForm({ balance, onSubmitted }: { balance: FeeIntakeBalance; onSubmitted: () => void }) {
  const [method, setMethod] = useState<IntakePaymentMethod>('MANUAL_MPESA');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(schoolDate);
  const [reference, setReference] = useState('');
  const [proof, setProof] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setNotice(null);
    const payload = {
      studentId: balance.learner.id, termId: balance.term.id, amount: amount.trim(), paymentDate: date,
      paymentMethod: method, reference: reference.trim(), proofDetails: proof.trim(),
    };
    const key = JSON.stringify(payload);
    try {
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      await apiClient.post('/api/fee-intake/submissions', { ...payload, requestId: request.current.id });
      setNotice({ text: 'Submitted to the bursar for verification.' });
      setAmount('');
      setReference('');
      setProof('');
      request.current = null;
      onSubmitted();
    } catch (error: any) {
      setNotice({ text: error.response?.data?.message || 'Could not confirm submission. Check your history before trying again.', error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
      <h3 className="text-sm font-semibold">Submit payment details</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs font-semibold"><span>Payment method</span>
          <select value={method} onChange={(event) => { setMethod(event.target.value as IntakePaymentMethod); setReference(''); }} className="workspace-input w-full" disabled={saving}>
            <option value="MANUAL_MPESA">M-Pesa</option><option value="CASH">Cash</option>
          </select>
        </label>
        <label className="space-y-1 text-xs font-semibold"><span>Amount (KES)</span>
          <input className="workspace-input w-full" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" maxLength={11} required disabled={saving} />
        </label>
        <label className="space-y-1 text-xs font-semibold"><span>Payment date</span>
          <input className="workspace-input w-full" type="date" max={schoolDate()} value={date} onChange={(event) => setDate(event.target.value)} required disabled={saving} />
        </label>
        <label className="space-y-1 text-xs font-semibold"><span>{method === 'MANUAL_MPESA' ? 'M-Pesa reference' : 'Cash handover reference'}</span>
          <input className="workspace-input w-full" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={50} required={method === 'MANUAL_MPESA'} disabled={saving} />
        </label>
      </div>
      <label className="block space-y-1 text-xs font-semibold"><span>Proof details</span>
        <textarea className="workspace-input w-full" rows={2} value={proof} onChange={(event) => setProof(event.target.value)}
          placeholder={method === 'CASH' ? 'Describe the cash handover or provide its receipt reference.' : 'Add any details the bursar needs to verify the reference.'} maxLength={1000} disabled={saving} />
      </label>
      <button type="submit" className="workspace-button-primary" disabled={saving || (method === 'CASH' && !reference.trim() && !proof.trim())}>
        {saving ? 'Submitting…' : 'Submit for bursar review'}
      </button>
      {notice && <p role={notice.error ? 'alert' : 'status'} className={`text-sm ${notice.error ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>{notice.text}</p>}
    </form>
  );
}

export function FeeIntakeReviewView() {
  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={ClipboardCheck} title="Fee Intake Review" description="Verify office submissions and post confirmed payments to the fee ledger." />
      <IntakeHistory mode="review" />
    </div>
  );
}

type FeeReceipt = ComponentProps<typeof FeeReceiptModal>['receipt'];
type ReceiptSchool = ComponentProps<typeof FeeReceiptModal>['school'];

function IntakeHistory({ mode }: { mode: 'office' | 'review' }) {
  const review = mode === 'review';
  const [filter, setFilter] = useState<FeeIntakeStatus | 'ALL'>(review ? 'PENDING' : 'ALL');
  const [page, setPage] = useState(0);
  const [choice, setChoice] = useState<{ row: FeeIntakeEntry; decision: 'POST' | 'DECLINE' } | null>(null);
  const [receipt, setReceipt] = useState<FeeReceipt>(null);
  const [opening, setOpening] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const school = useApiResource<ReceiptSchool>(review ? '/api/finance/current-period' : null);
  const query = new URLSearchParams({ offset: String(page * pageSize), ...(filter === 'ALL' ? {} : { status: filter }) });
  const entries = useApiResource<FeeIntakeEntry[]>(`/api/fee-intake/${review ? 'review' : 'submissions/mine'}?${query}`, Array.isArray);

  async function showReceipt(id: string) {
    if (opening) return;
    setOpening(true);
    try {
      const { data } = await apiClient.get(`/api/finance/receipts/${id}`);
      setReceipt(data.data);
    } catch (error: any) {
      setFeedback({ text: error.response?.data?.message || 'Could not open the receipt.', error: true });
    } finally {
      setOpening(false);
    }
  }

  return (
    <section className="workspace-panel min-w-0 space-y-3" aria-label={review ? 'Payment intake queue' : 'My fee submissions'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{review ? 'Payment intake queue' : 'My fee submissions'}</h2>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Filter intake status" className="workspace-input" value={filter} onChange={(event) => {
            setFilter(event.target.value as FeeIntakeStatus | 'ALL'); setPage(0);
          }}>
            <option value="ALL">All statuses</option><option value="PENDING">Awaiting review</option>
            <option value="POSTED">Posted</option><option value="DECLINED">Declined</option>
          </select>
          <button type="button" className="workspace-button-secondary" onClick={entries.refresh}>Refresh</button>
        </div>
      </div>
      {feedback && <p role={feedback.error ? 'alert' : 'status'} className="text-sm">{feedback.text}</p>}
      {entries.error && <RequestError message={entries.error} onRetry={entries.refresh} />}
      {entries.loading && <p role="status" className="text-sm text-slate-500">Loading submissions…</p>}
      {entries.data?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No submissions match this view.</p>}
      {!!entries.data?.length && <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {entries.data.slice(0, pageSize).map((row) => <li key={row.id} className="space-y-2 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="text-sm font-semibold">{row.learnerName} · {row.className}</h3>
            <span className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">{row.receiptReversed ? 'Receipt reversed or archived' : statusLabel[row.status]}</span>
          </div>
          <p className="text-sm"><strong>{formatMoney(row.amount)}</strong> · {methodLabel[row.paymentMethod]} · {displayDate(row.paymentDate)}</p>
          <p className="text-xs text-slate-600 dark:text-slate-400">{row.termYear} · Term {row.termNumber}{review ? ` · Submitted by ${row.submittedByName}` : ''}</p>
          {row.reference && <p className="break-all text-xs">Reference {row.reference}</p>}
          {row.proofDetails && <p className="whitespace-pre-wrap break-words text-xs">{row.proofDetails}</p>}
          {row.decisionReason && <p className="whitespace-pre-wrap break-words text-xs text-rose-700 dark:text-rose-300">{row.decisionReason}</p>}
          {row.receiptNumber && <p className="text-xs">Receipt {row.receiptNumber}</p>}
          {review && row.receiptId && <button type="button" className="workspace-button-secondary" disabled={opening} onClick={() => void showReceipt(row.receiptId!)}>Open official receipt</button>}
          {review && row.status === 'PENDING' && <div className="flex flex-wrap gap-2">
            <button type="button" className="workspace-button-primary" onClick={() => setChoice({ row, decision: 'POST' })}>Verify and post</button>
            <button type="button" className="workspace-button-secondary" onClick={() => setChoice({ row, decision: 'DECLINE' })}>Decline</button>
          </div>}
        </li>)}
      </ul>}
      {(page > 0 || (entries.data?.length ?? 0) > pageSize) && <div className="flex gap-2">
        <button className="workspace-button-secondary" type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
        <button className="workspace-button-secondary" type="button" disabled={(entries.data?.length ?? 0) <= pageSize} onClick={() => setPage((p) => p + 1)}>Next</button>
      </div>}
      {choice && <ReviewIntake row={choice.row} decision={choice.decision} onClose={() => setChoice(null)} onDone={(text) => {
        setChoice(null); entries.refresh(); setFeedback({ text });
      }} />}
      {review && <FeeReceiptModal receipt={receipt} school={school.data} onClose={() => setReceipt(null)} />}
    </section>
  );
}

function ReviewIntake({ row, decision, onClose, onDone }: { row: FeeIntakeEntry; decision: 'POST' | 'DECLINE'; onClose: () => void; onDone: (text: string) => void }) {
  const [verified, setVerified] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const posting = decision === 'POST';
  const balance = useApiResource<FeeIntakeBalance>(posting ? `/api/fee-intake/learners/${row.studentId}/balance` : null);
  const canPost = balance.data?.recordsConsistent && Number(balance.data.outstanding) >= Number(row.amount)
    && balance.data.term.year === row.termYear && balance.data.term.termNumber === row.termNumber;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || (posting ? !verified || !canPost : !reason.trim())) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.put(`/api/fee-intake/review/${row.id}`, posting
        ? { decision, verified }
        : { decision, reason: reason.trim() });
      onDone(posting ? 'Payment posted. The official receipt is available under Posted.' : 'Submission declined.');
    } catch (error: any) {
      setError(error.response?.data?.message || 'Could not confirm the review outcome.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen title={posting ? 'Verify and post payment' : 'Decline payment intake'} onClose={() => { if (!saving) onClose(); }}>
      <form className="space-y-3" onSubmit={(event) => void submit(event)}>
        <p className="text-sm"><strong>{row.learnerName}</strong> · {formatMoney(row.amount)} · {methodLabel[row.paymentMethod]}</p>
        {row.reference && <p className="text-xs break-all">Reference {row.reference}</p>}
        {row.proofDetails && <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-2.5 text-xs dark:bg-slate-800">{row.proofDetails}</p>}
        {posting ? <>
          {balance.loading && <p role="status" className="text-xs">Checking the current balance…</p>}
          {balance.error && <RequestError message={balance.error} onRetry={balance.refresh} />}
          {balance.data && <BalanceDetails balance={balance.data} />}
          {balance.data && !canPost && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">The account balance, current term, or ledger needs review before this payment can be posted.</p>}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={verified} onChange={(event) => setVerified(event.target.checked)} required disabled={!canPost || saving} />
            <span>I verified the payment against the M-Pesa record or cash received.</span>
          </label>
        </> : <label className="block space-y-1 text-sm"><span>Reason for declining</span>
          <textarea className="workspace-input w-full" rows={3} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} required />
        </label>}
        {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="workspace-button-secondary" type="button" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="workspace-button-primary" type="submit" disabled={saving || (posting ? !verified || !canPost : !reason.trim())}>
            {saving ? 'Saving…' : posting ? 'Post payment' : 'Decline submission'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

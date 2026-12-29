import { useSearchParams } from 'react-router-dom';
import { useEffect, useRef, useState, type ComponentProps, type FormEvent } from 'react';
import { ChevronRight, ClipboardCheck, History, Plus, Search, Wallet } from 'lucide-react';
import type { FeeIntakeBalance, FeeIntakeCarryForward, FeeIntakeEntry, FeeIntakeLearner, FeeIntakeStatus, IntakePaymentMethod, LearnerPaymentHistoryEntry } from '@school/shared/types';
import { Modal } from '../../components/Modal';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { WorkspaceHeader } from '../../components/WorkspaceHeader';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { FeeReceiptModal } from './FeeReceiptModal';
import { NonReversiblePaymentNotice } from './NonReversiblePaymentNotice';
import { fmt, readAuthUser, type Options } from './FinanceWorkspaceParts';

const pageSize = 25;
const formatMoney = (amount: string) => fmt(amount);
const dateFormat = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeZone: 'Africa/Nairobi' });
const schoolDate = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date());
const displayDate = (date: string) => {
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? '—' : dateFormat.format(d);
};
const methodLabel = { CASH: 'Cash', MANUAL_MPESA: 'M-Pesa' };
const statusLabel = { PENDING: 'Awaiting bursar review', POSTED: 'Posted', DECLINED: 'Declined' };

function BalanceDetails({ balance, prominent = false }: { balance: FeeIntakeBalance; prominent?: boolean }) {
  if (!balance.recordsConsistent) {
    return <p className="text-sm text-amber-700 dark:text-amber-300">This account needs reconciliation. Ask the bursar to confirm the balance.</p>;
  }
  const openingCredit = Number(balance.openingBalance) < 0;
  const hasAdvance = Number(balance.advanceForNextTerm) > 0;
  return (
    <div className="space-y-2">
      <dl className={prominent ? "grid gap-2 sm:grid-cols-3 [&>div]:rounded-lg [&>div]:border [&>div]:border-slate-200 [&>div]:bg-slate-50 [&>div]:p-3 dark:[&>div]:border-slate-800 dark:[&>div]:bg-slate-950/35" : "grid gap-2 text-sm sm:grid-cols-3"}>
        <div><dt className="text-xs text-slate-600 dark:text-slate-400">Outstanding balance</dt><dd className={prominent ? "mt-1 text-xl font-semibold tabular-nums text-sky-700 dark:text-sky-300" : "font-semibold"}>{balance.balanceComplete ? formatMoney(balance.outstanding) : 'Unavailable'}</dd></div>
        <div><dt className="text-xs text-slate-600 dark:text-slate-400">Previous balance</dt><dd className={prominent ? "mt-1 text-xl font-semibold tabular-nums" : "font-semibold"}>{formatMoney(balance.previousBalance)}</dd></div>
        <div><dt className="text-xs text-slate-600 dark:text-slate-400">Current term balance</dt><dd className={prominent ? "mt-1 text-xl font-semibold tabular-nums" : "font-semibold"}>{balance.balanceComplete ? formatMoney(balance.currentBalance) : 'Unavailable'}</dd></div>
      </dl>
      <p className="text-xs text-slate-600 dark:text-slate-400">{balance.term.year} · Term {balance.term.termNumber}</p>
      {!balance.balanceComplete && <p className="text-xs text-amber-700 dark:text-amber-300">The school has yet to configure current fees for this learner.</p>}
      {prominent && balance.expectedAmount != null && (
        <details className="rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
          <summary className="cursor-pointer font-medium">How this balance was calculated</summary>
          <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-slate-600 dark:text-slate-400">{openingCredit ? 'Opening credit' : 'Opening arrears'}</dt>
              <dd className="font-semibold tabular-nums">{formatMoney(balance.openingBalance)}</dd>
            </div>
            <div>
              <dt className="text-slate-600 dark:text-slate-400">Current term fees</dt>
              <dd className="font-semibold tabular-nums">+ {formatMoney(balance.expectedAmount)}</dd>
            </div>
            <div>
              <dt className="text-slate-600 dark:text-slate-400">Payments recorded this term</dt>
              <dd className="font-semibold tabular-nums">− {formatMoney(balance.paidAmount)}</dd>
            </div>
            <div>
              <dt className="text-slate-600 dark:text-slate-400">{hasAdvance ? 'Credit for next term' : 'Outstanding balance'}</dt>
              <dd className="font-semibold tabular-nums">= {formatMoney(hasAdvance ? `-${balance.advanceForNextTerm}` : balance.outstanding)}</dd>
            </div>
          </dl>
        </details>
      )}
    </div>
  );
}

const officeSections = [
  { id: 'account', label: 'Learner Account', icon: Wallet },
  { id: 'submissions', label: 'My Submissions', icon: ClipboardCheck },
] as const;

export function FeePaymentIntakeView() {
  const [searchParams] = useSearchParams();
  const [section, setSection] = useState<(typeof officeSections)[number]['id']>(searchParams.get('tab') === 'submissions' ? 'submissions' : 'account');
  useEffect(() => {
    setSection(searchParams.get('tab') === 'submissions' ? 'submissions' : 'account');
  }, [searchParams]);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [learner, setLearner] = useState<FeeIntakeLearner | null>(null);
  const [showIntake, setShowIntake] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const learners = useApiResource<FeeIntakeLearner[]>(search ? `/api/fee-intake/learners?q=${encodeURIComponent(search)}` : null, Array.isArray);
  const balance = useApiResource<FeeIntakeBalance>(learner ? `/api/fee-intake/learners/${learner.id}/balance` : null);

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={Wallet} title="Fee Enquiries & Payment Intake" description="Check learner balances and payment history, or submit a payment for bursar review." />
      <nav aria-label="Fee intake sections" className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-950/35">
        {officeSections.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" aria-pressed={section === id}
            className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 aria-pressed:bg-sky-100 aria-pressed:text-sky-800 dark:text-slate-300 dark:hover:bg-slate-800 dark:aria-pressed:bg-sky-950 dark:aria-pressed:text-sky-300"
            onClick={() => setSection(id)}>
            <Icon size={16} aria-hidden="true" /> {label}
          </button>
        ))}
      </nav>

      {section === 'submissions' ? <IntakeHistory mode="office" /> : <>
        <section aria-label="Learner lookup" className="workspace-panel space-y-3">
          <form onSubmit={(event) => {
            event.preventDefault();
            if (query.trim().length < 2) return;
            if (query.trim() === search) learners.refresh();
            else setSearch(query.trim());
          }} className="space-y-1.5">
            <label htmlFor="fee-intake-search" className="block text-sm font-semibold">Find a learner</label>
            <div className="flex max-w-xl gap-2">
              <input className="workspace-input min-w-0 flex-1" type="search" id="fee-intake-search" value={query}
                onChange={(event) => { setQuery(event.target.value); setSearch(''); }} placeholder="Name, admission or assessment number" maxLength={100} />
              <button type="submit" className="workspace-button-secondary" disabled={query.trim().length < 2}><Search size={16} aria-hidden="true" /> Search</button>
            </div>
          </form>
          {learners.loading && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">Searching…</p>}
          {learners.error && <RequestError message={learners.error} onRetry={learners.refresh} />}
          {learners.data?.length === 0 && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">No matching learners found.</p>}
          {!!learners.data?.length && <ul className="max-h-56 max-w-xl divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800" aria-label="Matching learners">
            {learners.data.map((item) => <li key={item.id}>
              <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-sky-50 dark:hover:bg-slate-800"
                onClick={() => {
                  setLearner(item);
                  setSearch('');
                  setQuery('');
                  setSubmitted(false);
                }}>
                <span>
                  <span className="block font-semibold">{item.learnerName} · {item.className}</span>
                  {item.assessmentNumber && <span className="block text-xs text-slate-600 dark:text-slate-400">{item.assessmentNumber}</span>}
                </span>
                <ChevronRight size={16} className="shrink-0 text-slate-500" aria-hidden="true" />
              </button>
            </li>)}
          </ul>}
        </section>

        {learner && <>
          <section className="workspace-panel space-y-4" aria-labelledby="fee-account-heading">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="fee-account-heading" className="text-lg font-semibold">{learner.learnerName}</h2>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  {learner.className}{learner.assessmentNumber && ` · Assessment no. ${learner.assessmentNumber}`}
                </p>
              </div>
              <button type="button" className="workspace-button-primary" disabled={!balance.data} onClick={() => setShowIntake(true)}>
                <Plus size={16} aria-hidden="true" /> Submit payment details
              </button>
            </div>
            {submitted && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/45 dark:text-emerald-300">
              Submitted to the bursar for verification. <button type="button" className="font-semibold underline underline-offset-2" onClick={() => setSection('submissions')}>View my submissions</button>
            </p>}
            {balance.loading && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">Loading fees…</p>}
            {balance.error && <RequestError message={balance.error} onRetry={balance.refresh} />}
            {balance.data && <BalanceDetails balance={balance.data} prominent />}
          </section>
          <LearnerPaymentHistory key={learner.id} studentId={learner.id} carryForwards={balance.data?.carryForwards ?? []} onRefresh={balance.refresh} />
          {showIntake && balance.data && <IntakeForm balance={balance.data} onClose={() => setShowIntake(false)} onSubmitted={() => {
            setShowIntake(false);
            setSubmitted(true);
          }} />}
        </>}
      </>}
    </div>
  );
}

const historyMethods: Record<string, string> = {
  ...methodLabel, MPESA_STK_PUSH: 'M-Pesa', BANK_DEPOSIT: 'Bank deposit', CHEQUE: 'Cheque', OTHER: 'Other',
};

function LearnerPaymentHistory({ studentId, carryForwards, onRefresh }: {
  studentId: string;
  carryForwards: FeeIntakeCarryForward[];
  onRefresh: () => void;
}) {
  const [page, setPage] = useState(0);
  const history = useApiResource<LearnerPaymentHistoryEntry[]>(`/api/fee-intake/learners/${studentId}/payments?offset=${page * pageSize}`, Array.isArray);

  return (
    <section className="workspace-panel min-w-0 space-y-3" aria-labelledby="fee-history-heading" aria-busy={history.loading}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History size={17} className="text-sky-600 dark:text-sky-400" aria-hidden="true" />
          <h2 id="fee-history-heading" className="font-semibold">Payment History</h2>
        </div>
        <button type="button" className="workspace-button-secondary" onClick={() => { history.refresh(); onRefresh(); }}>Refresh account</button>
      </div>
      {carryForwards.length > 0 && (
        <section aria-label="Approved carry-forwards" className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/35">
          <h3 className="text-sm font-semibold">Approved carry-forwards</h3>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">These approvals defer fees. Any unpaid amount is already included in the balance.</p>
          <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
            {carryForwards.map((approval) => (
              <li key={approval.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>Term {approval.sourceTerm}, {approval.sourceYear}
                  {approval.destinationYear != null && approval.destinationTerm != null && (
                    <> to Term {approval.destinationTerm}, {approval.destinationYear}</>
                  )}
                </span>
                <strong className="tabular-nums">{formatMoney(approval.amount)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      {history.loading && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">Loading payments…</p>}
      {history.error && <RequestError message={history.error} onRetry={history.refresh} />}
      {history.data?.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
        {page === 0 ? 'No payments have been recorded for this learner.' : 'No payments on this page.'}
      </p>}
      {!!history.data?.length && (
        <div className="workspace-table-scroll overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800" role="region" aria-label="Scrollable payment history" tabIndex={0}>
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600 dark:bg-slate-900 dark:text-slate-300">
              <tr>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5">Payment date</th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5">Receipt no.</th>
                <th scope="col" className="px-3 py-2.5">Method</th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5">Receipt term</th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5">Applied to</th>
                <th scope="col" className="px-3 py-2.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {history.data.slice(0, pageSize).map((payment) => (
                <tr key={payment.id} className="border-t border-slate-200 dark:border-slate-800">
                  <td className="whitespace-nowrap px-3 py-3">{displayDate(payment.paymentDate)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-medium">{payment.receiptNumber}</td>
                  <td className="whitespace-nowrap px-3 py-3">{historyMethods[payment.paymentMethod] ?? payment.paymentMethod}</td>
                  <td className="whitespace-nowrap px-3 py-3">{payment.academicYear} · Term {payment.termNumber}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600 dark:text-slate-400">
                    {payment.allocations?.length ? (
                      <ul className="space-y-1">
                        {payment.allocations.map((allocation) => (
                          <li key={`${allocation.year}-${allocation.termNumber}`}>
                            Term {allocation.termNumber}, {allocation.year} · <span className="font-medium tabular-nums">{formatMoney(allocation.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : 'Allocation unavailable'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums">{formatMoney(payment.amountPaid)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(page > 0 || (history.data?.length ?? 0) > pageSize) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="workspace-button-secondary" disabled={page === 0 || history.loading} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="px-1 text-xs text-slate-600 dark:text-slate-400">Page {page + 1}</span>
          <button type="button" className="workspace-button-secondary" disabled={(history.data?.length ?? 0) <= pageSize} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}

function IntakeForm({ balance, onClose, onSubmitted }: { balance: FeeIntakeBalance; onClose: () => void; onSubmitted: () => void }) {
  const [method, setMethod] = useState<IntakePaymentMethod>('MANUAL_MPESA');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(schoolDate);
  const [reference, setReference] = useState('');
  const [proof, setProof] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<{ key: string; id: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    const payload = {
      studentId: balance.learner.id, termId: balance.term.id, amount: amount.trim(), paymentDate: date,
      paymentMethod: method, reference: reference.trim(), proofDetails: proof.trim(),
    };
    const key = JSON.stringify(payload);
    try {
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      await apiClient.post('/api/fee-intake/submissions', { ...payload, requestId: request.current.id });
      onSubmitted();
    } catch (error: any) {
      setError(error.response?.data?.message || 'Could not confirm submission. Check your submissions before trying again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen preventClose={saving} title="Submit payment details" maxWidth="max-w-lg" onClose={() => { if (!saving) onClose(); }}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-[#091326]">
          <span className="font-semibold">{balance.learner.learnerName} · {balance.learner.className}</span>
          <span className="tabular-nums text-slate-600 dark:text-slate-300">
            Balance: <strong>{balance.balanceComplete ? formatMoney(balance.outstanding) : 'Unavailable'}</strong>
          </span>
        </div>
        {!balance.recordsConsistent && (
          <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            This account needs reconciliation before submitting payments.
          </p>
        )}
        {balance.balanceComplete && Number(balance.advanceForNextTerm) > 0 && (
          <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
            Advance credit already on account: <strong>{formatMoney(balance.advanceForNextTerm ?? '0')}</strong>.
          </p>
        )}
        {balance.balanceComplete && Number(amount) > Number(balance.outstanding) && Number(amount) > 0 && (
          <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            {Number(balance.outstanding) === 0
              ? `Advance payment of ${formatMoney(amount)} will be credited toward upcoming terms.`
              : `Exceeds current balance by ${formatMoney(String(Number(amount) - Number(balance.outstanding)))}. Extra paid will carry forward as credit to next term.`}
          </p>
        )}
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
          <label className="space-y-1 text-xs font-semibold"><span>{method === 'MANUAL_MPESA' ? 'M-Pesa reference' : 'Cash handover reference (optional)'}</span>
            <input className="workspace-input w-full" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={50} required={method === 'MANUAL_MPESA'} disabled={saving} />
          </label>
        </div>
        <label className="block space-y-1 text-xs font-semibold"><span>Proof details</span>
          <textarea className="workspace-input w-full" rows={2} value={proof} onChange={(event) => setProof(event.target.value)}
            placeholder={method === 'CASH' ? 'Describe the cash handover or provide its receipt reference.' : 'Add any details the bursar needs to verify the reference.'} maxLength={1000} disabled={saving} />
        </label>
        {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        <NonReversiblePaymentNotice />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="workspace-button-secondary" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="submit" className="workspace-button-primary" disabled={saving || !balance.recordsConsistent || !balance.balanceComplete || (method === 'CASH' && !reference.trim() && !proof.trim())}>
            {saving ? 'Submitting…' : 'Submit for bursar review'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function FeeIntakeReviewView() {
  const auth = readAuthUser();
  const role = auth.roleName || auth.role;
  const isHeadTeacher = role === 'HEAD_TEACHER';
  const options = useApiResource<Options>(isHeadTeacher ? '/api/bursar/options' : null);
  const bursarOnLeave = Boolean(options.data?.bursarOnLeave);
  const canReview = role === 'BURSAR' || (isHeadTeacher && bursarOnLeave);

  return (
    <div className="workspace-page">
      <WorkspaceHeader icon={ClipboardCheck} title="Fee Intake Review" description="Verify office submissions and post confirmed payments to the fee ledger." />
      {isHeadTeacher && (
        bursarOnLeave ? (
          <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200">
            Bursar on leave — Head Teacher continuity active. You can verify, post, or decline pending intake submissions.
          </p>
        ) : (
          <p role="status" className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-200">
            Read-only oversight view. Verification and posting are handled by the Bursar while active.
          </p>
        )
      )}
      <IntakeHistory mode="review" canReview={canReview} />
    </div>
  );
}

type FeeReceipt = ComponentProps<typeof FeeReceiptModal>['receipt'];
type ReceiptSchool = ComponentProps<typeof FeeReceiptModal>['school'];

function IntakeHistory({ mode, canReview = true }: { mode: 'office' | 'review'; canReview?: boolean }) {
  const review = mode === 'review';
  const [filter, setFilter] = useState<FeeIntakeStatus | 'ALL'>(review ? 'PENDING' : 'ALL');
  const [page, setPage] = useState(0);
  const [choice, setChoice] = useState<{ row: FeeIntakeEntry; decision: 'POST' | 'DECLINE' } | null>(null);
  const [receipt, setReceipt] = useState<FeeReceipt>(null);
  const [lastReceiptId, setLastReceiptId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const school = useApiResource<ReceiptSchool>(review ? '/api/finance/current-period' : null);
  const query = new URLSearchParams({ offset: String(page * pageSize), ...(filter === 'ALL' ? {} : { status: filter }) });
  const entries = useApiResource<FeeIntakeEntry[]>(`/api/fee-intake/${review ? 'review' : 'submissions/mine'}?${query}`, Array.isArray);

  async function cancelSubmission(id: string) {
    if (cancelling) return;
    setCancelling(id);
    setFeedback(null);
    try {
      await apiClient.delete(`/api/fee-intake/submissions/${id}`);
      entries.refresh();
      setFeedback({ text: 'Submission cancelled. Any M-Pesa reference is now released.' });
    } catch (error: any) {
      setFeedback({ text: error.response?.data?.message || 'Could not cancel this submission.', error: true });
    } finally {
      setCancelling(null);
    }
  }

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
      {feedback && (
        <div role={feedback.error ? 'alert' : 'status'} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ${feedback.error ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'}`}>
          <span>{feedback.text}</span>
          {review && lastReceiptId && !feedback.error && (
            <button type="button" className="workspace-button-secondary !min-h-8" disabled={opening} onClick={() => void showReceipt(lastReceiptId)}>
              Open official receipt
            </button>
          )}
        </div>
      )}
      {entries.error && <RequestError message={entries.error} onRetry={entries.refresh} />}
      {entries.loading && <ContentSkeleton layout="cards" />}
      {entries.data?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No submissions match this view.</p>}
      {!!entries.data?.length && <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {entries.data.slice(0, pageSize).map((row) => <li key={row.id} className="space-y-2 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="text-sm font-semibold">{row.learnerName} · {row.className}</h3>
            <span className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">{statusLabel[row.status]}</span>
          </div>
          <p className="text-sm"><strong>{formatMoney(row.amount)}</strong> · {methodLabel[row.paymentMethod]} · {displayDate(row.paymentDate)}</p>
          <p className="text-xs text-slate-600 dark:text-slate-400">{row.termYear} · Term {row.termNumber}{review ? ` · Submitted by ${row.submittedByName}` : ''}</p>
          {row.reference && <p className="break-all text-xs">Reference {row.reference}</p>}
          {row.proofDetails && <p className="whitespace-pre-wrap break-words text-xs">{row.proofDetails}</p>}
          {row.decisionReason && <p className="whitespace-pre-wrap break-words text-xs text-rose-700 dark:text-rose-300">{row.decisionReason}</p>}
          {row.receiptNumber && <p className="text-xs">Receipt {row.receiptNumber}</p>}
          {review && row.receiptId && <button type="button" className="workspace-button-secondary" disabled={opening} onClick={() => void showReceipt(row.receiptId!)}>Open official receipt</button>}
          {!review && row.status === 'PENDING' && (
            <button type="button" className="workspace-button-secondary" disabled={cancelling === row.id} onClick={() => void cancelSubmission(row.id)}>
              {cancelling === row.id ? 'Cancelling…' : 'Cancel submission'}
            </button>
          )}
          {review && canReview && row.status === 'PENDING' && <div className="flex flex-wrap gap-2">
            <button type="button" className="workspace-button-primary" onClick={() => setChoice({ row, decision: 'POST' })}>Verify and post</button>
            <button type="button" className="workspace-button-secondary" onClick={() => setChoice({ row, decision: 'DECLINE' })}>Decline</button>
          </div>}
        </li>)}
      </ul>}
      {(page > 0 || (entries.data?.length ?? 0) > pageSize) && <div className="flex gap-2">
        <button className="workspace-button-secondary" type="button" disabled={page === 0 || entries.loading} onClick={() => setPage((p) => p - 1)}>Previous</button>
        <button className="workspace-button-secondary" type="button" disabled={(entries.data?.length ?? 0) <= pageSize || entries.loading} onClick={() => setPage((p) => p + 1)}>Next</button>
      </div>}
      {choice && <ReviewIntake row={choice.row} decision={choice.decision} onClose={() => setChoice(null)} onDone={(text, receiptId) => {
        setChoice(null); setLastReceiptId(receiptId || null); entries.refresh(); setFeedback({ text });
      }} />}
      {review && <FeeReceiptModal receipt={receipt} school={school.data} onClose={() => setReceipt(null)} />}
    </section>
  );
}

function ReviewIntake({ row, decision, onClose, onDone }: { row: FeeIntakeEntry; decision: 'POST' | 'DECLINE'; onClose: () => void; onDone: (text: string, receiptId?: string) => void }) {
  const [verified, setVerified] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const posting = decision === 'POST';
  const balance = useApiResource<FeeIntakeBalance>(posting ? `/api/fee-intake/learners/${row.studentId}/balance` : null);
  const canPost = balance.data?.recordsConsistent && balance.data.balanceComplete
    && balance.data.term.year === row.termYear && balance.data.term.termNumber === row.termNumber;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || (posting ? !verified || !canPost : !reason.trim())) return;
    setSaving(true);
    setError('');
    try {
      const response = await apiClient.put(`/api/fee-intake/review/${row.id}`, posting
        ? { decision, verified }
        : { decision, reason: reason.trim() });
      const newReceiptId = response.data?.data?.receiptId;
      onDone(posting ? 'Payment posted. Official receipt is ready.' : 'Submission declined.', newReceiptId);
    } catch (error: any) {
      setError(error.response?.data?.message || 'Could not confirm the review outcome.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen preventClose={saving} title={posting ? 'Verify and post payment' : 'Decline payment intake'} onClose={() => { if (!saving) onClose(); }}>
      <form className="space-y-3" onSubmit={(event) => void submit(event)}>
        <p className="text-sm"><strong>{row.learnerName}</strong> · {formatMoney(row.amount)} · {methodLabel[row.paymentMethod]}</p>
        {row.reference && <p className="text-xs break-all">Reference {row.reference}</p>}
        {row.proofDetails && <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-2.5 text-xs dark:bg-slate-800">{row.proofDetails}</p>}
        {posting ? <>
          {balance.loading && <p role="status" className="text-xs">Checking the current balance…</p>}
          {balance.error && <RequestError message={balance.error} onRetry={balance.refresh} />}
          {balance.data && <BalanceDetails balance={balance.data} />}
          {balance.data && Number(row.amount) > Number(balance.data.outstanding) && (
            <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
              Includes {formatMoney(String(Number(row.amount) - Number(balance.data.outstanding)))} overpayment credit carried forward to next term.
            </p>
          )}
          {balance.data && !canPost && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">The account balance, current term, or ledger needs review before this payment can be posted.</p>}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={verified} onChange={(event) => setVerified(event.target.checked)} required disabled={!canPost || saving} />
            <span>I verified the payment against the M-Pesa record or cash received.</span>
          </label>
        </> : <label className="block space-y-1 text-sm"><span>Reason for declining</span>
          <textarea className="workspace-input w-full" rows={3} value={reason} maxLength={500} disabled={saving} onChange={(event) => setReason(event.target.value)} required />
        </label>}
        {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        {posting && <NonReversiblePaymentNotice />}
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

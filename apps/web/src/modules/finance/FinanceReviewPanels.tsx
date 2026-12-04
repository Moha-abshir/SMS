import { ContentSkeleton } from '../../components/ContentSkeleton';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import { Modal } from '../../components/Modal';
import { apiClient } from '../../lib/apiClient';
import { Field, State, date, fmt } from './FinanceWorkspaceParts';
import { useApiResource } from '../../hooks/useApiResource';
import { RequestError } from '../../components/RequestError';
export function ReconciliationPanel({ period }: { period: string }) {
  const report = useApiResource<any>(
    `/api/finance/reconciliation?${period}`,
    (v: any) =>
      typeof v?.mismatchCount === 'number' &&
      typeof v?.unlinkedPayments === 'number' &&
      Array.isArray(v?.items),
  );
  return (
    <section className="workspace-panel space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Internal balance checks</h2>
        {report.data && <button type="button" className="workspace-button-secondary !min-h-9" onClick={report.refresh}>Recheck balances</button>}
      </div>
      <p className="text-xs leading-relaxed text-slate-500">
        Compares bill balances with recorded, unreversed payments. Compare the
        payment ledger against physical cash, bank statements and M-Pesa records
        separately.
      </p>
      {report.error && (
        <RequestError message={report.error} onRetry={report.refresh} />
      )}
      {report.loading && <ContentSkeleton rows={1}/>}
      {report.data && (
        <>
          <p
            className={`text-sm ${report.data.mismatchCount || report.data.unlinkedPayments ? 'text-amber-600' : 'text-emerald-600'}`}
          >
            {report.data.mismatchCount} bill mismatch(es) ·{' '}
            {report.data.unlinkedPayments} payment(s) with missing or
            inconsistent bill links.
          </p>
          {report.data.items.length > 0 && (
            <p className="text-xs text-slate-500">
              Review these bill IDs with the head teacher; no automatic balance
              correction has been made:{' '}
              {report.data.items.map((row: any) => row.billId).join(', ')}.
              Showing up to {report.data.limit}.
            </p>
          )}
        </>
      )}
    </section>
  );
}
export function ReversalHistoryPanel({ period }: { period: string }) {
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [period]);
  const history = useApiResource<any>(
    `/api/finance/reversals/history?${period}&offset=${page * 25}`,
    (v: any) => Array.isArray(v?.items) && typeof v?.total === 'number',
  );
  return (
    <section className="workspace-panel space-y-4 p-4">
      <h2 className="text-sm font-semibold">Reversal decision history</h2>
      {history.error && (
        <RequestError message={history.error} onRetry={history.refresh} />
      )}
      {history.loading && <ContentSkeleton layout="cards" rows={4}/>}
      {history.data && !history.data.items.length && (
        <p className="text-sm text-slate-500">No decisions for this period.</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {history.data?.items.map((row: any) => (
          <article
            key={row.id}
            className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800"
          >
            <p className="flex flex-wrap justify-between gap-2 font-semibold">
              <span>{row.receiptNumber}</span>
              <span>{row.status}</span>
            </p>
            <p className="break-words">Request: {row.reason}</p>
            <p className="break-words">
              Decision:{' '}
              {row.decisionReason || 'Legacy approval — reason not recorded'}
            </p>
            <p className="text-xs text-slate-500">
              Requested by {row.requestedBy}; reviewed by {row.decidedBy}.{' '}
              {row.decidedAt
                ? new Date(row.decidedAt).toLocaleString()
                : 'Legacy approval'}
            </p>
          </article>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span>
          {history.data?.total ?? 0} decisions · Page {page + 1}
        </span>
        <div className="flex gap-2">
          <button
            className="workspace-button-secondary"
            disabled={history.loading || !page}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous decisions
          </button>
          <button
            className="workspace-button-secondary"
            disabled={
              history.loading ||
              !history.data ||
              (page + 1) * 25 >= history.data.total
            }
            onClick={() => setPage((p) => p + 1)}
          >
            Next decisions
          </button>
        </div>
      </div>
    </section>
  );
}

type PendingReversal = {
  reversalId: string;
  receiptNumber: string;
  amountPaid: string;
  studentFirstName: string;
  studentLastName: string;
  className: string;
  reason: string;
  requestedById: string;
  requestedByFirstName: string;
  requestedByLastName: string;
  requestedAt: string;
};

export function ReversalsPanel({ period, canReview, actorId, historyLink }: {
  period: string;
  canReview: boolean;
  actorId: string;
  historyLink: string;
}) {
  const [page, setPage] = useState(0);
  const resource = useApiResource<{ items: PendingReversal[]; hasMore: boolean }>(
    `/api/finance/reversals/pending?${period}&offset=${page * 25}`,
    (value) => {
      const result = value as { items: PendingReversal[]; hasMore: boolean };
      return Array.isArray(result?.items) && typeof result.hasMore === 'boolean';
    },
  );
  const [decision, setDecision] = useState<{ row: PendingReversal; action: 'approve' | 'reject' } | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  async function submitDecision() {
    if (!decision || saving || !canReview || decision.row.requestedById === actorId) return;
    setSaving(true);
    const { row, action } = decision;
    try {
      await apiClient.put(`/api/finance/reversals/${row.reversalId}/${action}`, action === 'reject' ? { reason: reason.trim() } : undefined);
      toast.success(action === 'approve' ? 'Reversal approved.' : 'Reversal rejected.');
      setDecision(null);
      if (page > 0 && resource.data?.items.length === 1) setPage(page - 1);
      else resource.refresh();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not save the reversal decision.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="workspace-panel space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <h2 className="text-sm font-semibold">Pending reversal requests</h2>
        <Link to={historyLink} className="workspace-button-secondary !min-h-9">Reversal decision history</Link>
      </div>
      <State resource={resource} skeleton={<ContentSkeleton layout="cards" rows={3} />}>
        {resource.data?.items.length ? (
          <ul aria-label="Pending reversal requests" className="divide-y divide-slate-200 dark:divide-slate-800">
            {resource.data.items.map((row) => (
              <li key={row.reversalId} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-semibold">{row.studentFirstName} {row.studentLastName}</h3>
                  <p className="break-words text-xs text-slate-600 dark:text-slate-400">{row.receiptNumber} · {row.className}</p>
                  <p className="mt-2 break-words text-sm">{row.reason}</p>
                  <p className="mt-1 break-words text-xs text-slate-600 dark:text-slate-400">
                    Requested by {row.requestedByFirstName} {row.requestedByLastName} · {date(row.requestedAt)}
                  </p>
                </div>
                <div className="space-y-2 sm:text-right">
                  <p className="text-sm font-semibold tabular-nums">{fmt(row.amountPaid)}</p>
                  {canReview && row.requestedById !== actorId ? (
                    <div className="flex flex-wrap gap-2 sm:justify-end">
                      <button type="button" className="workspace-button-secondary" onClick={() => { setReason(''); setDecision({ row, action: 'reject' }); }}>Reject with reason</button>
                      <button type="button" className="workspace-button-primary" onClick={() => setDecision({ row, action: 'approve' })}>Approve Reversal</button>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600 dark:text-slate-400">Awaiting independent head teacher review</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-2 text-sm text-slate-600 dark:text-slate-400">No pending reversal requests.</p>
        )}
        {(page > 0 || resource.data?.hasMore) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>Page {page + 1}</span>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="workspace-button-secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous requests</button>
              <button type="button" className="workspace-button-secondary" disabled={!resource.data?.hasMore} onClick={() => setPage(page + 1)}>Next requests</button>
            </div>
          </div>
        )}
      </State>
      <Modal isOpen={!!decision} onClose={() => !saving && setDecision(null)} title={decision?.action === 'approve' ? 'Approve reversal request' : 'Reject reversal request'}>
        {decision && (
          <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); submitDecision(); }}>
            <p className="text-sm">{decision.row.receiptNumber} · {fmt(decision.row.amountPaid)}</p>
            {decision.action === 'approve' ? (
              <p className="text-sm text-slate-600 dark:text-slate-400">Approving marks this payment as reversed and restores the associated fee balance.</p>
            ) : (
              <Field title="Decision reason">
                <textarea aria-label="Reversal rejection reason" className="workspace-input w-full" required rows={3} maxLength={2000} value={reason} onChange={(event) => setReason(event.currentTarget.value)} />
              </Field>
            )}
            <button type="submit" className="workspace-button-primary" disabled={saving || (decision.action === 'reject' && !reason.trim())}>
              {saving ? 'Saving…' : decision.action === 'approve' ? 'Confirm reversal approval' : 'Confirm reversal rejection'}
            </button>
          </form>
        )}
      </Modal>
    </section>
  );
}

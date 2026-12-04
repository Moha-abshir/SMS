import React from 'react';
import { ContentSkeleton } from '../../components/ContentSkeleton';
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
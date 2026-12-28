import React from 'react';
import { CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { useApiResource } from '../../hooks/useApiResource';
import { RequestError } from '../../components/RequestError';
import { fmt } from './FinanceWorkspaceParts';

export function ReconciliationPanel({ period }: { period: string }) {
  const report = useApiResource<any>(
    `/api/finance/reconciliation?${period}`,
    (v: any) =>
      typeof v?.mismatchCount === 'number' &&
      typeof v?.unlinkedPayments === 'number' &&
      Array.isArray(v?.items),
  );
  const hasIssues = Boolean(
    report.data &&
      (report.data.mismatchCount > 0 ||
        report.data.unlinkedPayments > 0 ||
        (report.data.parentGroupMismatches ?? 0) > 0),
  );
  return (
    <section className="workspace-panel space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Internal balance checks
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Compares saved bill totals against recorded fee payments. Compare cash, bank statements, and M-Pesa records separately.
          </p>
        </div>
        {report.data && (
          <button
            type="button"
            className="workspace-button-secondary !min-h-9 gap-1.5"
            disabled={report.loading}
            onClick={report.refresh}
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            Recheck balances
          </button>
        )}
      </div>

      {report.error && (
        <RequestError message={report.error} onRetry={report.refresh} />
      )}
      {report.loading && <ContentSkeleton layout="table" rows={2} />}
      {report.data && (
        <>
          <div
            className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold ${
              hasIssues
                ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
            }`}
          >
            {hasIssues ? (
              <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
            )}
            <span>
              {report.data.mismatchCount} bill mismatch(es) · {report.data.unlinkedPayments} payment(s) with missing or inconsistent bill links · {report.data.parentGroupMismatches ?? 0} parent receipt mismatch(es).
            </span>
          </div>

          {report.data.items.length > 0 && (
            <div className="workspace-table-scroll rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full min-w-[34rem] text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 dark:bg-[#091326] dark:text-slate-300">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Bill Reference</th>
                    <th className="px-3 py-2 text-right font-semibold">Net Amount</th>
                    <th className="px-3 py-2 text-right font-semibold">Stored Paid</th>
                    <th className="px-3 py-2 text-right font-semibold">Recorded Payments</th>
                    <th className="px-3 py-2 text-right font-semibold">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {report.data.items.map((row: any) => (
                    <tr key={row.billId}>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        {String(row.billId).slice(0, 8)}…
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                        {fmt(row.netAmount)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                        {fmt(row.storedPaid)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums font-semibold">
                        {fmt(row.recordedPayments)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-amber-700 dark:text-amber-300 font-semibold">
                        {fmt(row.balance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
import React, { useMemo, useState } from 'react';
import { Archive, RefreshCw, Search } from 'lucide-react';
import { ContentSkeleton } from '../../components/ContentSkeleton';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { formatDate } from '../../lib/formatters';

export interface ArchivedLearnerRow {
  id: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  assessmentNumber: string | null;
  gender: 'MALE' | 'FEMALE';
  status: 'TRANSFERRED' | 'EXPELLED' | 'GRADUATED' | 'PENDING_GRADUATION';
  className: string;
  guardianName: string;
  guardianPhone: string;
  admissionDate: string;
  exitDate: string;
  reason: string | null;
  outstandingBalance: string;
}

const statusMeta: Record<ArchivedLearnerRow['status'], { label: string; badge: string }> = {
  TRANSFERRED: {
    label: 'Transferred',
    badge: 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  },
  EXPELLED: {
    label: 'Expelled',
    badge: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  },
  PENDING_GRADUATION: {
    label: 'Pending Graduation',
    badge: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  },
  GRADUATED: {
    label: 'Graduated',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  },
};

export const ArchivedLearnersPanel: React.FC<{ revision?: number }> = ({ revision = 0 }) => {
  const { data, loading, error, refresh } = useApiResource<ArchivedLearnerRow[]>(
    `/api/admissions/archived-students?rev=${revision}`,
    Array.isArray,
  );
  const [filter, setFilter] = useState<'ALL' | ArchivedLearnerRow['status']>('ALL');
  const [query, setQuery] = useState('');

  const rows = data ?? [];
  const counts = useMemo(() => {
    const result = { ALL: rows.length, TRANSFERRED: 0, EXPELLED: 0, PENDING_GRADUATION: 0, GRADUATED: 0 };
    for (const row of rows) {
      if (row.status in result) result[row.status]++;
    }
    return result;
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter !== 'ALL' && row.status !== filter) return false;
      if (!q) return true;
      const fullName = [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ').toLowerCase();
      return (
        fullName.includes(q) ||
        (row.assessmentNumber || '').toLowerCase().includes(q) ||
        row.className.toLowerCase().includes(q) ||
        row.guardianName.toLowerCase().includes(q) ||
        row.guardianPhone.toLowerCase().includes(q)
      );
    });
  }, [rows, filter, query]);

  return (
    <section className="workspace-panel space-y-4" aria-labelledby="archived-learners-heading">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div>
          <h2 id="archived-learners-heading" className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Archive className="h-4 w-4 text-sky-600" />
            Transferred &amp; Expelled Learners
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Historical learner records and remaining fee balances (excluded from active rosters and examinations).
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="workspace-button-secondary gap-1.5"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </header>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['ALL', 'All'],
              ['TRANSFERRED', 'Transferred'],
              ['EXPELLED', 'Expelled'],
              ['PENDING_GRADUATION', 'Pending Graduation'],
              ['GRADUATED', 'Graduated'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                filter === id
                  ? 'border-sky-500 bg-sky-500 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-sky-50 dark:border-slate-700 dark:bg-[#091326] dark:text-slate-300'
              }`}
            >
              {label} ({counts[id]})
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, assessment no., parent…"
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-800 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-[#091326] dark:text-slate-100"
          />
        </div>
      </div>

      {error && <RequestError message={error} onRetry={refresh} />}
      {loading && <ContentSkeleton layout="table" rows={4} />}

      {!loading && !error && filtered.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
          No archived learner records match your current filter.
        </div>
      )}

      {!loading && !error && filtered.length > 0 && (
        <div
          className="workspace-table-scroll max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-slate-200 dark:border-slate-800"
          role="region"
          aria-label="Scrollable archived learners table"
          tabIndex={0}
        >
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-sky-50/80 font-bold uppercase tracking-wider text-sky-900 dark:border-slate-800 dark:bg-sky-950/50 dark:text-sky-200">
              <tr>
                <th className="px-4 py-2.5">Learner</th>
                <th className="px-4 py-2.5">Last Class</th>
                <th className="px-4 py-2.5">Guardian</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Reason</th>
                <th className="px-4 py-2.5 text-right">Fee Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-[#091326]">
              {filtered.map((row) => {
                const fullName = [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ');
                const meta = statusMeta[row.status];
                const balance = Number(row.outstandingBalance || 0);
                return (
                  <tr key={row.id} className="hover:bg-sky-50/30 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <p className="font-bold text-slate-900 dark:text-slate-100">{fullName}</p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {row.assessmentNumber || 'No assessment no.'}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-300">{row.className}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">{row.guardianName}</p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{row.guardianPhone}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.badge}`}>
                        {meta.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400">
                      {row.exitDate ? formatDate(row.exitDate) : '—'}
                    </td>
                    <td className="max-w-[220px] px-4 py-3 text-slate-600 dark:text-slate-300">
                      {row.reason || '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold">
                      {balance > 0 ? (
                        <span className="text-amber-700 dark:text-amber-300">
                          KES {balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400">Cleared</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

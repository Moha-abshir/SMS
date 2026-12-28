import { ContentSkeleton } from "../../components/ContentSkeleton";
import React, { useEffect, useState } from "react";
import { AlertTriangle, Calculator, CalendarDays, CheckCircle2, Info, Lock } from "lucide-react";
import { toast } from "react-toastify";
import { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import { WorkspaceHeader } from "../../components/WorkspaceHeader";
import { RequestError } from "../../components/RequestError";
import { Modal } from "../../components/Modal";
import { fmt, readAuthUser } from "./FinanceWorkspaceParts";

type Cell = {
  id: string | null;
  termId: string | null;
  amount: number | null;
};
type Row = {
  levelCategory: string;
  title: string;
  term1: Cell;
  term2: Cell;
  term3: Cell;
};
type TermRecord = {
  id: string;
  year: number;
  termNumber: number;
  isCurrent: boolean;
  startDate?: string;
  endDate?: string;
};
type PendingChange = {
  key: string;
  id: string | null;
  termId: string;
  termNumber: number;
  levelCategory: string;
  levelTitle: string;
  oldAmount: number | null;
  newAmount: string;
  isCurrentTerm: boolean;
  isUpcomingTerm: boolean;
  paidCount: number;
};

export const FeeStructureView: React.FC = () => {
  const resource = useApiResource<{
    year: number;
    currentTermId?: string | null;
    paidCountsByKey?: Record<string, number>;
    terms: TermRecord[];
    matrix: Row[];
    savedRates: any[];
  }>(
    "/api/fee-structures",
    (v: any) =>
      Number.isInteger(v?.year) &&
      Array.isArray(v?.matrix) &&
      Array.isArray(v?.terms) &&
      Array.isArray(v?.savedRates),
  );
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const auth = readAuthUser();
  const isHead = (auth.roleName || auth.role) === "HEAD_TEACHER";
  const key = (row: Row, index: number) => `${row.levelCategory}:${index}`;

  useEffect(() => {
    const values: Record<string, string> = {};
    for (const row of resource.data?.matrix || [])
      [row.term1, row.term2, row.term3].forEach((cell, index) => {
        values[key(row, index)] =
          cell.amount == null ? "" : String(cell.amount);
      });
    setAmounts(values);
  }, [resource.data]);

  const year = resource.data?.year;
  const terms = resource.data?.terms || [];
  const currentTerm =
    terms.find((t) => t.id === resource.data?.currentTermId) ??
    terms.find((t) => t.isCurrent) ??
    null;
  const currentOrdinal = currentTerm
    ? currentTerm.year * 3 + currentTerm.termNumber
    : null;
  const paidCounts = resource.data?.paidCountsByKey ?? {};

  const isClosedTerm = (term?: TermRecord) =>
    Boolean(
      term &&
        currentOrdinal !== null &&
        term.year * 3 + term.termNumber < currentOrdinal,
    );

  const clearedSavedKeys = (resource.data?.matrix || []).flatMap((row) =>
    [row.term1, row.term2, row.term3].flatMap((cell, index) => {
      const k = key(row, index);
      const val = (amounts[k] ?? "").trim();
      return cell.amount !== null && val === "" ? [k] : [];
    }),
  );

  const invalidKeys = (resource.data?.matrix || []).flatMap((row) =>
    [row.term1, row.term2, row.term3].flatMap((cell, index) => {
      const k = key(row, index);
      const val = (amounts[k] ?? "").trim();
      if (!val) return [];
      const valid = /^\d+(\.\d{1,2})?$/.test(val) && Number(val) <= 99999999.99;
      return valid ? [] : [k];
    }),
  );

  const pendingChanges: PendingChange[] = (resource.data?.matrix || []).flatMap(
    (row) =>
      [row.term1, row.term2, row.term3].flatMap((cell, index) => {
        const term = terms.find((t) => t.termNumber === index + 1);
        if (!cell.termId || !term || isClosedTerm(term)) return [];
        const k = key(row, index);
        const value = (amounts[k] ?? "").trim();
        if (value === "" || invalidKeys.includes(k)) return [];
        if (cell.amount !== null && Number(value) === cell.amount) return [];
        const ordinal = term.year * 3 + term.termNumber;
        return [
          {
            key: k,
            id: cell.id,
            termId: cell.termId,
            termNumber: index + 1,
            levelCategory: row.levelCategory,
            levelTitle: row.title,
            oldAmount: cell.amount,
            newAmount: value,
            isCurrentTerm: currentOrdinal !== null && ordinal === currentOrdinal,
            isUpcomingTerm: currentOrdinal !== null && ordinal > currentOrdinal,
            paidCount: paidCounts[`${row.levelCategory}:${cell.termId}`] || 0,
          },
        ];
      }),
  );

  const hasErrors = clearedSavedKeys.length > 0 || invalidKeys.length > 0;
  const canSave = isHead && !busy && !resource.loading && Boolean(resource.data) && pendingChanges.length > 0 && !hasErrors;

  const commitSave = async () => {
    if (!isHead || !pendingChanges.length || busy) return;
    setBusy(true);
    try {
      const updates = pendingChanges.map((change) => ({
        ...(change.id
          ? { id: change.id }
          : { termId: change.termId, levelCategory: change.levelCategory }),
        totalAmount: change.newAmount,
      }));
      await apiClient.put("/api/fee-structures/batch", { updates });
      toast.success("Fee changes saved. Current term balances updated automatically.");
      setConfirmOpen(false);
      resource.refresh();
    } catch (e: any) {
      toast.error(e.response?.data?.message || "Could not save fees.");
    } finally {
      setBusy(false);
    }
  };

  const hasNewCurrent = pendingChanges.some((c) => c.isCurrentTerm && c.oldAmount === null);
  const hasEditedCurrent = pendingChanges.some((c) => c.isCurrentTerm && c.oldAmount !== null);
  const hasUpcoming = pendingChanges.some((c) => c.isUpcomingTerm);
  const paidWarnings = pendingChanges.filter((c) => c.isCurrentTerm && c.oldAmount !== null && c.paidCount > 0);

  return (
    <div className="workspace-page space-y-4">
      <WorkspaceHeader
        icon={Calculator}
        title="Fee Structures"
        description={
          isHead
            ? "Configure school fee rates per education level and academic term."
            : "View the school’s saved fee rates per level and term."
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          {year && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-[#0c1830] dark:text-slate-200">
              <CalendarDays aria-hidden="true" className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              {year} Academic Year
            </span>
          )}
          {isHead && (
            <button
              type="button"
              className="workspace-button-primary"
              disabled={!canSave}
              onClick={() => setConfirmOpen(true)}
            >
              {busy ? "Saving…" : "Save fee changes"}
            </button>
          )}
        </div>
      </WorkspaceHeader>

      {!isHead && (
        <div className="flex items-start gap-2.5 rounded-lg border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
          <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
          <p>
            Only the Head Teacher can modify fee rates. Previous-term charges and recorded payments remain unchanged.
          </p>
        </div>
      )}

      {hasErrors && isHead && (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          {clearedSavedKeys.length > 0
            ? "Saved fee rates cannot be left blank. Enter 0.00 or a valid amount."
            : "Enter valid amounts with at most two decimal places (up to 99,999,999.99)."}
        </p>
      )}

      {resource.error && (
        <RequestError message={resource.error} onRetry={resource.refresh} />
      )}
      {resource.loading && <ContentSkeleton layout="fees" rows={4} />}
      {resource.data && !resource.data.terms.length && (
        <p className="workspace-panel text-sm text-slate-600 dark:text-slate-300">
          No academic terms exist for {year}. Configure the academic year in settings before entering fees.
        </p>
      )}

      {resource.data && resource.data.terms.length > 0 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) setConfirmOpen(true);
          }}
          className="grid gap-3.5 lg:grid-cols-3"
        >
          {[1, 2, 3].map((number) => {
            const term = terms.find((t) => t.termNumber === number);
            const closed = isClosedTerm(term);
            const isCurrent = Boolean(term && currentTerm && term.id === currentTerm.id);
            const isUpcoming = Boolean(
              term &&
                currentOrdinal !== null &&
                term.year * 3 + term.termNumber > currentOrdinal,
            );
            return (
              <section
                key={number}
                aria-labelledby={`fee-term-${number}`}
                className={`workspace-panel min-w-0 space-y-3.5 ${
                  isCurrent
                    ? "ring-1 ring-sky-500/30 dark:ring-sky-400/25"
                    : ""
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                  <div>
                    <h2 id={`fee-term-${number}`} className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Term {number}
                    </h2>
                    {term && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {term.year}
                      </p>
                    )}
                  </div>
                  {closed && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      <Lock aria-hidden="true" className="h-3 w-3" /> Closed · Locked
                    </span>
                  )}
                  {isCurrent && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                      <CheckCircle2 aria-hidden="true" className="h-3 w-3" /> Current Term
                    </span>
                  )}
                  {isUpcoming && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300">
                      Upcoming
                    </span>
                  )}
                </div>

                {!term ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">Term not configured.</p>
                ) : (
                  (resource.data?.matrix || []).map((row) => {
                    const cell = [row.term1, row.term2, row.term3][number - 1];
                    const fieldKey = key(row, number - 1);
                    const hasFieldError = clearedSavedKeys.includes(fieldKey) || invalidKeys.includes(fieldKey);
                    const livePaid = isCurrent && cell.termId ? (paidCounts[`${row.levelCategory}:${cell.termId}`] || 0) : 0;
                    const readOnly = !isHead || closed;
                    return (
                      <div key={row.levelCategory} className="space-y-1">
                        <label
                          htmlFor={`fee-${fieldKey}`}
                          className="flex flex-wrap items-center justify-between gap-1 text-xs font-medium text-slate-700 dark:text-slate-300"
                        >
                          <span>{row.title} (KES)</span>
                          {!cell.id ? (
                            <span className="text-[10px] font-normal text-slate-400">
                              Not configured
                            </span>
                          ) : livePaid > 0 ? (
                            <span className="text-[10px] font-medium text-sky-700 dark:text-sky-300">
                              {livePaid} paid
                            </span>
                          ) : null}
                        </label>
                        {!readOnly ? (
                          <>
                            <input
                              id={`fee-${fieldKey}`}
                              aria-label={`${row.title} Term ${number} fee`}
                              aria-invalid={hasFieldError}
                              type="number"
                              min="0"
                              max="99999999.99"
                              step="0.01"
                              inputMode="decimal"
                              className={`workspace-input w-full tabular-nums ${hasFieldError ? "border-rose-500 focus:border-rose-500 focus:ring-rose-200 dark:border-rose-500" : ""}`}
                              value={amounts[fieldKey] ?? ""}
                              disabled={busy || resource.loading}
                              onChange={(e) =>
                                setAmounts((current) => ({
                                  ...current,
                                  [fieldKey]: e.target.value,
                                }))
                              }
                              placeholder="0.00"
                            />
                            {clearedSavedKeys.includes(fieldKey) && (
                              <p className="text-[11px] text-rose-600 dark:text-rose-400">
                                Enter 0.00 or a valid amount — saved rates cannot be left blank.
                              </p>
                            )}
                          </>
                        ) : (
                          <p
                            aria-label={`${row.title} Term ${number} fee`}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold tabular-nums text-slate-900 dark:border-slate-800 dark:bg-[#091326] dark:text-slate-100"
                          >
                            {cell.amount == null ? "Not configured" : fmt(cell.amount)}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </section>
            );
          })}
          {isHead && <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />}
        </form>
      )}

      <Modal
        isOpen={confirmOpen}
        onClose={() => { if (!busy) setConfirmOpen(false); }}
        preventClose={busy}
        title="Confirm Fee Changes"
        maxWidth="max-w-xl"
      >
        <div className="space-y-4 text-sm">
          <div className="workspace-table-scroll rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 dark:bg-[#091326] dark:text-slate-300">
                <tr>
                  <th className="px-3 py-2 font-semibold">Term</th>
                  <th className="px-3 py-2 font-semibold">Level</th>
                  <th className="px-3 py-2 text-right font-semibold">Previous</th>
                  <th className="px-3 py-2 text-right font-semibold">New Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pendingChanges.map((change) => (
                  <tr key={change.key}>
                    <td className="whitespace-nowrap px-3 py-2 font-medium">
                      Term {change.termNumber}
                    </td>
                    <td className="px-3 py-2">{change.levelTitle}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-500">
                      {change.oldAmount == null ? "Not set" : fmt(change.oldAmount)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-sky-700 dark:text-sky-300">
                      {fmt(change.newAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="list-disc space-y-1.5 rounded-lg border border-sky-200 bg-sky-50/70 py-3 pl-7 pr-4 text-xs leading-relaxed text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
            {hasNewCurrent && (
              <li>
                Active learners in newly configured level(s) will immediately be billed these rates for Term {currentTerm?.termNumber}, and all new payments will calculate balances from them.
              </li>
            )}
            {hasEditedCurrent && (
              <>
                <li>
                  <strong>All existing payments and receipts remain completely untouched.</strong>
                </li>
                <li>
                  Every active learner’s Term {currentTerm?.termNumber} balance recalculates automatically (<span className="font-mono">New Fee − Amount Paid</span>).
                </li>
                <li>
                  If a fee is lowered below what a learner already paid, the extra amount automatically carries forward as credit to the next term.
                </li>
                <li>
                  If a fee is raised, learners who already paid in full will owe the difference.
                </li>
              </>
            )}
            {hasUpcoming && (
              <li>
                Upcoming term rates are saved in advance and will not bill learners until those terms become active.
              </li>
            )}
          </ul>

          {paidWarnings.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                {paidWarnings.map((w) => (
                  <p key={w.key}>
                    Note: <strong>{w.paidCount}</strong> {w.paidCount === 1 ? "learner" : "learners"} in <strong>{w.levelTitle}</strong> {w.paidCount === 1 ? "has" : "have"} already made payments for Term {w.termNumber}.
                  </p>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              className="workspace-button-secondary"
              disabled={busy}
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="workspace-button-primary"
              disabled={busy}
              onClick={commitSave}
            >
              {busy ? "Saving…" : "Confirm & save fees"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

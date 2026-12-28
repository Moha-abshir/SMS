import React, { useState } from "react";
import { toast } from "react-toastify";
import { Modal } from "../../components/Modal";
import { apiClient } from "../../lib/apiClient";
import { fmt } from "./FinanceWorkspaceParts";

export interface PaymentCarryOption {
  studentId: string;
  termId: string;
  year: number;
  termNumber: number;
  amount: string;
}

export interface PaymentCarryDetails {
  id: string;
  term: { year: number; termNumber: number };
  receipts: { studentId: string; studentName: string }[];
  carryForwardOptions: PaymentCarryOption[];
}

const keyFor = (row: PaymentCarryOption) => `${row.studentId}:${row.termId}`;

export function PaymentCarryForwardDialog({
  payment,
  close,
  updateOptions,
}: {
  payment: PaymentCarryDetails;
  close: () => void;
  updateOptions: (options: PaymentCarryOption[]) => void;
}) {
  const [options, setOptions] = useState(payment.carryForwardOptions);
  const [selected, setSelected] = useState(() => new Set(options.map(keyFor)));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/finance/parent-payments/${payment.id}/carry-forward`;
  const { term } = payment;
  const nextTerm = (term.termNumber % 3) + 1;
  const nextYear = term.year + Number(nextTerm === 1);
  const names = new Map(
    payment.receipts.map((row) => [row.studentId, row.studentName]),
  );
  const chosen = options.filter((row) => selected.has(keyFor(row)));

  async function sendRequest(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !chosen.length) return;
    setBusy(true);
    setError(null);
    try {
      const response = await apiClient.post(endpoint, {
        reason: reason.trim() || undefined,
        selections: chosen.map(({ studentId, termId, amount }) => ({
          studentId,
          termId,
          expectedAmount: amount,
        })),
      });
      const count = response.data?.data?.requested;
      if (response.data?.success !== true || !Number.isInteger(count))
        throw new Error(
          "Could not confirm the carry-forward request. Try again.",
        );
      toast.success(
        count
          ? "Carry-forward request sent to the Head Teacher."
          : "The selected balances are already covered by a carry-forward request or approval.",
      );
      const sent = new Set(chosen.map(keyFor));
      updateOptions(options.filter((row) => !sent.has(keyFor(row))));
      close();
    } catch (error: any) {
      setError(
        error.response?.status === 400
          ? error.response.data?.message ||
              "Review the remaining fees and try again."
          : "Could not confirm the carry-forward request. Try sending it again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      const response = await apiClient.get(endpoint);
      const rows = response.data?.data;
      if (response.data?.success !== true || !Array.isArray(rows))
        throw new Error("Could not load the remaining fees.");
      setOptions(rows);
      updateOptions(rows);
      setSelected(
        (previous) =>
          new Set(rows.map(keyFor).filter((key) => previous.has(key))),
      );
    } catch (error: any) {
      setError(
        error.response?.data?.message ||
          "Could not refresh the remaining fees.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      isOpen
      preventClose={busy}
      title="Request carry-forward for remaining fees?"
      onClose={() => !busy && close()}
      maxWidth="max-w-xl"
    >
      <form onSubmit={sendRequest} className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Payment recorded. Select the balances to request for Term {nextTerm},{" "}
          {nextYear}. The Head Teacher will review the request.
        </p>
        <fieldset disabled={busy} className="space-y-2">
          <legend className="sr-only">Remaining fees</legend>
          {options.map((row) => {
            const key = keyFor(row);
            return (
              <label
                key={key}
                className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
              >
                <input
                  type="checkbox"
                  checked={selected.has(key)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSelected((previous) => {
                      const next = new Set(previous);
                      if (checked) next.add(key);
                      else next.delete(key);
                      return next;
                    });
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-semibold">
                    {names.get(row.studentId)}
                  </span>
                  <span className="text-xs text-slate-500">
                    Term {row.termNumber} · {row.year}
                  </span>
                </span>
                <span className="whitespace-nowrap text-sm font-semibold">
                  {fmt(row.amount)}
                </span>
              </label>
            );
          })}
        </fieldset>
        {options.length ? (
          <label className="block space-y-1 text-xs">
            Reason (optional)
            <textarea
              className="workspace-input w-full"
              rows={2}
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={busy}
            />
          </label>
        ) : (
          <p className="text-sm text-slate-500">
            There are no remaining balances to request.
          </p>
        )}
        {error && (
          <div className="space-y-2">
            <p
              role="alert"
              className="text-sm text-rose-700 dark:text-rose-300"
            >
              {error}
            </p>
            <button
              type="button"
              className="workspace-button-secondary"
              onClick={refresh}
              disabled={busy}
            >
              Refresh remaining fees
            </button>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="workspace-button-secondary"
            onClick={close}
            disabled={busy}
          >
            Not now
          </button>
          <button
            type="submit"
            className="workspace-button-primary"
            disabled={busy || !chosen.length}
          >
            Send request to Head Teacher
          </button>
        </div>
      </form>
    </Modal>
  );
}

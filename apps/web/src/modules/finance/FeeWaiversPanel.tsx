import React, { useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { toast } from "react-toastify";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { Modal } from "../../components/Modal";
import { RequestError } from "../../components/RequestError";
import { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import { date, Field, fmt, Pager } from "./FinanceWorkspaceParts";

export const WAIVER_CATEGORY_LABELS: Record<string, string> = {
  ORPHAN_NEEDY: "Orphan / Needy",
  STAFF_CHILD: "Staff child",
  SIBLING_DISCOUNT: "Sibling discount",
  SCHOLARSHIP: "Scholarship",
  OTHER: "Other",
};

const statusBadges: Record<string, { label: string; tone: string }> = {
  PENDING: {
    label: "Pending review",
    tone: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  },
  APPROVED: {
    label: "Approved",
    tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
  REJECTED: {
    label: "Declined",
    tone: "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300",
  },
};

type WaiverOption = {
  billId: string;
  termId: string;
  year: number;
  termNumber: number;
  billedAmount: string;
  waiverAmount: string;
  paidAmount: string;
  netAmount: string;
  balance: string;
  maxWaiver: string;
  pendingWaiverId: string | null;
  latestStatus: string | null;
};

export function FeeWaiverDialog({
  student,
  close,
  changed,
}: {
  student: { id: string; name: string };
  close: () => void;
  changed: () => void;
}) {
  const options = useApiResource<WaiverOption[]>(
    `/api/finance/students/${student.id}/waiver-options`,
    Array.isArray,
  );
  const [termId, setTermId] = useState("");
  const [category, setCategory] = useState("ORPHAN_NEEDY");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const selected =
    options.data?.find((row) => row.termId === termId) ??
    options.data?.find((row) => !row.pendingWaiverId) ??
    options.data?.[0];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || selected.pendingWaiverId || busy) return;
    setBusy(true);
    try {
      await apiClient.post("/api/finance/waivers", {
        studentId: student.id,
        termId: selected.termId,
        category,
        amount: amount.trim(),
        reason: reason.trim(),
      });
      toast.success("Fee waiver request sent to the Head Teacher for approval.");
      changed();
      close();
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Could not submit waiver request.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      preventClose={busy}
      onClose={() => !busy && close()}
      title="Request fee waiver"
      maxWidth="max-w-lg"
    >
      <div className="space-y-3">
        <div className="rounded-lg border border-sky-100 bg-sky-50/60 p-3 text-xs dark:border-[#1a3556] dark:bg-[#10213b]">
          <p className="text-sm font-semibold">{student.name}</p>
          <p className="mt-1 text-slate-600 dark:text-slate-300">
            The Head Teacher must approve this waiver before the learner’s bill is reduced.
          </p>
        </div>

        {options.loading && <ContentSkeleton rows={2} />}
        {options.error && (
          <RequestError message={options.error} onRetry={options.refresh} />
        )}
        {options.data && !options.data.length && (
          <p className="text-sm text-slate-500">
            No unpaid fee bills are eligible for a waiver for this learner.
          </p>
        )}

        {options.data && options.data.length > 0 && (
          <form onSubmit={submit} className="space-y-3">
            <Field title="Term bill">
              <select
                className="workspace-input w-full"
                disabled={busy}
                value={selected?.termId || ""}
                onChange={(e) => setTermId(e.target.value)}
              >
                {options.data.map((row) => (
                  <option key={row.termId} value={row.termId}>
                    Term {row.termNumber} · {row.year} — Max waiver {fmt(row.maxWaiver)}
                    {row.pendingWaiverId ? " (Pending request)" : ""}
                  </option>
                ))}
              </select>
            </Field>
            {selected && (
              <dl className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] sm:grid-cols-4 dark:border-slate-800 dark:bg-[#091326]">
                <div>
                  <dt className="text-slate-500">Billed</dt>
                  <dd className="font-semibold tabular-nums">{fmt(selected.billedAmount)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Paid</dt>
                  <dd className="font-semibold tabular-nums">{fmt(selected.paidAmount)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Existing waiver</dt>
                  <dd className="font-semibold tabular-nums">{fmt(selected.waiverAmount)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Max waiver</dt>
                  <dd className="font-semibold tabular-nums text-sky-700 dark:text-sky-300">{fmt(selected.maxWaiver)}</dd>
                </div>
              </dl>
            )}
            {selected?.pendingWaiverId && (
              <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                A waiver request for this term is already awaiting Head Teacher review.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field title="Category">
                <select
                  className="workspace-input w-full"
                  disabled={busy}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {Object.entries(WAIVER_CATEGORY_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field title="Waiver amount (KES)">
                <input
                  type="number"
                  min="0.01"
                  max={selected?.maxWaiver || undefined}
                  step="0.01"
                  required
                  disabled={busy || Boolean(selected?.pendingWaiverId)}
                  className="workspace-input w-full tabular-nums"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
            </div>
            <Field title="Reason (required, min 5 characters)">
              <textarea
                rows={3}
                required
                minLength={5}
                maxLength={1000}
                disabled={busy || Boolean(selected?.pendingWaiverId)}
                className="workspace-input w-full"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain why this learner qualifies for a fee waiver."
              />
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="workspace-button-secondary"
                disabled={busy}
                onClick={close}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="workspace-button-primary gap-1.5"
                disabled={busy || !selected || Boolean(selected.pendingWaiverId) || reason.trim().length < 5}
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Submit waiver request
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

export function FeeWaiversPanel({
  revision,
  changed,
  isHeadTeacher,
}: {
  revision: number;
  changed: () => void;
  isHeadTeacher: boolean;
}) {
  const [status, setStatus] = useState<"" | "PENDING" | "APPROVED" | "REJECTED">("");
  const [page, setPage] = useState(0);
  const [decisionRow, setDecisionRow] = useState<{ row: any; approve: boolean } | null>(null);
  const [approvedAmount, setApprovedAmount] = useState("");
  const [decisionReason, setDecisionReason] = useState("");
  const [busy, setBusy] = useState(false);

  const query = new URLSearchParams({
    offset: String(page * 25),
    ...(status ? { status } : {}),
    r: String(revision),
  });
  const resource = useApiResource<{ items: any[]; total: number }>(
    `/api/finance/waivers?${query}`,
    (v) => Array.isArray((v as any)?.items),
  );

  const submitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionRow || busy) return;
    if (!decisionRow.approve && decisionReason.trim().length < 3) return;
    setBusy(true);
    try {
      await apiClient.put(`/api/finance/waivers/${decisionRow.row.id}/decision`, {
        approve: decisionRow.approve,
        approvedAmount: decisionRow.approve ? approvedAmount.trim() || decisionRow.row.amount : undefined,
        reason: decisionReason.trim() || undefined,
      });
      toast.success(
        decisionRow.approve
          ? "Fee waiver approved and learner balance updated."
          : "Fee waiver request declined.",
      );
      setDecisionRow(null);
      setDecisionReason("");
      resource.refresh();
      changed();
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Could not record waiver decision.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="workspace-panel space-y-3" aria-label="Fee waivers">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">
            {isHeadTeacher ? "Fee waiver approvals" : "Fee waiver requests"}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Approved waivers reduce the learner’s bill amount and remain recorded in the finance audit log.
          </p>
        </div>
        <div role="group" aria-label="Filter fee waivers" className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-[#091326]">
          {(
            [
              ["", "All"],
              ["PENDING", "Pending"],
              ["APPROVED", "Approved"],
              ["REJECTED", "Declined"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val || "all"}
              type="button"
              aria-pressed={status === val}
              onClick={() => {
                setStatus(val);
                setPage(0);
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                status === val
                  ? "bg-white text-sky-700 shadow-sm dark:bg-[#162946] dark:text-sky-200"
                  : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#10213b]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {resource.loading && <ContentSkeleton layout="cards" rows={2} />}
      {resource.error && (
        <RequestError message={resource.error} onRetry={resource.refresh} />
      )}
      {resource.data && !resource.data.items.length && (
        <p className="py-4 text-sm text-slate-500 dark:text-slate-400">
          No fee waiver requests match this filter.
        </p>
      )}
      {resource.data && resource.data.items.length > 0 && (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {resource.data.items.map((row) => {
            const badge = statusBadges[row.status] ?? statusBadges.PENDING;
            return (
              <li key={row.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">
                      {row.learnerName}{" "}
                      <span className="text-xs font-normal text-slate-500">
                        · {row.className} · Term {row.termNumber}, {row.year}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      {WAIVER_CATEGORY_LABELS[row.category] ?? row.category} · Requested{" "}
                      <strong className="tabular-nums">{fmt(row.amount)}</strong>
                      {row.status === "APPROVED" && row.approvedAmount && (
                        <>
                          {" "}· Approved{" "}
                          <strong className="tabular-nums text-emerald-700 dark:text-emerald-300">
                            {fmt(row.approvedAmount)}
                          </strong>
                        </>
                      )}
                    </p>
                  </div>
                  <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.tone}`}>
                    {badge.label}
                  </span>
                </div>
                <p className="whitespace-pre-wrap break-words text-xs text-slate-700 dark:text-slate-300">
                  {row.reason}
                </p>
                <p className="text-[11px] text-slate-500">
                  Requested by {row.requestedByName} on {date(row.createdAt)}
                  {row.decidedByName && row.decidedAt && (
                    <> · Reviewed by {row.decidedByName} on {date(row.decidedAt)}</>
                  )}
                </p>
                {row.decisionReason && (
                  <p className="rounded bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 dark:bg-[#091326] dark:text-slate-300">
                    Note: {row.decisionReason}
                  </p>
                )}
                {isHeadTeacher && row.status === "PENDING" && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      className="workspace-button-primary !min-h-8 gap-1.5 !px-3 !py-1"
                      onClick={() => {
                        setDecisionRow({ row, approve: true });
                        setApprovedAmount(String(row.amount));
                        setDecisionReason("");
                      }}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Approve
                    </button>
                    <button
                      type="button"
                      className="workspace-button-secondary !min-h-8 gap-1.5 !px-3 !py-1"
                      onClick={() => {
                        setDecisionRow({ row, approve: false });
                        setDecisionReason("");
                      }}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      Decline
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(page > 0 || (resource.data?.total ?? 0) > 25) && (
        <Pager resource={resource} page={page} setPage={setPage} />
      )}

      {decisionRow && (
        <Modal
          isOpen
          preventClose={busy}
          onClose={() => !busy && setDecisionRow(null)}
          title={decisionRow.approve ? "Approve fee waiver" : "Decline fee waiver"}
          maxWidth="max-w-md"
        >
          <form onSubmit={submitDecision} className="space-y-3">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              <strong>{decisionRow.row.learnerName}</strong> · Term {decisionRow.row.termNumber}{" "}
              {decisionRow.row.year} · Requested {fmt(decisionRow.row.amount)}
            </p>
            {decisionRow.approve && (
              <Field title="Approved waiver amount (KES)">
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  disabled={busy}
                  className="workspace-input w-full tabular-nums"
                  value={approvedAmount}
                  onChange={(e) => setApprovedAmount(e.target.value)}
                />
              </Field>
            )}
            <Field title={decisionRow.approve ? "Decision note (optional)" : "Reason for declining"}>
              <textarea
                rows={3}
                required={!decisionRow.approve}
                minLength={decisionRow.approve ? undefined : 3}
                maxLength={1000}
                disabled={busy}
                className="workspace-input w-full"
                value={decisionReason}
                onChange={(e) => setDecisionReason(e.target.value)}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="workspace-button-secondary"
                disabled={busy}
                onClick={() => setDecisionRow(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="workspace-button-primary"
                disabled={busy || (!decisionRow.approve && decisionReason.trim().length < 3)}
              >
                {busy
                  ? "Saving…"
                  : decisionRow.approve
                    ? "Confirm approval"
                    : "Confirm decline"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}

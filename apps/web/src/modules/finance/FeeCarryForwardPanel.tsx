import React, { useState } from "react";
import { toast } from "react-toastify";
import { Modal } from "../../components/Modal";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { RequestError } from "../../components/RequestError";
import { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import { fmt } from "./FinanceWorkspaceParts";
interface CarryForwardDialogProps {
  student: { id: string; name: string };
  currentTerm: { id: string; year: number; termNumber: number };
  isHeadTeacher: boolean;
  close: () => void;
  changed: () => void;
}

interface CarryOption {
  termId: string;
  year: number;
  termNumber: number;
  amount: string;
  status?: "PENDING" | "APPROVED" | "REJECTED";
  alreadyCarried?: boolean;
}

export function CarryForwardDialog({
  student,
  currentTerm,
  isHeadTeacher,
  close,
  changed,
}: CarryForwardDialogProps) {
  const resource = useApiResource<CarryOption[]>(
    `/api/finance/students/${student.id}/carry-options`,
    Array.isArray,
  );
  const [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false);
  const nextTerm = (currentTerm.termNumber % 3) + 1;
  const nextYear = currentTerm.year + (nextTerm === 1 ? 1 : 0);
  const submit = async (row: CarryOption) => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await apiClient.post("/api/finance/carry-forward", {
        studentId: student.id,
        termId: row.termId,
        currentTermId: currentTerm.id,
        expectedAmount: isHeadTeacher ? row.amount : undefined,
        reason: reason.trim() || undefined,
      });
      const status = response.data?.data?.status;
      toast.success(
        status === "APPROVED"
          ? `Balance carried forward to Term ${nextTerm}, ${nextYear}.`
          : "Carry-forward request sent to the Head Teacher.",
      );
      changed();
      close();
    } catch (error: any) {
      toast.error(
        error.response?.data?.message || "Could not submit the carry-forward.",
      );
      resource.refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      isOpen
      preventClose={busy}
      title={
        isHeadTeacher
          ? "Carry balance forward"
          : "Request carry-forward permission"
      }
      onClose={() => {
        if (!busy) close();
      }}
      maxWidth="max-w-xl"
    >
      <div className="rounded-lg border border-sky-100 bg-sky-50/60 p-3 dark:border-[#1a3556] dark:bg-[#10213b]">
        <p className="text-sm font-semibold">{student.name}</p>
        <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {isHeadTeacher
            ? `Carry unpaid fees forward to Term ${nextTerm}, ${nextYear}. The amount owed stays the same.`
            : "The Head Teacher reviews your request. The amount owed stays the same."}
        </p>
      </div>
      <label className="block space-y-1 text-xs">
        Reason (optional)
        <textarea
          aria-label="Carry-forward reason (optional)"
          rows={2}
          maxLength={2000}
          className="workspace-input w-full"
          disabled={busy}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      {resource.loading && <ContentSkeleton rows={1} />}
      {resource.error && (
        <RequestError message={resource.error} onRetry={resource.refresh} />
      )}
      {resource.data?.map((row) => (
        <div
          key={row.termId}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
        >
          <div>
            <p className="text-xs font-semibold">
              Term {row.termNumber} · {row.year}
            </p>
            <p className="text-xs text-slate-500">
              Unpaid: {fmt(row.amount)}
              {row.status === "PENDING" ? " · Awaiting review" : ""}
            </p>
          </div>
          <button
            type="button"
            className="workspace-button-secondary"
            disabled={
              busy ||
              row.alreadyCarried ||
              (!isHeadTeacher && row.status === "PENDING")
            }
            onClick={() => submit(row)}
          >
            {row.alreadyCarried
              ? "Already carried forward"
              : !isHeadTeacher && row.status === "PENDING"
                ? "Awaiting review"
                : isHeadTeacher
                  ? "Carry forward"
                  : "Request permission"}
          </button>
        </div>
      ))}
      {resource.data && !resource.data.length && (
        <p className="text-sm text-slate-500">
          There are no unpaid posted bills to carry forward.
        </p>
      )}
    </Modal>
  );
}
export function FeeCarryForwardPanel({
  revision,
  changed,
  isHeadTeacher,
}: {
  revision: number;
  changed: () => void;
  isHeadTeacher: boolean;
}) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0),
    [busy, setBusy] = useState<string | null>(null);
  const resource = useApiResource<any>(
    `/api/finance/carry-forward?offset=${page * 25}&revision=${revision}`,
    (v) => Array.isArray((v as any)?.items),
  );
  const decide = async (row: any, approve: boolean) => {
    if (busy) return;
    setBusy(row.id);
    try {
      await apiClient.put(`/api/finance/carry-forward/${row.id}/decision`, {
        approve,
        expectedAmount: String(row.amount),
        currentTermId: resource.data?.currentTerm?.id,
        reason: reasons[row.id]?.trim() || undefined,
      });
      toast.success(
        approve ? "Carry-forward approved." : "Carry-forward rejected.",
      );
      resource.refresh();
      changed();
    } catch (error: any) {
      toast.error(
        error.response?.data?.message || "Could not decide the request.",
      );
      resource.refresh();
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="workspace-panel space-y-3 p-4">
      <div className="border-b border-slate-200 pb-3 dark:border-slate-800">
        <h2 className="text-sm font-semibold">
          {isHeadTeacher
            ? "Review carry-forward requests"
            : "Carry-forward history"}
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          {isHeadTeacher
            ? "Review bursar requests and see balances already carried forward."
            : "Track whether the Head Teacher has reviewed your requests."}
        </p>
      </div>
      {resource.loading && <ContentSkeleton rows={1} />}
      {resource.error && (
        <RequestError message={resource.error} onRetry={resource.refresh} />
      )}
      {resource.data?.items.map((row: any) => (
        <article
          key={row.id}
          className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800"
        >
          <div className="space-y-2 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="break-words text-sm font-semibold">
                  {row.learnerName} · Term {row.termNumber} / {row.year}
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {row.parentName} · Remaining {fmt(row.amount)}
                </p>
              </div>
              <span
                className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                  row.status === "APPROVED"
                    ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : row.status === "REJECTED"
                      ? "bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
                      : "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                }`}
              >
                {row.status === "APPROVED"
                  ? row.untilTerm && row.untilYear
                    ? `Carried to Term ${row.untilTerm} · ${row.untilYear}`
                    : "Carried forward"
                  : row.status === "REJECTED"
                    ? "Rejected"
                    : "Awaiting review"}
              </span>
            </div>
            {row.reason && (
              <p className="break-words text-xs text-slate-600 dark:text-slate-300">
                Reason: {row.reason}
              </p>
            )}
            {row.decisionReason && (
              <p className="break-words text-xs text-slate-600 dark:text-slate-300">
                Head Teacher’s note: {row.decisionReason}
              </p>
            )}
          </div>
          {isHeadTeacher && row.status === "PENDING" && (
            <div className="grid items-start gap-2.5 border-t border-slate-200 bg-slate-50 p-3 sm:grid-cols-[minmax(0,1fr)_auto] dark:border-slate-800 dark:bg-[#091326]">
              <input
                aria-label={`Decision reason for ${row.learnerName} (optional)`}
                placeholder="Decision reason (optional)"
                maxLength={2000}
                className="workspace-input w-full"
                disabled={Boolean(busy)}
                value={reasons[row.id] || ""}
                onChange={(e) =>
                  setReasons((current) => ({
                    ...current,
                    [row.id]: e.target.value,
                  }))
                }
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="workspace-button-secondary"
                  disabled={Boolean(busy)}
                  onClick={() => decide(row, false)}
                >
                  Reject request
                </button>
                <button
                  type="button"
                  className="workspace-button-primary"
                  disabled={Boolean(busy) || Number(row.amount) <= 0}
                  onClick={() => decide(row, true)}
                >
                  Approve carry-forward
                </button>
              </div>
            </div>
          )}
        </article>
      ))}
      {resource.data && !resource.data.items.length && (
        <p className="text-xs text-slate-500">No carry-forward requests.</p>
      )}
      {(page > 0 || resource.data?.total > 25) && (
        <div className="flex items-center gap-3 text-xs">
          <button
            className="workspace-button-secondary"
            disabled={!page || resource.loading || Boolean(busy)}
            onClick={() => setPage(page - 1)}
          >
            Previous requests
          </button>
          <span>Page {page + 1}</span>
          <button
            className="workspace-button-secondary"
            disabled={(page + 1) * 25 >= (resource.data?.total ?? 0) || resource.loading || Boolean(busy)}
            onClick={() => setPage(page + 1)}
          >
            Next requests
          </button>
        </div>
      )}
    </section>
  );
}

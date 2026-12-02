import React, { useState } from "react";
import { toast } from "react-toastify";
import { Modal } from "../../components/Modal";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { RequestError } from "../../components/RequestError";
import { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import { fmt } from "./FinanceWorkspaceParts";
export function CarryForwardDialog({ student, close, changed }: any) {
  const resource = useApiResource<any[]>(
    `/api/finance/students/${student.id}/carry-options`,
    Array.isArray,
  );
  const [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <Modal
      isOpen
      title="Request carry-forward permission"
      onClose={() => {
        if (!busy) close();
      }}
      maxWidth="max-w-xl"
    >
      <p className="text-sm font-semibold">{student.name}</p>
      <p className="text-xs text-slate-500">
        Only the Head Teacher can approve carrying unpaid fees forward. Approval
        does not remove the debt.
      </p>
      <label className="block space-y-1 text-xs">
        Reason (optional)
        <textarea
          aria-label="Carry-forward reason (optional)"
          rows={2}
          maxLength={2000}
          className="workspace-input w-full"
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
              {row.status ? ` · ${row.status}` : ""}
            </p>
          </div>
          <button
            type="button"
            className="workspace-button-secondary"
            disabled={busy || row.status === "PENDING"}
            onClick={async () => {
              setBusy(true);
              try {
                await apiClient.post("/api/finance/carry-forward", {
                  studentId: student.id,
                  termId: row.termId,
                  reason: reason.trim() || undefined,
                });
                toast.success(
                  "Carry-forward request sent to the Head Teacher.",
                );
                changed();
                close();
              } catch (error: any) {
                toast.error(
                  error.response?.data?.message ||
                    "Could not submit the request.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            Request permission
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
export function FeeCarryForwardPanel({ revision, changed }: any) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0),
    [busy, setBusy] = useState<string | null>(null);
  const role = JSON.parse(localStorage.getItem("auth_user") || "{}");
  const head = (role.roleName || role.role) === "HEAD_TEACHER";
  const resource = useApiResource<any>(
    `/api/finance/carry-forward?offset=${page * 25}&revision=${revision}`,
    (v) => Array.isArray((v as any)?.items),
  );
  const decide = async (row: any, approve: boolean) => {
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
      <h2 className="text-sm font-semibold">Carry-forward permissions</h2>
      <p className="text-xs text-slate-500">
        Unpaid fees require the Head Teacher’s permission to be carried forward.
        Reasons are optional; all decisions remain in the audit history.
      </p>
      {resource.loading && <ContentSkeleton rows={1} />}
      {resource.error && (
        <RequestError message={resource.error} onRetry={resource.refresh} />
      )}
      {resource.data?.items.map((row: any) => (
        <article
          key={row.id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
        >
          <div className="min-w-0">
            <p className="break-words text-xs font-semibold">
              {row.learnerName} · Term {row.termNumber} / {row.year}
            </p>
            <p className="text-xs text-slate-500">
              Parent: {row.parentName} · Remaining {fmt(row.amount)} ·{" "}
              {row.status}
            </p>
            {row.reason && (
              <p className="mt-1 break-words text-xs text-slate-500">
                Reason: {row.reason}
              </p>
            )}
          </div>
          {row.status === "APPROVED" && row.untilYear && (
            <p className="text-xs text-slate-500">
              Permitted through Term {row.untilTerm} / {row.untilYear}
            </p>
          )}
          {row.decisionReason && (
            <p className="text-xs text-slate-500">
              Head Teacher’s note: {row.decisionReason}
            </p>
          )}
          {head && row.status === "PENDING" && (
            <div className="flex flex-wrap gap-2">
              <input
                aria-label={`Decision reason for ${row.learnerName} (optional)`}
                placeholder="Reason (optional)"
                maxLength={2000}
                className="workspace-input w-full"
                value={reasons[row.id] || ""}
                onChange={(e) =>
                  setReasons((current) => ({
                    ...current,
                    [row.id]: e.target.value,
                  }))
                }
              />
              <button
                className="workspace-button-primary"
                disabled={Boolean(busy) || Number(row.amount) <= 0}
                onClick={() => decide(row, true)}
              >
                Approve carry-forward
              </button>
              <button
                className="workspace-button-secondary"
                disabled={Boolean(busy)}
                onClick={() => decide(row, false)}
              >
                Reject request
              </button>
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
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            Previous requests
          </button>
          <span>Page {page + 1}</span>
          <button
            className="workspace-button-secondary"
            disabled={(page + 1) * 25 >= resource.data.total}
            onClick={() => setPage(page + 1)}
          >
            Next requests
          </button>
        </div>
      )}
    </section>
  );
}

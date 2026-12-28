import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, MessageSquare } from "lucide-react";
import { toast } from "react-toastify";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { Modal } from "../../components/Modal";
import { RequestError } from "../../components/RequestError";
import { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import { Field, fmt } from "./FinanceWorkspaceParts";

type ReminderPreview = {
  term: { id: string; year: number; termNumber: number };
  smsConfigured: boolean;
  totalTargeted: number;
  eligibleCount: number;
  skippedNoPhoneCount: number;
  totalOutstanding: string;
  totalSegments: number;
  sampleMessages: Array<{
    studentId: string;
    learnerName: string;
    className: string;
    phone: string;
    outstanding: string;
    message: string;
    segments: number;
  }>;
};

export function FeeReminderDialog({
  classes,
  initialClassId = "",
  onClose,
}: {
  classes: Array<{ id: string; name: string }>;
  initialClassId?: string;
  onClose: () => void;
}) {
  const [classId, setClassId] = useState(initialClassId);
  const [minBalance, setMinBalance] = useState("");
  const [debouncedMin, setDebouncedMin] = useState("");
  const [excludeCarryApproved, setExcludeCarryApproved] = useState(true);
  const [customNote, setCustomNote] = useState("");
  const [debouncedNote, setDebouncedNote] = useState("");
  const [sending, setSending] = useState(false);
  const requestIdRef = useRef<string>(crypto.randomUUID());

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedMin(minBalance.trim());
      setDebouncedNote(customNote.trim());
    }, 350);
    return () => clearTimeout(t);
  }, [minBalance, customNote]);

  const invalidMin = Boolean(debouncedMin && !/^\d+(\.\d{1,2})?$/.test(debouncedMin));
  const params = new URLSearchParams({
    ...(classId ? { classId } : {}),
    ...(debouncedMin && !invalidMin ? { minBalance: debouncedMin } : {}),
    excludeCarryApproved: String(excludeCarryApproved),
    ...(debouncedNote ? { customNote: debouncedNote } : {}),
  });
  const preview = useApiResource<ReminderPreview>(
    invalidMin ? null : `/api/finance/fee-reminders/preview?${params}`,
    (v) => typeof (v as ReminderPreview)?.eligibleCount === "number",
  );

  const send = async () => {
    if (!preview.data || preview.data.eligibleCount === 0 || !preview.data.smsConfigured || sending) {
      return;
    }
    setSending(true);
    try {
      const res = await apiClient.post("/api/finance/fee-reminders/send", {
        requestId: requestIdRef.current,
        ...(classId ? { classId } : {}),
        ...(debouncedMin && !invalidMin ? { minBalance: debouncedMin } : {}),
        excludeCarryApproved,
        ...(debouncedNote ? { customNote: debouncedNote } : {}),
      });
      const data = res.data?.data;
      toast.success(
        `Fee reminders processed: ${data?.sent ?? 0} sent${data?.failed ? `, ${data.failed} failed` : ""}${data?.skippedNoPhone ? `, ${data.skippedNoPhone} skipped (invalid phone)` : ""}.`,
      );
      requestIdRef.current = crypto.randomUUID();
      onClose();
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Could not send fee reminders.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      isOpen
      preventClose={sending}
      onClose={() => !sending && onClose()}
      title="Send fee reminder SMS"
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field title="Target class">
            <select
              aria-label="Target class"
              className="workspace-input w-full"
              disabled={sending}
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field title="Minimum balance (KES, optional)">
            <input
              type="number"
              min="0"
              step="0.01"
              disabled={sending}
              className="workspace-input w-full tabular-nums"
              value={minBalance}
              onChange={(e) => setMinBalance(e.target.value)}
              placeholder="Any unpaid balance"
            />
          </Field>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={excludeCarryApproved}
            disabled={sending}
            onChange={(e) => setExcludeCarryApproved(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
          />
          Exclude learners with approved carry-forward
        </label>

        <Field title="Optional short note (max 80 characters recommended)">
          <input
            type="text"
            maxLength={160}
            disabled={sending}
            className="workspace-input w-full"
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder="e.g. Kindly clear before midterm exams."
          />
        </Field>

        {invalidMin && (
          <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">
            Enter a valid minimum balance amount with at most two decimal places.
          </p>
        )}
        {preview.loading && <ContentSkeleton rows={2} />}
        {preview.error && (
          <RequestError message={preview.error} onRetry={preview.refresh} />
        )}

        {preview.data && (
          <div className="space-y-3">
            {!preview.data.smsConfigured && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  HostPinnacle SMS credentials are not configured on the backend. Sending is disabled until <code>HOSTPINNACLE_API_KEY</code> and <code>HOSTPINNACLE_SENDER_ID</code> are set.
                </span>
              </div>
            )}

            <dl className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-[#091326]">
              <div>
                <dt className="text-slate-500">Eligible SMS</dt>
                <dd className="mt-0.5 text-base font-bold tabular-nums">{preview.data.eligibleCount}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Skipped (no phone)</dt>
                <dd className="mt-0.5 text-base font-bold tabular-nums">{preview.data.skippedNoPhoneCount}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Total segments</dt>
                <dd className="mt-0.5 text-base font-bold tabular-nums">{preview.data.totalSegments}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Balance covered</dt>
                <dd className="mt-0.5 break-words text-sm font-bold tabular-nums">{fmt(preview.data.totalOutstanding)}</dd>
              </div>
            </dl>

            {preview.data.sampleMessages.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Preview ({preview.data.sampleMessages.length} of {preview.data.eligibleCount})
                </p>
                <ul className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-800">
                  {preview.data.sampleMessages.map((sample) => (
                    <li
                      key={sample.studentId}
                      className="rounded-md bg-slate-50 p-2 dark:bg-[#091326]"
                    >
                      <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {sample.learnerName} · {sample.className}
                        </span>
                        <span className="tabular-nums">
                          {sample.phone} · {sample.segments} {sample.segments === 1 ? "segment" : "segments"}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">
                        {sample.message}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <button
            type="button"
            className="workspace-button-secondary"
            disabled={sending}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="workspace-button-primary gap-1.5"
            disabled={
              sending ||
              !preview.data ||
              !preview.data.smsConfigured ||
              preview.data.eligibleCount === 0
            }
            onClick={() => void send()}
          >
            {sending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {sending
              ? "Sending reminders…"
              : `Send ${preview.data?.eligibleCount ?? 0} reminder${preview.data?.eligibleCount === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

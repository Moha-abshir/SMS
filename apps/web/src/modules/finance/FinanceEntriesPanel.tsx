import { ContentSkeleton } from "../../components/ContentSkeleton";
import {
  CalendarDays,
  ReceiptText,
  RefreshCw,
  Search,
  Tags,
} from "lucide-react";
import React, { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import { apiClient } from "../../lib/apiClient";
import { useApiResource } from "../../hooks/useApiResource";
import { Modal } from "../../components/Modal";
import { WorkspaceHeader } from "../../components/WorkspaceHeader";
import { printElement } from "../../lib/printElement";
import { ExpenseCategoriesDialog } from "./ExpenseCategoriesDialog";
import {
  input,
  button,
  fmt,
  date,
  today,
  methods,
  formatMethod,
  Field,
  State,
  Pager,
  SchoolHeader,
  readAuthUser,
  type Options,
} from "./FinanceWorkspaceParts";

const entryMethods = methods.filter(([key]) => key === "CASH" || key === "MANUAL_MPESA");

type EntryPeriod = {
  id: string;
  year: number;
  termNumber: number;
  schoolName?: string;
};
type EntriesProps = {
  kind: "expense" | "income";
  options: ReturnType<typeof useApiResource<Options>>;
  canWrite: boolean;
};

export function Entries({ kind, options, canWrite }: EntriesProps) {
  const [searchParams] = useSearchParams();
  const auth = readAuthUser();
  const isHeadTeacher = (auth.roleName || auth.role) === "HEAD_TEACHER";
  const initialStatus = (() => {
    const raw = searchParams.get("status");
    return raw === "PENDING_APPROVAL" || raw === "APPROVED" || raw === "DECLINED" ? raw : "";
  })();
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(0),
    [voidRow, setVoidRow] = useState<any>(null),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [downloadingId, setDownloadingId] = useState<string | null>(null),
    [category, setCategory] = useState(false),
    [voucher, setVoucher] = useState<any>(null),
    [browsePast, setBrowsePast] = useState(false),
    [pastYear, setPastYear] = useState<number>(new Date().getFullYear()),
    [pastTerm, setPastTerm] = useState<string>(""),
    [approvalFilter, setApprovalFilter] = useState<"" | "PENDING_APPROVAL" | "APPROVED" | "DECLINED">(initialStatus),
    [decisionState, setDecisionState] = useState<{ row: any; decision: "APPROVE" | "DECLINE" } | null>(null),
    [decisionReason, setDecisionReason] = useState("");
  const voucherPrintId = useId();
  const isExpense = kind === "expense";
  const endpoint = isExpense ? "expenses" : "income";
  const recordLabel = isExpense ? "Record expense" : "Record non-fee income";
  const searchLabel = isExpense ? "Search expenses" : "Search non-fee income";
  const refreshLabel = isExpense ? "Refresh expenses" : "Refresh non-fee income";
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);
  const pastYears = Array.from(
    new Set((options.data?.terms || []).map((t: any) => Number(t.year))),
  ).sort((a, b) => b - a);
  const historicalQuery = browsePast
    ? `&historical=true&academicYear=${pastYear}${pastTerm ? `&termNumber=${pastTerm}` : ""}`
    : "";
  const approvalQuery = isExpense && approvalFilter ? `&approvalStatus=${approvalFilter}` : "";
  const r = useApiResource<any>(
    `/api/bursar/${endpoint}?limit=25&offset=${page * 25}&search=${encodeURIComponent(query)}${historicalQuery}${approvalQuery}`,
    (v) => Array.isArray((v as any)?.items) && Boolean((v as any).period?.id),
  );
  const isHistorical = Boolean(r.data?.historical);
  const effectiveCanWrite = canWrite && !isHistorical;
  const currentPeriod: EntryPeriod | undefined = r.data?.period;
  const [formPeriod, setFormPeriod] = useState<EntryPeriod>();
  const rowButton = "workspace-button-secondary !min-h-8";
  async function download(row: any) {
    if (downloadingId) return;
    setDownloadingId(row.id);
    try {
      const res = await apiClient.get<Blob>(
        `/api/bursar/${endpoint}/${row.id}/attachment`,
        { responseType: "blob" },
      );
      const url = URL.createObjectURL(res.data);
      const extensions: Record<string, string> = {
        "application/pdf": ".pdf",
        "image/png": ".png",
        "image/jpeg": ".jpg",
      };
      const a = document.createElement("a");
      a.href = url;
      a.download = `${row.number}-attachment${extensions[res.data.type] ?? ""}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Could not download attachment. Please retry.");
    } finally {
      setDownloadingId(null);
    }
  }
  async function decideExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!decisionState || busy) return;
    if (decisionState.decision === "DECLINE" && decisionReason.trim().length < 5) return;
    setBusy(true);
    try {
      await apiClient.put(`/api/bursar/expenses/${decisionState.row.id}/decision`, {
        decision: decisionState.decision,
        reason: decisionState.decision === "DECLINE" ? decisionReason.trim() : undefined,
      });
      toast.success(
        decisionState.decision === "APPROVE"
          ? `${decisionState.row.number} approved and included in reports.`
          : `${decisionState.row.number} declined.`,
      );
      setDecisionState(null);
      setDecisionReason("");
      r.refresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Could not record expense decision.");
    } finally {
      setBusy(false);
    }
  }
  async function voidEntry(e: React.FormEvent) {
    e.preventDefault();
    if (busy || reason.trim().length < 10) return;
    setBusy(true);
    try {
      await apiClient.post(`/api/bursar/${endpoint}/${voidRow.id}/void`, {
        reason: reason.trim(),
      });
      setVoidRow(null);
      setReason("");
      r.refresh();
      toast.success(
        "Transaction voided. The original and reason remain in history.",
      );
    } catch (e: any) {
      toast.error(
        e.response?.data?.message ||
          "Could not confirm correction. Refresh history before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="workspace-page">
      <WorkspaceHeader
        icon={ReceiptText}
        title={isExpense ? "Expenses" : "Non-Fee Income"}
        description={
          isExpense
            ? "Record school spending and review expense vouchers."
            : "Record money the school receives outside school fees."
        }
      >
        {effectiveCanWrite && (
          <>
            {isExpense && (
              <button
                type="button"
                className="workspace-button-secondary gap-2"
                disabled={!options.data}
                onClick={() => setCategory(true)}
              >
                <Tags aria-hidden="true" className="h-4 w-4" />
                Manage categories
              </button>
            )}
            <button
              type="button"
              className="workspace-button-primary gap-2"
              disabled={!currentPeriod || !options.data}
              onClick={() => setFormPeriod(currentPeriod)}
            >
              <ReceiptText aria-hidden="true" className="h-4 w-4" />
              {recordLabel}
            </button>
          </>
        )}
      </WorkspaceHeader>
      {canWrite && options.error && <State resource={options}>{null}</State>}
      {isHistorical && currentPeriod && (
        <div
          role="status"
          className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-200"
        >
          Viewing historical records for {currentPeriod.termNumber ? `Term ${currentPeriod.termNumber}, ` : ""}{currentPeriod.year} (read-only). Recording and voiding are disabled for past terms.
        </div>
      )}
      <section className="workspace-panel !p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-3 sm:px-4 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isExpense ? "Expense history" : "Income history"}
            </h2>
            {currentPeriod && <EntryTerm period={currentPeriod} />}
          </div>
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
            <button
              type="button"
              aria-pressed={browsePast}
              className="workspace-button-secondary shrink-0"
              onClick={() => {
                if (!browsePast) {
                  const defaultYear = pastYears[0] ?? currentPeriod?.year ?? new Date().getFullYear();
                  setPastYear(defaultYear);
                  setPastTerm("");
                }
                setBrowsePast((v) => !v);
                setPage(0);
              }}
            >
              {browsePast ? "Back to current term" : "Browse past terms"}
            </button>
            <div className="relative min-w-0 flex-1 sm:w-72">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                type="search"
                aria-label={searchLabel}
                className="workspace-input w-full !pl-9"
                value={search}
                maxLength={100}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  isExpense
                    ? "Voucher, item or supplier"
                    : "Receipt, source or item"
                }
              />
            </div>
            <button
              type="button"
              className="workspace-button-secondary shrink-0"
              aria-label={refreshLabel}
              title={refreshLabel}
              onClick={r.refresh}
              disabled={r.loading}
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
        </div>
        {browsePast && (
          <div className="grid gap-3 border-b border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 sm:px-4 dark:border-slate-800 dark:bg-[#091326]">
            <Field title="Historical year">
              <select
                aria-label="Historical year"
                className="workspace-input w-full"
                value={pastYear}
                onChange={(e) => {
                  setPastYear(Number(e.target.value));
                  setPage(0);
                }}
              >
                {(pastYears.length ? pastYears : [pastYear]).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </Field>
            <Field title="Historical term">
              <select
                aria-label="Historical term"
                className="workspace-input w-full"
                value={pastTerm}
                onChange={(e) => {
                  setPastTerm(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All terms</option>
                <option value="1">Term 1</option>
                <option value="2">Term 2</option>
                <option value="3">Term 3</option>
              </select>
            </Field>
          </div>
        )}
        {isExpense && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 px-3 py-2 sm:px-4 dark:border-slate-800">
            <span className="mr-1 text-[11px] font-semibold text-slate-500">Status:</span>
            {(
              [
                ["", "All"],
                ["PENDING_APPROVAL", "Pending approval"],
                ["APPROVED", "Approved"],
                ["DECLINED", "Declined"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val || "all"}
                type="button"
                aria-pressed={approvalFilter === val}
                onClick={() => {
                  setApprovalFilter(val);
                  setPage(0);
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                  approvalFilter === val
                    ? "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#10213b]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="p-3 sm:px-4">
          <State resource={r} skeleton={<ContentSkeleton layout="cards" />}>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {r.data?.items.map((row: any) => (
                <article className="py-3 first:pt-0 last:pb-0" key={row.id}>
                  <div className="flex flex-wrap justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words font-semibold text-slate-900 dark:text-slate-100">{row.title}</h3>
                      <p className="mt-1 break-words text-sm text-slate-500">
                        {[row.number, date(row.date), row.party].filter(Boolean).join(" · ")}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {row.category ? `${row.category} · ` : ""}
                        {methods.find(
                          ([key]) => key === row.paymentMethod,
                        )?.[1] ||
                          row.paymentMethod ||
                          "Method unavailable"}{" "}
                        · {row.reference && `${row.reference} · `}Recorded by{" "}
                        {row.recordedBy}
                      </p>
                    </div>
                    <strong className="shrink-0 tabular-nums">
                      {fmt(row.amount)}
                    </strong>
                  </div>
                  {row.notes && (
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm">
                      {row.notes}
                    </p>
                  )}
                  {isExpense && row.approvalStatus === "PENDING_APPROVAL" && (
                    <p className="mt-2 inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      Awaiting Head Teacher approval
                    </p>
                  )}
                  {isExpense && row.approvalStatus === "DECLINED" && (
                    <p className="mt-2 rounded bg-rose-50 p-2 text-xs text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
                      Declined: {row.declineReason || "No reason recorded"}
                    </p>
                  )}
                  {row.voidedAt && (
                    <p className="mt-3 rounded bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                      Voided: {row.voidReason}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      className={rowButton}
                      onClick={() => setVoucher(row)}
                    >
                      View {kind === "expense" ? "voucher" : "receipt"}
                    </button>
                    {row.hasAttachment && (
                      <button
                        type="button"
                        className={rowButton}
                        disabled={downloadingId === row.id}
                        onClick={() => download(row)}
                      >
                        {downloadingId === row.id ? "Downloading…" : "Download attachment"}
                      </button>
                    )}
                    {isExpense && isHeadTeacher && !isHistorical && !row.voidedAt && row.approvalStatus === "PENDING_APPROVAL" && (
                      <>
                        <button
                          type="button"
                          className="workspace-button-primary !min-h-8"
                          onClick={() => {
                            setDecisionState({ row, decision: "APPROVE" });
                            setDecisionReason("");
                          }}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className={rowButton}
                          onClick={() => {
                            setDecisionState({ row, decision: "DECLINE" });
                            setDecisionReason("");
                          }}
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {effectiveCanWrite && !row.voidedAt && row.approvalStatus !== "DECLINED" && (
                      <button
                        className={rowButton}
                        onClick={() => {
                          setVoidRow(row);
                          setReason("");
                        }}
                      >
                        Correct / void
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
            {!r.data?.items.length && (
              <p className="p-4 text-sm text-slate-500">
                {query
                  ? "No records match your search."
                  : "No records in this period."}
              </p>
            )}
            {(page > 0 || (r.data?.total ?? 0) > 25) && (
              <Pager resource={r} page={page} setPage={setPage} />
            )}
          </State>
        </div>
      </section>
      {formPeriod && options.data && (
        <EntryForm
          kind={kind}
          currentPeriod={formPeriod}
          options={options.data}
          close={() => setFormPeriod(undefined)}
          saved={() => {
            setFormPeriod(undefined);
            r.refresh();
          }}
        />
      )}
      {voidRow && (
        <Modal
          isOpen
          preventClose={busy}
          onClose={() => !busy && setVoidRow(null)}
          title="Correct a recorded transaction"
        >
          <form className="space-y-4" onSubmit={voidEntry}>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              <strong>{voidRow.number}</strong> · {fmt(voidRow.amount)}. This removes the amount from active totals and preserves the record.
            </p>
            <Field title="Reason (at least 10 characters)">
              <textarea
                required
                minLength={10}
                maxLength={1000}
                disabled={busy}
                className={input}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            {reason.length > 0 && reason.trim().length < 10 && (
              <p className="text-xs text-rose-600 dark:text-rose-400">
                Enter at least 10 non-space characters.
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => setVoidRow(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || reason.trim().length < 10}
                className="inline-flex min-h-10 items-center justify-center rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? "Voiding…" : "Confirm void"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {decisionState && (
        <Modal
          isOpen
          preventClose={busy}
          onClose={() => !busy && setDecisionState(null)}
          title={decisionState.decision === "APPROVE" ? "Approve expense voucher" : "Decline expense voucher"}
          maxWidth="max-w-md"
        >
          <form className="space-y-4" onSubmit={decideExpense}>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              <strong>{decisionState.row.number}</strong> · {decisionState.row.title} · {fmt(decisionState.row.amount)}
            </p>
            {decisionState.decision === "DECLINE" && (
              <Field title="Reason for declining (at least 5 characters)">
                <textarea
                  required
                  minLength={5}
                  maxLength={1000}
                  disabled={busy}
                  className={input}
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                />
              </Field>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={button} disabled={busy} onClick={() => setDecisionState(null)}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || (decisionState.decision === "DECLINE" && decisionReason.trim().length < 5)}
                className="workspace-button-primary"
              >
                {busy
                  ? "Saving…"
                  : decisionState.decision === "APPROVE"
                    ? "Confirm approval"
                    : "Confirm decline"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {category && (
        <ExpenseCategoriesDialog
          options={options}
          onClose={() => setCategory(false)}
        />
      )}
      {voucher && (
        <Modal
          isOpen
          onClose={() => setVoucher(null)}
          title={
            kind === "expense" ? "Expense voucher" : "Non-fee income receipt"
          }
        >
          <button
            type="button"
            className={button}
            onClick={() => printElement(voucherPrintId, voucher.number)}
          >
            Print / Save PDF
          </button>
          <div id={voucherPrintId} className="physical-paper-document mt-4 space-y-2.5 rounded-lg border border-slate-200 p-4">
            <SchoolHeader
              school={options.data?.school || currentPeriod}
              title={
                kind === "expense" ? "Expense Voucher" : "Non-Fee Income Receipt"
              }
            />
            {Object.entries({
              Number: voucher.number,
              Date: date(voucher.date),
              ...(kind === "expense" && voucher.category ? { Category: voucher.category } : {}),
              Description: voucher.title,
              Amount: fmt(voucher.amount),
              ...(voucher.party && {
                [kind === "expense" ? "Supplier / recipient" : "Received from"]: voucher.party,
              }),
              Method: formatMethod(voucher.paymentMethod),
              Reference: voucher.reference || "—",
              "Recorded by": voucher.recordedBy,
              Notes: voucher.notes || "—",
              Status: voucher.voidedAt
                ? `VOIDED: ${voucher.voidReason}`
                : "Recorded",
            }).map(([key, value]) => (
              <p key={key} className="break-words text-sm">
                <strong>{key}: </strong>
                {String(value)}
              </p>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
function EntryTerm({ period }: { period: EntryPeriod }) {
  return (
    <span className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
      <CalendarDays
        aria-hidden="true"
        className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400"
      />
      {period.termNumber ? `Term ${period.termNumber}` : "All terms"} · {period.year}
    </span>
  );
}
function EntryForm({
  kind,
  currentPeriod,
  options,
  close,
  saved,
}: {
  kind: EntriesProps["kind"];
  currentPeriod: EntryPeriod;
  options: Options;
  close: () => void;
  saved: () => void;
}) {
  const storageKey = `bursar-pending-${kind}`;
  const formInput = "workspace-input w-full";
  const [form, setForm] = useState<any>({
    requestKey: crypto.randomUUID(),
    title: "",
    amount: "",
    paymentMethod: "CASH",
    entryDate: today(),
    currentTermId: currentPeriod.id,
    party: "",
    reference: "",
    notes: "",
    categoryId: "",
  });
  const [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [error, setError] = useState("");
  const set = (key: string, value: string) =>
    setForm((old: any) => ({ ...old, [key]: value }));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    let fingerprint = "";
    let journal: Record<string, string> = {};
    try {
      // Retain only fingerprints and request keys, never payer details or attachment contents.
      const hash = async (value: BufferSource) =>
        Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", value)))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      const { requestKey: unused, ...fields } = form;
      fingerprint = await hash(
        new TextEncoder().encode(
          JSON.stringify({
            ...fields,
            file: file ? await hash(await file.arrayBuffer()) : null,
          }),
        ),
      );
      try {
        journal = JSON.parse(sessionStorage.getItem(storageKey) || "{}");
      } catch {}
      const requestKey = journal[fingerprint] || form.requestKey;
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ ...journal, [fingerprint]: requestKey }),
      );
      const payload = {
        ...form,
        requestKey,
        categoryId: kind === "expense" ? form.categoryId : undefined,
      };
      let data: any = payload;
      if (kind === "expense" || file) {
        data = new FormData();
        Object.entries(payload).forEach(([k, v]) => {
          if (v !== undefined) data.append(k, String(v));
        });
        if (file) data.append("attachment", file);
      }
      const res = await apiClient.post(
        `/api/bursar/${kind === "expense" ? "expenses" : "income"}`,
        data,
      );
      if (!res.data?.data?.number)
        throw new Error("Could not verify the transaction response.");
      delete journal[fingerprint];
      sessionStorage.setItem(storageKey, JSON.stringify(journal));
      toast.success(
        res.data.data.approvalStatus === "PENDING_APPROVAL"
          ? `Submitted ${res.data.data.number} for Head Teacher approval`
          : `Recorded ${res.data.data.number}`,
      );
      saved();
    } catch (e: any) {
      const message =
        e.response?.data?.message ||
        "The outcome is uncertain. Check history, or retry this same request with the same attachment.";
      setError(message);
      setUncertain(!e.response || e.response.status >= 500);
      if (e.response?.status === 400) {
        if (fingerprint) {
          delete journal[fingerprint];
          sessionStorage.setItem(storageKey, JSON.stringify(journal));
        }
        setForm((old: any) => ({ ...old, requestKey: crypto.randomUUID() }));
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      isOpen
      preventClose={busy}
      onClose={() => !busy && close()}
      title={`Record ${kind === "expense" ? "expense" : "non-fee income"}`}
      maxWidth="max-w-3xl"
    >
      <form onSubmit={submit} className="space-y-4">
        <EntryTerm period={currentPeriod} />
        {kind === "expense" &&
          options.school?.expenseApprovalThreshold &&
          Number(options.school.expenseApprovalThreshold) > 0 &&
          Number(form.amount) > Number(options.school.expenseApprovalThreshold) && (
            <p
              role="status"
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200"
            >
              This amount exceeds the approval threshold ({fmt(options.school.expenseApprovalThreshold)}). It will be saved as awaiting Head Teacher approval before counting in expense reports.
            </p>
          )}
        {error && (
          <div
            role="alert"
            className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
          >
            {error}
          </div>
        )}
        <fieldset
          disabled={busy || uncertain}
          className="grid gap-3 sm:grid-cols-2"
        >
          <Field title="Description">
            <input
              className={formInput}
              required
              minLength={3}
              maxLength={200}
              value={form.title}
              onChange={(e) => set("title", e.target.value)}
            />
          </Field>
          <Field title="Amount (KES)">
            <input
              className={formInput}
              type="number"
              min="0.01"
              max="99999999.99"
              step="0.01"
              required
              value={form.amount}
              onChange={(e) => set("amount", e.target.value)}
            />
          </Field>
          <Field
            title={
              kind === "expense" ? "Supplier / recipient (optional)" : "Received from"
            }
          >
            <input
              className={formInput}
              required={kind === "income"}
              minLength={2}
              maxLength={100}
              value={form.party}
              onChange={(e) => set("party", e.target.value)}
            />
          </Field>
          <Field title={kind === "expense" ? "Expense date" : "Date received"}>
            <input
              className={formInput}
              type="date"
              required
              max={today()}
              value={form.entryDate}
              onChange={(e) => set("entryDate", e.target.value)}
            />
          </Field>
          <Field title="Payment method">
            <select
              className={formInput}
              value={form.paymentMethod}
              onChange={(e) => {
                const paymentMethod = e.target.value;
                setForm((old: any) => ({ ...old, paymentMethod, reference: "" }));
              }}
            >
              {entryMethods.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          {form.paymentMethod === "MANUAL_MPESA" && (
            <Field title="M-Pesa reference">
              <input
                className={formInput}
                required
                maxLength={100}
                value={form.reference}
                onChange={(e) => set("reference", e.target.value)}
              />
            </Field>
          )}
          {kind === "expense" && (
            <Field title="Category">
              <select
                className={formInput}
                value={form.categoryId}
                onChange={(e) => set("categoryId", e.target.value)}
                required
              >
                <option value="">Choose category</option>
                {options.categories.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field title="Receipt or supporting document (optional)">
            <input
              className={formInput}
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              onChange={(e) => {
                const selected = e.target.files?.[0];
                if (selected && selected.size > 2 * 1024 * 1024) {
                  toast.error("Attachment must be at most 2 MB.");
                  e.target.value = "";
                  setFile(null);
                  return;
                }
                setFile(selected || null);
              }}
            />
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              PDF, PNG or JPEG up to 2 MB
            </span>
          </Field>
          <Field title="Notes">
            <textarea
              className={formInput}
              maxLength={2000}
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </Field>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="workspace-button-primary"
            disabled={busy}
          >
            {busy
              ? "Recording…"
              : uncertain
                ? "Retry same transaction"
                : "Record transaction"}
          </button>
          <button
            type="button"
            className="workspace-button-secondary"
            disabled={busy}
            onClick={close}
          >
            Close
          </button>
        </div>
      </form>
    </Modal>
  );
}

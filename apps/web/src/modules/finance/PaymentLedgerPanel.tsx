import React, { useEffect, useState } from "react";
import { FileText, RotateCcw } from "lucide-react";
import { toast } from "react-toastify";
import { Modal } from "../../components/Modal";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import { FeeReceiptModal } from "./FeeReceiptModal";
import { Field, State, fmt } from "./FinanceWorkspaceParts";

type ReceiptProps = React.ComponentProps<typeof FeeReceiptModal>;
type Payment = {
  id: string;
  receiptNumber: string;
  amountPaid: string;
  paymentMethod: string;
  paymentDate: string;
  studentFirstName: string;
  studentLastName: string;
  className: string;
  paidBy?: string;
  mpesaRefCode?: string | null;
  bankRefNumber?: string | null;
  isReversed: boolean;
};
type PaymentsPage = { items: Payment[]; total: number };
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Africa/Nairobi" });
const methodLabels: Record<string, string> = {
  CASH: "Cash",
  MANUAL_MPESA: "M-Pesa",
  MPESA_STK_PUSH: "M-Pesa",
  BANK_DEPOSIT: "Bank deposit",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

export function LedgerPanel({ period, periodFields, school }: {
  period: string;
  periodFields: React.ReactNode;
  school: ReceiptProps["school"];
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pagination, setPagination] = useState({ scope: "", index: 0 });
  const [receipt, setReceipt] = useState<ReceiptProps["receipt"]>(null);
  const [openingReceipt, setOpeningReceipt] = useState<string | null>(null);
  const [reversal, setReversal] = useState<Payment | null>(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const params = new URLSearchParams(period);
  if (query) params.set("search", query);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const scope = params.toString();
  const page = pagination.scope === scope ? pagination.index : 0;
  const dateError = Boolean(from && to && from > to);
  const resource = useApiResource<PaymentsPage>(
    dateError ? null : `/api/finance/payments?${params}&limit=25&offset=${page * 25}`,
    (value) => {
      const result = value as PaymentsPage;
      return Array.isArray(result?.items) && Number.isInteger(result.total);
    },
  );

  async function openReceipt(payment: Payment) {
    if (openingReceipt) return;
    setOpeningReceipt(payment.id);
    try {
      const response = await apiClient.get(`/api/finance/receipts/${payment.id}`);
      const data = response.data?.data;
      if (data?.receiptNumber !== payment.receiptNumber) throw new Error("Receipt unavailable");
      setReceipt(data);
    } catch {
      toast.error("Could not load receipt. Please retry.");
    } finally {
      setOpeningReceipt(null);
    }
  }

  async function requestReversal() {
    if (!reversal || submitting || !reason.trim()) return;
    setSubmitting(true);
    try {
      await apiClient.post("/api/finance/reversals", { paymentId: reversal.id, reason: reason.trim() });
      toast.success("Reversal requested for Head Teacher review.");
      setReversal(null);
      resource.refresh();
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Could not submit the reversal request.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section aria-labelledby="payment-ledger" className="space-y-3">
      <div className="workspace-panel grid grid-cols-2 gap-3 xl:grid-cols-[7.5rem_8rem_minmax(10rem,1fr)_minmax(8.5rem,auto)_minmax(8.5rem,auto)]">
        {periodFields}
        <div className="col-span-2 xl:col-span-1">
          <Field title="Find payment">
            <input
              type="search"
              className="workspace-input w-full"
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              maxLength={100}
              placeholder="Receipt, learner or reference"
            />
          </Field>
        </div>
        <Field title="From date">
          <input type="date" aria-label="Ledger from date" className="workspace-input w-full" value={from} onChange={(event) => setFrom(event.currentTarget.value)} />
        </Field>
        <Field title="To date">
          <input type="date" aria-label="Ledger to date" className="workspace-input w-full" value={to} onChange={(event) => setTo(event.currentTarget.value)} />
        </Field>
        {dateError && <p role="alert" className="col-span-full text-xs text-rose-700 dark:text-rose-300">Choose an end date on or after the start date.</p>}
      </div>

      <div className="workspace-panel overflow-hidden !p-0">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-3 sm:px-4 dark:border-slate-800">
          <h2 id="payment-ledger" className="text-sm font-semibold">Recorded payments</h2>
          {resource.data && <span className="text-xs text-slate-600 dark:text-slate-400">{resource.data.total} matching payments</span>}
        </div>
        <State resource={resource} skeleton={<div className="p-3"><ContentSkeleton rows={5} /></div>}>
          {!resource.data?.items.length ? (
            <p className="p-4 text-sm text-slate-600 dark:text-slate-400">No payment records found.</p>
          ) : (
            <ul aria-label="Payment records" className="divide-y divide-slate-200 dark:divide-slate-800">
              {resource.data.items.map((payment) => (
                <li key={payment.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] items-start gap-2 px-3 py-3 sm:px-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center lg:gap-4">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold">{payment.studentFirstName} {payment.studentLastName}</p>
                    <p className="break-words text-xs text-slate-600 dark:text-slate-400">
                      {payment.className}{payment.paidBy ? ` · Paid by ${payment.paidBy}` : ""}
                    </p>
                  </div>
                  <div className="col-span-2 row-start-2 min-w-0 lg:col-span-1 lg:row-auto">
                    <p className="break-words text-xs font-semibold text-sky-700 dark:text-sky-300">{payment.receiptNumber}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{dateFormat.format(new Date(payment.paymentDate))}</p>
                  </div>
                  <div className="min-w-0 text-right lg:text-left">
                    <p className="break-words text-sm font-semibold tabular-nums">{fmt(payment.amountPaid)}</p>
                    <p className="break-words text-xs text-slate-600 dark:text-slate-400">
                      {[methodLabels[payment.paymentMethod] ?? payment.paymentMethod, payment.mpesaRefCode || payment.bankRefNumber].filter(Boolean).join(" · ")}
                    </p>
                    {payment.isReversed && <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">Reversed</p>}
                  </div>
                  <div className="col-span-2 flex flex-wrap gap-1.5 lg:col-span-1 lg:justify-end">
                    <button type="button" className="workspace-button-secondary !min-h-9" disabled={openingReceipt !== null} onClick={() => openReceipt(payment)}>
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" /> {openingReceipt === payment.id ? "Opening…" : "View receipt"}
                    </button>
                    {!payment.isReversed && (
                      <button type="button" className="workspace-button-secondary !min-h-9" onClick={() => { setReason(""); setReversal(payment); }}>
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Request reversal
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {resource.data && (page > 0 || resource.data.total > 25) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 p-3 text-xs dark:border-slate-800">
              <span>Page {page + 1}</span>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="workspace-button-secondary" disabled={page === 0} onClick={() => setPagination({ scope, index: page - 1 })}>Previous payments</button>
                <button type="button" className="workspace-button-secondary" disabled={(page + 1) * 25 >= resource.data.total} onClick={() => setPagination({ scope, index: page + 1 })}>Next payments</button>
              </div>
            </div>
          )}
        </State>
      </div>

      <Modal isOpen={Boolean(reversal)} onClose={() => !submitting && setReversal(null)} title="Request payment reversal">
        {reversal && (
          <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void requestReversal(); }}>
            <div className="workspace-panel space-y-1 text-xs">
              <p className="font-semibold">{reversal.receiptNumber} · {fmt(reversal.amountPaid)}</p>
              <p>{reversal.studentFirstName} {reversal.studentLastName}</p>
              <p className="text-slate-600 dark:text-slate-400">The Head Teacher reviews this request before the payment is reversed.</p>
            </div>
            <Field title="Reason for reversal">
              <textarea className="workspace-input w-full" required rows={3} maxLength={2000} value={reason} onChange={(event) => setReason(event.currentTarget.value)} />
            </Field>
            <button type="submit" className="workspace-button-primary" disabled={submitting || !reason.trim()}>
              {submitting ? "Submitting…" : "Submit reversal request"}
            </button>
          </form>
        )}
      </Modal>
      <FeeReceiptModal receipt={receipt} school={school} onClose={() => setReceipt(null)} />
    </section>
  );
}

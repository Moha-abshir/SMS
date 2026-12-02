import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Wallet } from "lucide-react";
import { toast } from "react-toastify";
import { WorkspaceHeader } from "../../components/WorkspaceHeader";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { RequestError } from "../../components/RequestError";
import { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import { FeeReceiptModal } from "./FeeReceiptModal";
import { Field, fmt, type Options } from "./FinanceWorkspaceParts";

const emptyForm = {
  amountPaid: "",
  paymentMethod: "CASH" as "CASH" | "MANUAL_MPESA",
  mpesaRefCode: "",
  paymentDate: "",
  paidBy: "",
  notes: "",
};
export function FeePaymentView() {
  const options = useApiResource<Options>(
    "/api/bursar/options",
    (v: any) =>
      Array.isArray(v?.terms) &&
      v.terms.every(
        (t: any) =>
          typeof t?.id === "string" &&
          Number.isInteger(t.year) &&
          [1, 2, 3].includes(t.termNumber),
      ) &&
      Number.isInteger(v?.school?.currentAcademicYear),
  );
  return (
    <div className="workspace-page space-y-4">
      <WorkspaceHeader
        icon={Wallet}
        title="Record Fee Payment"
        description="Record Cash or M-Pesa payments and issue a learner receipt."
      >
        <Link className="workspace-button-secondary" to="/learner-balances">
          Learner balances
        </Link>
      </WorkspaceHeader>
      {options.loading && <ContentSkeleton layout="form" rows={3} />}
      {options.error && (
        <RequestError message={options.error} onRetry={options.refresh} />
      )}
      {options.data && <PaymentForm options={options.data} />}
    </div>
  );
}
function PaymentForm({ options }: { options: Options }) {
  const requested = new URLSearchParams(window.location.search);
  const requestedYear = Number(requested.get("academicYear"));
  const [year, setYear] = useState(() =>
    Number.isInteger(requestedYear) &&
    requestedYear >= 2000 &&
    requestedYear <= 2200
      ? requestedYear
      : options.school.currentAcademicYear,
  );
  const termsFor = (y: number) =>
    options.terms
      .filter((t) => t.year === y)
      .sort((a, b) => a.termNumber - b.termNumber);
  const initialTerms = termsFor(year);
  const [term, setTerm] = useState(() => {
    const explicit = requested.get("termNumber");
    if (explicit !== null)
      return initialTerms.some((t) => String(t.termNumber) === explicit)
        ? explicit
        : "";
    return String(
      (initialTerms.find((t) => t.isCurrent) || initialTerms[0])?.termNumber ||
        "",
    );
  });
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState({ ...emptyForm }),
    [busy, setBusy] = useState(false),
    [receipt, setReceipt] = useState<any>(null);
  const actor = JSON.parse(localStorage.getItem("auth_user") || "{}");
  const storageKey = `finance-payment-attempt:${actor.id}`;
  const [attemptNotice, setAttemptNotice] = useState(() =>
    Boolean(sessionStorage.getItem(storageKey)),
  );
  const submitting = useRef(false);
  const period = `academicYear=${year}&termNumber=${term}`;
  const history = `/finance?section=ledger&${period}`;
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const learners = useApiResource<any[]>(
    !selected && query.length >= 2
      ? `/api/finance/learners?search=${encodeURIComponent(query)}`
      : null,
    (v: any) =>
      Array.isArray(v) &&
      v.every(
        (item) =>
          typeof item?.student?.id === "string" &&
          typeof item?.student?.firstName === "string" &&
          typeof item?.student?.lastName === "string" &&
          typeof item?.class?.name === "string",
      ),
  );
  const account = useApiResource<any>(
    selected && term
      ? `/api/finance/students/${selected.student.id}/statement?${period}`
      : null,
    (v: any) =>
      v?.student?.id === selected?.student.id &&
      v?.period?.academicYear === year &&
      v?.period?.termNumber === Number(term) &&
      Number.isInteger(v?.account?.billCount) &&
      v.account.billCount >= 0 &&
      typeof v?.summary?.ledgerReconciles === "boolean",
  );
  const hasBill = Boolean(account.data?.account.billCount > 0);
  const update = (key: keyof typeof emptyForm, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting.current) return;
    if (
      !selected ||
      !term ||
      !hasBill ||
      account.data?.summary?.ledgerReconciles === false
    ) {
      toast.error("Select a learner and a term with a posted bill.");
      return;
    }
    if (
      !/^\d+(\.\d{1,2})?$/.test(form.amountPaid) ||
      Number(form.amountPaid) <= 0 ||
      Number(form.amountPaid) > 99999999.99
    ) {
      toast.error("Enter a positive amount with at most two decimal places.");
      return;
    }
    if (!form.paidBy.trim()) {
      toast.error("Payer name is required.");
      return;
    }
    if (form.paymentMethod === "MANUAL_MPESA" && !form.mpesaRefCode.trim()) {
      toast.error("An M-Pesa transaction code is required.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      const payload = {
        studentId: selected.student.id,
        amountPaid: Number(form.amountPaid).toFixed(2),
        paymentMethod: form.paymentMethod,
        mpesaRefCode:
          form.paymentMethod === "MANUAL_MPESA"
            ? form.mpesaRefCode.trim().toUpperCase()
            : undefined,
        paymentDate: form.paymentDate
          ? `${form.paymentDate}T12:00:00+03:00`
          : undefined,
        paidBy: form.paidBy.trim(),
        notes: form.notes.trim() || undefined,
        academicYear: year,
        termNumber: Number(term),
      };
      const signature = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(JSON.stringify(payload)),
          ),
        ),
      )
        .map((n) => n.toString(16).padStart(2, "0"))
        .join("");
      let attempt: any = null;
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        try {
          attempt = JSON.parse(saved);
        } catch {
          throw new Error(
            "A payment attempt needs review. Check payment history before starting another.",
          );
        }
      }
      if (
        attempt &&
        (attempt.signature !== signature || typeof attempt.key !== "string")
      )
        throw new Error(
          "A previous payment may have been recorded. Retry its original details or check payment history before starting another.",
        );
      if (!attempt) {
        attempt = { signature, key: crypto.randomUUID() };
        sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      }
      const response = await apiClient.post("/api/finance/payments", {
        ...payload,
        requestKey: attempt.key,
      });
      const verified = response.data?.data;
      if (
        response.data?.success !== true ||
        typeof verified?.id !== "string" ||
        typeof verified.receiptNumber !== "string" ||
        verified.studentId !== payload.studentId ||
        Number(verified.amountPaid) !== Number(payload.amountPaid) ||
        verified.paymentMethod !== payload.paymentMethod ||
        verified.academicYear !== year ||
        verified.termNumber !== Number(term) ||
        (payload.paymentMethod === "MANUAL_MPESA" &&
          verified.mpesaRefCode !== payload.mpesaRefCode)
      )
        throw new Error(
          "The payment response could not be verified. Check payment history or retry the same details.",
        );
      sessionStorage.removeItem(storageKey);
      setAttemptNotice(false);
      setReceipt(verified);
      setForm({ ...emptyForm });
      setSelected(null);
      setSearch("");
      setQuery("");
      toast.success(response.data.message || "Payment recorded successfully.");
    } catch (error: any) {
      if (
        error.response?.status >= 400 &&
        error.response.status < 500 &&
        ![408, 429].includes(error.response.status)
      )
        sessionStorage.removeItem(storageKey);
      setAttemptNotice(Boolean(sessionStorage.getItem(storageKey)));
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Payment could not be confirmed. Retry the same details.",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  const fullName = (item: any) =>
    [item.student.firstName, item.student.middleName, item.student.lastName]
      .filter(Boolean)
      .join(" ");
  const terms = termsFor(year);
  return (
    <>
      {attemptNotice && (
        <div
          role="alert"
          className="workspace-panel space-y-3 border-amber-200 p-4 text-sm text-amber-800 dark:border-amber-900 dark:text-amber-300"
        >
          <p>
            A payment attempt is unresolved. Retry the original details to use
            the same request key, or check payment history before recording
            another payment.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link className="workspace-button-secondary" to={history}>
              Check payment ledger
            </Link>
            <button
              type="button"
              disabled={busy}
              className="workspace-button-secondary"
              onClick={() => {
                if (
                  window.confirm(
                    "Have you checked payment history and confirmed that a new payment should be started?",
                  )
                ) {
                  sessionStorage.removeItem(storageKey);
                  setAttemptNotice(false);
                }
              }}
            >
              Start a new payment after review
            </button>
          </div>
        </div>
      )}
      <form
        onSubmit={submit}
        className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]"
      >
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <section className="workspace-panel space-y-3 p-4">
            <h2 className="text-sm font-semibold">Learner</h2>
            {selected ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 p-3 dark:border-sky-900 dark:bg-sky-950/30">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold">
                    {fullName(selected)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {selected.class.name} · KNEC:{" "}
                    {selected.student.assessmentNumber || "Not assigned"}
                  </p>
                </div>
                <button
                  className="workspace-button-secondary"
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    setSearch("");
                    setQuery("");
                  }}
                >
                  Change learner
                </button>
              </div>
            ) : (
              <>
                <Field title="Learner name or KNEC assessment number">
                  <input
                    aria-label="Learner name or KNEC assessment number"
                    autoComplete="off"
                    className="workspace-input w-full"
                    placeholder="Type student name or KNEC assessment number..."
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </Field>
                {query.length < 2 && (
                  <p className="text-xs text-slate-500">
                    Enter at least two characters to find a learner.
                  </p>
                )}
                {learners.loading && <ContentSkeleton rows={1} />}
                {learners.error && (
                  <RequestError
                    message={learners.error}
                    onRetry={learners.refresh}
                  />
                )}
                {learners.data && search.trim() === query && (
                  <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {learners.data.slice(0, 20).map((item) => (
                      <button
                        key={item.student.id}
                        type="button"
                        className="block w-full px-3 py-3 text-left hover:bg-sky-50 focus-visible:bg-sky-50 dark:hover:bg-sky-950/30 dark:focus-visible:bg-sky-950/30"
                        onClick={() => {
                          setSelected(item);
                          update("paidBy", item.guardian?.fullName || "");
                          setSearch("");
                          setQuery("");
                        }}
                      >
                        <span className="block text-sm font-semibold">
                          {fullName(item)}
                        </span>
                        <span className="mt-1 block text-xs text-slate-500">
                          {item.class.name} · KNEC:{" "}
                          {item.student.assessmentNumber || "Not assigned"}
                        </span>
                      </button>
                    ))}
                    {!learners.data.length && (
                      <p className="p-3 text-sm text-slate-500">
                        No matching learners.
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
          <section className="workspace-panel space-y-4 p-4">
            <h2 className="text-sm font-semibold">Payment details</h2>
            <div className="grid grid-cols-2 gap-3">
              <Field title="Academic year">
                <select
                  aria-label="Payment academic year"
                  className="workspace-input w-full"
                  value={year}
                  onChange={(event) => {
                    const y = Number(event.target.value);
                    setYear(y);
                    const choices = termsFor(y);
                    setTerm(
                      String(
                        (choices.find((t) => t.isCurrent) || choices[0])
                          ?.termNumber || "",
                      ),
                    );
                  }}
                >
                  {[
                    ...new Set<number>([
                      year,
                      ...options.terms.map((t) => t.year),
                    ]),
                  ]
                    .sort((a, b) => b - a)
                    .map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                </select>
              </Field>
              <Field title="Term">
                <select
                  aria-label="Payment term"
                  className="workspace-input w-full"
                  value={term}
                  onChange={(event) => setTerm(event.target.value)}
                >
                  {!terms.length ? (
                    <option value="">Not configured</option>
                  ) : (
                    <option value="">Select term</option>
                  )}
                  {terms.map((t) => (
                    <option key={t.id} value={t.termNumber}>
                      Term {t.termNumber}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field title="Amount paid (KES)">
                <input
                  aria-label="Amount paid (KES)"
                  required
                  type="number"
                  min="0.01"
                  max="99999999.99"
                  step="0.01"
                  placeholder="e.g. 5000"
                  className="workspace-input w-full"
                  value={form.amountPaid}
                  onChange={(event) => update("amountPaid", event.target.value)}
                />
              </Field>
              <Field title="Payment method">
                <select
                  aria-label="Payment method"
                  className="workspace-input w-full"
                  value={form.paymentMethod}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      paymentMethod: event.target.value as
                        "CASH" | "MANUAL_MPESA",
                      mpesaRefCode: "",
                    }))
                  }
                >
                  <option value="CASH">Cash</option>
                  <option value="MANUAL_MPESA">M-Pesa</option>
                </select>
              </Field>
              {form.paymentMethod === "MANUAL_MPESA" && (
                <div className="sm:col-span-2">
                  <Field title="M-Pesa transaction code">
                    <input
                      aria-label="M-Pesa transaction code"
                      required
                      maxLength={50}
                      autoComplete="off"
                      className="workspace-input w-full uppercase"
                      placeholder="Enter the transaction code"
                      value={form.mpesaRefCode}
                      onChange={(event) =>
                        update("mpesaRefCode", event.target.value)
                      }
                    />
                  </Field>
                  <p className="mt-1 text-xs text-slate-500">
                    Use the reference for the completed M-Pesa payment.
                  </p>
                </div>
              )}
              <Field title="Payer name">
                <input
                  aria-label="Payer name"
                  required
                  maxLength={100}
                  placeholder="e.g. Mary Kemboi"
                  className="workspace-input w-full"
                  value={form.paidBy}
                  onChange={(event) => update("paidBy", event.target.value)}
                />
              </Field>
              <Field title="Payment date (optional)">
                <input
                  aria-label="Payment date"
                  type="date"
                  className="workspace-input w-full"
                  value={form.paymentDate}
                  onChange={(event) =>
                    update("paymentDate", event.target.value)
                  }
                />
              </Field>
              <div className="sm:col-span-2">
                <Field title="Notes (optional)">
                  <textarea
                    aria-label="Payment notes"
                    rows={2}
                    maxLength={2000}
                    className="workspace-input w-full"
                    value={form.notes}
                    onChange={(event) => update("notes", event.target.value)}
                  />
                </Field>
              </div>
            </div>
          </section>
        </fieldset>
        <aside
          aria-label="Selected term balance"
          className="workspace-panel min-w-0 space-y-3 p-4 lg:sticky lg:top-4"
        >
          <h2 className="text-sm font-semibold">Selected term balance</h2>
          {!selected ? (
            <p className="text-sm text-slate-500">
              Choose a learner to review their fees and balance before recording
              payment.
            </p>
          ) : !term ? (
            <p className="text-sm text-amber-600">
              Configure an academic term before recording payment.
            </p>
          ) : (
            <>
              {account.loading && <ContentSkeleton layout="form" rows={1} />}
              {account.error && (
                <RequestError
                  message={account.error}
                  onRetry={account.refresh}
                />
              )}
              {account.data && (
                <>
                  <p className="text-xs text-slate-500">
                    {account.data.student.fullName} · {year} / Term {term}
                  </p>
                  <dl className="grid grid-cols-2 gap-3 text-xs">
                    {[
                      ["Expected term fee", "expectedAmount"],
                      ["Previous unpaid fees", "arrearsBroughtForward"],
                      ["Previous overpayment", "advanceBroughtForward"],
                      ["Paid this term", "paidAmount"],
                      ["Outstanding", "outstanding"],
                      ["Advance for next term", "advanceForNextTerm"],
                    ].map(([label, key]) => (
                      <div key={key} className="min-w-0">
                        <dt className="text-[10px] text-slate-500">{label}</dt>
                        <dd className="mt-1 break-words font-mono font-semibold">
                          {account.data.account[key] == null
                            ? "—"
                            : fmt(account.data.account[key])}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {!hasBill && (
                    <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                      <p>
                        No bill has been posted for this learner and term.
                        Review term billing before recording a payment.
                      </p>
                      <Link
                        className="font-semibold underline"
                        to={`/finance?${period}`}
                      >
                        Review term bills
                      </Link>
                    </div>
                  )}
                  {account.data.summary?.ledgerReconciles === false && (
                    <p role="alert" className="text-xs text-rose-600">
                      This account needs reconciliation. Ask the Head Teacher to
                      review it.
                    </p>
                  )}
                </>
              )}
            </>
          )}
          <Link
            to={history}
            className="inline-block text-xs font-semibold text-sky-600 dark:text-sky-400"
          >
            View payment history
          </Link>
        </aside>
        <div className="lg:col-start-1">
          <button
            type="submit"
            className="workspace-button-primary min-h-[44px] w-full sm:w-auto"
            disabled={
              busy ||
              !selected ||
              !hasBill ||
              account.loading ||
              Boolean(account.error) ||
              account.data?.summary?.ledgerReconciles === false
            }
          >
            {busy ? "Recording payment…" : "Confirm & Issue Official Receipt"}
          </button>
        </div>
      </form>
      <FeeReceiptModal
        receipt={receipt}
        school={options.school}
        onClose={() => setReceipt(null)}
      />
    </>
  );
}

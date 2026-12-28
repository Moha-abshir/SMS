import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  CalendarDays,
  History,
  Search,
  User,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "react-toastify";
import { WorkspaceHeader } from "../../components/WorkspaceHeader";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { RequestError } from "../../components/RequestError";
import { Modal } from "../../components/Modal";
import { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import {
  PaymentCarryForwardDialog,
  type PaymentCarryDetails,
} from "./PaymentCarryForwardDialog";
import { FeeReceiptModal } from "./FeeReceiptModal";
import { NonReversiblePaymentNotice } from "./NonReversiblePaymentNotice";
import { Field, fmt, readAuthUser, today } from "./FinanceWorkspaceParts";
const minor = (value: string) =>
  /^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN;
export function FeePaymentView() {
  const period = useApiResource<any>(
    "/api/finance/current-period",
    (v) =>
      typeof (v as any)?.id === "string" && Number.isInteger((v as any)?.year),
  );
  const actor = readAuthUser();
  const isBursar = (actor.roleName || actor.role) === "BURSAR";
  const [carryPayment, setCarryPayment] = useState<PaymentCarryDetails | null>(
    null,
  );
  const [showCarryPrompt, setShowCarryPrompt] = useState(false);
  const [mode, setMode] = useState<"parent" | "student">("parent");
  const [selectedStudentId, setSelectedStudentId] = useState<string>();
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [parent, setParent] = useState<any>(null),
    [result, setResult] = useState<any>(null),
    [receipt, setReceipt] = useState<any>(null);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const searchLabel =
    mode === "parent"
      ? "Parent name or phone"
      : "Student name or KNEC assessment number";
  const history = period.data
    ? `/finance?section=ledger&academicYear=${period.data.year}&termNumber=${period.data.termNumber}`
    : "/finance?section=ledger";
  const switchMode = (value: "parent" | "student") => {
    if (value === mode) return;
    setMode(value);
    setSearch("");
    setQuery("");
    setSelectedStudentId(undefined);
  };
  const lookup = useApiResource<any[]>(
    query.length >= 2 && !parent
      ? `/api/finance/${mode === "parent" ? "parents" : "learners"}?search=${encodeURIComponent(query)}`
      : null,
    (v) =>
      Array.isArray(v) &&
      v.every((p) =>
        mode === "parent"
          ? typeof p?.id === "string" && typeof p?.fullName === "string"
          : typeof p?.student?.id === "string" &&
            typeof p?.student?.firstName === "string" &&
            typeof p?.guardian?.id === "string" &&
            typeof p?.guardian?.fullName === "string",
      ),
  );
  return (
    <div className="workspace-page space-y-4">
      <WorkspaceHeader
        icon={Wallet}
        title="Record Fee Payment"
        description="Record a payment against linked learner accounts and issue a receipt for each learner."
      >
        <Link className="workspace-button-secondary" to="/learner-balances">
          Learner balances
        </Link>
      </WorkspaceHeader>
      {period.loading && <ContentSkeleton layout="form" rows={1} />}
      {period.error && (
        <RequestError message={period.error} onRetry={period.refresh} />
      )}
      {period.data && (
        <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,0.44fr)]">
          <section
            className="workspace-panel space-y-4 !p-4"
            aria-labelledby="payment-account"
          >
            <div>
              <h2 id="payment-account" className="text-sm font-semibold">
                {mode === "parent" ? "Find parent" : "Find student"}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Choose an account to see balances and enter payment amounts.
              </p>
            </div>
            <div
              role="group"
              aria-label="Search by"
              className="inline-flex w-full gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 sm:w-auto dark:border-slate-800 dark:bg-[#091326]"
            >
              {(
                [
                  ["parent", "Parent", Users],
                  ["student", "Student", User],
                ] as const
              ).map(([value, label, Icon]) => (
                <button
                  key={value}
                  type="button"
                  aria-label={
                    value === mode ? label : `Search for the ${value} instead`
                  }
                  aria-pressed={mode === value}
                  onClick={() => switchMode(value)}
                  className={`flex min-h-9 flex-1 items-center justify-center gap-2 rounded-md px-3 text-xs font-semibold ${
                    mode === value
                      ? "bg-white text-sky-700 shadow-sm dark:bg-[#162946] dark:text-sky-200"
                      : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#10213b]"
                  }`}
                >
                  <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
            <Field title={searchLabel}>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                />
                <input
                  aria-label={searchLabel}
                  maxLength={100}
                  autoComplete="off"
                  className="workspace-input w-full !pl-9"
                  placeholder={
                    mode === "parent"
                      ? "Enter a parent name or phone number"
                      : "Enter a student name, admission or KNEC number"
                  }
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </Field>
            {search.trim().length < 2 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enter at least two characters.
                {mode === "student" &&
                  " Choosing a student opens their linked parent’s account."}
              </p>
            )}
            {lookup.loading && <ContentSkeleton rows={1} />}
            {lookup.error && (
              <RequestError message={lookup.error} onRetry={lookup.refresh} />
            )}
            {lookup.data && query.length >= 2 && search.trim() === query && (
              <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {lookup.data.map((row) => {
                  const p = mode === "parent" ? row : row.guardian;
                  const student = mode === "student" ? row.student : null;
                  const name = student
                    ? [student.firstName, student.middleName, student.lastName]
                        .filter(Boolean)
                        .join(" ")
                    : p.fullName;
                  return (
                    <button
                      type="button"
                      key={student?.id || p.id}
                      className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left hover:bg-sky-50 focus-visible:bg-sky-50 dark:hover:bg-sky-950/30 dark:focus-visible:bg-sky-950/30"
                      onClick={() => {
                        setSelectedStudentId(student?.id);
                        if (student) {
                          setMode("parent");
                          setSearch(p.fullName);
                          setQuery(p.fullName);
                        }
                        setParent(p);
                      }}
                    >
                      <span className="min-w-0">
                        <span className="block break-words text-sm font-semibold">
                          {name}
                        </span>
                        <span className="mt-1 block break-words text-xs text-slate-500 dark:text-slate-400">
                          {student
                            ? `${row.class?.name || ""} · KNEC: ${student.assessmentNumber || "Not assigned"} · Parent: ${p.fullName}`
                            : `${p.phone} · ${p.childCount} linked ${p.childCount === 1 ? "learner" : "learners"}`}
                        </span>
                      </span>
                      <ArrowRight
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
                      />
                    </button>
                  );
                })}
                {!lookup.data.length && (
                  <p className="p-3 text-sm text-slate-500">
                    No matching {mode === "parent" ? "parent" : "student"}{" "}
                    found.
                  </p>
                )}
              </div>
            )}
          </section>
          <section
            className="workspace-panel space-y-3 !p-4"
            aria-labelledby="payment-period"
          >
            <div className="flex items-start gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700 dark:bg-[#102c4c] dark:text-sky-300">
                <CalendarDays aria-hidden="true" className="h-4 w-4" />
              </span>
              <div>
                <h2
                  id="payment-period"
                  className="text-xs font-medium text-slate-500 dark:text-slate-400"
                >
                  Current school period
                </h2>
                <p className="mt-0.5 text-sm font-semibold">
                  Term {period.data.termNumber} · {period.data.year}
                </p>
              </div>
            </div>
            <p className="border-t border-slate-200 pt-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
              Payments clear the oldest unpaid fees first. Any amount paid above the current balance automatically carries forward as credit to the next term.
            </p>
            <Link
              className="inline-flex min-h-9 items-center gap-2 text-xs font-semibold text-sky-700 hover:underline dark:text-sky-300"
              to={history}
            >
              <History aria-hidden="true" className="h-4 w-4" />
              Payment history
            </Link>
          </section>
        </div>
      )}
      {result && (
        <section className="workspace-panel space-y-3 p-4">
          <h2 className="text-sm font-semibold">Separate learner receipts</h2>
          <p className="text-xs text-slate-500">
            {result.parentName} · Total received {fmt(result.amount)}
          </p>
          {!!carryPayment?.carryForwardOptions.length && (
            <button
              type="button"
              className="workspace-button-secondary"
              onClick={() => setShowCarryPrompt(true)}
            >
              Request carry-forward
            </button>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {result.receipts.map((r: any) => (
              <article
                key={r.id}
                className="min-w-0 space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
              >
                <p className="text-sm font-semibold">{r.studentName}</p>
                <p className="break-words text-xs text-slate-500">
                  {r.receiptNumber} · {fmt(r.amountPaid)}
                </p>
                <button
                  type="button"
                  className="workspace-button-secondary"
                  onClick={() => setReceipt(r)}
                >
                  View receipt for {r.studentName}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      {parent && (
        <ParentPaymentModal
          parent={parent}
          selectedStudentId={selectedStudentId}
          close={() => setParent(null)}
          completed={(value) => {
            setResult(value);
            const canRequest =
              isBursar &&
              Array.isArray(value.carryForwardOptions) &&
              value.carryForwardOptions.length > 0;
            setCarryPayment(canRequest ? value : null);
            setShowCarryPrompt(false);
            setParent(null);
            setSearch("");
            setQuery("");
          }}
        />
      )}
      {carryPayment && showCarryPrompt && (
        <PaymentCarryForwardDialog
          payment={carryPayment}
          close={() => setShowCarryPrompt(false)}
          updateOptions={(options) => {
            setCarryPayment({ ...carryPayment, carryForwardOptions: options });
          }}
        />
      )}
      <FeeReceiptModal
        receipt={receipt}
        school={period.data}
        onClose={() => setReceipt(null)}
      />
    </div>
  );
}
function ParentPaymentModal({
  parent,
  selectedStudentId,
  close,
  completed,
}: {
  parent: any;
  selectedStudentId?: string;
  close: () => void;
  completed: (v: any) => void;
}) {
  const context = useApiResource<any>(
    `/api/finance/parents/${parent.id}/payment-context`,
    (v) =>
      (v as any)?.parent?.id === parent.id &&
      typeof (v as any)?.term?.id === "string" &&
      Array.isArray((v as any)?.children) &&
      (!selectedStudentId ||
        (v as any).children.some((c: any) => c.id === selectedStudentId)) &&
      (v as any).children.every(
        (c: any) =>
          typeof c.id === "string" && typeof c.maxPayable === "string",
      ),
  );
  const [amounts, setAmounts] = useState<Record<string, string>>({}),
    [method, setMethod] = useState("CASH"),
    [reference, setReference] = useState(""),
    [date, setDate] = useState(today),
    [notes, setNotes] = useState(""),
    [busy, setBusy] = useState(false);
  const actor = readAuthUser();
  const journal = `finance-parent-payment-attempt:${actor.id}`,
    legacyJournal = `finance-payment-attempt:${actor.id}`;
  const [unresolved, setUnresolved] = useState(() =>
    Boolean(
      sessionStorage.getItem(journal) || sessionStorage.getItem(legacyJournal),
    ),
  );
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const submitting = useRef(false);
  const children = [...(context.data?.children || [])].sort(
    (a, b) =>
      Number(b.id === selectedStudentId) - Number(a.id === selectedStudentId),
  );
  const invalid = children.some((c: any) => {
    const value = amounts[c.id];
    return (
      value !== undefined &&
      value !== "" &&
      (!Number.isSafeInteger(minor(value)) ||
        minor(value) < 0 ||
        minor(value) > 9999999999)
    );
  });
  const missingRef = method === "MANUAL_MPESA" && !reference.trim();
  const payableChildren = children.filter(
    (c: any) => c.recordsConsistent !== false && c.balanceComplete !== false && Number(c.maxPayable) > 0,
  );
  const fillAllBalances = () => {
    setAmounts((current) => {
      const next = { ...current };
      for (const c of payableChildren) next[c.id] = c.maxPayable;
      return next;
    });
  };
  const entries = children
    .filter((c: any) => minor(amounts[c.id] || "0") > 0)
    .map((c: any) => ({
      studentId: c.id,
      amountPaid: (minor(amounts[c.id]) / 100).toFixed(2),
    }))
    .sort((a: any, b: any) => a.studentId.localeCompare(b.studentId));
  const total = entries.reduce(
    (sum: number, e: any) => sum + minor(e.amountPaid),
    0,
  );
  const history = context.data
    ? `/finance?section=ledger&academicYear=${context.data.term.year}&termNumber=${context.data.term.termNumber}`
    : "/finance?section=ledger";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      submitting.current ||
      invalid ||
      missingRef ||
      !entries.length ||
      !context.data ||
      !date
    )
      return;
    submitting.current = true;
    setBusy(true);
    try {
      if (sessionStorage.getItem(legacyJournal))
        throw new Error(
          "An earlier payment needs review in payment history before a new payment is started.",
        );
      const payload = {
        parentId: parent.id,
        currentTermId: context.data.term.id,
        entries,
        paymentMethod: method,
        mpesaRefCode:
          method === "MANUAL_MPESA"
            ? reference.trim().toUpperCase()
            : undefined,
        paymentDate: `${date}T12:00:00+03:00`,
        notes: notes.trim() || undefined,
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
      const stored = sessionStorage.getItem(journal);
      if (stored) {
        try {
          attempt = JSON.parse(stored);
        } catch {
          throw new Error(
            "The pending payment needs review in payment history.",
          );
        }
      }
      if (
        attempt &&
        (attempt.signature !== signature || typeof attempt.key !== "string")
      )
        throw new Error(
          "A previous payment may have been recorded. Retry its original parent, learner amounts and method, or check payment history.",
        );
      if (!attempt) {
        attempt = { signature, key: crypto.randomUUID() };
        sessionStorage.setItem(journal, JSON.stringify(attempt));
      }
      const response = await apiClient.post("/api/finance/parent-payments", {
        ...payload,
        requestKey: attempt.key,
      });
      const value = response.data?.data;
      if (
        response.data?.success !== true ||
        value?.parentId !== parent.id ||
        value?.term?.id !== payload.currentTermId ||
        minor(String(value.amount)) !== total ||
        !Array.isArray(value.receipts) ||
        value.receipts.length !== entries.length ||
        new Set(value.receipts.map((r: any) => r.studentId)).size !==
          entries.length ||
        value.receipts.some((r: any) => {
          const entry = entries.find((e: any) => e.studentId === r.studentId);
          return (
            !entry ||
            typeof r.id !== "string" ||
            typeof r.receiptNumber !== "string" ||
            minor(String(r.amountPaid)) !== minor(entry.amountPaid) ||
            r.paymentMethod !== method ||
            !r.paymentDate ||
            new Date(r.paymentDate).getTime() !==
              new Date(payload.paymentDate).getTime() ||
            !Array.isArray(r.allocations) ||
            !r.allocations.length ||
            r.allocations.some(
              (a: any) =>
                !Number.isInteger(a.year) ||
                ![1, 2, 3].includes(a.termNumber) ||
                !(minor(String(a.amount)) > 0),
            ) ||
            r.allocations.reduce(
              (sum: number, a: any) => sum + minor(String(a.amount)),
              0,
            ) !== minor(entry.amountPaid) ||
            (method === "MANUAL_MPESA" &&
              r.mpesaRefCode !== payload.mpesaRefCode)
          );
        })
      )
        throw new Error(
          "The receipts could not be verified. Check payment history or retry the same details.",
        );
      sessionStorage.removeItem(journal);
      setUnresolved(false);
      completed(value);
      toast.success(
        "Payment recorded. A separate receipt has been issued for each learner.",
      );
    } catch (error: any) {
      if (
        error.response?.status >= 400 &&
        error.response.status < 500 &&
        ![408, 429].includes(error.response.status)
      )
        sessionStorage.removeItem(journal);
      setUnresolved(
        Boolean(
          sessionStorage.getItem(journal) ||
            sessionStorage.getItem(legacyJournal),
        ),
      );
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Payment outcome is unconfirmed. Retry the same details.",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      isOpen
      preventClose={busy}
      onClose={() => {
        if (!busy) close();
      }}
      title="Parent fee payment"
      maxWidth="max-w-4xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-100 bg-sky-50/60 p-3 dark:border-[#1a3556] dark:bg-[#10213b]">
        <div className="min-w-0">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Linked payer
          </p>
          <p className="break-words text-sm font-semibold">{parent.fullName}</p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {parent.phone}
          </p>
        </div>
        {context.data && (
          <p className="rounded-md bg-white px-2.5 py-1.5 text-xs font-semibold dark:bg-[#091326]">
            Term {context.data.term.termNumber} · {context.data.term.year}
          </p>
        )}
      </div>
      {context.loading && <ContentSkeleton layout="form" rows={2} />}
      {context.error && (
        <RequestError message={context.error} onRetry={context.refresh} />
      )}
      {unresolved && (
        <div
          role="alert"
          className="space-y-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
        >
          <p>
            A payment attempt is unresolved. Retry the same details to use the
            same request key. Check history before changing the parent or
            learner amounts.
          </p>
          <Link className="font-semibold underline" to={history}>
            Check payment history
          </Link>
          <button
            type="button"
            disabled={busy}
            className="workspace-button-secondary"
            onClick={() => setConfirmResetOpen(true)}
          >
            Start a new payment after review
          </button>
        </div>
      )}
      {context.data && !children.length && (
        <RequestError
          message="No eligible learner accounts were found for this parent. Refresh the family details or choose another parent."
          onRetry={context.refresh}
        />
      )}
      {context.data && children.length > 0 && (
        <form
          onSubmit={submit}
          className="grid items-start gap-4 md:grid-cols-[minmax(0,1.22fr)_minmax(0,1fr)]"
        >
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <legend className="mb-1 text-sm font-semibold">
              Learner allocations
            </legend>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enter an amount for each learner. You can also pay in advance even when the current term balance is KES 0.00.
              </p>
              {payableChildren.length > 1 && (
                <button
                  type="button"
                  className="workspace-button-secondary !min-h-8 !px-2.5 !py-1 !text-[11px]"
                  onClick={fillAllBalances}
                >
                  Pay all in full
                </button>
              )}
            </div>
            {children.map((child: any) => {
              const entered = minor(amounts[child.id] || "0"),
                maxPay = minor(child.maxPayable),
                previous = minor(child.previousBalance),
                towardPrevious = Math.min(Math.max(entered || 0, 0), previous),
                creditExtra = entered > maxPay ? entered - maxPay : 0;
              return (
                <article
                  key={child.id}
                  className="min-w-0 space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">
                        {child.learnerName}
                      </h3>
                      {child.id === selectedStudentId && (
                        <p className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                          Selected student
                        </p>
                      )}
                      <p className="text-xs text-slate-500">
                        {child.className} · KNEC:{" "}
                        {child.assessmentNumber || "Not assigned"}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {Number(child.maxPayable) > 0 && child.recordsConsistent !== false && (
                        <button
                          type="button"
                          className="workspace-button-secondary !min-h-7 !px-2 !py-0.5 !text-[11px]"
                          onClick={() =>
                            setAmounts((current) => ({
                              ...current,
                              [child.id]: child.maxPayable,
                            }))
                          }
                        >
                          Pay full
                        </button>
                      )}
                      {child.fullYearPayable &&
                        Number(child.fullYearPayable) > Number(child.maxPayable) &&
                        child.recordsConsistent !== false && (
                          <button
                            type="button"
                            className="workspace-button-secondary !min-h-7 !px-2 !py-0.5 !text-[11px]"
                            onClick={() =>
                              setAmounts((current) => ({
                                ...current,
                                [child.id]: child.fullYearPayable,
                              }))
                            }
                          >
                            Pay full year ({fmt(child.fullYearPayable)})
                          </button>
                        )}
                    </div>
                  </div>
                  {Number(child.advanceForNextTerm) > 0 && (
                    <p className="inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/45 dark:text-emerald-300">
                      Advance credit available: {fmt(child.advanceForNextTerm)}
                    </p>
                  )}
                  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {[
                      ["Previous term fees remaining", child.previousBalance],
                      ["Current fees remaining", child.currentBalance],
                      ["Total outstanding", child.outstanding],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-[10px] text-slate-500">{label}</dt>
                        <dd className="mt-1 break-words text-xs font-semibold tabular-nums">
                          {fmt(value)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <Field title={`Amount for ${child.learnerName} (KES)`}>
                    <input
                      aria-label={`Amount for ${child.learnerName} (KES)`}
                      type="number"
                      min="0"
                      max="99999999.99"
                      step="0.01"
                      inputMode="decimal"
                      className="workspace-input w-full tabular-nums"
                      placeholder="0.00"
                      disabled={
                        child.recordsConsistent === false ||
                        child.balanceComplete === false
                      }
                      value={amounts[child.id] || ""}
                      onChange={(e) =>
                        setAmounts((current) => ({
                          ...current,
                          [child.id]: e.target.value,
                        }))
                      }
                    />
                  </Field>
                  {creditExtra > 0 && (
                    <p role="status" className="rounded-md bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950/45 dark:text-emerald-300">
                      {maxPay === 0
                        ? `Advance payment of ${fmt(creditExtra / 100)} will be credited toward upcoming terms.`
                        : `Includes ${fmt(creditExtra / 100)} overpayment credit carried forward to next term.`}
                    </p>
                  )}
                  {entered > 0 && (
                    <p className="text-xs text-slate-500">
                      To previous fees: {fmt(towardPrevious / 100)} · To current
                      fees: {fmt(Math.max(0, Math.min(entered, maxPay) - towardPrevious) / 100)}
                    </p>
                  )}

                  {child.recordsConsistent === false && (
                    <p role="alert" className="text-xs text-rose-600">
                      This account needs reconciliation before accepting
                      payment.
                    </p>
                  )}
                </article>
              );
            })}
          </fieldset>
          <div className="min-w-0 space-y-3 md:sticky md:top-0">
            <fieldset
              disabled={busy}
              className="min-w-0 space-y-3 rounded-lg border border-slate-200 px-3 pb-3 dark:border-slate-800"
            >
              <legend className="px-1 text-sm font-semibold">
                Payment details
              </legend>
              <Field title="Payment method">
                <select
                  aria-label="Payment method"
                  className="workspace-input w-full"
                  value={method}
                  onChange={(e) => {
                    setMethod(e.target.value);
                    setReference("");
                  }}
                >
                  <option value="CASH">Cash</option>
                  <option value="MANUAL_MPESA">M-Pesa</option>
                </select>
              </Field>
              {method === "MANUAL_MPESA" && (
                <Field title="M-Pesa transaction code">
                  <input
                    aria-label="M-Pesa transaction code"
                    required
                    maxLength={50}
                    className="workspace-input w-full uppercase"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </Field>
              )}
              <Field title="Payment date">
                <input
                  aria-label="Payment date"
                  required
                  type="date"
                  max={today()}
                  className="workspace-input w-full"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </Field>
              <Field title="Notes (optional)">
                <input
                  aria-label="Payment notes"
                  maxLength={2000}
                  className="workspace-input w-full"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </Field>
            </fieldset>
            <div className="space-y-3 rounded-lg border border-sky-100 bg-sky-50/70 p-3 dark:border-[#1a3556] dark:bg-[#10213b]">
              <div aria-live="polite">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Total payment:
                </p>
                <p className="text-lg font-bold tracking-tight tabular-nums">
                  {fmt(total / 100)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {entries.length}{" "}
                  {entries.length === 1
                    ? "separate receipt"
                    : "separate receipts"}
                </p>
              </div>
              <NonReversiblePaymentNotice />
              <button
                type="submit"
                className="workspace-button-primary min-h-[44px] w-full"
                disabled={
                  busy ||
                  invalid ||
                  !entries.length ||
                  !date ||
                  date > today() ||
                  entries.some(
                    (e: any) =>
                      children.find((c: any) => c.id === e.studentId)
                        ?.recordsConsistent === false,
                  )
                }
              >
                {busy
                  ? "Recording payment…"
                  : "Confirm payment & issue receipts"}
              </button>
            </div>
          </div>
        </form>
      )}
      <Modal
        isOpen={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        title="Start a new payment?"
        maxWidth="max-w-md"
      >
        <div className="space-y-4 text-sm">
          <p className="text-slate-600 dark:text-slate-300">
            Have you checked payment history and confirmed that the previous attempt was not recorded?
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="workspace-button-secondary"
              onClick={() => setConfirmResetOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="workspace-button-primary"
              onClick={() => {
                sessionStorage.removeItem(journal);
                sessionStorage.removeItem(legacyJournal);
                setUnresolved(false);
                setConfirmResetOpen(false);
              }}
            >
              Yes, start new payment
            </button>
          </div>
        </div>
      </Modal>
    </Modal>
  );
}

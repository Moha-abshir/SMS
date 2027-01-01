import React, { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, MessageSquare, Printer } from "lucide-react";
import { Link } from "react-router-dom";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { Modal } from "../../components/Modal";
import { RequestError } from "../../components/RequestError";
import { useApiResource } from "../../hooks/useApiResource";
import { printElement } from "../../lib/printElement";
import { Field, fmt, Pager, readAuthUser, State } from "./FinanceWorkspaceParts";
import { Statement } from "./StatementHistoryPanel";
import { FeeReminderDialog } from "./FeeReminderDialog";

const outstandingFeesApi = "/api/bursar/outstanding-fees";
const endpoint = `${outstandingFeesApi}/classes`;
const labels = {
  full: "Paid in full",
  partial: "Partially paid",
  unpaid: "No payment",
  review: "Needs review",
} as const;
type PaymentStatus = keyof typeof labels;
const statuses = Object.keys(labels) as PaymentStatus[];
const statusColors: Record<PaymentStatus, string> = {
  full: "text-emerald-700 dark:text-emerald-300",
  partial: "text-sky-700 dark:text-sky-300",
  unpaid: "text-rose-700 dark:text-rose-300",
  review: "text-amber-700 dark:text-amber-300",
};
const muted = "text-slate-600 dark:text-slate-400";
const percent = new Intl.NumberFormat("en-KE", {
  style: "percent",
  maximumFractionDigits: 1,
});
const rosterBalance = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

type Period = { id: string; year: number; termNumber: number; schoolName?: string };
type LearnerFilter = PaymentStatus | "all";
type ClassFees = Record<PaymentStatus, number> & {
  id: string;
  name: string;
  learners: number;
  withPayment: number;
  collected: string;
};
type Summary = {
  period: Period;
  classes: ClassFees[];
  collected: string;
  expected: string;
  missingRates: number;
};
type LearnerFees = {
  id: string;
  classId: string;
  learnerName: string;
  assessmentNumber: string | null;
  paid: string;
  outstanding: string;
  postedClosingBalance: string;
  paymentStatus: PaymentStatus;
  recordsConsistent: boolean;
  balanceComplete: boolean;
  carryApproved: boolean;
};
type LearnerPage = {
  items: LearnerFees[];
  total: number;
  classId: string;
  paymentStatus: LearnerFilter;
  period: Period;
};
type LearnerPrintList = Pick<LearnerPage, "classId" | "paymentStatus" | "period"> & {
  items: { id: string; learnerName: string; outstanding: string; needsReview: boolean }[];
};
type CarriedLearnerPage = {
  items: {
    id: string;
    className: string;
    learnerName: string;
    sourceYear?: number;
    sourceTerm?: number;
    approvedAmount: string;
    remainingAmount: string;
  }[];
  total: number;
  period: Period;
};

export function OutstandingFeesPanel({ school }: { school?: Record<string, any> | null } = {}) {
  const auth = readAuthUser();
  const role = auth.roleName || auth.role;
  const canSendReminders =
    role === "BURSAR" ||
    role === "HEAD_TEACHER" ||
    Boolean(auth.delegatedPermissions?.includes("parent_sms:send"));
  const resource = useApiResource<Summary>(endpoint, (value) => {
    const summary = value as Summary;
    return Array.isArray(summary?.classes) && typeof summary.period?.id === "string" &&
      typeof summary.expected === "string" && Number.isInteger(summary.missingRates);
  });
  const [selected, setSelected] = useState<ClassFees | "carry-forward" | null>(null);
  const [showReminders, setShowReminders] = useState(false);
  const refreshSummary = () => {
    setSelected(null);
    resource.refresh();
  };
  const summary = resource.data;
  const totals = summary?.classes.reduce(
    (sum, row) => ({
      learners: sum.learners + row.learners,
      withPayment: sum.withPayment + row.withPayment,
      unpaid: sum.unpaid + row.unpaid,
    }),
    { learners: 0, withPayment: 0, unpaid: 0 },
  );

  return (
    <State resource={resource} skeleton={<ContentSkeleton stats={4} />}>
      {summary && totals && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Class collections</h2>
            <div className="flex flex-wrap items-center gap-2">
              {canSendReminders && (
                <button
                  type="button"
                  className="workspace-button-secondary !min-h-8 gap-1.5 !px-2.5 !py-1"
                  onClick={() => setShowReminders(true)}
                >
                  <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                  Send fee reminders
                </button>
              )}
              <span className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${muted}`}>
                <CalendarDays aria-hidden="true" className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                Term {summary.period.termNumber} · {summary.period.year}
              </span>
            </div>
          </div>
          <dl className="workspace-panel grid grid-cols-2 gap-3 !p-3 sm:grid-cols-4 sm:!px-4">
            <div className="min-w-0">
              <dt className={`text-xs ${muted}`}>Expected this term</dt>
              <dd className="mt-1 break-words text-base font-semibold tabular-nums lg:text-lg">
                {summary.missingRates > 0 && summary.missingRates === totals.learners
                  ? "—"
                  : fmt(summary.expected)}
              </dd>
              {summary.missingRates > 0 && (
                <dd className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                  {summary.missingRates} {summary.missingRates === 1 ? "learner" : "learners"} missing a fee rate
                </dd>
              )}
            </div>
            <div className="min-w-0">
              <dt className={`text-xs ${muted}`}>Total collected</dt>
              <dd className="mt-1 break-words text-base font-semibold tabular-nums lg:text-lg">{fmt(summary.collected)}</dd>
            </div>
            <div>
              <dt className={`text-xs ${muted}`}>Learners who paid</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">
                {totals.withPayment}<span className={`text-xs ${muted}`}> / {totals.learners}</span>
              </dd>
            </div>
            <div>
              <dt className={`text-xs ${muted}`}>Learners with no payment</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{totals.unpaid}</dd>
            </div>
          </dl>

          <section aria-labelledby="incoming-fee-heading" className="workspace-panel flex flex-wrap items-center justify-between gap-3 !p-3 sm:!px-4">
            <div>
              <h2 id="incoming-fee-heading" className="text-sm font-semibold">Previous-term carry-forwards</h2>
              <p className={`mt-1 text-xs ${muted}`}>
                Unpaid balances approved to carry from earlier terms into Term {summary.period.termNumber}, {summary.period.year}.
              </p>
            </div>
            <button type="button" className="workspace-button-secondary !min-h-9 gap-1.5" aria-haspopup="dialog" onClick={() => setSelected("carry-forward")}>
              View carried-forward learners <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </section>

          <ul aria-label="Class fee summaries" className="workspace-panel divide-y divide-slate-200 overflow-hidden !p-0 dark:divide-slate-800">
            {summary.classes.map((row) => (
              <li key={row.id} className="grid grid-cols-2 items-start gap-x-3 gap-y-2 px-3 py-3 sm:px-4 lg:grid-cols-[minmax(5rem,1fr)_minmax(10rem,2fr)_minmax(7rem,1fr)_minmax(5rem,1fr)_auto] lg:items-center">
                <div>
                  <h3 className="text-sm font-semibold">{row.name}</h3>
                  <p className={`text-xs ${muted}`}>{row.learners} {row.learners === 1 ? "learner" : "learners"}</p>
                </div>
                <dl className="col-span-2 row-start-2 flex flex-wrap gap-x-3 gap-y-1 text-xs lg:col-span-1 lg:row-auto">
                  {statuses.filter((status) => status !== "review" || row.review > 0).map((status) => (
                    <div key={status} className="inline-flex flex-row-reverse gap-1">
                      <dt className={muted}>{labels[status]}</dt>
                      <dd className={`font-semibold tabular-nums ${statusColors[status]}`}>{row[status]}</dd>
                    </div>
                  ))}
                </dl>
                <div className="text-right lg:text-left">
                  <p className="break-words text-sm font-semibold tabular-nums">{fmt(row.collected)}</p>
                  <p className={`text-xs ${muted}`}>Collected</p>
                </div>
                <div>
                  <p className="text-sm font-semibold tabular-nums">
                    {row.learners ? percent.format(row.withPayment / row.learners) : "—"}
                  </p>
                  <p className={`text-xs ${muted}`}>{row.withPayment} {row.withPayment === 1 ? "learner" : "learners"} paid</p>
                </div>
                <button
                  type="button"
                  className="workspace-button-secondary !min-h-9 justify-self-end gap-1.5"
                  aria-label={`View learners in ${row.name}`}
                  aria-haspopup="dialog"
                  onClick={() => setSelected(row)}
                >
                  View learners <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
            {!summary.classes.length && <li className={`p-4 text-sm ${muted}`}>No classes are available.</li>}
          </ul>
          <p className={`text-xs ${muted}`}>
            Expected fees cover this term only. Collections include all payments recorded this term for active learners. Paid in full includes clearing earlier fees.
          </p>

          <Modal
            isOpen={Boolean(selected)}
            onClose={() => setSelected(null)}
            title={selected === "carry-forward" ? "Previous-term carry-forwards" : selected ? `${selected.name} fee payments` : undefined}
            maxWidth="max-w-2xl"
            drawer
          >
            {selected === "carry-forward" ? (
              <CarriedLearners period={summary.period} refreshSummary={refreshSummary} />
            ) : selected && (
              <ClassLearners
                key={selected.id}
                grade={selected}
                period={summary.period}
                school={school}
                refreshSummary={refreshSummary}
              />
            )}
          </Modal>
          {showReminders && (
            <FeeReminderDialog
              classes={summary.classes}
              onClose={() => setShowReminders(false)}
            />
          )}
        </div>
      )}
    </State>
  );
}

function CarriedLearners({ period, refreshSummary }: { period: Period; refreshSummary: () => void }) {
  const [page, setPage] = useState(0);
  const params = new URLSearchParams({ currentTermId: period.id, offset: String(page * 25) });
  const resource = useApiResource<CarriedLearnerPage>(`${outstandingFeesApi}/carry-forward?${params}`, (value) => {
    const data = value as CarriedLearnerPage;
    return Array.isArray(data?.items) && data.period?.id === period.id;
  });

  return (
    <div className="space-y-3">
      <p className={`text-xs ${muted}`}>
        Approved balances due in Term {period.termNumber} · {period.year}
      </p>
      {resource.error ? (
        <div className="space-y-2">
          <RequestError message={resource.error} onRetry={resource.refresh} />
          <button type="button" className="workspace-button-secondary" onClick={refreshSummary}>Refresh class summary</button>
        </div>
      ) : (
        <State resource={resource} skeleton={<ContentSkeleton rows={4} />}>
          <ul aria-label="Learners with carried-forward balances" className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {resource.data?.items.map((row) => (
              <li key={row.id} className="grid gap-2 px-3 py-2.5 sm:grid-cols-2 sm:items-center">
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-semibold">{row.learnerName}</h3>
                  <p className={`text-xs ${muted}`}>
                    {row.className}
                    {row.sourceTerm && row.sourceYear ? ` · From Term ${row.sourceTerm}, ${row.sourceYear}` : ""}
                  </p>
                </div>
                <dl className="grid grid-cols-2 gap-2 sm:text-right">
                  <div>
                    <dt className={`text-[11px] ${muted}`}>Approved to carry</dt>
                    <dd className="break-words text-xs font-medium tabular-nums">{fmt(row.approvedAmount)}</dd>
                  </div>
                  <div>
                    <dt className={`text-[11px] ${muted}`}>Carried balance left</dt>
                    <dd className="break-words text-xs font-semibold tabular-nums">{fmt(row.remainingAmount)}</dd>
                  </div>
                </dl>
              </li>
            ))}
            {!resource.data?.items.length && (
              <li className={`p-4 text-sm ${muted}`}>No unpaid balances were carried forward into Term {period.termNumber}, {period.year}.</li>
            )}
          </ul>
          {(page > 0 || (resource.data?.total ?? 0) > 25) && (
            <Pager resource={resource} page={page} setPage={setPage} />
          )}
        </State>
      )}
    </div>
  );
}

function ClassLearners({ grade, period, school, refreshSummary }: {
  grade: ClassFees;
  period: Period;
  school?: Record<string, any> | null;
  refreshSummary: () => void;
}) {
  const auth = readAuthUser();
  const role = auth.roleName || auth.role;
  const canViewFinance =
    role === "BURSAR" ||
    role === "HEAD_TEACHER" ||
    Boolean(auth.delegatedPermissions?.includes("finance:view"));
  const canRecordPayment =
    role === "BURSAR" ||
    role === "HEAD_TEACHER" ||
    Boolean(auth.delegatedPermissions?.includes("finance:record_payment"));
  const [filter, setFilter] = useState<LearnerFilter>("all");
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState(false);
  const [statementStudentId, setStatementStudentId] = useState<string | null>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const params = new URLSearchParams({
    currentTermId: period.id,
    paymentStatus: filter,
    offset: String(page * 25),
  });
  const resource = useApiResource<LearnerPage>(`${endpoint}/${grade.id}?${params}`, (value) => {
    const data = value as LearnerPage;
    return Array.isArray(data?.items) && data.period?.id === period.id &&
      data.classId === grade.id && data.paymentStatus === filter &&
      data.items.every((item) => item.classId === grade.id && statuses.includes(item.paymentStatus));
  });

  if (preview) {
    return (
      <ClassLearnerPrintPreview
        grade={grade}
        period={period}
        filter={filter}
        refreshSummary={refreshSummary}
        onBack={() => {
          setPreview(false);
          requestAnimationFrame(() => previewButton.current?.focus());
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <Field title="Payment status">
          <select
            className="workspace-input w-full"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as typeof filter);
              setPage(0);
            }}
          >
            <option value="all">All learners ({grade.learners})</option>
            {statuses.map((status) => (
              <option key={status} value={status}>{labels[status]} ({grade[status]})</option>
            ))}
          </select>
        </Field>
        <div className="flex flex-wrap gap-2">
          {canViewFinance && (
            <Link className="workspace-button-secondary !min-h-9" to={`/learner-balances?${new URLSearchParams({ classId: grade.id })}`}>
              Open learner balances
            </Link>
          )}
          <button
            ref={previewButton}
            type="button"
            className="workspace-button-secondary !min-h-9 gap-1.5"
            disabled={!resource.data?.total}
            onClick={() => setPreview(true)}
          >
            <Printer aria-hidden="true" className="h-3.5 w-3.5" /> Print learner list
          </button>
        </div>
      </div>
      <p className={`text-xs ${muted}`}>
        Term {period.termNumber} · {period.year}. Outstanding balances include unpaid fees from earlier terms.
      </p>

      {resource.error && (
        <div className="space-y-2">
          <RequestError message={resource.error} onRetry={resource.refresh} />
          <button type="button" className="workspace-button-secondary" onClick={refreshSummary}>Refresh class summary</button>
        </div>
      )}
      {!resource.error && (
        <State resource={resource} skeleton={<ContentSkeleton rows={4} />}>
          <ul aria-label={`${grade.name} learners`} className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {resource.data?.items.map((row) => (
              <li key={row.id} className="grid gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-semibold">{row.learnerName}</h3>
                  <p className={`text-xs ${muted}`}>{row.assessmentNumber ? `KNEC ${row.assessmentNumber}` : "KNEC not assigned"}</p>
                  <p className={`mt-1 text-xs font-medium ${statusColors[row.paymentStatus]}`}>
                    {labels[row.paymentStatus]}
                    {row.paymentStatus === "review" && (row.recordsConsistent === false ? " · Reconciliation needed" : " · Fee rate missing")}
                  </p>
                  {row.carryApproved && Number(row.outstanding) > 0 && Number(row.postedClosingBalance) >= Number(row.outstanding) && (
                    <p className="mt-1 text-xs font-medium text-sky-700 dark:text-sky-300">Carry-forward approved</p>
                  )}
                </div>
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-1 sm:text-right">
                  <div>
                    <dt className={`text-[11px] ${muted}`}>Paid this term</dt>
                    <dd className="break-words text-xs font-medium tabular-nums">{fmt(row.paid)}</dd>
                  </div>
                  <div>
                    <dt className={`text-[11px] ${muted}`}>{row.paymentStatus === "review" ? "Recorded outstanding" : "Total outstanding"}</dt>
                    <dd className="break-words text-xs font-semibold tabular-nums">{fmt(row.outstanding)}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap gap-1.5 sm:col-span-2">
                  <button
                    type="button"
                    className="workspace-button-secondary !min-h-8 !px-2.5 !py-1 !text-xs"
                    onClick={() => setStatementStudentId(row.id)}
                  >
                    Statement
                  </button>
                  {canRecordPayment && Number(row.outstanding) > 0 && (
                    <Link
                      to="/fee-payments"
                      className="workspace-button-secondary !min-h-8 !px-2.5 !py-1 !text-xs"
                    >
                      Pay
                    </Link>
                  )}
                </div>
              </li>
            ))}
            {!resource.data?.items.length && <li className={`p-4 text-sm ${muted}`}>No learners match this payment status.</li>}
          </ul>
          {(page > 0 || (resource.data?.total ?? 0) > 25) && (
            <Pager resource={resource} page={page} setPage={setPage} />
          )}
        </State>
      )}
      {statementStudentId && (
        <Statement
          student={statementStudentId}
          period={`academicYear=${period.year}&termNumber=${period.termNumber}`}
          school={school || { schoolName: period.schoolName }}
          close={() => setStatementStudentId(null)}
        />
      )}
    </div>
  );
}

function ClassLearnerPrintPreview({ grade, period, filter, onBack, refreshSummary }: {
  grade: ClassFees;
  period: Period;
  filter: LearnerFilter;
  onBack: () => void;
  refreshSummary: () => void;
}) {
  const previewRef = useRef<HTMLElement>(null);
  const printId = useId();
  const category = filter === "all" ? "All learners" : labels[filter];
  const params = new URLSearchParams({ currentTermId: period.id, paymentStatus: filter });
  const resource = useApiResource<LearnerPrintList>(`${endpoint}/${grade.id}/print-list?${params}`, (value) => {
    const data = value as LearnerPrintList;
    return Array.isArray(data?.items) && data.period?.id === period.id &&
      data.classId === grade.id && data.paymentStatus === filter &&
      data.items.every((item) => typeof item?.id === "string" && typeof item.learnerName === "string" &&
        typeof item.outstanding === "string" && /^\d+(?:\.\d{1,2})?$/.test(item.outstanding) &&
        typeof item.needsReview === "boolean");
  });
  useEffect(() => previewRef.current?.focus(), []);

  return (
    <section
      ref={previewRef}
      tabIndex={-1}
      aria-label="Learner list print preview"
      className="space-y-3 outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="workspace-button-secondary" onClick={onBack}>
          <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back to learners
        </button>
        <button
          type="button"
          className="workspace-button-primary"
          disabled={!resource.data?.items.length}
          onClick={() => printElement(printId, `${grade.name} · ${category} · Term ${period.termNumber} ${period.year}`, { table: true })}
        >
          <Printer aria-hidden="true" className="h-4 w-4" /> Print / Save PDF
        </button>
      </div>
      <State resource={resource} skeleton={<ContentSkeleton layout="table" rows={5} />}>
        {resource.data && (
          <article id={printId} className="workspace-panel p-4 text-slate-900 sm:p-6 dark:text-slate-100">
            <header className="print-heading border-b border-slate-200 pb-3">
              {(resource.data.period.schoolName || period.schoolName) && (
                <p className="text-sm font-medium">{resource.data.period.schoolName || period.schoolName}</p>
              )}
              <h2 className="mt-0.5 text-xl font-bold">Fee payment list</h2>
              <p className="mt-1 text-sm">
                {grade.name} · Term {period.termNumber} · {period.year}
              </p>
              <p className="mt-1 text-sm font-semibold">
                {category} · {resource.data.items.length} {resource.data.items.length === 1 ? "learner" : "learners"}
              </p>
              {resource.data.items.some((item) => item.needsReview) && (
                <p className="mt-1 text-xs">* Balance needs review.</p>
              )}
            </header>
            {resource.data.items.length ? (
              <table aria-label="Names in the selected payment category" className="fee-class-roster-table mt-3 w-full table-fixed border-collapse text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700">
                  <tr>
                    <th scope="col" className="w-12 px-2 py-1.5 text-right">No.</th>
                    <th scope="col" className="px-3 py-1.5">Learner name</th>
                    <th scope="col" className="w-28 px-2 py-1.5 text-right">Balance (KES)</th>
                  </tr>
                </thead>
                <tbody>
                  {resource.data.items.map((item, index) => (
                    <tr key={item.id} className="border-b border-slate-200">
                      <td className="px-2 py-1.5 text-right tabular-nums">{index + 1}</td>
                      <td className="break-words px-3 py-1.5">{item.learnerName}</td>
                      <td className="break-words px-2 py-1.5 text-right tabular-nums">
                        {rosterBalance.format(Number(item.outstanding))}
                        <sup className="inline-block w-1.5 text-left" aria-label={item.needsReview ? "Needs review" : undefined}>
                          {item.needsReview ? "*" : ""}
                        </sup>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="mt-3 text-sm">No learners match this payment status.</p>}
          </article>
        )}
      </State>
      {resource.error && (
        <button type="button" className="workspace-button-secondary" onClick={refreshSummary}>Refresh class summary</button>
      )}
    </section>
  );
}

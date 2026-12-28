import {
  BarChart3,
  ChevronDown,
  Download,
  ReceiptText,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { useApiResource } from "../../hooks/useApiResource";
import {
  Field,
  State,
  date,
  fmt,
  formatMethod,
  readAuthUser,
  today,
  type Options,
} from "./FinanceWorkspaceParts";
import {
  FinancialReportExportDialog,
  type ReportExportKind,
} from "./FinancialReportExportDialog";

type Term = {
  id: string;
  year: number;
  termNumber: number;
  isCurrent: boolean;
};
type Totals = { amount: string; count: number };
type Report = {
  collections: string;
  otherIncome: string;
  totalIncome: string;
  totalExpenses: string;
  netPosition: string;
  basis?: string;
  methods?: (Totals & { method: string })[];
  daily: (Totals & { date: string })[];
  expenseCategories: (Totals & { category: string })[];
};
const defaultFilters = { from: "", to: "", group: "daily" };
const filterButton = "workspace-button-secondary gap-2";

function monthlyTotals(daily: Report["daily"]) {
  const months = new Map<string, { cents: number; count: number }>();
  for (const row of daily) {
    const month = row.date.slice(0, 7);
    const total = months.get(month) ?? { cents: 0, count: 0 };
    total.cents += Math.round(Number(row.amount) * 100);
    total.count += row.count;
    months.set(month, total);
  }
  return Array.from(months, ([month, total]) => ({
    date: month,
    amount: (total.cents / 100).toFixed(2),
    count: total.count,
  }));
}

export function Reports({ options }: { options: Options }) {
  const terms: Term[] = options.terms;
  const [termId, setTermId] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [filters, setFilters] = useState(defaultFilters);
  const [draft, setDraft] = useState(defaultFilters);
  const [exportKind, setExportKind] = useState<ReportExportKind | null>(null);
  const currentTerm =
    terms.find((term) => term.id === termId) ??
    terms.find(
      (term) =>
        term.isCurrent && term.year === options.school?.currentAcademicYear,
    ) ??
    terms.find((term) => term.isCurrent) ??
    terms[0];
  const years = [...new Set(terms.map((t) => t.year))].sort((a, b) => b - a);
  const selectedYear = termId.startsWith("year:")
    ? Number(termId.slice(5))
    : currentTerm?.year;
  const isAllTerms = termId.startsWith("year:");
  const selected = isAllTerms ? undefined : currentTerm;
  const query = selectedYear
    ? new URLSearchParams({
        academicYear: String(selectedYear),
        ...(selected ? { termNumber: String(selected.termNumber) } : {}),
        ...(filters.from && { from: filters.from }),
        ...(filters.to && { to: filters.to }),
      }).toString()
    : "";
  const report = useApiResource<Report>(
    query ? `/api/bursar/reports?${query}` : null,
    (value) =>
      Array.isArray((value as Report)?.daily) &&
      Array.isArray((value as Report)?.expenseCategories),
  );
  const hasDates = Boolean(filters.from || filters.to);
  const hasFilters = hasDates || filters.group !== defaultFilters.group;
  const invalidRange = Boolean(draft.from && draft.to && draft.from > draft.to);
  const periodLabel = selectedYear
    ? isAllTerms
      ? `All terms · ${selectedYear}`
      : `Term ${selected?.termNumber} · ${selectedYear}`
    : "";
  const dateLabel = hasDates
    ? `${filters.from ? date(filters.from) : "Term start"} to ${filters.to ? date(filters.to) : "Term end"}`
    : "";
  function preset(kind: "day" | "week" | "month") {
    const now = today();
    const start = new Date(`${now}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    const from =
      kind === "day"
        ? now
        : kind === "week"
          ? start.toISOString().slice(0, 10)
          : `${now.slice(0, 7)}-01`;
    setDraft({ ...draft, from, to: now });
  }

  return (
    <>
      <section className="workspace-panel space-y-3" aria-label="Report period">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-full sm:max-w-xs">
            <Field title="Term">
              <select
                className="workspace-input w-full"
                value={isAllTerms ? termId : (selected?.id ?? "")}
                disabled={!selectedYear}
                onChange={(event) => {
                  setTermId(event.target.value);
                  const fullTerm = { ...filters, from: "", to: "" };
                  setFilters(fullTerm);
                  setDraft(fullTerm);
                }}
              >
                {!selectedYear && <option value="">No terms configured</option>}
                {years.map((y) => (
                  <option key={`year:${y}`} value={`year:${y}`}>
                    All terms · {y}
                  </option>
                ))}
                {terms.map((term) => (
                  <option key={term.id} value={term.id}>
                    Term {term.termNumber} · {term.year}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {selectedYear && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls="financial-report-filters"
                className={filterButton}
                onClick={() => {
                  setDraft(filters);
                  setExpanded(!expanded);
                }}
              >
                <SlidersHorizontal aria-hidden className="h-4 w-4" />
                Filters
                {hasFilters && (
                  <span className="rounded bg-sky-100 px-1.5 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                    Active
                  </span>
                )}
                <ChevronDown
                  aria-hidden
                  className={`h-4 w-4 ${expanded ? "rotate-180" : ""}`}
                />
              </button>
              <button
                type="button"
                className={filterButton}
                aria-label="Refresh report"
                disabled={report.loading}
                onClick={report.refresh}
              >
                <RefreshCw aria-hidden className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
        {hasDates && (
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {dateLabel}
          </p>
        )}
        {selectedYear && (
          <form
            id="financial-report-filters"
            hidden={!expanded}
            className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800"
            onSubmit={(event) => {
              event.preventDefault();
              if (invalidRange) return;
              setFilters(draft);
              setExpanded(false);
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <Field title="From date">
                <input
                  className="workspace-input w-full"
                  type="date"
                  value={draft.from}
                  onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                />
              </Field>
              <Field title="To date">
                <input
                  className="workspace-input w-full"
                  type="date"
                  value={draft.to}
                  onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                />
              </Field>
              <Field title="Collection grouping">
                <select
                  className="workspace-input w-full"
                  value={draft.group}
                  onChange={(e) =>
                    setDraft({ ...draft, group: e.target.value })
                  }
                >
                  <option value="daily">Daily</option>
                  <option value="monthly">Monthly</option>
                </select>
              </Field>
            </div>
            {invalidRange && (
              <p
                role="alert"
                className="text-xs text-rose-700 dark:text-rose-300"
              >
                The end date must be on or after the start date.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={filterButton}
                  onClick={() => preset("day")}
                >
                  Today
                </button>
                <button
                  type="button"
                  className={filterButton}
                  onClick={() => preset("week")}
                >
                  This week
                </button>
                <button
                  type="button"
                  className={filterButton}
                  onClick={() => preset("month")}
                >
                  This month
                </button>
                <button
                  type="button"
                  className={filterButton}
                  onClick={() => setDraft(defaultFilters)}
                >
                  Reset filters
                </button>
              </div>
              <button
                type="submit"
                className="workspace-button-primary"
                disabled={invalidRange}
              >
                Apply filters
              </button>
            </div>
          </form>
        )}
      </section>
      {!selectedYear && (
        <p className="workspace-panel text-sm">
          Ask the Head Teacher to configure an academic term.
        </p>
      )}
      <State resource={report} skeleton={<ContentSkeleton layout="report" />}>
        {report.data && (
          <ReportSummary
            report={report.data}
            grouping={filters.group}
            onExport={setExportKind}
          />
        )}
      </State>
      {exportKind && (
        <FinancialReportExportDialog
          kind={exportKind}
          query={query}
          periodLabel={periodLabel}
          dateLabel={dateLabel}
          school={options.school}
          onClose={() => setExportKind(null)}
        />
      )}
    </>
  );
}

function ReportSummary({
  report,
  grouping,
  onExport,
}: {
  report: Report;
  grouping: string;
  onExport: (kind: ReportExportKind) => void;
}) {
  const monthly = grouping === "monthly";
  const auth = readAuthUser();
  const role = auth.roleName || auth.role;
  const canViewFinance =
    role === "BURSAR" ||
    role === "HEAD_TEACHER" ||
    Boolean(auth.delegatedPermissions?.includes("finance:view"));
  return (
    <>
      <section aria-labelledby="report-summary-heading" className="space-y-2.5">
        <h2 id="report-summary-heading" className="text-sm font-semibold">
          Income and Expense Report
        </h2>
        <dl className="workspace-panel grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
          {[
            ["Fee collections", report.collections],
            ["Non-fee income", report.otherIncome],
            ["Total income", report.totalIncome],
            ["Total expenses", report.totalExpenses],
            ["Net position", report.netPosition],
          ].map(([label, amount]) => (
            <div key={label}>
              <dt className="text-xs text-slate-600 dark:text-slate-400">
                {label}
              </dt>
              <dd className="mt-1 break-words text-sm font-semibold tabular-nums sm:text-base">
                {fmt(amount)}
              </dd>
            </div>
          ))}
        </dl>
        {!!report.methods?.length && (
          <div className="workspace-panel flex flex-wrap items-center gap-x-6 gap-y-2 !py-2.5 text-xs">
            <span className="font-semibold text-slate-600 dark:text-slate-300">By payment method:</span>
            {report.methods.map((m) => (
              <span key={m.method} className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                <span>{formatMethod(m.method)}</span>
                <strong className="tabular-nums">{fmt(m.amount)}</strong>
                <span className="text-slate-400">({m.count})</span>
              </span>
            ))}
          </div>
        )}
        {report.basis && (
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {report.basis}
          </p>
        )}
      </section>
      <div className="grid gap-3 lg:grid-cols-2 lg:items-start">
        <ReportBreakdown
          title="Fee collections"
          icon={BarChart3}
          column={monthly ? "Month" : "Date"}
          rows={(monthly ? monthlyTotals(report.daily) : report.daily).map(
            (row) => ({
              ...row,
              label: monthly
                ? new Intl.DateTimeFormat("en-KE", {
                    month: "long",
                    year: "numeric",
                    timeZone: "Africa/Nairobi",
                  }).format(new Date(`${row.date}-01T00:00:00Z`))
                : date(row.date),
            }),
          )}
          onExport={() => onExport("collections")}
          links={
            canViewFinance ? (
              <>
                <Link to="/finance">Payment history</Link>
                <Link to="/outstanding-fees">Outstanding fees</Link>
              </>
            ) : undefined
          }
        />
        <ReportBreakdown
          title="Expenses by category"
          icon={ReceiptText}
          column="Category"
          rows={report.expenseCategories.map((row) => ({
            ...row,
            label: row.category,
          }))}
          onExport={() => onExport("expenses")}
        />
      </div>
      <div className="workspace-panel flex flex-wrap items-center justify-between gap-2 !py-2.5">
        <div className="min-w-0 text-xs">
          <span className="font-semibold text-slate-800 dark:text-slate-100">Non-fee income: </span>
          <span className="font-semibold tabular-nums">{fmt(report.otherIncome)}</span>
        </div>
        <button
          type="button"
          className={filterButton}
          disabled={Number(report.otherIncome) <= 0}
          onClick={() => onExport("income")}
        >
          <Download aria-hidden className="h-4 w-4" /> Export non-fee income
        </button>
      </div>
    </>
  );
}

function ReportBreakdown({
  title,
  icon: Icon,
  column,
  rows,
  onExport,
  links,
}: {
  title: string;
  icon: typeof BarChart3;
  column: string;
  rows: (Totals & { label: string })[];
  onExport: () => void;
  links?: React.ReactNode;
}) {
  return (
    <section aria-label={title} className="workspace-panel !p-0">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 sm:px-4 dark:border-slate-800">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Icon
            aria-hidden
            className="h-4 w-4 text-sky-600 dark:text-sky-400"
          />
          {title}
        </h2>
        <button
          type="button"
          className={filterButton}
          disabled={!rows.length}
          onClick={onExport}
        >
          <Download aria-hidden className="h-4 w-4" /> Export details
        </button>
      </header>
      {rows.length ? (
        <table className="w-full table-fixed text-left text-sm">
          <thead className="text-xs text-slate-600 dark:text-slate-400">
            <tr>
              <th scope="col" className="w-[42%] p-3 font-medium">
                {column}
              </th>
              <th scope="col" className="w-[20%] py-3 text-right font-medium">
                Entries
              </th>
              <th scope="col" className="p-3 text-right font-medium">
                Amount
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="break-words p-3 font-medium">
                  {row.label}
                </th>
                <td className="py-3 text-right tabular-nums">{row.count}</td>
                <td className="break-words p-3 text-right font-semibold tabular-nums">
                  {fmt(row.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="p-3 text-sm text-slate-600 dark:text-slate-400">
          No records for this period.
        </p>
      )}
      {links && (
        <div className="flex flex-wrap gap-4 border-t border-slate-200 p-3 text-xs font-medium text-sky-700 dark:border-slate-800 dark:text-sky-300">
          {links}
        </div>
      )}
    </section>
  );
}

import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  CalendarDays,
  ChevronDown,
  Download,
  FileText,
  Forward,
  HandCoins,
  MessageSquare,
  Search,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { toast } from "react-toastify";
import { apiClient } from "../../lib/apiClient";
import { useApiResource } from "../../hooks/useApiResource";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { RequestError } from "../../components/RequestError";
import {
  Field,
  State,
  Pager,
  csv,
  fmt,
  readAuthUser,
  type Options,
} from "./FinanceWorkspaceParts";
import { Statement, StatementHistoryPanel } from "./StatementHistoryPanel";
import {
  CarryForwardDialog,
  FeeCarryForwardPanel,
} from "./FeeCarryForwardPanel";
import { FeeWaiverDialog, FeeWaiversPanel } from "./FeeWaiversPanel";
import { FeeReminderDialog } from "./FeeReminderDialog";
export function Balances({
  options,
  isHeadTeacher,
}: {
  options: Options;
  isHeadTeacher: boolean;
}) {
  const current = useApiResource<any>(
    "/api/finance/current-period",
    (v) =>
      typeof (v as any)?.id === "string" && Number.isInteger((v as any)?.year),
  );
  const auth = readAuthUser();
  const role = auth.roleName || auth.role;
  const canRecordPayment =
    isHeadTeacher ||
    role === "BURSAR" ||
    Boolean(auth.delegatedPermissions?.includes("finance:record_payment")) ||
    Boolean(auth.permissions?.includes("finance:record_payment"));
  const canSendReminders =
    isHeadTeacher ||
    role === "BURSAR" ||
    Boolean(auth.delegatedPermissions?.includes("parent_sms:send"));
  const [paramsFromLink, setSearchParams] = useSearchParams();
  const [classId, setClassId] = useState(
    () =>
      paramsFromLink.get("classId") === "all"
        ? ""
        : options.classes.find((c) => c.id === paramsFromLink.get("classId"))?.id ||
          options.classes.find((c) => /^PP\s*1$/i.test(c.name))?.id ||
          options.classes[0]?.id ||
          "",
  );
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(0),
    [min, setMin] = useState(""),
    [max, setMax] = useState(""),
    [debouncedMin, setDebouncedMin] = useState(""),
    [debouncedMax, setDebouncedMax] = useState(""),
    [exporting, setExporting] = useState(false),
    [expanded, setExpanded] = useState(false),
    [onlyOutstanding, setOnlyOutstanding] = useState(false),
    [section, setSection] = useState<"accounts" | "carry" | "waivers" | "history">(
      paramsFromLink.get("tab") === "carry"
        ? "carry"
        : paramsFromLink.get("tab") === "waivers"
          ? "waivers"
          : paramsFromLink.get("tab") === "history"
            ? "history"
            : "accounts",
    ),
    [student, setStudent] = useState<string | null>(null),
    [carry, setCarry] = useState<any>(null),
    [waiverStudent, setWaiverStudent] = useState<{ id: string; name: string } | null>(null),
    [showReminders, setShowReminders] = useState(false),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const tab = paramsFromLink.get("tab");
    setSection(
      tab === "carry"
        ? "carry"
        : tab === "waivers"
          ? "waivers"
          : tab === "history"
            ? "history"
            : "accounts",
    );
    const cid = paramsFromLink.get("classId");
    if (cid === "all") setClassId("");
    else if (cid && options.classes.some((c) => c.id === cid)) setClassId(cid);
  }, [paramsFromLink, options.classes]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedMin(min.trim());
      setDebouncedMax(max.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [min, max]);
  useEffect(() => {
    setPage(0);
    setStudent(null);
  }, [classId, current.data?.id]);
  const validAmount = (v: string) => !v || /^\d+(\.\d{1,2})?$/.test(v);
  const amountError =
    !validAmount(debouncedMin) || !validAmount(debouncedMax)
      ? "Enter valid amounts with at most two decimal places."
      : debouncedMin && debouncedMax && Number(debouncedMin) > Number(debouncedMax)
        ? "Minimum outstanding cannot exceed maximum outstanding."
        : "";
  const params = new URLSearchParams({
    ...(classId ? { classId } : {}),
    search: query,
    limit: "25",
    offset: String(page * 25),
    ...(current.data ? { currentTermId: current.data.id } : {}),
    ...(debouncedMin && !amountError ? { minBalance: debouncedMin } : {}),
    ...(debouncedMax && !amountError ? { maxBalance: debouncedMax } : {}),
    ...(onlyOutstanding ? { outstanding: "true" } : {}),
  });
  const resource = useApiResource<any>(
    section === "accounts" && current.data && !amountError
      ? `/api/bursar/balances?${params}&revision=${revision}`
      : null,
    (v) =>
      Array.isArray((v as any)?.items) &&
      (v as any)?.period?.id === current.data?.id &&
      (!classId || (v as any).items.every((r: any) => r.classId === classId)),
  );
  const exportBalances = async () => {
    if (!current.data || exporting || amountError) return;
    setExporting(true);
    try {
      const exportParams = new URLSearchParams({
        ...(classId ? { classId } : {}),
        search: query,
        currentTermId: current.data.id,
        ...(debouncedMin ? { minBalance: debouncedMin } : {}),
        ...(debouncedMax ? { maxBalance: debouncedMax } : {}),
        ...(onlyOutstanding ? { outstanding: "true" } : {}),
      });
      const res = await apiClient.get(`/api/bursar/balances/export?${exportParams}`);
      const rows = (res.data?.data?.items || []).map((row: any) => ({
        Learner: row.learnerName,
        Class: row.className,
        "KNEC Number": row.assessmentNumber || "",
        Guardian: row.guardianName || "",
        Phone: row.guardianPhone || "",
        "Current Term Fee (KES)": row.expected ?? "",
        "Payments This Term (KES)": row.paid ?? "0.00",
        "Total Outstanding (KES)": row.outstanding ?? "0.00",
      }));
      csv(rows, `learner-balances-term-${current.data.termNumber}-${current.data.year}.csv`);
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Could not export balances.");
    } finally {
      setExporting(false);
    }
  };
  const refresh = () => {
    setRevision((n) => n + 1);
  };
  const retry = () => {
    current.refresh();
    resource.refresh();
  };
  const grade = options.classes.find((c) => c.id === classId);
  const period = current.data
    ? `academicYear=${current.data.year}&termNumber=${current.data.termNumber}`
    : "";
  const fields = [
    ["Current term fees", "expected"],
    ["Payments this term", "paid"],
    ["Total outstanding", "outstanding"],
  ];
  const money = (value: any) =>
    value === null || value === undefined ? "—" : fmt(value);
  const status = (row: any) =>
    row.recordsConsistent === false
      ? { label: "Reconciliation needed", tone: "text-amber-700 dark:text-amber-300" }
      : !row.balanceComplete
        ? { label: "Fee rate not configured", tone: "text-amber-700 dark:text-amber-300" }
        : Number(row.outstanding) === 0
          ? { label: "Paid", tone: "text-emerald-700 dark:text-emerald-300" }
          : row.carryApproved
            ? { label: "Carry-forward approved", tone: "text-sky-700 dark:text-sky-300" }
            : null;
  return (
    <div className="space-y-3">
      {current.loading && <ContentSkeleton layout="form" rows={1} />}
      {current.error && (
        <RequestError message={current.error} onRetry={current.refresh} />
      )}
      {current.data && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Balance views"
            className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-[#091326]"
          >
            {(
              [
                ["accounts", "Learner accounts", Users],
                [
                  "carry",
                  isHeadTeacher
                    ? "Carry-forward review"
                    : "Carry-forward requests",
                  Forward,
                ],
                [
                  "waivers",
                  isHeadTeacher ? "Waiver approvals" : "Fee waivers",
                  HandCoins,
                ],
                ["history", "Statement history", FileText],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                type="button"
                key={value}
                aria-pressed={section === value}
                onClick={() => {
                  setSection(value);
                  setSearchParams(value === "accounts" ? (classId ? { classId } : {}) : { tab: value });
                }}
                className={`flex min-h-9 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                  section === value
                    ? "bg-white text-sky-700 shadow-sm dark:bg-[#162946] dark:text-sky-200"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#10213b]"
                }`}
              >
                <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-[#0c1830] dark:text-slate-300">
            <CalendarDays
              aria-hidden="true"
              className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400"
            />
            Term {current.data.termNumber} · {current.data.year}
          </span>
        </div>
      )}
      {section === "accounts" && current.data && (
        <section
          aria-labelledby="balance-list"
          className="workspace-panel overflow-hidden !p-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2 pt-3 sm:px-4 sm:pt-4">
            <h2 id="balance-list" className="text-sm font-semibold">
              {grade?.name || "All classes"}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {resource.data && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {resource.data.total}{" "}
                  {resource.data.total === 1 ? "learner" : "learners"}
                </span>
              )}
              <Link
                to="/outstanding-fees"
                className="workspace-button-secondary !min-h-8 !px-2.5 !py-1"
              >
                Outstanding fees
              </Link>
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
              <button
                type="button"
                className="workspace-button-secondary !min-h-8 gap-1.5 !px-2.5 !py-1"
                disabled={exporting || !current.data || Boolean(amountError)}
                onClick={exportBalances}
              >
                <Download aria-hidden="true" className="h-3.5 w-3.5" />
                {exporting ? "Exporting…" : "Export CSV"}
              </button>
            </div>
          </div>
          <div className="grid items-end gap-2.5 px-3 pb-3 md:grid-cols-[11rem_minmax(0,1fr)_auto] sm:px-4">
            <Field title="Grade">
              <select
                aria-label="Grade"
                className="workspace-input w-full"
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
              >
                <option value="">All classes</option>
                {options.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field title="Learner or guardian">
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                />
                <input
                  aria-label="Learner or guardian"
                  className="workspace-input w-full !pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Name, admission, KNEC or phone"
                />
              </div>
            </Field>
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls="balance-amount-filters"
              className="workspace-button-secondary gap-2 justify-self-start"
              onClick={() => setExpanded(!expanded)}
            >
              <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
              Outstanding amount
              {(min || max) && (
                <span className="rounded bg-sky-100 px-1.5 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                  Active
                </span>
              )}
              <ChevronDown
                aria-hidden="true"
                className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
              />
            </button>
          </div>
          <div className="px-3 pb-2.5 sm:px-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={onlyOutstanding}
                onChange={(e) => {
                  setOnlyOutstanding(e.target.checked);
                  setPage(0);
                }}
                className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              />
              With balance only
            </label>
          </div>
          <div
            id="balance-amount-filters"
            hidden={!expanded}
            className="px-3 pb-3 sm:px-4"
          >
            <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <Field title="Minimum outstanding (KES)">
                <input
                  className="workspace-input w-full"
                  type="number"
                  min="0"
                  step="0.01"
                  value={min}
                  onChange={(e) => setMin(e.target.value)}
                />
              </Field>
              <Field title="Maximum outstanding (KES)">
                <input
                  className="workspace-input w-full"
                  type="number"
                  min="0"
                  step="0.01"
                  value={max}
                  onChange={(e) => setMax(e.target.value)}
                />
              </Field>
              {(min || max) && (
                <button
                  type="button"
                  className="workspace-button-secondary"
                  onClick={() => {
                    setMin("");
                    setMax("");
                  }}
                >
                  Clear amounts
                </button>
              )}
            </div>
          </div>
          <div className="border-t border-slate-200 dark:border-slate-800">
            {amountError ? (
              <p role="alert" className="p-4 text-sm text-rose-700 dark:text-rose-300">
                {amountError}
              </p>
            ) : resource.error ? (
              <div className="p-3">
                <RequestError message={resource.error} onRetry={retry} />
              </div>
            ) : (
              <State
                resource={resource}
                skeleton={<ContentSkeleton layout="table" rows={5} />}
              >
                <div className="hidden overflow-x-auto xl:block">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 dark:bg-[#091326] dark:text-slate-300">
                      <tr>
                        <th className="px-3 py-3">Learner / KNEC</th>
                        {fields.map(([label]) => (
                          <th key={label} className="px-3 py-3 text-right">
                            {label}
                          </th>
                        ))}
                        <th className="px-3 py-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {resource.data?.items.map((row: any) => (
                        <tr
                          key={row.id}
                          className="transition-colors hover:bg-sky-50/50 dark:hover:bg-sky-950/20"
                        >
                          <td className="px-3 py-3">
                            <p className="font-semibold">{row.learnerName}</p>
                            <p className="text-[10px] text-slate-500">
                              {row.assessmentNumber || "KNEC not assigned"}
                            </p>
                            {(() => {
                              const badge = status(row);
                              return badge ? (
                                <p className={`mt-1 text-[10px] font-semibold ${badge.tone}`}>
                                  {badge.label}
                                </p>
                              ) : null;
                            })()}
                          </td>
                          {fields.map(([, key]) => (
                            <td
                              key={key}
                              className={`whitespace-nowrap px-3 py-3 text-right tabular-nums ${key === "outstanding" ? "font-semibold" : "text-slate-600 dark:text-slate-300"}`}
                            >
                              {money(row[key])}
                            </td>
                          ))}
                          <td className="px-3 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                className="workspace-button-secondary !min-h-8 gap-1.5 !px-2 !py-1"
                                onClick={() => setStudent(row.id)}
                              >
                                <FileText
                                  aria-hidden="true"
                                  className="h-3.5 w-3.5"
                                />
                                Statement
                              </button>
                              {canRecordPayment && Number(row.outstanding) > 0 && !row.carryApproved && (
                                <button
                                  className="workspace-button-secondary !min-h-8 !px-2 !py-1"
                                  onClick={() =>
                                    setCarry({
                                      id: row.id,
                                      name: row.learnerName,
                                    })
                                  }
                                >
                                  Carry-forward
                                </button>
                              )}
                              {canRecordPayment && Number(row.outstanding) > 0 && (
                                <button
                                  className="workspace-button-secondary !min-h-8 !px-2 !py-1"
                                  onClick={() =>
                                    setWaiverStudent({
                                      id: row.id,
                                      name: row.learnerName,
                                    })
                                  }
                                >
                                  Waiver
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="grid gap-3 p-3 md:grid-cols-2 xl:hidden">
                  {resource.data?.items.map((row: any) => (
                    <article
                      key={row.id}
                      className="min-w-0 space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                    >
                      <h3 className="text-sm font-semibold">
                        {row.learnerName}
                      </h3>
                      <p className="text-[10px] text-slate-500">
                        {row.assessmentNumber || "KNEC not assigned"}
                        {status(row)?.label ? ` · ${status(row)?.label}` : ""}
                      </p>
                      <dl className="grid grid-cols-2 gap-3">
                        {fields.map(([label, key]) => (
                          <div key={key} className="min-w-0">
                            <dt className="text-[10px] text-slate-500">
                              {label}
                            </dt>
                            <dd className="mt-1 break-words text-xs font-semibold tabular-nums">
                              {money(row[key])}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      <div className="flex flex-wrap gap-2">
                        <button
                          className="workspace-button-secondary"
                          aria-label={`Statement for ${row.learnerName}`}
                          onClick={() => setStudent(row.id)}
                        >
                          Statement
                        </button>
                        {canRecordPayment && Number(row.outstanding) > 0 && !row.carryApproved && (
                          <button
                            className="workspace-button-secondary"
                            onClick={() =>
                              setCarry({ id: row.id, name: row.learnerName })
                            }
                          >
                            Carry-forward
                          </button>
                        )}
                        {canRecordPayment && Number(row.outstanding) > 0 && (
                          <button
                            className="workspace-button-secondary"
                            onClick={() =>
                              setWaiverStudent({ id: row.id, name: row.learnerName })
                            }
                          >
                            Waiver
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
                {resource.data && !resource.data.items.length && (
                  <p className="p-4 text-sm text-slate-500">
                    No matching learners.
                  </p>
                )}
                {(page > 0 || resource.data?.total > 25) && (
                  <div className="p-3">
                    <Pager resource={resource} page={page} setPage={setPage} />
                  </div>
                )}
              </State>
            )}
            {classId && (
              <p className="border-t border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#091326] dark:text-slate-400 sm:px-4">
                Outstanding includes prior and current term fees. Payments clear
                the oldest fees first.
              </p>
            )}
          </div>
        </section>
      )}
      {student && (
        <Statement
          student={student}
          period={period}
          school={options.school}
          close={() => setStudent(null)}
        />
      )}
      {carry && current.data && (
        <CarryForwardDialog
          student={carry}
          currentTerm={current.data}
          isHeadTeacher={isHeadTeacher}
          close={() => setCarry(null)}
          changed={refresh}
        />
      )}
      {current.data && section === "history" && (
        <StatementHistoryPanel options={options} currentYear={current.data.year} />
      )}
      {current.data && section === "carry" && (
        <FeeCarryForwardPanel
          revision={revision}
          changed={refresh}
          isHeadTeacher={isHeadTeacher}
        />
      )}
      {current.data && section === "waivers" && (
        <FeeWaiversPanel
          revision={revision}
          changed={refresh}
          isHeadTeacher={isHeadTeacher}
        />
      )}
      {waiverStudent && (
        <FeeWaiverDialog
          student={waiverStudent}
          close={() => setWaiverStudent(null)}
          changed={refresh}
        />
      )}
      {showReminders && (
        <FeeReminderDialog
          classes={options.classes}
          initialClassId={classId}
          onClose={() => setShowReminders(false)}
        />
      )}
    </div>
  );
}

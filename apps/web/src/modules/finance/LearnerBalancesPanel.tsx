import { Link } from "react-router-dom";
import React, { useEffect, useState, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { SlidersHorizontal, ChevronDown, FileText, Info } from "lucide-react";
import { useApiResource } from "../../hooks/useApiResource";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { Modal } from "../../components/Modal";
import {
  input,
  button,
  Field,
  State,
  Pager,
  fmt,
} from "./FinanceWorkspaceParts";
import { LearnerStatementContent } from "./LearnerStatementContent";

const balanceHelp: Record<string, string> = {
  arrearsBroughtForward:
    "Unpaid fees from earlier terms. This amount is added to what the learner owes this term.",
  advanceBroughtForward:
    "Extra money paid in earlier terms. This amount reduces what the learner needs to pay this term.",
};

/** Render outside the scrolling table so the explanation cannot be clipped. */
function BalanceLabel({ label, field }: { label: string; field: string }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    above: boolean;
  } | null>(null);
  const description = balanceHelp[field];
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelHide = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  };
  const close = () => {
    cancelHide();
    setPosition(null);
  };
  const hide = () => {
    cancelHide();
    hideTimer.current = setTimeout(close, 150);
  };
  useEffect(() => () => cancelHide(), []);
  const show = () => {
    cancelHide();
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(260, window.innerWidth - 24);
    const above = window.innerHeight - rect.bottom < 110;
    setPosition({
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      top: above ? rect.top - 8 : rect.bottom + 8,
      above,
    });
  };
  useEffect(() => {
    if (!position) return;
    const dismiss = (event: PointerEvent) => {
      if (
        !trigger.current?.contains(event.target as Node) &&
        !tooltip.current?.contains(event.target as Node)
      )
        close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [Boolean(position)]);
  if (!description) return <>{label}</>;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-describedby={position ? id : undefined}
        className="inline-flex items-center gap-1 text-inherit [text-transform:inherit] focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500"
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") show();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") hide();
        }}
        onFocus={show}
        onBlur={close}
        onClick={show}
      >
        <span>{label}</span>
        <Info aria-hidden="true" className="h-3 w-3 shrink-0" />
      </button>
      {position &&
        createPortal(
          <div
            ref={tooltip}
            id={id}
            role="tooltip"
            onPointerEnter={cancelHide}
            onPointerLeave={hide}
            className="fixed z-[100] w-[260px] max-w-[calc(100vw-24px)] rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-normal normal-case leading-relaxed text-slate-700 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            style={{
              left: position.left,
              top: position.top,
              transform: position.above ? "translateY(-100%)" : undefined,
            }}
          >
            {description}
          </div>,
          document.body,
        )}
    </>
  );
}

export function Balances({
  outstanding,
  options,
  year,
  term,
  setYear,
  setTerm,
}: any) {
  const [classId, setClassId] = useState<string>(
    () =>
      options.classes.find((c: any) => /^PP\s*1$/i.test(c.name))?.id ||
      options.classes[0]?.id ||
      "",
  );
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [min, setMin] = useState(""),
    [max, setMax] = useState(""),
    [page, setPage] = useState(0),
    [student, setStudent] = useState<string | null>(null),
    [expanded, setExpanded] = useState(false);
  const terms = options.terms
    .filter((t: any) => t.year === year)
    .sort((a: any, b: any) => a.termNumber - b.termNumber);
  const selectedTerm =
    terms.find((t: any) => String(t.termNumber) === term) ||
    terms.find((t: any) => t.isCurrent) ||
    terms[0];
  const period = `academicYear=${year}&termNumber=${selectedTerm?.termNumber || 1}`;
  useEffect(() => {
    if (selectedTerm && String(selectedTerm.termNumber) !== term)
      setTerm(String(selectedTerm.termNumber));
  }, [selectedTerm?.termNumber, term, setTerm]);
  const grade = options.classes.find((c: any) => c.id === classId);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    setPage(0);
    setStudent(null);
  }, [period, classId, min, max]);
  const params = new URLSearchParams({
    classId,
    search: query,
    limit: "25",
    offset: String(page * 25),
    ...(outstanding ? { outstanding: "true" } : {}),
    ...(min ? { minBalance: min } : {}),
    ...(max ? { maxBalance: max } : {}),
  });
  const r = useApiResource<any>(
    classId && selectedTerm ? `/api/bursar/balances?${period}&${params}` : null,
    (v) =>
      Array.isArray((v as any)?.items) &&
      (v as any).items.every((row: any) => row?.classId === classId),
  );
  const money = (v: any) => (v === null || v === undefined ? "—" : fmt(v));
  const amountFields = [
    ["Expected term fee", "expected"],
    ["Arrears brought forward", "arrearsBroughtForward"],
    ["Advance brought forward", "advanceBroughtForward"],
    ["Paid this term", "paid"],
    ["Outstanding", "outstanding"],
    ["Advance for next term", "advanceForNextTerm"],
  ];
  const status = (row: any) =>
    row.recordsConsistent === false
      ? "Reconciliation needed"
      : !row.balanceComplete
        ? "Fee rate not configured"
        : row.billPending
          ? "Bill pending"
          : null;
  return (
    <div className="space-y-3">
      <section
        aria-labelledby="balance-filters"
        className="workspace-panel space-y-3 p-3 sm:p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="balance-filters"
            className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200"
          >
            <SlidersHorizontal className="h-4 w-4 text-sky-500" />
            Filters
          </h2>
          <button
            type="button"
            className="flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            Outstanding amount
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
            />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-[120px_140px_160px_minmax(180px,1fr)]">
          <Field title="Academic year">
            <select
              aria-label="Academic year"
              className={input}
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            >
              {[
                ...new Set<number>([
                  year,
                  ...options.terms.map((t: any) => t.year),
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
              aria-label="Term"
              className={input}
              value={selectedTerm?.termNumber || ""}
              onChange={(e) => setTerm(e.target.value)}
            >
              {!terms.length && <option value="">Not configured</option>}
              {terms.map((t: any) => (
                <option key={t.id} value={t.termNumber}>
                  Term {t.termNumber}
                </option>
              ))}
            </select>
          </Field>
          <div className="col-span-2 sm:col-span-1">
            <Field title="Grade">
              <select
                aria-label="Grade"
                className={input}
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
              >
                {options.classes.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <Field title="Learner or guardian">
              <input
                aria-label="Learner or guardian"
                className={input}
                placeholder="Name, KNEC assessment number or phone"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Field>
          </div>
        </div>
        {expanded && (
          <div className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2 dark:border-slate-800">
            <Field title="Minimum outstanding (KES)">
              <input
                className={input}
                type="number"
                min="0"
                step="0.01"
                value={min}
                onChange={(e) => setMin(e.target.value)}
              />
            </Field>
            <Field title="Maximum outstanding (KES)">
              <input
                className={input}
                type="number"
                min="0"
                step="0.01"
                value={max}
                onChange={(e) => setMax(e.target.value)}
              />
            </Field>
          </div>
        )}
      </section>
      {!selectedTerm ? (
        <p className="workspace-panel p-4 text-sm text-slate-500">
          No academic terms are configured for {year}.
        </p>
      ) : !classId ? (
        <p className="workspace-panel p-4 text-sm text-slate-500">
          No grades have been configured.
        </p>
      ) : (
        <section className="workspace-panel min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold">
              {grade?.name} · Term {selectedTerm.termNumber} · {year}
            </h2>
            <span className="text-xs text-slate-500">
              {r.data
                ? `${r.data.total} ${r.data.total === 1 ? "learner" : "learners"}`
                : "Learner accounts"}
            </span>
          </div>
          {r.data?.items.some((row: any) => row.billPending) && (
            <p className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
              Saved fees are shown for learners awaiting bills. Post the term
              bills before closing the term so unpaid fees carry forward.{" "}
              <Link
                className="font-semibold underline"
                to={`/finance?academicYear=${year}&termNumber=${selectedTerm.termNumber}`}
              >
                Review term bills
              </Link>
            </p>
          )}

          <State
            resource={r}
            skeleton={<ContentSkeleton layout="table" rows={5} />}
          >
            <div
              className="hidden overflow-x-auto xl:block"
              role="region"
              aria-label="Learner balances table"
              tabIndex={0}
            >
              <table className="w-full min-w-[940px] text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 dark:bg-slate-950/40 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-3">Learner / KNEC</th>
                    {amountFields.map(([label, field]) => (
                      <th key={label} className="max-w-32 px-2 py-3 text-right">
                        {balanceHelp[field] ? (
                          <BalanceLabel label={label} field={field} />
                        ) : (
                          label
                        )}
                      </th>
                    ))}
                    <th className="px-3 py-3">
                      <span className="sr-only">Statement</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {r.data?.items.map((row: any) => (
                    <tr key={row.id}>
                      <td className="min-w-40 px-3 py-3">
                        <p className="font-semibold">{row.learnerName}</p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {row.assessmentNumber || "KNEC not assigned"}
                        </p>
                        {status(row) && (
                          <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                            {status(row)}
                          </p>
                        )}
                      </td>
                      {amountFields.map(([label, key]) => (
                        <td
                          key={key}
                          className={`whitespace-nowrap px-2 py-3 text-right font-mono ${key === "outstanding" && Number(row[key]) > 0 ? "font-semibold text-amber-700 dark:text-amber-400" : ""}`}
                        >
                          <span aria-label={label}>{money(row[key])}</span>
                        </td>
                      ))}
                      <td className="px-3 py-3">
                        <button
                          className="text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                          onClick={() => setStudent(row.id)}
                        >
                          Statement
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid gap-3 p-3 md:grid-cols-2 xl:hidden">
              {r.data?.items.map((row: any) => (
                <article
                  key={row.id}
                  className="min-w-0 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                >
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-words text-sm font-semibold">
                        {row.learnerName}
                      </h3>
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        {row.assessmentNumber || "KNEC not assigned"}
                      </p>
                      {status(row) && (
                        <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                          {status(row)}
                        </p>
                      )}
                    </div>
                    <button
                      aria-label={`Statement for ${row.learnerName}`}
                      className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-200 p-2 text-sky-600 dark:border-slate-700 dark:text-sky-400"
                      onClick={() => setStudent(row.id)}
                    >
                      <FileText className="h-4 w-4" />
                    </button>
                  </div>
                  <dl className="grid grid-cols-2 gap-3">
                    {amountFields.map(([label, key]) => (
                      <div key={key} className="min-w-0">
                        <dt className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                          {balanceHelp[key] ? (
                            <BalanceLabel label={label} field={key} />
                          ) : (
                            label
                          )}
                        </dt>
                        <dd className="mt-1 break-words font-mono text-xs font-semibold">
                          {money(row[key])}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}
            </div>
            {!r.data?.items.length && (
              <p className="p-5 text-sm text-slate-500">
                No matching learners.
              </p>
            )}
            <div className="border-t border-slate-200 px-3 pb-3 dark:border-slate-800">
              <Pager resource={r} page={page} setPage={setPage} />
            </div>
          </State>
          <p className="border-t border-slate-200 px-3 py-3 text-[10px] leading-relaxed text-slate-500 dark:border-slate-800">
            Paid this term is cash received for this term. Earlier arrears are
            settled first; remaining funds cover term fees. A surplus becomes an
            advance for the next term. “Bill pending” uses the saved fee as a
            preview; historical arrears use saved bills only.
          </p>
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
    </div>
  );
}
function Statement({ student, period, school, close }: any) {
  const r = useApiResource<any>(
    `/api/finance/students/${student}/statement?${period}`,
    (v) =>
      Array.isArray((v as any)?.ledger) &&
      Boolean((v as any)?.account) &&
      (v as any)?.student?.id === student &&
      (v as any)?.period?.academicYear ===
        Number(new URLSearchParams(period).get("academicYear")) &&
      (v as any)?.period?.termNumber ===
        Number(new URLSearchParams(period).get("termNumber")),
  );
  return (
    <Modal
      isOpen
      onClose={close}
      title="Learner fee statement"
      maxWidth="max-w-5xl"
    >
      <State resource={r} skeleton={<ContentSkeleton layout="statement" />}>
        {r.data && <LearnerStatementContent data={r.data} school={school} />}
      </State>
    </Modal>
  );
}

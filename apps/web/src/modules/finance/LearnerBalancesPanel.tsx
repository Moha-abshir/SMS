import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useApiResource } from "../../hooks/useApiResource";
import { Modal } from "../../components/Modal";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { RequestError } from "../../components/RequestError";
import { input, Field, State, Pager, fmt } from "./FinanceWorkspaceParts";
import { LearnerStatementContent } from "./LearnerStatementContent";
import {
  CarryForwardDialog,
  FeeCarryForwardPanel,
} from "./FeeCarryForwardPanel";
export function Balances({ outstanding, options }: any) {
  const current = useApiResource<any>(
    "/api/finance/current-period",
    (v) =>
      typeof (v as any)?.id === "string" && Number.isInteger((v as any)?.year),
  );
  const [classId, setClassId] = useState(
    () =>
      options.classes.find((c: any) => /^PP\s*1$/i.test(c.name))?.id ||
      options.classes[0]?.id ||
      "",
  );
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(0),
    [min, setMin] = useState(""),
    [max, setMax] = useState(""),
    [expanded, setExpanded] = useState(false),
    [student, setStudent] = useState<string | null>(null),
    [carry, setCarry] = useState<any>(null),
    [revision, setRevision] = useState(0);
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
  }, [classId, current.data?.id, min, max]);
  const params = new URLSearchParams({
    classId,
    search: query,
    limit: "25",
    offset: String(page * 25),
    ...(current.data ? { currentTermId: current.data.id } : {}),
    ...(outstanding ? { outstanding: "true" } : {}),
    ...(min ? { minBalance: min } : {}),
    ...(max ? { maxBalance: max } : {}),
  });
  const resource = useApiResource<any>(
    classId && current.data
      ? `/api/bursar/balances?${params}&revision=${revision}`
      : null,
    (v) =>
      Array.isArray((v as any)?.items) &&
      (v as any)?.period?.id === current.data?.id &&
      (v as any).items.every((r: any) => r.classId === classId),
  );
  const refresh = () => {
    setRevision((n) => n + 1);
  };
  const retry = () => {
    current.refresh();
    resource.refresh();
  };
  const grade = options.classes.find((c: any) => c.id === classId);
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
      ? "Reconciliation needed"
      : !row.balanceComplete
        ? "Fee rate not configured"
        : row.billPending
          ? "Bill pending"
          : Number(row.outstanding) === 0
            ? "Paid"
            : row.carryApproved
              ? "Carry-forward approved"
              : null;
  return (
    <div className="space-y-3">
      {current.loading && <ContentSkeleton layout="form" rows={1} />}
      {current.error && (
        <RequestError message={current.error} onRetry={current.refresh} />
      )}
      {current.data && (
        <p className="text-xs text-slate-500">
          Current school period:{" "}
          <strong>
            Term {current.data.termNumber} · {current.data.year}
          </strong>
        </p>
      )}
      <section
        aria-labelledby="balance-filters"
        className="workspace-panel space-y-3 p-3 sm:p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="balance-filters" className="text-xs font-semibold uppercase">
            Filters
          </h2>
          <button
            type="button"
            aria-expanded={expanded}
            className="text-xs text-sky-600 dark:text-sky-400"
            onClick={() => setExpanded(!expanded)}
          >
            Outstanding amount
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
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
          <Field title="Learner or guardian">
            <input
              aria-label="Learner or guardian"
              className={input}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, KNEC assessment number or phone"
            />
          </Field>
        </div>
        {expanded && (
          <div className="grid gap-3 sm:grid-cols-2">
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
      {current.data && classId && (
        <section className="workspace-panel min-w-0 overflow-hidden">
          <div className="flex flex-wrap justify-between gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold">
              {grade?.name} · Term {current.data.termNumber} ·{" "}
              {current.data.year}
            </h2>
            <span className="text-xs text-slate-500">
              {resource.data
                ? `${resource.data.total} learners`
                : "Learner balances"}
            </span>
          </div>
          {resource.error ? (
            <div className="p-3">
              <RequestError message={resource.error} onRetry={retry} />
            </div>
          ) : (
            <State
              resource={resource}
              skeleton={<ContentSkeleton layout="table" rows={5} />}
            >
              {resource.data?.items.some((row: any) => row.billPending) && (
                <p className="px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  Current fees awaiting bills are previews.{" "}
                  <Link className="underline" to={`/finance?${period}`}>
                    Review term bills
                  </Link>
                </p>
              )}
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 dark:bg-slate-950/30">
                    <tr>
                      <th className="px-3 py-3">Learner / KNEC</th>
                      {fields.map(([label]) => (
                        <th key={label} className="px-3 py-3 text-right">
                          {label}
                        </th>
                      ))}
                      <th className="px-3 py-3">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {resource.data?.items.map((row: any) => (
                      <tr key={row.id}>
                        <td className="px-3 py-3">
                          <p className="font-semibold">{row.learnerName}</p>
                          <p className="text-[10px] text-slate-500">
                            {row.assessmentNumber || "KNEC not assigned"}
                          </p>
                          {status(row) && (
                            <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                              {status(row)}
                            </p>
                          )}
                        </td>
                        {fields.map(([label, key]) => (
                          <td
                            key={key}
                            className="whitespace-nowrap px-3 py-3 text-right font-mono"
                          >
                            {money(row[key])}
                          </td>
                        ))}
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-3">
                            <button
                              className="font-semibold text-sky-600 dark:text-sky-400"
                              onClick={() => setStudent(row.id)}
                            >
                              Statement
                            </button>
                            {Number(row.outstanding) > 0 && (
                              <button
                                className="text-sky-600 dark:text-sky-400"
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
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid gap-3 p-3 md:grid-cols-2 lg:hidden">
                {resource.data?.items.map((row: any) => (
                  <article
                    key={row.id}
                    className="min-w-0 space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                  >
                    <h3 className="text-sm font-semibold">{row.learnerName}</h3>
                    <p className="text-[10px] text-slate-500">
                      {row.assessmentNumber || "KNEC not assigned"}
                      {status(row) ? ` · ${status(row)}` : ""}
                    </p>
                    <dl className="grid grid-cols-2 gap-3">
                      {fields.map(([label, key]) => (
                        <div key={key} className="min-w-0">
                          <dt className="text-[10px] text-slate-500">
                            {label}
                          </dt>
                          <dd className="mt-1 break-words font-mono text-xs font-semibold">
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
                      {Number(row.outstanding) > 0 && (
                        <button
                          className="workspace-button-secondary"
                          onClick={() =>
                            setCarry({ id: row.id, name: row.learnerName })
                          }
                        >
                          Carry-forward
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
              <div className="p-3">
                <Pager resource={resource} page={page} setPage={setPage} />
              </div>
            </State>
          )}
          <p className="border-t border-slate-200 p-3 text-[10px] text-slate-500 dark:border-slate-800">
            Total outstanding includes earlier unpaid fees and current term
            fees. Payments clear older fees first. Open the statement for the
            term-by-term breakdown.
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
      {carry && (
        <CarryForwardDialog
          student={carry}
          close={() => setCarry(null)}
          changed={refresh}
        />
      )}
      {current.data && (
        <FeeCarryForwardPanel revision={revision} changed={refresh} />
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

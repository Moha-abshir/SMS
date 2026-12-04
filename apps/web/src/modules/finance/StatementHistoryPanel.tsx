import React, { useEffect, useState } from "react";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { Modal } from "../../components/Modal";
import { useApiResource } from "../../hooks/useApiResource";
import { Field, State, type Options } from "./FinanceWorkspaceParts";
import { LearnerStatementContent } from "./LearnerStatementContent";

type StudentLookup = {
  student: { id: string; firstName: string; middleName?: string | null; lastName: string; assessmentNumber?: string | null };
  class: { name: string };
};

export function StatementHistoryPanel({ options, currentYear }: { options: Options; currentYear: number }) {
  const [year, setYear] = useState(currentYear);
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [student, setStudent] = useState<string | null>(null);
  const years = [...new Set([currentYear, ...options.terms.map((item) => item.year as number)])].sort((a, b) => b - a);
  const terms = options.terms.filter((item) => item.year === year).sort((a, b) => a.termNumber - b.termNumber);
  const period = `academicYear=${year}${term ? `&termNumber=${term}` : ""}`;
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const lookup = useApiResource<StudentLookup[]>(
    query.length >= 2 ? `/api/finance/learners?search=${encodeURIComponent(query)}` : null,
    (value) => Array.isArray(value) && value.every((entry) => typeof entry?.student?.id === "string"),
  );

  return (
    <section aria-labelledby="statement-history" className="workspace-panel space-y-3">
      <h2 id="statement-history" className="text-sm font-semibold">Learner statement history</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[8rem_9rem_minmax(0,1fr)]">
        <Field title="Statement year">
          <select className="workspace-input w-full" value={year} onChange={(event) => { setYear(Number(event.currentTarget.value)); setTerm(""); }}>
            {years.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </Field>
        <Field title="Statement term">
          <select className="workspace-input w-full" value={term} onChange={(event) => setTerm(event.currentTarget.value)}>
            <option value="">All terms</option>
            {terms.map((item) => <option key={item.id} value={item.termNumber}>Term {item.termNumber}</option>)}
          </select>
        </Field>
        <div className="col-span-2 sm:col-span-1">
          <Field title="Find learner">
            <input type="search" className="workspace-input w-full" maxLength={100} placeholder="Name or KNEC assessment number" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
          </Field>
        </div>
      </div>
      {query === search.trim() && (
        <State resource={lookup} skeleton={<ContentSkeleton rows={3} />}>
          {lookup.data?.length ? (
            <ul aria-label="Matching learners" className="divide-y divide-slate-200 dark:divide-slate-800">
              {lookup.data.map((row) => (
                <li key={row.student.id}>
                  <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md px-2 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-sky-950/40" onClick={() => setStudent(row.student.id)}>
                    <span>
                      <span className="block break-words text-sm font-semibold">{[row.student.firstName, row.student.middleName, row.student.lastName].filter(Boolean).join(" ")}</span>
                      <span className="block text-xs text-slate-600 dark:text-slate-400">{[row.class.name, row.student.assessmentNumber].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="text-xs font-semibold text-sky-700 dark:text-sky-300">Open statement</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-600 dark:text-slate-400">No matching learners.</p>}
        </State>
      )}
      {student && <Statement student={student} period={period} school={options.school} close={() => setStudent(null)} />}
    </section>
  );
}

export function Statement({ student, period, school, close }: { student: string; period: string; school: Options["school"]; close: () => void }) {
  const filters = new URLSearchParams(period);
  const term = filters.get("termNumber");
  const resource = useApiResource<any>(
    `/api/finance/students/${student}/statement?${period}`,
    (value: any) =>
      Array.isArray(value?.ledger) && Boolean(value.account) && value.student?.id === student &&
      value.period?.academicYear === Number(filters.get("academicYear")) &&
      value.period?.termNumber === (term ? Number(term) : null),
  );
  return (
    <Modal isOpen onClose={close} title="Learner fee statement" compact maxWidth="max-w-5xl">
      <State resource={resource} skeleton={<ContentSkeleton layout="statement" />}>
        {resource.data && <LearnerStatementContent data={resource.data} school={school} />}
      </State>
    </Modal>
  );
}

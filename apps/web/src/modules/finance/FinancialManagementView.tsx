import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Receipt, ShieldCheck } from "lucide-react";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { RequestError } from "../../components/RequestError";
import { WorkspaceHeader } from "../../components/WorkspaceHeader";
import { useApiResource } from "../../hooks/useApiResource";
import { getPublicSettings } from "../../lib/publicSettings";
import { LedgerPanel } from "./PaymentLedgerPanel";
import { ReconciliationPanel } from "./FinanceReviewPanels";
import { Field } from "./FinanceWorkspaceParts";

const sections = [
  ["ledger", "Payments Ledger", Receipt],
  ["checks", "Balance checks", ShieldCheck],
] as const;
type Section = (typeof sections)[number][0];
type AccountingPeriod = { year: number; term: string };
type ConfiguredPeriod = { year: number; termNumber: number };
type School = { schoolName?: string; logoUrl?: string | null; lowerLogoUrl?: string | null; address?: string | null };

function isValidYear(year: number) {
  return Number.isInteger(year) && year >= 2000 && year <= 2200;
}

export function FinancialManagementView() {
  const [params] = useSearchParams();
  const initialSection = params.get("section");
  const [section, setSection] = useState<Section>(
    () => sections.find(([id]) => id === initialSection)?.[0] ?? "ledger",
  );
  const [selected, setSelected] = useState<AccountingPeriod | null>(() => {
    const year = Number(params.get("academicYear"));
    const term = params.get("termNumber");
    return isValidYear(year)
      ? { year, term: term && /^[1-3]$/.test(term) ? term : term === "" ? "" : "" }
      : null;
  });
  useEffect(() => {
    const paramSection = params.get("section");
    if (paramSection) {
      const matched = sections.find(([id]) => id === paramSection)?.[0];
      if (matched) setSection(matched);
    }
    const yearParam = params.get("academicYear");
    if (yearParam !== null) {
      const year = Number(yearParam);
      if (isValidYear(year)) {
        const term = params.get("termNumber");
        setSelected({ year, term: term && /^[1-3]$/.test(term) ? term : "" });
      }
    }
  }, [params]);
  const current = useApiResource<ConfiguredPeriod>(
    selected ? null : "/api/finance/current-period",
    (value) => {
      const period = value as ConfiguredPeriod;
      return isValidYear(period?.year) && [1, 2, 3].includes(period.termNumber);
    },
  );
  const [school, setSchool] = useState<School | null>(null);
  useEffect(() => {
    let active = true;
    getPublicSettings()
      .then((response) => {
        if (active) setSchool(response.data?.data ?? null);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const period = selected ?? (current.data && { year: current.data.year, term: String(current.data.termNumber) });
  const query = period ? new URLSearchParams({
    academicYear: String(period.year),
    ...(period.term ? { termNumber: period.term } : {}),
  }).toString() : "";
  const periodFields = period && (
    <>
      <Field title="Academic year">
        <input
          key={period.year}
          aria-label="Finance academic year"
          className="workspace-input w-full"
          type="number"
          min="2000"
          max="2200"
          defaultValue={period.year}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          onBlur={(event) => {
            const year = event.currentTarget.valueAsNumber;
            if (isValidYear(year) && year !== period.year) setSelected({ ...period, year });
            else event.currentTarget.value = String(period.year);
          }}
        />
      </Field>
      <Field title="Term">
        <select
          aria-label="Finance term"
          className="workspace-input w-full"
          value={period.term}
          onChange={(event) => setSelected({ ...period, term: event.currentTarget.value })}
        >
          <option value="">All terms</option>
          {[1, 2, 3].map((term) => <option key={term} value={term}>Term {term}</option>)}
        </select>
      </Field>
    </>
  );

  return (
    <div className="workspace-page">
      <WorkspaceHeader
        icon={Receipt}
        title="Financial Management"
        description="Find payments, reprint receipts, and check fee balances."
      />

      <div role="group" aria-label="Finance sections" className="workspace-tabs grid grid-cols-2 !overflow-visible sm:flex sm:flex-wrap">
        {sections.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            aria-pressed={section === id}
            onClick={() => setSection(id)}
            className={`flex min-w-0 items-center gap-1.5 rounded-md px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
              section === id
                ? "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {label}
          </button>
        ))}
      </div>

      {current.loading && <ContentSkeleton layout="table" filters />}
      {current.error && <RequestError message={current.error} onRetry={current.refresh} />}
      {period && (
        <>
          {section === "ledger" ? (
            <LedgerPanel period={query} periodFields={periodFields} school={school} />
          ) : (
            <div className="workspace-panel grid grid-cols-2 gap-3 sm:grid-cols-[9rem_11rem]">
              {periodFields}
            </div>
          )}
          {section === "checks" && <ReconciliationPanel period={query} />}
        </>
      )}
    </div>
  );
}

import { ChevronRight, RefreshCw, Search } from "lucide-react";
import React, { useEffect, useState } from "react";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { Modal } from "../../components/Modal";
import { useApiResource } from "../../hooks/useApiResource";
import { Field, Pager, State } from "./FinanceWorkspaceParts";

type EventDetail = { label: string; value: string };
type EventChange = {
  label: string;
  before: string | null;
  after: string | null;
};
type AuditEvent = {
  id: string;
  date: string;
  action: string;
  actor: string;
  actorId: string | null;
  subject: string;
  target: string | null;
  reference: string | null;
  amount: string | null;
  details: EventDetail[];
  changes: EventChange[];
};
const perPage = 25;
const areas = [
  ["", "All activity"],
  ["payments", "Fee payments"],
  ["fees", "Fee rates, bills and carry-forward"],
  ["expenses", "Expenses and categories"],
  ["income", "Non-fee income"],
  ["periods", "Academic periods"],
];
const clock = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "Africa/Nairobi",
});

function eventTime(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? `${clock.format(date)} EAT`
    : "Time unavailable";
}

export function Audit({ initialYear }: { initialYear: number }) {
  const [year, setYear] = useState(() =>
    Number.isInteger(initialYear) && initialYear >= 2000 && initialYear <= 2200
      ? initialYear
      : Number(
          new Intl.DateTimeFormat("en-KE", {
            year: "numeric",
            timeZone: "Africa/Nairobi",
          }).format(new Date()),
        ),
  );
  const [yearDraft, setYearDraft] = useState(String(year));
  const [term, setTerm] = useState("");
  const [area, setArea] = useState("");
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<AuditEvent | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  const params = new URLSearchParams({
    academicYear: String(year),
    limit: String(perPage),
    offset: String(page * perPage),
    search: query,
    ...(term && { termNumber: term }),
    ...(area && { area }),
  });
  const audit = useApiResource<{ items: AuditEvent[]; total: number }>(
    `/api/bursar/audit?${params}`,
    (value) => {
      const items = (value as { items?: AuditEvent[] })?.items;
      return (
        Array.isArray(items) &&
        items.every(
          (item) =>
            Array.isArray(item?.details) && Array.isArray(item?.changes),
        )
      );
    },
  );

  return (
    <section className="workspace-panel !p-0" aria-label="Finance activity">
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-3 sm:px-4 dark:border-slate-800">
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setYear(Number(yearDraft));
            setPage(0);
          }}
        >
          <Field title="Calendar year">
            <input
              type="number"
              required
              min={2000}
              max={2200}
              step={1}
              className="workspace-input block w-28"
              value={yearDraft}
              onChange={(event) => setYearDraft(event.target.value)}
            />
          </Field>
          {yearDraft !== String(year) && (
            <button type="submit" className="workspace-button-secondary">
              Apply year
            </button>
          )}
        </form>
        <Field title="Term">
          <select
            aria-label="Audit term"
            className="workspace-input w-full"
            value={term}
            onChange={(event) => {
              setTerm(event.target.value);
              setPage(0);
            }}
          >
            <option value="">All terms</option>
            {[1, 2, 3].map((t) => (
              <option key={t} value={t}>Term {t}</option>
            ))}
          </select>
        </Field>
        <Field title="Activity type">
          <select
            className="workspace-input w-full"
            value={area}
            onChange={(event) => {
              setArea(event.target.value);
              setPage(0);
            }}
          >
            {areas.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <div className="min-w-0 flex-[1_1_16rem]">
          <Field title="Search finance audit">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                aria-label="Search finance audit"
                className="workspace-input w-full !pl-9"
                maxLength={100}
                placeholder="Staff, learner, M-Pesa code or reference"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          </Field>
        </div>
        <button
          type="button"
          className="workspace-button-secondary"
          aria-label="Refresh activity"
          title="Refresh activity"
          onClick={audit.refresh}
          disabled={audit.loading}
        >
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
      <div className="p-3 sm:px-4">
        <State resource={audit} skeleton={<ContentSkeleton layout="audit" />}>
          {audit.data?.items.length ? (
            <>
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {audit.data.items.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg px-2 py-3 text-left hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 sm:grid-cols-[minmax(0,1fr)_auto_auto] dark:hover:bg-slate-800/60"
                      onClick={() => setSelected(row)}
                    >
                      <span className="min-w-0 break-words">
                        <span className="block text-xs font-medium text-sky-700 dark:text-sky-300">
                          {row.actor}
                        </span>
                        <span className="mt-1 block text-sm font-semibold">
                          {row.action}
                        </span>
                        <span className="mt-1 block text-xs text-slate-600 dark:text-slate-400">
                          {[
                            row.target || row.subject,
                            row.reference,
                            row.amount,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      <time
                        dateTime={row.date}
                        className="col-start-1 row-start-2 break-words text-xs text-slate-600 sm:col-start-2 sm:row-start-1 sm:text-right dark:text-slate-400"
                      >
                        {eventTime(row.date)}
                      </time>
                      <ChevronRight
                        aria-hidden="true"
                        className="col-start-2 row-start-1 h-4 w-4 text-slate-500 sm:col-start-3"
                      />
                    </button>
                  </li>
                ))}
              </ul>
              {(page > 0 || audit.data.total > perPage) && (
                <Pager resource={audit} page={page} setPage={setPage} />
              )}
            </>
          ) : (
            <p className="px-2 py-4 text-sm text-slate-600 dark:text-slate-400">
              {query || area
                ? "No audit events match these filters."
                : "No audit events."}
            </p>
          )}
        </State>
      </div>
      {selected && (
        <AuditDetails event={selected} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}

function AuditDetails({
  event,
  onClose,
}: {
  event: AuditEvent;
  onClose: () => void;
}) {
  const metadata = [
    { label: "Staff member", value: event.actor },
    { label: "Recorded at", value: eventTime(event.date) },
    { label: "Record type", value: event.subject },
    ...(event.reference
      ? [{ label: "Voucher / receipt", value: event.reference }]
      : []),
    ...(event.actor === "Staff name unavailable" && event.actorId
      ? [{ label: "Staff ID", value: event.actorId }]
      : []),
  ];
  return (
    <Modal isOpen title={event.action} onClose={onClose} maxWidth="max-w-2xl">
      <dl className="workspace-panel grid grid-cols-1 gap-3 sm:grid-cols-2">
        {metadata.map(({ label, value }) => (
          <div key={label} className="min-w-0 break-words">
            <dt className="text-xs text-slate-600 dark:text-slate-400">
              {label}
            </dt>
            <dd className="mt-0.5 text-sm font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {event.changes.length > 0 && (
        <section aria-label="Changes" className="space-y-2">
          <h3 className="text-sm font-semibold">Changes</h3>
          <dl className="workspace-panel divide-y divide-slate-200 !p-0 dark:divide-slate-800">
            {event.changes.map((change) => (
              <div key={change.label} className="space-y-2 p-3">
                <dt className="text-sm font-medium">{change.label}</dt>
                <dd className="grid grid-cols-2 gap-3 text-sm">
                  <div className="min-w-0 break-words">
                    <span className="block text-xs text-slate-600 dark:text-slate-400">
                      Before
                    </span>
                    <span>{change.before ?? "—"}</span>
                  </div>
                  <div className="min-w-0 break-words">
                    <span className="block text-xs text-slate-600 dark:text-slate-400">
                      After
                    </span>
                    <span>{change.after ?? "—"}</span>
                  </div>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {event.details.length > 0 && (
        <section aria-label="Record details" className="space-y-2">
          <h3 className="text-sm font-semibold">Record details</h3>
          <dl className="workspace-panel grid grid-cols-1 gap-3 sm:grid-cols-2">
            {event.details.map(({ label, value }) => (
              <div key={label} className="min-w-0 break-words">
                <dt className="text-xs text-slate-600 dark:text-slate-400">
                  {label}
                </dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-sm">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </Modal>
  );
}

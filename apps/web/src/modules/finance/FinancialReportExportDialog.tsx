import { Download, Printer } from "lucide-react";
import React, { useId } from "react";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { Modal } from "../../components/Modal";
import { useApiResource } from "../../hooks/useApiResource";
import { printElement } from "../../lib/printElement";
import { State, csv, fmt, formatMethod } from "./FinanceWorkspaceParts";

export type ReportExportKind = "collections" | "expenses";
type ReportTransaction = {
  date: string;
  amount: string;
  payer?: string | null;
  learner?: string;
  method?: string;
  category?: string;
  description?: string;
};
const columns = {
  collections: ["Date", "Paid by", "Learner", "Method", "Amount (KES)"],
  expenses: ["Date", "Category", "Description", "Amount (KES)"],
};

export function FinancialReportExportDialog({
  kind,
  query,
  periodLabel,
  dateLabel,
  school,
  onClose,
}: {
  kind: ReportExportKind;
  query: string;
  periodLabel: string;
  dateLabel: string;
  school: { schoolName?: string } | null;
  onClose: () => void;
}) {
  const id = useId();
  const title = kind === "collections" ? "Fee collections" : "Expenses";
  const heading = columns[kind];
  const report = useApiResource<{ items: ReportTransaction[] }>(
    `/api/bursar/reports/${kind}?${query}`,
    (value) => Array.isArray((value as { items?: unknown })?.items),
  );
  const rows = (report.data?.items ?? []).map((row) =>
    kind === "collections"
      ? [
          row.date,
          row.payer || "Not recorded",
          row.learner ?? "",
          formatMethod(row.method),
          row.amount,
        ]
      : [row.date, row.category ?? "", row.description ?? "", row.amount],
  );
  const context = [periodLabel, dateLabel].filter(Boolean).join(" · ");
  const filename = `${kind}-${periodLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Export ${title.toLowerCase()}`}
      maxWidth="max-w-5xl"
    >
      <State resource={report} skeleton={<ContentSkeleton layout="table" />}>
        {rows.length > 0 ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {context} · {rows.length.toLocaleString("en-KE")} transactions
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="workspace-button-secondary"
                  onClick={() =>
                    csv(
                      rows.map((row) =>
                        Object.fromEntries(
                          heading.map((label, i) => [label, row[i]]),
                        ),
                      ),
                      filename,
                    )
                  }
                >
                  <Download aria-hidden className="h-4 w-4" /> Download CSV
                </button>
                <button
                  type="button"
                  className="workspace-button-primary"
                  onClick={() =>
                    printElement(id, `${title} · ${periodLabel}`, {
                      table: true,
                      landscape: kind === "collections",
                      heading: title,
                      details: [school?.schoolName, context]
                        .filter(Boolean)
                        .join(" · "),
                    })
                  }
                >
                  <Printer aria-hidden className="h-4 w-4" /> Print / Save PDF
                </button>
              </div>
            </div>
            <div
              className="workspace-table-scroll border border-slate-200 dark:border-slate-800"
              tabIndex={0}
              aria-label={`${title} export preview`}
            >
              <div id={id} className="physical-paper-document rounded-lg p-2">
                <table className="w-full min-w-[30rem] text-left text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      {heading.map((label, i) => (
                        <th
                          key={label}
                          scope="col"
                          className={`p-2.5 ${i === heading.length - 1 ? "text-right" : ""}`}
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {rows.map((row, index) => (
                      <tr key={index}>
                        {row.map((value, i) => (
                          <td
                            key={heading[i]}
                            className={`break-words p-2.5 ${i === heading.length - 1 ? "whitespace-nowrap text-right tabular-nums" : ""}`}
                          >
                            {i === heading.length - 1
                              ? fmt(value).replace(/^KES /, "")
                              : value}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-400 font-bold">
                      <th colSpan={heading.length - 1} scope="row" className="p-2.5 text-right uppercase text-xs">
                        Total (KES)
                      </th>
                      <td className="whitespace-nowrap p-2.5 text-right tabular-nums">
                        {fmt(
                          rows.reduce(
                            (sum, r) => sum + Math.round(Number(r[heading.length - 1] || 0) * 100),
                            0,
                          ) / 100,
                        ).replace(/^KES /, "")}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </>
        ) : (
          <p className="py-3 text-sm text-slate-600 dark:text-slate-400">
            No transactions for this period.
          </p>
        )}
      </State>
    </Modal>
  );
}

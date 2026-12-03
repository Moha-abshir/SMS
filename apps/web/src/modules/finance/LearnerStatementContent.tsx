import React, { useId } from "react";
import { Printer } from "lucide-react";
import { printElement } from "../../lib/printElement";
import { fmt, date, SchoolHeader, button } from "./FinanceWorkspaceParts";

function CarryForwardAmount({
  value,
}: {
  value: { amount: string; sourceTerm: number; sourceYear: number };
}) {
  return (
    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
      Approved amount <strong>{fmt(value.amount)}</strong> · From Term{" "}
      {value.sourceTerm} / {value.sourceYear}
    </p>
  );
}

export function LearnerStatementContent({ data, school }: any) {
  const printId = `fee-statement-${useId().replace(/:/g, "")}`;
  const account = data.account;
  const decisionNotes = (data.deferrals ?? []).filter(
    (decision: any) =>
      !decision.inStatementPeriod ||
      decision.status !== "APPROVED" ||
      decision.reason ||
      decision.approvedAmount == null,
  );
  const amount = (v: any) => (v === undefined || v === null ? "—" : fmt(v));
  const period = data.period?.termNumber
    ? `Term ${data.period.termNumber} · ${data.period.academicYear}`
    : `Academic year ${data.period?.academicYear || ""}`;
  const isTerm = Boolean(data.period?.termNumber);
  const metrics = [
    [
      isTerm ? "Current term fees" : "Fees for the year",
      account ? account.expectedAmount : data.summary.totalBilled,
    ],
    [
      "Previous unpaid fees at opening",
      account?.arrearsBroughtForward || "0.00",
    ],
    [
      isTerm ? "Payments this term" : "Payments this year",
      account?.paidAmount ?? data.summary.totalPaid,
    ],
    [
      "Previous fees remaining",
      account?.previousBalance ??
        Math.max(
          Number(account?.openingBalance || 0) -
            Number(account?.paidToArrears || 0),
          0,
        ),
    ],
    [
      "Current fees remaining",
      account?.balanceComplete === false
        ? null
        : (account?.currentBalance ??
          Math.max(
            Number(account?.outstanding || 0) -
              Math.max(
                Number(account?.openingBalance || 0) -
                  Number(account?.paidToArrears || 0),
                0,
              ),
            0,
          )),
    ],
    [
      "Total outstanding",
      account?.outstanding ?? Math.max(data.summary.totalBalance, 0),
    ],
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">{period}</p>
        <button
          className={button}
          onClick={() =>
            printElement(printId, "Learner Fee Statement", { table: true })
          }
        >
          <Printer className="mr-1.5 h-3.5 w-3.5" />
          Print statement / Save PDF
        </button>
      </div>
      <div id={printId} className="space-y-4">
        <div className="hidden print:block">
          <SchoolHeader school={school} title="Learner Fee Statement" />
        </div>
        <header className="border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {data.student.fullName}
            </h3>
            <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
              {data.student.className}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            KNEC: {data.student.assessmentNumber || "Not assigned"} · {period}
          </p>
          {account?.guardianName && (
            <p className="mt-1 text-xs text-slate-500">
              Guardian: {account.guardianName} · {account.guardianPhone}
            </p>
          )}
        </header>
        {account?.balanceComplete === false && (
          <p
            role="alert"
            className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
          >
            The selected term has no configured fee rate or saved bill. The term
            fee and final advance cannot yet be confirmed; any outstanding
            amount below covers recorded charges only.
          </p>
        )}
        {data.summary.ledgerReconciles === false && (
          <p
            role="alert"
            className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
          >
            Recorded bills and receipts need reconciliation. Ask the Head
            Teacher to review the account before relying on this statement.
          </p>
        )}
        <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3 dark:border-slate-800">
          {metrics.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                {label}
              </dt>
              <dd className="mt-1 break-words font-mono text-xs font-semibold">
                {amount(value)}
              </dd>
            </div>
          ))}
        </dl>
        {account && (
          <p className="text-[10px] leading-relaxed text-slate-500">
            Cash received in this period: {amount(account.paidAmount)}. Applied
            to previous unpaid fees: {amount(account.paidToArrears)}. Applied to
            this period’s fees, after previous fees:{" "}
            {amount(account.appliedToTerm)}. Previous debt is not counted as a
            new charge or new cash receipt. New overpayments are not accepted.
          </p>
        )}
        {Number(account?.advanceBroughtForward) > 0 && (
          <p className="text-xs text-slate-500">
            Historical credit of {fmt(account.advanceBroughtForward)} is
            included in this account. Existing payments are retained; no new
            excess payment is accepted.
          </p>
        )}
        {!!decisionNotes.length && (
          <details className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <summary className="text-xs font-semibold">
              Carry-forward decisions
            </summary>
            {decisionNotes.map((d: any, i: number) => (
              <p key={d.id || i} className="mt-2 text-xs text-slate-500">
                Term {d.termNumber} / {d.year} · {d.status}
                {d.approvedAmount
                  ? ` · Permission for ${fmt(d.approvedAmount)}`
                  : ""}
                {d.untilYear
                  ? ` · Until Term ${d.untilTerm} / ${d.untilYear}`
                  : ""}
                {d.reason ? ` · ${d.reason}` : ""}
              </p>
            ))}
          </details>
        )}
        <div className="hidden overflow-x-auto sm:block print:block">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-500 dark:border-slate-800">
              <tr>
                {[
                  "Date",
                  "Details",
                  "Charges",
                  "Payments / advances",
                  "Running balance",
                ].map((label) => (
                  <th className="px-2 py-2" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.ledger.map((row: any) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap px-2 py-3">
                    {date(row.date)}
                  </td>
                  <td className="px-2 py-3">
                    {row.description}
                    {row.carryForward && (
                      <CarryForwardAmount value={row.carryForward} />
                    )}
                    {row.allocations?.map((a: any, i: number) => (
                      <p key={i} className="mt-1 text-[10px] text-slate-500">
                        Applied to Term {a.termNumber} / {a.year}:{" "}
                        {fmt(a.amount)}
                      </p>
                    ))}
                  </td>
                  <td className="whitespace-nowrap px-2 py-3 font-mono">
                    {row.debit ? fmt(row.debit) : "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-3 font-mono">
                    {row.credit ? fmt(row.credit) : "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-3 font-mono">
                    {fmt(row.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-2 sm:hidden print:hidden">
          {data.ledger.map((row: any) => (
            <article
              key={row.id}
              className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
            >
              <p className="text-[10px] text-slate-500">{date(row.date)}</p>
              <p className="mt-1 break-words text-xs font-semibold">
                {row.description}
              </p>
              {row.carryForward && (
                <CarryForwardAmount value={row.carryForward} />
              )}
              {row.allocations?.map((a: any, i: number) => (
                <p key={i} className="mt-1 text-[10px] text-slate-500">
                  Applied to Term {a.termNumber} / {a.year}: {fmt(a.amount)}
                </p>
              ))}
              <div className="mt-2 grid grid-cols-2 gap-2 text-[10px]">
                {!row.carryForward && (
                  <p className="text-slate-500">
                    {row.debit ? "Charge" : "Payment / advance"}
                    <strong className="mt-1 block break-words font-mono text-xs text-slate-800 dark:text-slate-100">
                      {fmt(row.debit || row.credit)}
                    </strong>
                  </p>
                )}
                <p className="text-slate-500">
                  Running balance
                  <strong className="mt-1 block break-words font-mono text-xs text-slate-800 dark:text-slate-100">
                    {fmt(row.balance)}
                  </strong>
                </p>
              </div>
            </article>
          ))}
        </div>
        {!data.ledger.length && (
          <p className="py-3 text-xs text-slate-500">
            No transactions for this period.
          </p>
        )}
        {!!data.openingSources?.length && (
          <details className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <summary className="cursor-pointer text-xs font-semibold text-sky-600 dark:text-sky-400">
              How the brought-forward balance was calculated
            </summary>
            <div className="mt-3 space-y-3">
              {data.openingSources.map((source: any) => (
                <div
                  key={`${source.year}-${source.termNumber}`}
                  className="text-xs"
                >
                  <p className="font-semibold">
                    {source.year} · Term {source.termNumber}
                  </p>
                  <p className="mt-1 break-words text-[10px] text-slate-500">
                    Charges {fmt(source.charges)} · Cash receipts{" "}
                    {fmt(source.paid)} ·{" "}
                    {Number(source.closingBalance) < 0
                      ? "Advance"
                      : "Outstanding"}{" "}
                    {fmt(Math.abs(Number(source.closingBalance)))}
                  </p>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

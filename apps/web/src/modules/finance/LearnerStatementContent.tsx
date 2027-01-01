import React, { useId } from "react";
import { Printer } from "lucide-react";
import { printElement } from "../../lib/printElement";
import { fmt, SchoolHeader, button } from "./FinanceWorkspaceParts";
import { LearnerStatementLedger } from "./LearnerStatementLedger";

export function LearnerStatementContent({ data, school }: any) {
  const printId = `fee-statement-${useId().replace(/:/g, "")}`;
  const account = data.account;
  const guardian = [account?.guardianName, account?.guardianPhone]
    .filter(Boolean)
    .join(" · ");
  const openingSources = data.openingSources ?? [];
  const decisionNotes = (data.deferrals ?? []).filter(
    (decision: any) =>
      !decision.inStatementPeriod ||
      decision.status !== "APPROVED" ||
      decision.reason ||
      decision.approvedAmount == null,
  );
  const period = data.period?.termNumber
    ? `Term ${data.period.termNumber} · ${data.period.academicYear}`
    : `Academic year ${data.period?.academicYear || ""}`;
  const previousRemaining =
    account?.previousBalance ??
    Math.max(
      Number(account?.openingBalance || 0) -
        Number(account?.paidToArrears || 0),
      0,
    );
  const details = account
    ? [
        ["Fees for the period", account.expectedAmount],
        ["Previous unpaid fees at opening", account.arrearsBroughtForward],
        ["Previous fees remaining", previousRemaining],
        [
          "Current fees remaining",
          account.balanceComplete === false
            ? null
            : (account.currentBalance ??
              Math.max(
                Number(account.outstanding || 0) - Number(previousRemaining),
                0,
              )),
        ],
        ["Paid towards earlier fees", account.paidToArrears],
        ["Applied to this period’s fees", account.appliedToTerm],
        ...(Number(account.advanceBroughtForward) > 0
          ? [["Historical credit", account.advanceBroughtForward]]
          : []),
      ]
    : [];

  return (
    <article
      id={printId}
      className="space-y-2 text-slate-900 dark:text-slate-100"
    >
      <div className="hidden print:block">
        <SchoolHeader
          school={school}
          title="Learner Fee Statement"
          levelCategory={data.student?.levelCategory}
          className={data.student?.className}
        />
      </div>
      <header className="flex items-start justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold">
            {data.student.fullName}
          </h3>
          <p className="mt-0.5 break-words text-xs text-slate-600 dark:text-slate-400">
            {data.student.className} · {period}
          </p>
          <p className="mt-0.5 break-words text-[11px] text-slate-600 dark:text-slate-400">
            KNEC {data.student.assessmentNumber || "not assigned"}
          </p>
          {guardian && (
            <p className="hidden text-[11px] print:block">
              Guardian {guardian}
            </p>
          )}
        </div>
        <button
          type="button"
          className={`${button} no-print min-h-9 shrink-0 gap-1.5 px-2 text-xs print:hidden`}
          aria-label="Print statement / Save PDF"
          onClick={() =>
            printElement(printId, "Learner Fee Statement", { table: true })
          }
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          <span>Print / PDF</span>
        </button>
      </header>

      {account?.balanceComplete === false && (
        <p
          role="alert"
          className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
        >
          Fees for the selected term are pending setup. The balance reflects
          recorded charges.
        </p>
      )}
      {data.summary.ledgerReconciles === false && (
        <p
          role="alert"
          className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
        >
          Recorded bills and receipts need reconciliation. Ask the Head Teacher
          to review the account before relying on this statement.
        </p>
      )}

      <LearnerStatementLedger
        rows={data.ledger}
        openingBalance={account?.openingBalance}
        closingBalance={data.summary.ledgerBalance ?? data.summary.totalBalance}
      />

      {!!(
        guardian ||
        details.length ||
        openingSources.length ||
        decisionNotes.length
      ) && (
        <details className="no-print border-b border-slate-200 pb-2 text-xs print:hidden dark:border-slate-800">
          <summary className="cursor-pointer rounded-sm py-1 font-semibold text-sky-700 dark:text-sky-300">
            Statement details
          </summary>
          <div className="space-y-3 pt-2">
            {guardian && <p className="break-words">Guardian {guardian}</p>}
            {!!details.length && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                {details.map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[11px] text-slate-600 dark:text-slate-400">
                      {label}
                    </dt>
                    <dd className="font-medium tabular-nums">
                      {value == null ? "—" : fmt(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {!!openingSources.length && (
              <section>
                <h4 className="font-semibold">Opening balance by term</h4>
                {openingSources.map((source: any) => (
                  <p
                    key={`${source.year}-${source.termNumber}`}
                    className="mt-1 break-words text-slate-600 dark:text-slate-400"
                  >
                    <span className="font-medium">
                      {source.year} · Term {source.termNumber}
                    </span>
                    {" · "}Charges {fmt(source.charges)} · Payments{" "}
                    {fmt(source.paid)} ·{" "}
                    {Number(source.closingBalance) < 0
                      ? "Credit"
                      : "Outstanding"}{" "}
                    {fmt(Math.abs(Number(source.closingBalance)))}
                  </p>
                ))}
              </section>
            )}
            {!!decisionNotes.length && (
              <section>
                <h4 className="font-semibold">Carry-forward decisions</h4>
                {decisionNotes.map((decision: any, index: number) => (
                  <p
                    key={decision.id || index}
                    className="mt-1 break-words text-slate-600 dark:text-slate-400"
                  >
                    Term {decision.termNumber} / {decision.year} ·{" "}
                    {decision.status}
                    {decision.approvedAmount
                      ? ` · Approved ${fmt(decision.approvedAmount)}`
                      : ""}
                    {decision.untilYear
                      ? ` · Through Term ${decision.untilTerm} / ${decision.untilYear}`
                      : ""}
                    {decision.reason ? ` · ${decision.reason}` : ""}
                  </p>
                ))}
              </section>
            )}
          </div>
        </details>
      )}
    </article>
  );
}

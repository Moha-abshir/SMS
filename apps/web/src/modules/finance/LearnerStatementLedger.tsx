import React from "react";

interface StatementEntry {
  id: string;
  date: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
  allocations?: { amount: string; termNumber: number; year: number }[];
  carryForward?: { amount: string; sourceTerm: number; sourceYear: number };
}

const ledgerDate = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});
const ledgerAmount = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const paymentMethods: Record<string, string> = {
  CASH: "Cash",
  MANUAL_MPESA: "M-Pesa",
  MPESA_STK_PUSH: "M-Pesa",
  BANK_DEPOSIT: "Bank deposit",
  CHEQUE: "Cheque",
  OTHER: "Other payment",
};
const amountClass = "whitespace-nowrap text-right tabular-nums";

function Balance({ value }: { value: number }) {
  const marker = value < 0 ? "Cr" : value > 0 ? "Dr" : "";
  return (
    <span
      className={`inline-grid grid-cols-[auto_1.7rem] items-baseline gap-1 font-semibold ${amountClass} ${value < 0 ? "text-teal-700 dark:text-teal-300" : "text-slate-900 dark:text-slate-100"}`}
    >
      {ledgerAmount.format(Math.abs(value))}
      <span className="text-[10px]">{marker}</span>
    </span>
  );
}

function TransactionDetails({ row }: { row: StatementEntry }) {
  const [reference, method] = row.description.split(" · ");
  const channel = row.id.startsWith("payment:")
    ? paymentMethods[method]
    : undefined;
  return (
    <div className="min-w-0 space-y-1">
      <p className="break-words font-semibold text-slate-900 dark:text-slate-100">
        {channel ? reference : row.description}
      </p>
      {channel && (
        <p className="text-[11px] text-slate-600 dark:text-slate-400">
          {channel}
        </p>
      )}
      {row.allocations?.map((allocation) => (
        <p
          key={`${allocation.year}:${allocation.termNumber}`}
          className="break-words text-[11px] text-slate-600 dark:text-slate-400"
        >
          Applied to Term {allocation.termNumber} / {allocation.year} ·{" "}
          <span className="tabular-nums">
            {ledgerAmount.format(Number(allocation.amount))}
          </span>
        </p>
      ))}
    </div>
  );
}

function amountOrDash(value: number) {
  return value === 0 ? "—" : ledgerAmount.format(value);
}

export function LearnerStatementLedger({
  rows,
  openingBalance,
  closingBalance,
}: {
  rows: StatementEntry[];
  openingBalance?: string | number;
  closingBalance: number;
}) {
  const opening = Number(
    openingBalance ?? rows.find((row) => row.id === "opening")?.balance ?? 0,
  );
  const transactions = rows.filter(
    (row) =>
      row.id !== "opening" &&
      !row.carryForward &&
      (row.debit !== 0 || row.credit !== 0),
  );
  const carried = rows.filter((row) => row.carryForward != null);

  return (
    <section className="space-y-3" aria-label="Statement ledger">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Transactions
        </h4>
        <p className="text-[11px] text-slate-600 dark:text-slate-400">
          Dr = balance due · Cr = credit
        </p>
      </div>

      {opening !== 0 && (
        <div className="flex items-baseline justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-900">
          <span className="font-medium text-slate-600 dark:text-slate-400">
            Opening balance (KES)
          </span>
          <Balance value={opening} />
        </div>
      )}

      {transactions.length ? (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-slate-200 sm:block print:block dark:border-slate-800">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                <tr>
                  <th scope="col" className="px-3 py-2">
                    Date
                  </th>
                  <th scope="col" className="w-full px-3 py-2">
                    Details
                  </th>
                  <th scope="col" className={`px-3 py-2 ${amountClass}`}>
                    Charges (KES)
                  </th>
                  <th scope="col" className={`px-3 py-2 ${amountClass}`}>
                    Paid (KES)
                  </th>
                  <th scope="col" className={`px-3 py-2 ${amountClass}`}>
                    Balance (KES)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {transactions.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="whitespace-nowrap px-3 py-3 text-slate-600 dark:text-slate-400">
                      {ledgerDate.format(new Date(row.date))}
                    </td>
                    <td className="px-3 py-3">
                      <TransactionDetails row={row} />
                    </td>
                    <td className={`px-3 py-3 ${amountClass}`}>
                      {amountOrDash(row.debit)}
                    </td>
                    <td className={`px-3 py-3 ${amountClass}`}>
                      {amountOrDash(row.credit)}
                    </td>
                    <td className={`px-3 py-3 ${amountClass}`}>
                      <Balance value={row.balance} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 sm:hidden print:hidden dark:divide-slate-800 dark:border-slate-800">
            {transactions.map((row) => (
              <article key={row.id} className="space-y-2.5 p-3 text-xs">
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {ledgerDate.format(new Date(row.date))}
                </p>
                <TransactionDetails row={row} />
                <dl className="grid grid-cols-3 gap-2 border-t border-slate-200 pt-2 dark:border-slate-800">
                  <div className={amountClass}>
                    <dt className="text-[10px] text-slate-600 dark:text-slate-400">
                      Charges (KES)
                    </dt>
                    <dd>{amountOrDash(row.debit)}</dd>
                  </div>
                  <div className={amountClass}>
                    <dt className="text-[10px] text-slate-600 dark:text-slate-400">
                      Paid (KES)
                    </dt>
                    <dd>{amountOrDash(row.credit)}</dd>
                  </div>
                  <div className={amountClass}>
                    <dt className="text-[10px] text-slate-600 dark:text-slate-400">
                      Balance (KES)
                    </dt>
                    <dd>
                      <Balance value={row.balance} />
                    </dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        </>
      ) : (
        <p className="py-2 text-xs text-slate-600 dark:text-slate-400">
          No transactions for this period.
        </p>
      )}

      <div className="flex items-baseline justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
        <span className="font-semibold">Closing balance (KES)</span>
        <Balance value={closingBalance} />
      </div>

      {carried.length > 0 && (
        <section
          aria-label="Approved carry-forwards"
          className="overflow-hidden rounded-lg border border-sky-200 bg-sky-50/50 dark:border-sky-900 dark:bg-sky-950/20"
        >
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-b border-sky-200 px-3 py-2 dark:border-sky-900">
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Approved carry-forwards
            </h4>
            <p className="text-[10px] font-medium text-slate-600 dark:text-slate-400">
              Approved amount (KES)
            </p>
          </div>
          <ul className="divide-y divide-sky-200 dark:divide-sky-900">
            {carried.map((row) => {
              const approval = row.carryForward!;
              return (
                <li
                  key={row.id}
                  className="flex items-start justify-between gap-3 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-slate-900 dark:text-slate-100">
                      {row.description}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                      From Term {approval.sourceTerm} / {approval.sourceYear} ·{" "}
                      {ledgerDate.format(new Date(row.date))}
                    </p>
                  </div>
                  <strong className={amountClass}>
                    {ledgerAmount.format(Number(approval.amount))}
                  </strong>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}

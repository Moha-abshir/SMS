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
  waiver?: { category: string; reason: string | null };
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
      className={`inline-grid grid-cols-[auto_1.1rem] items-baseline gap-1 font-semibold ${amountClass} ${value < 0 ? "text-teal-700 dark:text-teal-300" : "text-slate-900 dark:text-slate-100"}`}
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
  const allocations = row.allocations?.map(
    ({ termNumber, year, amount }) =>
      `Applied to Term ${termNumber} / ${year}: ${ledgerAmount.format(Number(amount))}`,
  );
  const note = row.id.startsWith("waiver:")
    ? row.waiver?.reason || "Approved fee reduction"
    : [channel, ...(allocations ?? [])].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0">
      <p className="break-words font-semibold text-slate-900 dark:text-slate-100">
        {channel ? reference : row.description}
      </p>
      {note && (
        <p className="mt-0.5 break-words text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
          {note}
        </p>
      )}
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

  const totals = transactions.reduce(
    (totals, row) => ({
      charges: totals.charges + Math.round(row.debit * 100),
      waived:
        totals.waived +
        (row.id.startsWith("waiver:") ? Math.round(row.credit * 100) : 0),
      paid:
        totals.paid +
        (row.id.startsWith("waiver:") ? 0 : Math.round(row.credit * 100)),
    }),
    { charges: 0, waived: 0, paid: 0 },
  );
  const hasWaivers = totals.waived > 0;

  return (
    <section className="space-y-2" aria-label="Statement ledger">
      <section
        aria-label="Account summary"
        className="overflow-hidden rounded-md border border-slate-200 dark:border-slate-800"
      >
        <h4 className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
          Account summary (KES)
        </h4>
        <dl
          className={`grid grid-cols-2 gap-x-4 gap-y-1 px-3 py-1.5 text-xs leading-tight sm:py-2.5 ${
            hasWaivers
              ? "sm:grid-cols-5 print:grid-cols-5"
              : "sm:grid-cols-4 print:grid-cols-4"
          }`}
        >
          <div>
            <dt className="text-[11px] text-slate-600 dark:text-slate-400">
              Opening balance
            </dt>
            <dd className="mt-0.5">
              <Balance value={opening} />
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-slate-600 dark:text-slate-400">
              Charges
            </dt>
            <dd className="mt-0.5 font-semibold tabular-nums">
              {ledgerAmount.format(totals.charges / 100)}
            </dd>
          </div>
          {hasWaivers && (
            <div>
              <dt className="text-[11px] text-slate-600 dark:text-slate-400">
                Waived
              </dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                {ledgerAmount.format(totals.waived / 100)}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-[11px] text-slate-600 dark:text-slate-400">
              Payments
            </dt>
            <dd className="mt-0.5 font-semibold tabular-nums">
              {ledgerAmount.format(totals.paid / 100)}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Closing balance
            </dt>
            <dd className="mt-0.5">
              <Balance value={closingBalance} />
            </dd>
          </div>
        </dl>
      </section>

      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Transactions
        </h4>
        <p className="text-[10px] text-slate-600 dark:text-slate-400">
          Dr = balance due · Cr = credit
        </p>
      </div>
      {transactions.length ? (
        <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-semibold uppercase text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <tr>
                <th
                  scope="col"
                  className="hidden px-2 py-1.5 sm:table-cell sm:px-3 print:table-cell"
                >
                  Date
                </th>
                <th scope="col" className="w-full px-2 py-1.5 sm:px-3">
                  Details
                </th>
                <th
                  scope="col"
                  className={`hidden px-3 py-1.5 sm:table-cell print:table-cell ${amountClass}`}
                >
                  Charges (KES)
                </th>
                <th
                  scope="col"
                  className={`hidden px-3 py-1.5 sm:table-cell print:table-cell ${amountClass}`}
                >
                  {hasWaivers ? "Paid / Waived (KES)" : "Paid (KES)"}
                </th>
                <th
                  scope="col"
                  className="px-2 py-1.5 text-right sm:hidden print:hidden"
                >
                  Amount (KES)
                </th>
                <th
                  scope="col"
                  className="whitespace-nowrap px-2 py-1.5 text-right sm:px-3"
                >
                  Balance (KES)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {transactions.map((row) => {
                const date = ledgerDate.format(new Date(row.date));
                return (
                  <tr key={row.id} className="align-top">
                    <td className="hidden whitespace-nowrap px-3 py-2 text-slate-600 sm:table-cell print:table-cell dark:text-slate-400">
                      {date}
                    </td>
                    <td className="min-w-24 px-2 py-1.5 sm:px-3 sm:py-2">
                      <p className="mb-0.5 text-[10px] text-slate-600 sm:hidden print:hidden dark:text-slate-400">
                        {date}
                      </p>
                      <TransactionDetails row={row} />
                    </td>
                    <td
                      className={`hidden px-3 py-2 sm:table-cell print:table-cell ${amountClass}`}
                    >
                      {amountOrDash(row.debit)}
                    </td>
                    <td
                      className={`hidden px-3 py-2 sm:table-cell print:table-cell ${amountClass} ${row.id.startsWith("waiver:") ? "text-emerald-700 dark:text-emerald-300 font-medium" : ""}`}
                    >
                      {amountOrDash(row.credit)}
                      {row.id.startsWith("waiver:") && row.credit > 0 ? " (Waived)" : ""}
                    </td>
                    <td
                      className={`px-2 py-1.5 sm:hidden print:hidden ${amountClass}`}
                    >
                      {row.debit !== 0 && (
                        <span className="block">
                          {ledgerAmount.format(row.debit)} <small>Dr</small>
                        </span>
                      )}
                      {row.credit !== 0 && (
                        <span className={`block ${row.id.startsWith("waiver:") ? "text-emerald-700 dark:text-emerald-300" : ""}`}>
                          {ledgerAmount.format(row.credit)}{" "}
                          <small>{row.id.startsWith("waiver:") ? "Waived" : "Cr"}</small>
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-2 py-1.5 sm:px-3 sm:py-2 ${amountClass}`}
                    >
                      <Balance value={row.balance} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="px-3 py-2 text-xs text-slate-600 dark:text-slate-400">
          No transactions for this period.
        </p>
      )}

      {carried.length > 0 && (
        <section
          aria-label="Approved carry-forwards"
          className="border-y border-slate-200 py-1 dark:border-slate-800"
        >
          <div className="flex flex-wrap justify-between gap-x-3 px-2 py-1">
            <h4 className="text-xs font-semibold">Approved carry-forwards</h4>
            <p className="text-[10px] text-slate-600 dark:text-slate-400">
              Approved amount (KES)
            </p>
          </div>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {carried.map((row) => {
              const approval = row.carryForward!;
              return (
                <li
                  key={row.id}
                  className="flex items-start justify-between gap-3 px-2 py-1.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="break-words font-medium">{row.description}</p>
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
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

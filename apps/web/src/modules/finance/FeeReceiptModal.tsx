import React, { useId } from "react";
import { resolveSchoolLogo } from "../../lib/schoolLogo";
import { Printer } from "lucide-react";
import { Modal } from "../../components/Modal";
import { printElement } from "../../lib/printElement";
import "./feeReceipt.css";

interface ReceiptAllocation {
  billId?: string;
  termNumber: number;
  year: number;
  amount: string | number;
}

interface FeeReceipt {
  receiptNumber: string;
  studentName?: string;
  studentFirstName?: string;
  studentLastName?: string;
  className?: string;
  levelCategory?: string;
  assessmentNumber?: string | null;
  amountPaid: string | number;
  balanceAfterPayment?: string | number | null;
  paidBy?: string;
  paymentDate?: string;
  createdAt?: string;
  recordedByName?: string;
  academicYear?: number;
  termNumber?: number;
  paymentMethod: string;
  mpesaRefCode?: string | null;
  bankRefNumber?: string | null;
  isReversed?: boolean;
  allocations?: ReceiptAllocation[];
}

interface ReceiptSchool {
  schoolName?: string;
  logoUrl?: string | null;
  lowerLogoUrl?: string | null;
  poBox?: string | null;
  address?: string | null;
  contactPhone?: string | null;
}

const units = [
  "",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const historicalMethods: Record<string, string> = {
  BANK_DEPOSIT: "Bank deposit",
  CHEQUE: "Cheque",
  OTHER: "Other",
};
const tens = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];
const shillings = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 0 });
const currency = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const receiptDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "short",
  timeZone: "Africa/Nairobi",
});

function words(value: number): string {
  if (value === 0) return "zero";
  if (value < 20) return units[value];
  if (value < 100) {
    const unit = value % 10;
    return tens[Math.floor(value / 10)] + (unit ? `-${units[unit]}` : "");
  }
  for (const [scale, name] of [
    [1_000_000, "million"],
    [1_000, "thousand"],
    [100, "hundred"],
  ] as const) {
    if (value < scale) continue;
    const remainder = value % scale;
    return `${words(Math.floor(value / scale))} ${name}${remainder ? `${remainder < 100 ? " and " : " "}${words(remainder)}` : ""}`;
  }
  return "";
}

function amountParts(value: string | number) {
  const minor = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(minor) || minor < 0) return null;
  return { whole: Math.floor(minor / 100), cents: minor % 100 };
}

function AmountCells({ amount }: { amount: string | number }) {
  const parts = amountParts(amount);
  if (!parts)
    return (
      <>
        <td>—</td>
        <td>—</td>
      </>
    );
  const { whole, cents } = parts;
  return (
    <>
      <td>{shillings.format(whole)}</td>
      <td>{String(cents).padStart(2, "0")}</td>
    </>
  );
}

function ReceiptLine({
  label,
  children,
}: {
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="fee-receipt-line">
      <span>{label}</span>
      <span className="fee-receipt-value">{children}</span>
    </div>
  );
}

export function FeeReceiptModal({
  receipt,
  school,
  onClose,
}: {
  receipt: FeeReceipt | null;
  school?: ReceiptSchool | null;
  onClose: () => void;
}) {
  const printId = `fee-receipt-${useId().replace(/:/g, "")}`;
  if (!receipt) return null;

  const learner =
    receipt.studentName ||
    [receipt.studentFirstName, receipt.studentLastName]
      .filter(Boolean)
      .join(" ");
  const date = new Date(receipt.paymentDate || receipt.createdAt || "");
  const parts = amountParts(receipt.amountPaid);
  const isCash = receipt.paymentMethod === "CASH";
  const isMpesa = ["MANUAL_MPESA", "MPESA_STK_PUSH"].includes(
    receipt.paymentMethod,
  );
  const allocations = receipt.allocations ?? [];

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Official Fee Payment Receipt"
      maxWidth="max-w-xl"
    >
      <div id={printId} className="fee-receipt physical-paper-document">
        {receipt.isReversed && (
          <p className="fee-receipt-reversed">REVERSED — This receipt is no longer valid.</p>
        )}
        <header className="fee-receipt-header">
          <img
            src={resolveSchoolLogo(school, receipt.levelCategory, receipt.className) || "/logo.svg"}
            alt=""
          />
          <div>
            <h2>{school?.schoolName || "School"}</h2>
            {receipt.levelCategory === "JUNIOR" && (
              <p className="fee-receipt-division">Junior Secondary</p>
            )}
            {(school?.poBox || school?.address) && (
              <p>{school.poBox || school.address}</p>
            )}
            {school?.contactPhone && <p>Tel: {school.contactPhone}</p>}
          </div>
        </header>

        <div className="fee-receipt-meta">
          <p className="fee-receipt-number">
            <span>Official receipt no.</span>
            <strong>{receipt.receiptNumber}</strong>
          </p>
          <ReceiptLine label="Date">
            {Number.isNaN(date.getTime()) ? "—" : receiptDate.format(date)}
          </ReceiptLine>
        </div>

        <div className="fee-receipt-details">
          <div className="fee-receipt-pair">
            <ReceiptLine label="Class / Grade">
              {receipt.className || "—"}
            </ReceiptLine>
            <ReceiptLine label="Year">
              {receipt.academicYear}
              {receipt.termNumber ? ` · Term ${receipt.termNumber}` : ""}
            </ReceiptLine>
          </div>
          <ReceiptLine label="Received from">
            {receipt.paidBy || "—"}
          </ReceiptLine>
          <ReceiptLine label="Learner">{learner || "—"}</ReceiptLine>
          <ReceiptLine label="KNEC assessment no.">
            {receipt.assessmentNumber || "Not assigned"}
          </ReceiptLine>
          <ReceiptLine label="The sum of Kenya shillings">
            <span className="fee-receipt-words">
              {parts
                ? `${words(parts.whole)}${parts.cents ? ` and ${words(parts.cents)} cents` : ""} only`
                : "—"}
            </span>
          </ReceiptLine>
        </div>

        <table className="fee-receipt-table">
          <colgroup>
            <col />
            <col className="fee-receipt-shillings" />
            <col className="fee-receipt-cents" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Being payment of</th>
              <th scope="col">Kshs.</th>
              <th scope="col">Cts</th>
            </tr>
          </thead>
          <tbody>
            {allocations.length ? (
              allocations.map((row) => (
                <tr key={row.billId || `${row.year}:${row.termNumber}`}>
                  <th scope="row">
                    Tuition / school fees{" "}
                    <span className="fee-receipt-term">
                      Term {row.termNumber} / {row.year}
                    </span>
                  </th>
                  <AmountCells amount={row.amount} />
                </tr>
              ))
            ) : (
              <tr>
                <th scope="row">Tuition / school fees</th>
                <AmountCells amount={receipt.amountPaid} />
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <AmountCells amount={receipt.amountPaid} />
            </tr>
          </tfoot>
        </table>

        <p className="fee-receipt-notice">Money once paid is unrefundable</p>
        <div className="fee-receipt-details fee-receipt-footer">
          <ReceiptLine label="Cash">
            {isCash
              ? `KES ${currency.format(Number(receipt.amountPaid))}`
              : "—"}
          </ReceiptLine>
          <ReceiptLine label="M-Pesa reference">
            {isMpesa ? receipt.mpesaRefCode || "Not recorded" : "—"}
          </ReceiptLine>
          {!isCash && !isMpesa && (
            <ReceiptLine label="Recorded method">
              {historicalMethods[receipt.paymentMethod] ||
                receipt.paymentMethod}
              {receipt.bankRefNumber ? ` · ${receipt.bankRefNumber}` : ""}
            </ReceiptLine>
          )}
          <ReceiptLine
            label={
              receipt.balanceAfterPayment != null && Number(receipt.balanceAfterPayment) < 0
                ? "Credit for next term (Kshs.)"
                : "Balance (Kshs.)"
            }
          >
            {receipt.balanceAfterPayment == null
              ? "Not recorded"
              : currency.format(Math.abs(Number(receipt.balanceAfterPayment)))}
          </ReceiptLine>
          <ReceiptLine label="Received by">
            {receipt.recordedByName || "—"}
          </ReceiptLine>
          <ReceiptLine label="Signature" />
        </div>
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="workspace-button-secondary"
        >
          Close
        </button>
        <button
          type="button"
          onClick={() =>
            printElement(printId, `Receipt - ${receipt.receiptNumber}`, {
              pageSize: "A5",
            })
          }
          className="workspace-button-primary gap-2"
        >
          <Printer className="h-4 w-4" /> Print Receipt
        </button>
      </div>
    </Modal>
  );
}

import React, { useId } from "react";
import { Printer } from "lucide-react";
import { Modal } from "../../components/Modal";
import { printElement } from "../../lib/printElement";
export function FeeReceiptModal({ receipt, school, onClose }: any) {
  const printId = `fee-receipt-${useId().replace(/:/g, "")}`;
  const authUser = JSON.parse(localStorage.getItem("auth_user") || "{}");
  if (!receipt) return null;
  return (
    <Modal
      isOpen={!!receipt}
      onClose={() => onClose()}
      title="Official Fee Payment Receipt"
    >
      <div className="space-y-4 min-w-0">
        {/* Printable Receipt Card */}
        <div
          id={printId}
          className="[overflow-wrap:anywhere] p-6 bg-white border border-slate-200 rounded-lg shadow-xs space-y-4"
        >
          {/* Receipt Header */}
          <div className="text-center border-b border-slate-200 pb-4">
            <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">
              {school?.schoolName || "School"}
            </h2>
            <p className="text-[11px] text-slate-500 font-medium">
              {school?.address || ""}
            </p>
            <div className="inline-block px-3 py-0.5 bg-sky-50 text-sky-700 text-[10px] font-bold rounded-full mt-2 border border-sky-200">
              OFFICIAL STUDENT FEE RECEIPT
            </div>
          </div>

          {/* Receipt Details Grid */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-[10px] text-slate-400 font-bold block uppercase">
                Receipt Number
              </span>
              <span className="font-mono font-bold text-sky-600 text-sm">
                {receipt.receiptNumber}
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] text-slate-400 font-bold block uppercase">
                Date Issued
              </span>
              <span className="font-semibold text-slate-700">
                {new Date(
                  receipt.paymentDate || receipt.createdAt,
                ).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi" })}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-bold block uppercase">
                Learner Name
              </span>
              <span className="font-bold text-slate-800">
                {receipt.studentName ||
                  `${receipt.studentFirstName || ""} ${receipt.studentLastName || ""}`}
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] text-slate-400 font-bold block uppercase">
                KNEC Assessment No
              </span>
              <span className="font-mono text-slate-700 font-semibold">
                {receipt.assessmentNumber || "Not assigned"}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-bold block uppercase">
                Payment Channel
              </span>
              <span className="font-semibold text-slate-800">
                {receipt.paymentMethod === "MANUAL_MPESA"
                  ? "M-Pesa"
                  : receipt.paymentMethod === "CASH"
                    ? "Cash"
                    : receipt.paymentMethod}
              </span>
              {(receipt.mpesaRefCode || receipt.bankRefNumber) && (
                <span className="text-[10px] font-mono text-slate-500 block">
                  Ref: {receipt.mpesaRefCode || receipt.bankRefNumber}
                </span>
              )}
            </div>
            <div className="text-right">
              <span className="text-[10px] text-slate-400 font-bold block uppercase">
                Received From
              </span>
              <span className="font-semibold text-slate-800">
                {receipt.paidBy}
              </span>
            </div>
          </div>

          <p className="text-sm">
            Received by:{" "}
            {receipt.recordedByName ||
              `${authUser.firstName || ""} ${authUser.lastName || ""}`}{" "}
            · {receipt.academicYear} / Term {receipt.termNumber}
          </p>
          {receipt.isReversed && (
            <p className="font-bold text-red-700">
              REVERSED — retained for audit history
            </p>
          )}
          {/* Amount Box */}
          {receipt.parentPaymentId && (
            <p className="text-xs text-slate-500">
              This receipt records this learner’s share of the parent’s payment.
            </p>
          )}
          {!!receipt.allocations?.length && (
            <div className="space-y-2 border-t border-slate-200 pt-3">
              <h3 className="text-xs font-semibold">
                Payment allocation — older fees first
              </h3>
              {receipt.allocations.map((a: any, i: number) => (
                <p
                  key={i}
                  className="flex flex-wrap justify-between gap-2 text-xs"
                >
                  <span>
                    Term {a.termNumber} / {a.year}
                  </span>
                  <strong>
                    {Number(a.amount).toLocaleString("en-KE", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </strong>
                </p>
              ))}
            </div>
          )}
          <div className="p-4 bg-sky-50/70 border border-sky-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-sky-800">
              Amount Received
            </span>
            <span className="text-xl font-black text-sky-700">
              KES{" "}
              {Number(receipt.amountPaid).toLocaleString("en-KE", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
          </div>

          <div className="pt-2 text-center text-[10px] text-slate-400 border-t border-slate-200">
            This is a computer-generated official receipt. Thank you for your
            payment.
          </div>
        </div>

        {/* Modal Actions */}
        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={() => onClose()}
            className="px-4 py-2 bg-white border border-sky-200 hover:bg-sky-50 text-slate-700 font-bold text-xs rounded-xl transition-colors"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() =>
              printElement(
                printId,
                `Receipt - ${receipt?.receiptNumber || "Official Receipt"}`,
              )
            }
            className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Printer className="w-4 h-4" /> Print Receipt
          </button>
        </div>
      </div>
    </Modal>
  );
}

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Wallet } from 'lucide-react';
import { toast } from 'react-toastify';
import { Modal } from '../../components/Modal';
import { apiClient } from '../../lib/apiClient';
import { getPublicSettings } from '../../lib/publicSettings';
import { FeeReceiptModal } from '../finance/FeeReceiptModal';
import { NonReversiblePaymentNotice } from '../finance/NonReversiblePaymentNotice';

interface ExitBalance {
  studentId: string;
  fullName: string;
  assessmentNumber: string | null;
  className: string;
  guardianId: string;
  guardianName: string;
  guardianPhone: string;
  currentTermId: string;
  currentTermLabel: string;
  outstandingBalance: string;
  hasBalance: boolean;
}

export interface PendingTransferRequestContext {
  id: string;
  reason: string;
  destinationSchool?: string | null;
  requestedByName?: string;
}

export const LearnerExitModal: React.FC<{
  mode: 'transfer' | 'expel';
  studentRow: any | null;
  transferRequest?: PendingTransferRequestContext | null;
  onClose: () => void;
  onCompleted: () => void;
}> = ({ mode, studentRow, transferRequest = null, onClose, onCompleted }) => {
  const isExpel = mode === 'expel';
  const studentId: string | null = studentRow?.student?.id ?? null;

  const [loadingBalance, setLoadingBalance] = useState(false);
  const [balanceError, setBalanceError] = useState('');
  const [exitBalance, setExitBalance] = useState<ExitBalance | null>(null);
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState<'unset' | 'continue' | 'settle'>('unset');
  const [amountInput, setAmountInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'MANUAL_MPESA'>('CASH');
  const [mpesaRefCode, setMpesaRefCode] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);

  const [receipt, setReceipt] = useState<any | null>(null);
  const [school, setSchool] = useState<any | null>(null);

  useEffect(() => {
    if (!studentId) return;
    setLoadingBalance(true);
    setBalanceError('');
    setExitBalance(null);
    setReason(transferRequest?.reason || '');
    setDecision('unset');
    setAmountInput('');
    setPaymentMethod('CASH');
    setMpesaRefCode('');
    setPaymentNotes('');
    setRequestKey(crypto.randomUUID());

    apiClient
      .get(`/api/admissions/students/${studentId}/exit-balance`)
      .then((res) => {
        setExitBalance(res.data?.data ?? null);
      })
      .catch((error: any) => {
        setBalanceError(error.response?.data?.message || 'Could not verify fee balance.');
      })
      .finally(() => setLoadingBalance(false));
  }, [studentId, transferRequest?.id, transferRequest?.reason]);

  if (!studentRow && !receipt) return null;

  const outstanding = Number(exitBalance?.outstandingBalance ?? 0);
  const parsedAmount = Number(amountInput);
  const exactAmountMatches =
    amountInput.trim() !== '' &&
    Number.isFinite(parsedAmount) &&
    Math.round(parsedAmount * 100) === Math.round(outstanding * 100);

  const needsBalanceDecision = Boolean(exitBalance?.hasBalance);
  const reasonValid = !isExpel || reason.trim().length > 0;
  const settlementValid =
    decision !== 'settle' ||
    (exactAmountMatches && (paymentMethod === 'CASH' || mpesaRefCode.trim().length > 0));

  const canSubmit =
    !submitting &&
    !loadingBalance &&
    !balanceError &&
    !!exitBalance &&
    reasonValid &&
    (!needsBalanceDecision || (decision !== 'unset' && settlementValid));

  const handleSubmit = async () => {
    if (!studentId || !canSubmit || !exitBalance) return;
    setSubmitting(true);
    try {
      const endpoint = transferRequest
        ? `/api/admissions/transfer-requests/${transferRequest.id}/approve`
        : isExpel
          ? `/api/admissions/students/${studentId}/expel`
          : `/api/admissions/students/${studentId}/transfer`;

      const payload: Record<string, any> = {
        reason: reason.trim() || (isExpel ? '' : 'Transferred to another school'),
        allowWithBalance: decision === 'continue',
      };

      if (decision === 'settle' && exitBalance.hasBalance) {
        payload.settlement = {
          settleBalance: true,
          amountPaid: exitBalance.outstandingBalance,
          paymentMethod,
          mpesaRefCode: paymentMethod === 'MANUAL_MPESA' ? mpesaRefCode.trim().toUpperCase() : undefined,
          notes: paymentNotes.trim() || undefined,
          requestKey,
        };
      }

      const res = await apiClient.put(endpoint, payload);
      const data = res.data?.data;
      toast.success(
        res.data?.message || (isExpel ? 'Student expelled successfully' : 'Student transfer recorded'),
      );

      if (data?.paymentId) {
        try {
          const [receiptRes, settingsRes] = await Promise.all([
            apiClient.get(`/api/finance/receipts/${data.paymentId}`),
            getPublicSettings(),
          ]);
          setSchool(settingsRes.data?.data ?? null);
          setReceipt(receiptRes.data?.data ?? null);
          onCompleted();
          return;
        } catch {
          toast.info('Payment recorded. You can reprint the receipt from Financial Management.');
        }
      }

      onCompleted();
      onClose();
    } catch (error: any) {
      toast.error(
        error.response?.data?.message ||
          (isExpel ? 'Failed to expel student' : 'Failed to process student transfer'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (receipt) {
    return (
      <FeeReceiptModal
        receipt={receipt}
        school={school}
        onClose={() => {
          setReceipt(null);
          onClose();
        }}
      />
    );
  }

  const learnerName = `${studentRow.student.firstName} ${studentRow.student.lastName}`;

  return (
    <Modal
      isOpen={!!studentRow}
      onClose={() => {
        if (!submitting) onClose();
      }}
      preventClose={submitting}
      title={
        transferRequest
          ? `Approve Transfer: ${learnerName}`
          : isExpel
            ? `Expel Student: ${learnerName}`
            : `Transfer Student: ${learnerName}`
      }
      maxWidth="max-w-lg"
    >
      <div className="space-y-4 min-w-0 text-xs">
        {isExpel ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/30 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="font-bold">Permanent Disciplinary Action</p>
              <p className="mt-0.5">
                Expelling a learner moves them to the Transferred &amp; Expelled archive and stops future term billing.
              </p>
            </div>
          </div>
        ) : (
          <p className="text-slate-600 dark:text-slate-300">
            Confirm transfer of <strong className="text-slate-900 dark:text-slate-100">{learnerName}</strong>
            {studentRow.student.assessmentNumber ? (
              <>
                {' '}
                (Assessment No:{' '}
                <span className="font-mono font-bold text-sky-600">{studentRow.student.assessmentNumber}</span>)
              </>
            ) : null}{' '}
            to another institution.
            {transferRequest && (
              <span className="mt-1 block rounded-lg border border-sky-200 bg-sky-50/70 p-2 text-[11px] text-sky-900 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-200">
                Requested by <strong>{transferRequest.requestedByName || 'Secretary'}</strong>
                {transferRequest.destinationSchool ? <> · Destination: <strong>{transferRequest.destinationSchool}</strong></> : null}
              </span>
            )}
          </p>
        )}

        {/* Reason */}
        <div>
          <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
            {isExpel ? 'Expulsion Reason / Board Resolution *' : 'Reason / Destination School details'}
          </label>
          <textarea
            rows={3}
            required={isExpel}
            placeholder={
              isExpel
                ? 'Specify the reason for student expulsion...'
                : 'Specify transfer reason or destination school...'
            }
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={submitting}
            className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-800 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-[#091326] dark:text-slate-100"
          />
        </div>

        {/* Fee Balance Check */}
        {loadingBalance && (
          <p role="status" className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
            Checking learner fee balance…
          </p>
        )}
        {balanceError && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-700 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
            {balanceError}
          </p>
        )}
        {exitBalance && !exitBalance.hasBalance && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>No outstanding fee balance ({exitBalance.currentTermLabel}). Ready to proceed.</span>
          </div>
        )}

        {exitBalance && exitBalance.hasBalance && (
          <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/80 p-3.5 dark:border-amber-800/70 dark:bg-amber-950/30">
            <div className="flex items-start gap-2.5">
              <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-0.5 text-amber-900 dark:text-amber-100">
                <p className="font-bold">
                  Outstanding Fee Balance: KES {outstanding.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p className="text-[11px]">
                  Do you want to continue {isExpel ? 'expelling' : 'transferring'} this learner with the outstanding fee balance?
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDecision('continue')}
                className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                  decision === 'continue'
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100/70 dark:border-amber-700 dark:bg-[#0c1830] dark:text-amber-200'
                }`}
              >
                Yes, continue with balance
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDecision('settle')}
                className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                  decision === 'settle'
                    ? 'border-sky-600 bg-sky-600 text-white'
                    : 'border-sky-300 bg-white text-sky-800 hover:bg-sky-50 dark:border-sky-700 dark:bg-[#0c1830] dark:text-sky-200'
                }`}
              >
                No, clear exact balance first
              </button>
            </div>

            {decision === 'continue' && (
              <p className="text-[11px] font-medium text-amber-900 dark:text-amber-200">
                The balance of KES {outstanding.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} will remain recorded on the learner&apos;s fee statement in Finance.
              </p>
            )}

            {decision === 'settle' && (
              <div className="space-y-2.5 rounded-lg border border-sky-200 bg-white p-3 dark:border-sky-800 dark:bg-[#0c1830]">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                    Exact Remaining Balance (KES) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder={exitBalance.outstandingBalance}
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono font-semibold text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-[#091326] dark:text-slate-100"
                  />
                  {amountInput !== '' && !exactAmountMatches && (
                    <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                      Enter the exact remaining balance: KES {exitBalance.outstandingBalance}.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                      Payment Method *
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as 'CASH' | 'MANUAL_MPESA')}
                      disabled={submitting}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-[#091326] dark:text-slate-100"
                    >
                      <option value="CASH">Cash</option>
                      <option value="MANUAL_MPESA">M-Pesa</option>
                    </select>
                  </div>

                  {paymentMethod === 'MANUAL_MPESA' && (
                    <div>
                      <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                        M-Pesa Reference Code *
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. UCD1234XYZ"
                        value={mpesaRefCode}
                        onChange={(e) => setMpesaRefCode(e.target.value)}
                        disabled={submitting}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono uppercase text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-[#091326] dark:text-slate-100"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                    Payment Notes (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Recorded together with exit clearance"
                    value={paymentNotes}
                    onChange={(e) => setPaymentNotes(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-[#091326] dark:text-slate-100"
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Tracked identically to a Bursar payment with an official printable receipt.
                </p>
                <NonReversiblePaymentNotice />
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="workspace-button-secondary disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
              isExpel ? 'bg-rose-600 hover:bg-rose-700' : 'bg-sky-600 hover:bg-sky-700'
            }`}
          >
            {submitting && (
              <div className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-white border-t-transparent" />
            )}
            {submitting
              ? isExpel
                ? 'Expelling…'
                : 'Transferring…'
              : decision === 'settle' && exitBalance?.hasBalance
                ? isExpel
                  ? 'Pay Balance & Expel'
                  : 'Pay Balance & Transfer'
                : isExpel
                  ? 'Confirm Expulsion'
                  : 'Confirm Transfer'}
          </button>
        </div>
      </div>
    </Modal>
  );
};

import React, { useState } from 'react';
import type { PendingGraduationLearner } from '@school/shared/types';
import { GraduationCap, Wallet } from 'lucide-react';
import { toast } from 'react-toastify';
import { Modal } from '../../components/Modal';
import { RequestError } from '../../components/RequestError';
import { useApiResource } from '../../hooks/useApiResource';
import { apiClient } from '../../lib/apiClient';
import { getPublicSettings } from '../../lib/publicSettings';
import { FeeReceiptModal } from '../finance/FeeReceiptModal';
import { NonReversiblePaymentNotice } from '../finance/NonReversiblePaymentNotice';

const endpoint = '/api/academic-terms/pending-graduations';

export const PendingGraduationPanel: React.FC = () => {
  const { data, loading, error, refresh } = useApiResource<PendingGraduationLearner[]>(endpoint, Array.isArray);
  const [selected, setSelected] = useState<PendingGraduationLearner | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'MANUAL_MPESA'>('CASH');
  const [mpesaRefCode, setMpesaRefCode] = useState('');
  const [notes, setNotes] = useState('');
  const [requestKey, setRequestKey] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<any | null>(null);
  const [school, setSchool] = useState<any | null>(null);

  const learners = data ?? [];
  if (!loading && !error && learners.length === 0 && !receipt) {
    return null;
  }

  const openSettlement = (learner: PendingGraduationLearner) => {
    setSelected(learner);
    setAmountInput('');
    setPaymentMethod('CASH');
    setMpesaRefCode('');
    setNotes('');
    setRequestKey(crypto.randomUUID());
  };

  const graduateDirectly = async (learner: PendingGraduationLearner) => {
    if (busyId) return;
    setBusyId(learner.id);
    try {
      const res = await apiClient.post(`${endpoint}/${learner.id}/graduate`, {});
      toast.success(res.data?.message || `${learner.fullName} graduated successfully.`);
      refresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Could not graduate learner.');
    } finally {
      setBusyId(null);
    }
  };

  const due = Number(selected?.outstandingBalance ?? 0);
  const entered = Number(amountInput);
  const exactMatch =
    amountInput.trim() !== '' &&
    Number.isFinite(entered) &&
    Math.round(entered * 100) === Math.round(due * 100);
  const canSettle =
    !!selected &&
    !busyId &&
    exactMatch &&
    (paymentMethod === 'CASH' || mpesaRefCode.trim().length > 0);

  const submitSettlement = async () => {
    if (!selected || !canSettle) return;
    setBusyId(selected.id);
    try {
      const res = await apiClient.post(`${endpoint}/${selected.id}/graduate`, {
        settlement: {
          settleBalance: true,
          amountPaid: selected.outstandingBalance,
          paymentMethod,
          mpesaRefCode: paymentMethod === 'MANUAL_MPESA' ? mpesaRefCode.trim().toUpperCase() : undefined,
          notes: notes.trim() || undefined,
          requestKey,
        },
      });
      toast.success(res.data?.message || 'Balance settled and learner graduated.');
      const paymentId = res.data?.data?.paymentId;
      setSelected(null);
      refresh();
      if (paymentId) {
        try {
          const [receiptRes, settingsRes] = await Promise.all([
            apiClient.get(`/api/finance/receipts/${paymentId}`),
            getPublicSettings(),
          ]);
          setSchool(settingsRes.data?.data ?? null);
          setReceipt(receiptRes.data?.data ?? null);
        } catch {
          toast.info('Payment recorded. You can reprint the receipt from Financial Management.');
        }
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Could not settle fee balance and graduate learner.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <section className="workspace-panel space-y-4 min-w-0" aria-labelledby="pending-graduation-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="pending-graduation-heading" className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
              <GraduationCap className="h-4 w-4 text-amber-600" />
              Pending Grade 9 Graduation ({learners.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Grade 9 learners held after year-end promotion because of outstanding fees. They are not billed for the new year and graduate once cleared.
            </p>
          </div>
          <button type="button" className="workspace-button-secondary" onClick={refresh} disabled={loading}>
            Refresh
          </button>
        </div>

        {error && <RequestError message={error} onRetry={refresh} />}
        {loading && <p role="status" className="text-xs text-slate-500">Loading pending graduations…</p>}

        {!loading && learners.length > 0 && (
          <div className="workspace-table-scroll max-w-full overflow-x-auto overscroll-x-contain" role="region" aria-label="Pending graduations table" tabIndex={0}>
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-amber-50/80 font-bold uppercase tracking-wider text-amber-900 dark:border-slate-800 dark:bg-amber-950/40 dark:text-amber-200">
                <tr>
                  <th className="px-4 py-2.5">Learner</th>
                  <th className="px-4 py-2.5">Assessment No</th>
                  <th className="px-4 py-2.5">Guardian</th>
                  <th className="px-4 py-2.5 text-right">Balance</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {learners.map((learner) => {
                  const balance = Number(learner.outstandingBalance || 0);
                  const isBusy = busyId === learner.id;
                  return (
                    <tr key={learner.id}>
                      <td className="px-4 py-3 font-bold text-slate-900 dark:text-slate-100">{learner.fullName}</td>
                      <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400">{learner.assessmentNumber || '—'}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{learner.guardianName} ({learner.guardianPhone})</td>
                      <td className="px-4 py-3 text-right font-mono font-bold">
                        {balance > 0 ? (
                          <span className="text-amber-700 dark:text-amber-300">
                            KES {balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">Cleared</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {balance > 0 ? (
                          <button
                            type="button"
                            disabled={!!busyId}
                            onClick={() => openSettlement(learner)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                          >
                            <Wallet className="h-3.5 w-3.5" />
                            Pay Balance &amp; Graduate
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!!busyId}
                            onClick={() => graduateDirectly(learner)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                          >
                            <GraduationCap className="h-3.5 w-3.5" />
                            {isBusy ? 'Graduating…' : 'Graduate Learner'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && (
        <Modal
          isOpen={!!selected}
          onClose={() => { if (!busyId) setSelected(null); }}
          preventClose={!!busyId}
          title={`Clear Fees & Graduate: ${selected.fullName}`}
          maxWidth="max-w-md"
        >
          <div className="space-y-3 text-xs">
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              Remaining fee balance:{' '}
              <strong className="font-mono">
                KES {due.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
            </p>
            <div>
              <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                Exact Remaining Balance (KES) *
              </label>
              <input
                type="number"
                step="0.01"
                placeholder={selected.outstandingBalance}
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono font-semibold dark:border-slate-700 dark:bg-[#091326]"
              />
              {amountInput !== '' && !exactMatch && (
                <p className="mt-1 text-[11px] text-rose-600">Enter the exact balance: KES {selected.outstandingBalance}.</p>
              )}
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">Payment Method *</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as 'CASH' | 'MANUAL_MPESA')}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-semibold dark:border-slate-700 dark:bg-[#091326]"
              >
                <option value="CASH">Cash</option>
                <option value="MANUAL_MPESA">M-Pesa</option>
              </select>
            </div>
            {paymentMethod === 'MANUAL_MPESA' && (
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">M-Pesa Reference Code *</label>
                <input
                  type="text"
                  placeholder="e.g. UCD1234XYZ"
                  value={mpesaRefCode}
                  onChange={(e) => setMpesaRefCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono uppercase dark:border-slate-700 dark:bg-[#091326]"
                />
              </div>
            )}
            <div>
              <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">Notes (optional)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Grade 9 graduation fee clearance"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-[#091326]"
              />
            </div>
            <NonReversiblePaymentNotice />
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button type="button" className="workspace-button-secondary" onClick={() => setSelected(null)} disabled={!!busyId}>Cancel</button>
              <button type="button" className="workspace-button-primary" onClick={submitSettlement} disabled={!canSettle}>
                {busyId ? 'Processing…' : 'Pay Balance & Graduate'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {receipt && (
        <FeeReceiptModal receipt={receipt} school={school} onClose={() => setReceipt(null)} />
      )}
    </>
  );
};

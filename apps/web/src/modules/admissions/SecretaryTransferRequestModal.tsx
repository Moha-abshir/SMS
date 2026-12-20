import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, Wallet } from 'lucide-react';
import { toast } from 'react-toastify';
import { Modal } from '../../components/Modal';
import { apiClient } from '../../lib/apiClient';

interface ExitBalance {
  studentId: string;
  fullName: string;
  assessmentNumber: string | null;
  className: string;
  outstandingBalance: string;
  hasBalance: boolean;
}

export const SecretaryTransferRequestModal: React.FC<{
  studentRow: any | null;
  onClose: () => void;
  onSubmitted: () => void;
}> = ({ studentRow, onClose, onSubmitted }) => {
  const studentId: string | null = studentRow?.student?.id ?? null;
  const [reason, setReason] = useState('');
  const [destinationSchool, setDestinationSchool] = useState('');
  const [balance, setBalance] = useState<ExitBalance | null>(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!studentId) return;
    setReason('');
    setDestinationSchool('');
    setBalance(null);
    setLoadingBalance(true);
    apiClient
      .get(`/api/admissions/students/${studentId}/exit-balance`)
      .then((res) => setBalance(res.data?.data ?? null))
      .catch(() => setBalance(null))
      .finally(() => setLoadingBalance(false));
  }, [studentId]);

  if (!studentRow) return null;

  const learnerName = `${studentRow.student.firstName} ${studentRow.student.lastName}`;
  const canSubmit = !submitting && reason.trim().length >= 3;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!studentId || !canSubmit) return;
    setSubmitting(true);
    try {
      const res = await apiClient.post('/api/admissions/transfer-requests', {
        studentId,
        reason: reason.trim(),
        destinationSchool: destinationSchool.trim() || null,
      });
      toast.success(res.data?.message || 'Transfer request sent to the Head Teacher.');
      onSubmitted();
      onClose();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not submit transfer request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={!!studentRow}
      onClose={() => {
        if (!submitting) onClose();
      }}
      preventClose={submitting}
      title={`Request Transfer: ${learnerName}`}
      maxWidth="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100">
          <ArrowRightLeft className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
          <p className="leading-relaxed">
            This transfer request will be sent to the <strong>Head Teacher</strong> for review and approval. The learner stays active until approved.
          </p>
        </div>

        {loadingBalance && (
          <p role="status" className="text-slate-500">Checking current fee balance…</p>
        )}
        {balance && balance.hasBalance && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <p>
              Current balance: <strong>KES {Number(balance.outstandingBalance).toLocaleString()}</strong>. The Head Teacher will confirm fee clearance when approving the transfer.
            </p>
          </div>
        )}

        <label className="block space-y-1 font-semibold text-slate-700 dark:text-slate-200">
          <span>Destination School (optional)</span>
          <input
            type="text"
            maxLength={150}
            value={destinationSchool}
            onChange={(e) => setDestinationSchool(e.target.value)}
            placeholder="e.g. Rift Valley Academy"
            disabled={submitting}
            className="workspace-input w-full"
          />
        </label>

        <label className="block space-y-1 font-semibold text-slate-700 dark:text-slate-200">
          <span>Reason for Transfer *</span>
          <textarea
            rows={3}
            required
            minLength={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="State why the parent/guardian requested this transfer…"
            disabled={submitting}
            className="workspace-input w-full"
          />
        </label>

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="workspace-button-secondary"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="workspace-button-primary disabled:opacity-50"
          >
            {submitting ? 'Submitting…' : 'Submit Transfer Request'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

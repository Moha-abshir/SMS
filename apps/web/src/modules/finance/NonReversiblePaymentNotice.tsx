import React from 'react';
import { AlertTriangle } from 'lucide-react';

export const NonReversiblePaymentNotice: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    role="note"
    className={`flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-100 ${className}`}
  >
    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
    <p className="leading-relaxed">
      <strong className="font-bold">Final &amp; Non-Reversible Transaction:</strong> Once a fee payment is recorded, it cannot be reversed. Verify the learner, amount, payment method, and M-Pesa code before confirming.
    </p>
  </div>
);

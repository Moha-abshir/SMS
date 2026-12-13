export const intakePaymentMethods = ['CASH', 'MANUAL_MPESA'] as const;
export type IntakePaymentMethod = typeof intakePaymentMethods[number];
export type FeeIntakeStatus = 'PENDING' | 'POSTED' | 'DECLINED';

export interface FeeIntakeLearner {
  id: string;
  learnerName: string;
  className: string;
  assessmentNumber: string | null;
}

export interface FeeIntakeBalance {
  learner: FeeIntakeLearner;
  term: { id: string; year: number; termNumber: number };
  outstanding: string;
  previousBalance: string;
  currentBalance: string;
  balanceComplete: boolean;
  recordsConsistent: boolean;
  openingBalance: string;
  expectedAmount: string | null;
  paidAmount: string;
  advanceForNextTerm: string | null;
  carryForwards: FeeIntakeCarryForward[];
}

export interface FeeIntakeCarryForward {
  id: string;
  amount: string;
  sourceYear: number;
  sourceTerm: number;
  destinationYear: number | null;
  destinationTerm: number | null;
}

export interface LearnerPaymentHistoryEntry {
  id: string;
  receiptNumber: string;
  amountPaid: string;
  paymentMethod: string;
  paymentDate: string;
  academicYear: number;
  termNumber: number;
  allocations: { year: number; termNumber: number; amount: string }[];
}

export interface FeeIntakeEntry {
  id: string;
  studentId: string;
  learnerName: string;
  className: string;
  termYear: number;
  termNumber: number;
  amount: string;
  paymentMethod: IntakePaymentMethod;
  paymentDate: string;
  reference: string | null;
  proofDetails: string | null;
  status: FeeIntakeStatus;
  submittedByName: string;
  createdAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
  receiptId: string | null;
  receiptNumber: string | null;
  receiptReversed: boolean | null;
}

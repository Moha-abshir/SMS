export interface TermTransitionPeriod {
  id: string;
  year: number;
  termNumber: number;
  startDate: string;
  endDate: string;
}

export interface TermTransitionReview {
  from: TermTransitionPeriod | null;
  to: TermTransitionPeriod;
  beforeOutgoingEnds: boolean;
  beforeIncomingStarts: boolean;
  openExams: Array<{ id: string; title: string; status: string }>;
  pendingCarryForwards: number;
  pendingIntakes: number;
  requiresReason: boolean;
  reviewToken: string;
}

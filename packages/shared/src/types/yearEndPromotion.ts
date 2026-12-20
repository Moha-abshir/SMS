export interface PendingGraduationLearner {
  id: string;
  fullName: string;
  assessmentNumber: string | null;
  className: string;
  guardianId: string;
  guardianName: string;
  guardianPhone: string;
  outstandingBalance: string;
  updatedAt?: string;
}

export interface PromotionPreview {
  fromYear: number;
  toYear: number;
  nextTermStarts: string | null;
  groups: Array<{
    classId: string;
    className: string;
    destinationName: string | null;
    teacherName: string | null;
    learners: number;
    leavingSchool: boolean;
  }>;
  graduationSummary: {
    clearedCount: number;
    unpaidCount: number;
    unpaidLearners: PendingGraduationLearner[];
  };
  staffingGaps: string[];
  futureAdmissions: number;
  blockers: string[];
  token: string;
}

export type CompletionStatus = 'GRADUATED' | 'TRANSFERRED' | 'PENDING_GRADUATION';

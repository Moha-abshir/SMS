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
  staffingGaps: string[];
  futureAdmissions: number;
  blockers: string[];
  token: string;
}

export type CompletionStatus = 'GRADUATED' | 'TRANSFERRED';

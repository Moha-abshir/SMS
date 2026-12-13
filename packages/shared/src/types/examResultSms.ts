export interface ExamSmsGradeProgress {
  classId: string;
  className: string;
  total: number;
  submitted: number;
  skipped: number;
  unconfirmed: number;
}

export interface ExamSmsProgress {
  state: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  grades: ExamSmsGradeProgress[];
  activeClassId: string | null;
  issues: { studentId: string; studentName: string; className: string; issue: string }[];
}

import { calculateCbcRubric } from '@school/shared';
import { getJuniorPointScale } from './schoolwide-overview.service.js';

export interface SummativeAssessmentCell {
  marksObtained: number | null;
  maxMarks: number;
  percentage: number | null;
  scoreValue: number | null; // 4..1 for PP/Primary, 8..1 for Junior Secondary
  commentCode: string; // EE/ME/AE/BE for PP/Primary, EE1..BE2 for Junior Secondary, or ABS
  isAbsent?: boolean;
}

export function formatSummativeCell(
  marksObtained: number | string | null,
  maxMarks: number | null | undefined,
  isJuniorSecondary: boolean,
  isAbsent: boolean = false,
): SummativeAssessmentCell | null {
  const max = maxMarks && maxMarks > 0 ? maxMarks : 100;
  if (isAbsent) {
    return {
      marksObtained: null,
      maxMarks: max,
      percentage: null,
      scoreValue: null,
      commentCode: 'ABS',
      isAbsent: true,
    };
  }
  if (marksObtained === null || marksObtained === undefined || marksObtained === '') return null;
  const raw = typeof marksObtained === 'string' ? parseFloat(marksObtained) : marksObtained;
  if (!Number.isFinite(raw)) return null;
  const percentage = Math.round((raw / max) * 1000) / 10;

  if (isJuniorSecondary) {
    const scale = getJuniorPointScale(percentage);
    return {
      marksObtained: raw,
      maxMarks: max,
      percentage,
      scoreValue: scale.points,
      commentCode: scale.label,
      isAbsent: false,
    };
  }

  const rubric = calculateCbcRubric(raw, max);
  return {
    marksObtained: raw,
    maxMarks: max,
    percentage,
    scoreValue: rubric.level,
    commentCode: rubric.code,
    isAbsent: false,
  };
}

export function selectSummativeExams<T extends { id: string }>(
  termExams: T[],
  requestedExamIds?: string[],
): T[] {
  if (requestedExamIds && requestedExamIds.length > 0) {
    const byId = new Map(termExams.map((exam) => [exam.id, exam]));
    const picked: T[] = [];
    const seen = new Set<string>();
    for (const id of requestedExamIds) {
      if (picked.length >= 3) break;
      const trimmed = id.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      const match = byId.get(trimmed);
      if (match) {
        seen.add(trimmed);
        picked.push(match);
      }
    }
    if (picked.length > 0) return picked;
  }
  return termExams.slice(0, 3);
}

export interface TimetableDayOption {
  id: string;
  label: string;
  short: string;
}

export const TIMETABLE_DAYS: readonly TimetableDayOption[] = [
  { id: 'MONDAY', label: 'Monday', short: 'Mon' },
  { id: 'TUESDAY', label: 'Tuesday', short: 'Tue' },
  { id: 'WEDNESDAY', label: 'Wednesday', short: 'Wed' },
  { id: 'THURSDAY', label: 'Thursday', short: 'Thu' },
  { id: 'FRIDAY', label: 'Friday', short: 'Fri' },
] as const;

export interface DefaultTimetableLessonSpec {
  lessons: number;
  doubleLessons: number;
}

/**
 * Shared CBC default weekly lesson allocations per subject code.
 * Single source of truth used by both the Setup Wizard UI and TimetableService.
 */
export const DEFAULT_TIMETABLE_LESSONS_BY_CODE: Record<string, DefaultTimetableLessonSpec> = {
  // Upper Primary (10 subjects = 35 weekly lessons)
  'UP-ENG': { lessons: 5, doubleLessons: 0 },
  'UP-KISW': { lessons: 4, doubleLessons: 0 },
  'UP-MATH': { lessons: 5, doubleLessons: 0 },
  'UP-SCITECH': { lessons: 4, doubleLessons: 1 },
  'UP-AGRINUT': { lessons: 4, doubleLessons: 1 },
  'UP-SOC': { lessons: 3, doubleLessons: 0 },
  'UP-IRE': { lessons: 3, doubleLessons: 0 },
  'UP-ARTS': { lessons: 3, doubleLessons: 1 },
  'UP-PHE': { lessons: 2, doubleLessons: 0 },
  'UP-ARAB': { lessons: 2, doubleLessons: 0 },

  // Junior Secondary (12 subjects = 41 weekly lessons)
  'JSS-ENG': { lessons: 5, doubleLessons: 0 },
  'JSS-KISW': { lessons: 4, doubleLessons: 0 },
  'JSS-MATH': { lessons: 5, doubleLessons: 0 },
  'JSS-INTSCI': { lessons: 4, doubleLessons: 1 },
  'JSS-HLTH': { lessons: 2, doubleLessons: 0 },
  'JSS-SOC': { lessons: 3, doubleLessons: 0 },
  'JSS-IRE': { lessons: 3, doubleLessons: 0 },
  'JSS-AGRINUT': { lessons: 4, doubleLessons: 1 },
  'JSS-PRETECH': { lessons: 3, doubleLessons: 1 },
  'JSS-ARTSPORT': { lessons: 3, doubleLessons: 1 },
  'JSS-COMP': { lessons: 3, doubleLessons: 1 },
  'JSS-ARAB': { lessons: 2, doubleLessons: 0 },
};

export function getDefaultTimetableRequirement(subjectCode?: string | null): DefaultTimetableLessonSpec {
  if (!subjectCode) return { lessons: 4, doubleLessons: 0 };
  return DEFAULT_TIMETABLE_LESSONS_BY_CODE[subjectCode] || { lessons: 4, doubleLessons: 0 };
}

export interface LevelTimetableSchedule {
  lessonDurationMinutes: number;
  lessonsPerDay?: number;
  endTime?: string;
}

export interface TimetableLevelSchedules {
  useLevelSpecificDurations: boolean;
  lessonsPerDay?: number;
  UPPER_PRIMARY?: LevelTimetableSchedule;
  JUNIOR?: LevelTimetableSchedule;
}

const VALID_TIMETABLE_DAY_IDS = new Set(TIMETABLE_DAYS.map((d) => d.id));

/**
 * Returns the normalized, deduplicated list of weekdays (MONDAY–FRIDAY) for a co-curricular slot.
 * Backward-compatible with legacy single-day `{ day }` records.
 */
export function getCoCurricularDays(cc: { day?: string | null; days?: string[] | null }): string[] {
  if (Array.isArray(cc.days) && cc.days.length > 0) {
    const out: string[] = [];
    for (const d of cc.days) {
      const upper = String(d || '').toUpperCase();
      if (VALID_TIMETABLE_DAY_IDS.has(upper) && !out.includes(upper)) out.push(upper);
    }
    return out;
  }
  if (cc.day) {
    const upper = String(cc.day).toUpperCase();
    if (VALID_TIMETABLE_DAY_IDS.has(upper)) return [upper];
  }
  return [];
}

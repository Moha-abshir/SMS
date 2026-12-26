import {
  TimetableBreak,
  FridaySpecialSchedule,
  TimetableCoCurricular,
  TimetableTeacherConstraints,
  TimetableLevelSchedules,
  getCoCurricularDays,
} from '@school/shared';

export type DaySessionTier = 'EARLY_MORNING' | 'MID_MORNING' | 'AFTERNOON';

export interface DayPeriodSlot {
  day: string;
  periodIndex: number;
  startTime: string;
  endTime: string;
  isBreak: boolean;
  breakName?: string;
  sessionTier?: DaySessionTier;
}

export interface GeneratedSlot {
  classId: string;
  subjectId: string;
  teacherId: string;
  dayOfWeek: string;
  periodIndex: number;
  startTime: string;
  endTime: string;
  isDoubleLesson: boolean;
  doubleLessonPart?: number;
}

export interface ClassSubjectTeacherItem {
  classId: string;
  className: string;
  levelCategory?: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  lessonsPerWeek: number;
  doubleLessonsCount: number;
}

export interface GenerationReportItem {
  className: string;
  subjectName: string;
  teacherName: string;
  reason: string;
  periodsCount?: number;
}

export interface TeacherSessionSummary {
  teacherId: string;
  teacherName: string;
  totalLessons: number;
  freePeriods?: number;
  earlyMorning: number;
  midMorning: number;
  afternoon: number;
  maxConsecutiveExperienced: number;
  dailyDistribution: Record<string, number>;
}

export interface GenerationResult {
  slots: GeneratedSlot[];
  totalRequiredLessons: number;
  totalPlacedLessons: number;
  unplacedPeriodsCount?: number;
  unplacedLessons: GenerationReportItem[];
  warnings?: GenerationReportItem[];
  teacherSummaries?: TeacherSessionSummary[];
}

export interface TimeInterval {
  startMins: number;
  endMins: number;
}

export interface TimetableGridConfig {
  schoolDays: string[];
  startTime: string;
  endTime: string;
  lessonDurationMinutes: number;
  lessonsPerDay?: number;
  breaks: TimetableBreak[];
  fridaySchedule?: FridaySpecialSchedule;
  levelSchedules?: TimetableLevelSchedules | null;
}

/**
 * Keywords for subjects that demand high student cognitive concentration.
 * Uses flexible substring matching (.toLowerCase() and .includes()) so that
 * any variant created by school administrators (e.g. Maths, Mathematics,
 * Integrated Science, Pre-Technical, Computer) matches accurately.
 */
export const HIGH_CONCENTRATION_KEYWORDS = [
  'math',        // Mathematics, Maths, Mathematical Activities
  'scien',       // Science, Sciences, Integrated Science, Science & Technology
  'tech',        // Technical, Technology, Pre-Technical Studies
  'comput',      // Computer, Computing, Computer Studies
  'physics',     // Physics
  'chem',        // Chemistry
  'bio',         // Biology
  'eng',         // English, English Language Activities
  'kisw',        // Kiswahili, Kiswahili Language Activities
];

export function isHighConcentrationSubject(subject: { name: string; code?: string }): boolean {
  const target = `${subject.name || ''} ${subject.code || ''}`.toLowerCase();
  return HIGH_CONCENTRATION_KEYWORDS.some((kw) => target.includes(kw));
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface SchedulingTask {
  item: ClassSubjectTeacherItem;
  isDouble: boolean;
  isHighConcentration: boolean;
  taskIndex: number;
}

interface SingleAttemptResult {
  slots: GeneratedSlot[];
  totalRequiredLessons: number;
  totalPlacedLessons: number;
  unplacedPeriodsCount: number;
  sameDayDupCount: number;
  unplacedLessons: GenerationReportItem[];
  warnings: GenerationReportItem[];
  teacherSummaries: TeacherSessionSummary[];
  totalDisparity: number;
}

export class TimetableEngine {
  /**
   * Helper to convert "HH:mm" time string to total minutes from midnight
   */
  static timeToMinutes(timeStr?: string | null): number {
    if (!timeStr) return 0;
    if (!/^\d{1,2}:\d{2}$/.test(timeStr)) return 0;
    const [hours, mins] = timeStr.split(':').map(Number);
    if (hours > 24 || mins > 59 || (hours === 24 && mins !== 0)) return 0;
    return hours * 60 + mins;
  }

  /**
   * Helper to convert total minutes from midnight to "HH:mm" string
   */
  static minutesToTime(totalMins: number): string {
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
  }

  /**
   * Checks whether two clock-time intervals ("HH:mm") strictly overlap.
   */
  static timesOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
    const a0 = this.timeToMinutes(startA);
    const a1 = this.timeToMinutes(endA);
    const b0 = this.timeToMinutes(startB);
    const b1 = this.timeToMinutes(endB);
    if (a0 === 0 || a1 <= a0 || b0 === 0 || b1 <= b0) return false;
    return a0 < b1 && b0 < a1;
  }

  /**
   * Computes the longest consecutive teaching run for a sorted list of clock-time intervals.
   * A schoolwide break between two lessons resets the run; an idle gap >= 15 minutes
   * (minimum possible teaching slot) also resets the run.
   */
  static computeChronologicalMaxConsecutive(
    intervals: TimeInterval[],
    breakIntervals: TimeInterval[]
  ): number {
    if (intervals.length === 0) return 0;
    const sorted = [...intervals].sort((a, b) =>
      a.startMins !== b.startMins ? a.startMins - b.startMins : a.endMins - b.endMins
    );

    let cur = 1;
    let maxSeen = 1;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const gap = curr.startMins - prev.endMins;
      const separatedByBreak = breakIntervals.some(
        (b) => b.startMins >= prev.endMins && b.endMins <= curr.startMins
      );
      if (!separatedByBreak && gap < 15) {
        cur++;
        if (cur > maxSeen) maxSeen = cur;
      } else {
        cur = 1;
      }
    }
    return maxSeen;
  }

  /**
   * Checks whether two period slots are strictly adjacent teaching periods
   * with no intervening break or time gap.
   */
  static areContiguousTeachingSlots(slot1: DayPeriodSlot, slot2: DayPeriodSlot): boolean {
    return (
      !slot1.isBreak &&
      !slot2.isBreak &&
      slot2.periodIndex === slot1.periodIndex + 1 &&
      slot1.endTime === slot2.startTime
    );
  }

  /**
   * Counts valid non-break teaching periods reserved by co-curricular activities for a class.
   */
  static countReservedCoCurricularSlots(
    coCurriculars: TimetableCoCurricular[] | undefined | null,
    periodsGrid: Map<string, DayPeriodSlot[]>,
    classId: string
  ): number {
    if (!coCurriculars || coCurriculars.length === 0) return 0;
    const reservedKeys = new Set<string>();
    for (const cc of coCurriculars) {
      if (!cc || !Array.isArray(cc.classIds) || !cc.classIds.includes(classId)) continue;
      for (const dayUpper of getCoCurricularDays(cc)) {
        const daySlots = periodsGrid.get(dayUpper) || [];
        const matchingSlot = daySlots.find((s) => !s.isBreak && s.periodIndex === cc.periodIndex);
        if (matchingSlot) {
          reservedKeys.add(`${matchingSlot.day}_${matchingSlot.periodIndex}`);
        }
      }
    }
    return reservedKeys.size;
  }

  /**
   * Computes a day-period grid for a specific level category ('UPPER_PRIMARY' or 'JUNIOR')
   * when per-level lesson durations / end times are enabled. Start time, breaks, and Friday Jummah
   * remain schoolwide.
   */
  static computePeriodsGridForLevel(
    config: TimetableGridConfig,
    levelCategory?: string | null
  ): Map<string, DayPeriodSlot[]> {
    const levelCfg = config.levelSchedules;
    if (
      levelCfg?.useLevelSpecificDurations &&
      (levelCategory === 'UPPER_PRIMARY' || levelCategory === 'JUNIOR')
    ) {
      const override = levelCfg[levelCategory];
      if (override) {
        return this.computePeriodsGrid({
          schoolDays: config.schoolDays,
          startTime: config.startTime,
          endTime:
            override.endTime && /^\d{1,2}:\d{2}$/.test(override.endTime)
              ? override.endTime
              : config.endTime,
          lessonDurationMinutes:
            override.lessonDurationMinutes || config.lessonDurationMinutes,
          lessonsPerDay: override.lessonsPerDay,
          breaks: config.breaks,
          fridaySchedule: config.fridaySchedule,
        });
      }
    }
    return this.computePeriodsGrid({
      ...config,
      lessonsPerDay: config.lessonsPerDay ?? levelCfg?.lessonsPerDay,
    });
  }

  /**
   * Collects deduplicated schoolwide break intervals per day across one or more period grids.
   */
  static collectDayBreakIntervals(
    grids: Array<Map<string, DayPeriodSlot[]>>
  ): Map<string, TimeInterval[]> {
    const seen = new Map<string, Set<string>>();
    const result = new Map<string, TimeInterval[]>();
    for (const grid of grids) {
      for (const [day, slots] of grid) {
        if (!seen.has(day)) {
          seen.set(day, new Set());
          result.set(day, []);
        }
        const daySeen = seen.get(day)!;
        const list = result.get(day)!;
        for (const s of slots) {
          if (!s.isBreak) continue;
          const startMins = this.timeToMinutes(s.startTime);
          const endMins = this.timeToMinutes(s.endTime);
          if (startMins <= 0 || endMins <= startMins) continue;
          const key = `${startMins}-${endMins}`;
          if (!daySeen.has(key)) {
            daySeen.add(key);
            list.push({ startMins, endMins });
          }
        }
      }
    }
    return result;
  }

  /**
   * Builds the daily period slots grid for each school day based on start time,
   * end time, lesson duration, break intervals, and Friday Jummah settings.
   * Dynamically classifies each teaching period into:
   * - EARLY_MORNING: Up to Break 2 (Long / Tea Break)
   * - MID_MORNING: Between Break 2 and Lunch Break
   * - AFTERNOON: After Lunch Break
   */
  static computePeriodsGrid(config: {
    schoolDays: string[];
    startTime: string;
    endTime: string;
    lessonDurationMinutes: number;
    lessonsPerDay?: number;
    breaks: TimetableBreak[];
    fridaySchedule?: FridaySpecialSchedule;
  }): Map<string, DayPeriodSlot[]> {
    if (
      !Array.isArray(config.schoolDays) ||
      config.schoolDays.length < 1 ||
      config.schoolDays.length > 7 ||
      new Set(config.schoolDays).size !== config.schoolDays.length
    ) {
      throw new Error('Select between one and seven distinct school days');
    }
    if (
      !Number.isFinite(Number(config.lessonDurationMinutes)) ||
      Number(config.lessonDurationMinutes) < 15 ||
      Number(config.lessonDurationMinutes) > 180
    ) {
      throw new Error('Lesson duration must be between 15 and 180 minutes');
    }
    const gridByDay = new Map<string, DayPeriodSlot[]>();
    const tempByDay = new Map<string, DayPeriodSlot[]>();
    const lessonDuration = Math.max(15, Number(config.lessonDurationMinutes) || 40);
    const maxPeriodsPerDay =
      Number.isFinite(Number(config.lessonsPerDay)) && Number(config.lessonsPerDay) >= 1
        ? Math.floor(Number(config.lessonsPerDay))
        : undefined;

    // Sanitize valid breaks (strictly positive duration)
    const validBreaks = (config.breaks || []).filter((b) => {
      if (!b || !b.startTime || !b.endTime) return false;
      const bStart = this.timeToMinutes(b.startTime);
      const bEnd = this.timeToMinutes(b.endTime);
      return bStart > 0 && bEnd > bStart;
    });

    // Sanitize Friday Jummah schedule
    const isFridaySpecial = Boolean(config.fridaySchedule?.isSpecial);
    const jummahStartMins = this.timeToMinutes(config.fridaySchedule?.jummahBreakStart || '');
    const jummahReturnMins = this.timeToMinutes(config.fridaySchedule?.afternoonReturnTime || '');
    const validJummah = isFridaySpecial && jummahStartMins > 0 && jummahReturnMins > jummahStartMins;
    const fridayDismissalMins = this.timeToMinutes(config.fridaySchedule?.afternoonDismissalTime || '');

    // Compute non-Friday days first so we can cap Friday teaching periods to never exceed regular weekdays
    const orderedDays = [
      ...config.schoolDays.filter((d) => !(d.toUpperCase() === 'FRIDAY' && validJummah)),
      ...config.schoolDays.filter((d) => d.toUpperCase() === 'FRIDAY' && validJummah),
    ];
    let regularDayMaxPeriods = Infinity;

    for (const day of orderedDays) {
      const slots: DayPeriodSlot[] = [];
      const isFriday = day.toUpperCase() === 'FRIDAY';
      const dayStartMins = this.timeToMinutes(config.startTime) || 480;
      const defaultEndMins = this.timeToMinutes(config.endTime) || 960;

      const dayEndMins =
        isFriday && validJummah && fridayDismissalMins > dayStartMins
          ? fridayDismissalMins
          : defaultEndMins;

      if (dayEndMins <= dayStartMins + lessonDuration) {
        tempByDay.set(day, []);
        continue;
      }

      let currentPeriodIndex = 1;

      // Filter applicable breaks for this day.
      // On Friday with active Jummah, drop regular breaks that overlap Jummah or are Lunch/Dhuhr
      // so overlapping back-to-back breaks are never inserted.
      const dayBreaks = validBreaks.filter((b) => {
        const appliesToDay =
          !b.days ||
          b.days.length === 0 ||
          b.days.includes('ALL') ||
          b.days.map((d) => d.toUpperCase()).includes(day.toUpperCase());
        if (!appliesToDay) return false;

        if (isFriday && validJummah) {
          const bStart = this.timeToMinutes(b.startTime);
          const bEnd = this.timeToMinutes(b.endTime);
          const overlapsJummah = bStart < jummahReturnMins && bEnd > jummahStartMins;
          const nameLower = (b.name || '').toLowerCase();
          const isLunchOrDhuhr = nameLower.includes('lunch') || nameLower.includes('dhuhr');
          if (overlapsJummah || isLunchOrDhuhr) return false;
        }
        return true;
      });

      // Sort breaks chronologically
      dayBreaks.sort((a, b) => this.timeToMinutes(a.startTime) - this.timeToMinutes(b.startTime));

      // DYNAMIC DAY-PART BOUNDARIES from Deputy's input breaks:
      const lunchBreak =
        isFriday && validJummah
          ? undefined
          : dayBreaks.find(
              (b) =>
                (b.name || '').toLowerCase().includes('lunch') ||
                (b.name || '').toLowerCase().includes('dhuhr') ||
                (this.timeToMinutes(b.endTime) - this.timeToMinutes(b.startTime) >= 40 &&
                  this.timeToMinutes(b.startTime) >= 700)
            ) || dayBreaks[dayBreaks.length - 1];

      const lunchStartMins =
        isFriday && validJummah
          ? jummahStartMins
          : lunchBreak
          ? this.timeToMinutes(lunchBreak.startTime)
          : 750;
      const lunchEndMins =
        isFriday && validJummah
          ? jummahReturnMins
          : lunchBreak
          ? this.timeToMinutes(lunchBreak.endTime)
          : 825;

      // 2. Identify Morning Long / Tea Break (the pre-lunch break right before lunch)
      const preLunchBreaks = dayBreaks.filter(
        (b) => b !== lunchBreak && this.timeToMinutes(b.endTime) <= lunchStartMins
      );

      const morningBoundaryBreak =
        preLunchBreaks.length > 1
          ? preLunchBreaks[preLunchBreaks.length - 1]
          : preLunchBreaks[0];

      const morningEndMins = morningBoundaryBreak
        ? this.timeToMinutes(morningBoundaryBreak.startTime)
        : lunchStartMins - 60;
      const midMorningStartMins = morningBoundaryBreak
        ? this.timeToMinutes(morningBoundaryBreak.endTime)
        : morningEndMins;

      let currentTimeMins = dayStartMins;
      let watchdog = 0;

      while (currentTimeMins + lessonDuration <= dayEndMins) {
        if (++watchdog > 100) break; // Safety watchdog
        if (maxPeriodsPerDay !== undefined && currentPeriodIndex - 1 >= maxPeriodsPerDay) break;
        if (isFriday && validJummah && currentPeriodIndex - 1 >= regularDayMaxPeriods) break;

        // Special Friday Jummah break handling
        if (isFriday && validJummah) {
          if (currentTimeMins < jummahReturnMins && currentTimeMins + lessonDuration > jummahStartMins) {
            slots.push({
              day,
              periodIndex: currentPeriodIndex,
              startTime: this.minutesToTime(jummahStartMins),
              endTime: this.minutesToTime(jummahReturnMins),
              isBreak: true,
              breakName: 'Jummah Prayer & Lunch Break',
              sessionTier: 'AFTERNOON',
            });
            currentTimeMins = Math.max(currentTimeMins + 1, jummahReturnMins);
            continue;
          }
        }

        // Check regular breaks
        const upcomingBreak = dayBreaks.find((b) => {
          const bStart = this.timeToMinutes(b.startTime);
          const bEnd = this.timeToMinutes(b.endTime);
          return currentTimeMins < bEnd && currentTimeMins + lessonDuration > bStart;
        });

        if (upcomingBreak) {
          const bStart = this.timeToMinutes(upcomingBreak.startTime);
          const bEnd = this.timeToMinutes(upcomingBreak.endTime);

          slots.push({
            day,
            periodIndex: currentPeriodIndex,
            startTime: this.minutesToTime(bStart),
            endTime: this.minutesToTime(bEnd),
            isBreak: true,
            breakName: upcomingBreak.name,
          });

          currentTimeMins = Math.max(currentTimeMins + 1, bEnd);
          continue;
        }

        // Standard teaching lesson slot: calculate session tier dynamically
        const periodStartStr = this.minutesToTime(currentTimeMins);
        const periodEndStr = this.minutesToTime(currentTimeMins + lessonDuration);
        const slotEndMins = currentTimeMins + lessonDuration;

        let sessionTier: DaySessionTier = 'EARLY_MORNING';
        if (slotEndMins <= morningEndMins) {
          sessionTier = 'EARLY_MORNING';
        } else if (currentTimeMins >= midMorningStartMins && slotEndMins <= lunchStartMins) {
          sessionTier = 'MID_MORNING';
        } else if (currentTimeMins >= lunchEndMins) {
          sessionTier = 'AFTERNOON';
        } else {
          // Boundary overlap fallback
          if (currentTimeMins < morningEndMins) sessionTier = 'EARLY_MORNING';
          else if (currentTimeMins < lunchStartMins) sessionTier = 'MID_MORNING';
          else sessionTier = 'AFTERNOON';
        }

        slots.push({
          day,
          periodIndex: currentPeriodIndex,
          startTime: periodStartStr,
          endTime: periodEndStr,
          isBreak: false,
          sessionTier,
        });

        currentTimeMins += lessonDuration;
        currentPeriodIndex++;
      }

      if (!(isFriday && validJummah)) {
        const teachingCount = currentPeriodIndex - 1;
        if (regularDayMaxPeriods === Infinity || teachingCount > regularDayMaxPeriods) {
          regularDayMaxPeriods = teachingCount;
        }
      }
      tempByDay.set(day, slots);
    }

    // Preserve exact insertion order matching config.schoolDays
    for (const day of config.schoolDays) {
      gridByDay.set(day, tempByDay.get(day) || []);
    }

    return gridByDay;
  }

  /**
   * Auto-derives the regular weekday end time from start time, lesson duration, breaks,
   * Friday Jummah dismissal, and the required weekly number of teaching periods.
   */
  static deriveRegularEndTime(params: {
    schoolDays: string[];
    startTime: string;
    lessonDurationMinutes: number;
    breaks: TimetableBreak[];
    fridaySchedule?: FridaySpecialSchedule;
    requiredWeeklyPeriods?: number;
    lessonsPerDay?: number;
  }): {
    endTime: string;
    regularDayPeriods: number;
    fridayPeriods: number;
    totalWeeklySlots: number;
  } {
    const lessonDuration = Math.max(15, Number(params.lessonDurationMinutes) || 40);
    const dayStartMins = this.timeToMinutes(params.startTime) || 480;
    const hasExplicitLessonsPerDay =
      params.lessonsPerDay !== undefined &&
      params.lessonsPerDay !== null &&
      Number.isFinite(Number(params.lessonsPerDay)) &&
      Number(params.lessonsPerDay) >= 1;
    const targetWeekly = Math.max(1, Math.ceil(Number(params.requiredWeeklyPeriods) || 1));

    const validBreaks = (params.breaks || []).filter((b) => {
      if (!b || !b.startTime || !b.endTime) return false;
      const bStart = this.timeToMinutes(b.startTime);
      const bEnd = this.timeToMinutes(b.endTime);
      return bStart > 0 && bEnd > bStart;
    });

    const isFridaySpecial = Boolean(params.fridaySchedule?.isSpecial);
    const jummahStartMins = this.timeToMinutes(params.fridaySchedule?.jummahBreakStart || '');
    const jummahReturnMins = this.timeToMinutes(params.fridaySchedule?.afternoonReturnTime || '');
    const validJummah = isFridaySpecial && jummahStartMins > 0 && jummahReturnMins > jummahStartMins;
    const fridayDismissalMins = this.timeToMinutes(params.fridaySchedule?.afternoonDismissalTime || '');

    const hasFriday = params.schoolDays.some((d) => d.toUpperCase() === 'FRIDAY');
    const regularDays = params.schoolDays.filter((d) => !(d.toUpperCase() === 'FRIDAY' && validJummah));
    const regularDayCount = regularDays.length;

    const getDayBreaks = (day: string, isFriSpecial: boolean) => {
      const filtered = validBreaks.filter((b) => {
        const appliesToDay =
          !b.days ||
          b.days.length === 0 ||
          b.days.includes('ALL') ||
          b.days.map((d) => d.toUpperCase()).includes(day.toUpperCase());
        if (!appliesToDay) return false;
        if (isFriSpecial) {
          const bStart = this.timeToMinutes(b.startTime);
          const bEnd = this.timeToMinutes(b.endTime);
          const overlapsJummah = bStart < jummahReturnMins && bEnd > jummahStartMins;
          const nameLower = (b.name || '').toLowerCase();
          if (overlapsJummah || nameLower.includes('lunch') || nameLower.includes('dhuhr')) {
            return false;
          }
        }
        return true;
      });
      filtered.sort((a, b) => this.timeToMinutes(a.startTime) - this.timeToMinutes(b.startTime));
      return filtered;
    };

    // Simulate Friday capacity when special Jummah schedule is active
    let maxFridayPeriods = 0;
    if (hasFriday && validJummah) {
      const friEndMins = fridayDismissalMins > dayStartMins ? fridayDismissalMins : 960;
      const friBreaks = getDayBreaks('FRIDAY', true);
      let t = dayStartMins;
      let watchdog = 0;
      while (t + lessonDuration <= friEndMins && ++watchdog <= 100) {
        if (t < jummahReturnMins && t + lessonDuration > jummahStartMins) {
          t = Math.max(t + 1, jummahReturnMins);
          continue;
        }
        const upcomingBreak = friBreaks.find((b) => {
          const bStart = this.timeToMinutes(b.startTime);
          const bEnd = this.timeToMinutes(b.endTime);
          return t < bEnd && t + lessonDuration > bStart;
        });
        if (upcomingBreak) {
          t = Math.max(t + 1, this.timeToMinutes(upcomingBreak.endTime));
          continue;
        }
        maxFridayPeriods++;
        t += lessonDuration;
      }
    }

    // Use explicit lessonsPerDay when provided; otherwise find smallest P >= 1 meeting requiredWeeklyPeriods
    let regularDayPeriods = 1;
    if (hasExplicitLessonsPerDay) {
      regularDayPeriods = Math.max(1, Math.min(20, Math.round(Number(params.lessonsPerDay))));
    } else if (regularDayCount === 0) {
      regularDayPeriods = Math.max(1, maxFridayPeriods);
    } else if (hasFriday && validJummah) {
      while (regularDayPeriods <= 40) {
        const weekly = regularDayCount * regularDayPeriods + Math.min(maxFridayPeriods, regularDayPeriods);
        if (weekly >= targetWeekly) break;
        regularDayPeriods++;
      }
    } else {
      regularDayPeriods = Math.max(1, Math.ceil(targetWeekly / Math.max(1, regularDayCount)));
    }

    // Walk every regular day until `regularDayPeriods` teaching slots are placed,
    // keeping the latest end time across all regular weekdays.
    const daysToWalk =
      regularDays.length > 0 ? regularDays : [params.schoolDays[0] || 'MONDAY'];
    let maxLastEndMins = dayStartMins + lessonDuration;

    for (const day of daysToWalk) {
      const dayBreaks = getDayBreaks(day, false);
      let currentTimeMins = dayStartMins;
      let placed = 0;
      let dayLastEndMins = dayStartMins + lessonDuration;
      let watchdog = 0;

      while (placed < regularDayPeriods && ++watchdog <= 100) {
        if (currentTimeMins > 22 * 60) break;
        const upcomingBreak = dayBreaks.find((b) => {
          const bStart = this.timeToMinutes(b.startTime);
          const bEnd = this.timeToMinutes(b.endTime);
          return currentTimeMins < bEnd && currentTimeMins + lessonDuration > bStart;
        });
        if (upcomingBreak) {
          currentTimeMins = Math.max(currentTimeMins + 1, this.timeToMinutes(upcomingBreak.endTime));
          continue;
        }
        currentTimeMins += lessonDuration;
        dayLastEndMins = currentTimeMins;
        placed++;
      }

      if (dayLastEndMins > maxLastEndMins) {
        maxLastEndMins = dayLastEndMins;
      }
    }

    const fridayPeriods = hasFriday ? (validJummah ? Math.min(maxFridayPeriods, regularDayPeriods) : regularDayPeriods) : 0;
    const totalWeeklySlots =
      validJummah && hasFriday
        ? regularDayCount * regularDayPeriods + fridayPeriods
        : regularDayCount * regularDayPeriods;

    return {
      endTime: this.minutesToTime(maxLastEndMins),
      regularDayPeriods,
      fridayPeriods,
      totalWeeklySlots,
    };
  }

  /**
   * Generates a conflict-free, pedagogically balanced, deterministic weekly timetable.
   * Supports optional per-level period grids (`periodsGridByLevel`) with clock-time interval
   * teacher clash detection and chronological maxConsecutiveLessons enforcement.
   */
  static generate(params: {
    periodsGrid: Map<string, DayPeriodSlot[]>;
    periodsGridByLevel?: Record<string, Map<string, DayPeriodSlot[]>>;
    allocations: ClassSubjectTeacherItem[];
    coCurriculars?: TimetableCoCurricular[];
    teacherConstraints?: TimetableTeacherConstraints;
  }): GenerationResult {
    const { periodsGrid, periodsGridByLevel, allocations } = params;
    const allGrids: Array<Map<string, DayPeriodSlot[]>> = [
      periodsGrid,
      ...Object.values(periodsGridByLevel || {}),
    ];
    if (
      allGrids.some((g) => g.size > 7 || [...g.values()].some((slots) => slots.length > 96)) ||
      allocations.length > 1000 ||
      allocations.some(
        (a) =>
          !Number.isInteger(a.lessonsPerWeek) ||
          a.lessonsPerWeek < 0 ||
          a.lessonsPerWeek > 60 ||
          !Number.isInteger(a.doubleLessonsCount) ||
          a.doubleLessonsCount < 0 ||
          a.doubleLessonsCount > 30
      ) ||
      allocations.reduce((sum, a) => sum + a.lessonsPerWeek, 0) > 5000
    ) {
      throw new Error('Timetable input exceeds supported generation limits');
    }

    const best0 = this.runSingleAttempt(params, 0);
    let best = best0;

    if (
      best.unplacedPeriodsCount > 0 ||
      best.warnings.length > 0 ||
      best.sameDayDupCount > 0
    ) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        const candidate = this.runSingleAttempt(params, attempt);
        const isBetter =
          candidate.unplacedPeriodsCount < best.unplacedPeriodsCount ||
          (candidate.unplacedPeriodsCount === best.unplacedPeriodsCount &&
            candidate.warnings.length < best.warnings.length) ||
          (candidate.unplacedPeriodsCount === best.unplacedPeriodsCount &&
            candidate.warnings.length === best.warnings.length &&
            candidate.sameDayDupCount < best.sameDayDupCount) ||
          (candidate.unplacedPeriodsCount === best.unplacedPeriodsCount &&
            candidate.warnings.length === best.warnings.length &&
            candidate.sameDayDupCount === best.sameDayDupCount &&
            candidate.totalDisparity < best.totalDisparity);

        if (isBetter) {
          best = candidate;
        }
        if (
          best.unplacedPeriodsCount === 0 &&
          best.warnings.length === 0 &&
          best.sameDayDupCount === 0 &&
          best.totalDisparity === 0
        ) {
          break;
        }
      }
    }

    return {
      slots: best.slots,
      totalRequiredLessons: best.totalRequiredLessons,
      totalPlacedLessons: best.totalPlacedLessons,
      unplacedPeriodsCount: best.unplacedPeriodsCount,
      unplacedLessons: best.unplacedLessons,
      warnings: best.warnings,
      teacherSummaries: best.teacherSummaries,
    };
  }

  private static runSingleAttempt(
    params: {
      periodsGrid: Map<string, DayPeriodSlot[]>;
      periodsGridByLevel?: Record<string, Map<string, DayPeriodSlot[]>>;
      allocations: ClassSubjectTeacherItem[];
      coCurriculars?: TimetableCoCurricular[];
      teacherConstraints?: TimetableTeacherConstraints;
    },
    attemptIndex: number
  ): SingleAttemptResult {
    const { periodsGrid, periodsGridByLevel, allocations, coCurriculars, teacherConstraints } = params;

    const getGridForLevel = (levelCategory?: string): Map<string, DayPeriodSlot[]> => {
      if (levelCategory && periodsGridByLevel?.[levelCategory]) {
        return periodsGridByLevel[levelCategory];
      }
      return periodsGrid;
    };

    const classLevelById = new Map<string, string | undefined>();
    for (const a of allocations) {
      classLevelById.set(a.classId, a.levelCategory);
    }

    const allGrids: Array<Map<string, DayPeriodSlot[]>> = [
      periodsGrid,
      ...Object.values(periodsGridByLevel || {}),
    ];
    const dayBreakIntervals = this.collectDayBreakIntervals(allGrids);

    // Union of school days across all grids
    const schoolDaysSet = new Set<string>();
    for (const g of allGrids) {
      for (const day of g.keys()) schoolDaysSet.add(day);
    }
    const schoolDays = Array.from(schoolDaysSet);

    // Compute weekly teaching slot counts per grid
    const countGridTeachingSlots = (grid: Map<string, DayPeriodSlot[]>) => {
      let total = 0;
      const lastPeriodByDay = new Map<string, number>();
      for (const [day, daySlots] of grid) {
        const teaching = daySlots.filter((s) => !s.isBreak);
        total += teaching.length;
        const lastIdx = teaching.reduce((max, s) => (s.periodIndex > max ? s.periodIndex : max), 0);
        lastPeriodByDay.set(day, lastIdx);
      }
      return { total, lastPeriodByDay };
    };

    const baseStats = countGridTeachingSlots(periodsGrid);
    const weeklySlotsByLevel = new Map<string, number>();
    const lastPeriodByLevelDay = new Map<string, Map<string, number>>();
    if (periodsGridByLevel) {
      for (const [lvl, g] of Object.entries(periodsGridByLevel)) {
        const stats = countGridTeachingSlots(g);
        weeklySlotsByLevel.set(lvl, stats.total);
        lastPeriodByLevelDay.set(lvl, stats.lastPeriodByDay);
      }
    }

    const getLastPeriodOnDay = (day: string, levelCategory?: string): number => {
      if (levelCategory && lastPeriodByLevelDay.has(levelCategory)) {
        return lastPeriodByLevelDay.get(levelCategory)!.get(day) || 0;
      }
      return baseStats.lastPeriodByDay.get(day) || 0;
    };

    // Per-teacher effective weekly capacity (for minFreePeriodsPerWeek & freePeriods summary)
    const teacherLevels = new Map<string, Set<string>>();
    for (const a of allocations) {
      if (!teacherLevels.has(a.teacherId)) teacherLevels.set(a.teacherId, new Set());
      if (a.levelCategory && weeklySlotsByLevel.has(a.levelCategory)) {
        teacherLevels.get(a.teacherId)!.add(a.levelCategory);
      }
    }
    const getTeacherWeeklyCapacity = (teacherId: string): number => {
      const levels = teacherLevels.get(teacherId);
      if (!levels || levels.size === 0) return baseStats.total;
      let maxSlots = -Infinity;
      for (const lvl of levels) {
        const cnt = weeklySlotsByLevel.get(lvl);
        if (cnt !== undefined && cnt > maxSlots) maxSlots = cnt;
      }
      return Number.isFinite(maxSlots) ? maxSlots : baseStats.total;
    };

    const resultSlots: GeneratedSlot[] = [];
    const unplacedLessons: GenerationReportItem[] = [];
    const warnings: GenerationReportItem[] = [];

    const maxConsecutive = Math.max(1, Number(teacherConstraints?.maxConsecutiveLessons) || 3);
    const minFreePeriodsRaw = Number(teacherConstraints?.minFreePeriodsPerWeek);
    const minFreePeriods =
      Number.isFinite(minFreePeriodsRaw) && minFreePeriodsRaw > 0 ? Math.floor(minFreePeriodsRaw) : 0;

    // Conflict Tracking Sets & Maps
    const classOccupied = new Set<string>(); // `${day}_${periodIndex}_${classId}`
    const classSubjectDayCount = new Map<string, number>(); // `${classId}_${subjectId}_${day}` -> count
    const classSlotMap = new Map<string, number>(); // `${day}_${periodIndex}_${classId}` -> index in resultSlots

    // Clock-time interval teacher clash tracking (works seamlessly for uniform AND mixed-level bells!)
    const teacherDayIntervals = new Map<
      string,
      Map<string, Array<{ slotIdx: number; startMins: number; endMins: number }>>
    >();
    const teacherSessionCounts = new Map<
      string,
      { EARLY_MORNING: number; MID_MORNING: number; AFTERNOON: number }
    >();
    const teacherDayCounts = new Map<string, Map<string, number>>();

    const ensureTeacherTrackers = (teacherId: string) => {
      if (!teacherDayIntervals.has(teacherId)) {
        teacherDayIntervals.set(teacherId, new Map());
      }
      if (!teacherSessionCounts.has(teacherId)) {
        teacherSessionCounts.set(teacherId, { EARLY_MORNING: 0, MID_MORNING: 0, AFTERNOON: 0 });
      }
      if (!teacherDayCounts.has(teacherId)) {
        teacherDayCounts.set(teacherId, new Map());
      }
    };

    const addTeacherSlotTracker = (
      teacherId: string,
      day: string,
      slot: DayPeriodSlot,
      slotIdx: number
    ) => {
      ensureTeacherTrackers(teacherId);
      const startMins = this.timeToMinutes(slot.startTime);
      const endMins = this.timeToMinutes(slot.endTime);
      const byDay = teacherDayIntervals.get(teacherId)!;
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day)!.push({ slotIdx, startMins, endMins });

      const tDayMap = teacherDayCounts.get(teacherId)!;
      tDayMap.set(day, (tDayMap.get(day) || 0) + 1);
      const tier = slot.sessionTier || 'EARLY_MORNING';
      const sMap = teacherSessionCounts.get(teacherId)!;
      sMap[tier] = (sMap[tier] || 0) + 1;
    };

    const removeTeacherSlotTracker = (
      teacherId: string,
      day: string,
      slot: DayPeriodSlot | undefined,
      slotIdx: number
    ) => {
      const byDay = teacherDayIntervals.get(teacherId);
      const list = byDay?.get(day);
      if (list) {
        const pos = list.findIndex((iv) => iv.slotIdx === slotIdx);
        if (pos !== -1) list.splice(pos, 1);
      }
      const tDayMap = teacherDayCounts.get(teacherId);
      if (tDayMap) {
        tDayMap.set(day, Math.max(0, (tDayMap.get(day) || 0) - 1));
      }
      if (slot) {
        const tier = slot.sessionTier || 'EARLY_MORNING';
        const sMap = teacherSessionCounts.get(teacherId);
        if (sMap) {
          sMap[tier] = Math.max(0, (sMap[tier] || 0) - 1);
        }
      }
    };

    const isTeacherBusyAt = (
      teacherId: string,
      day: string,
      startTime: string,
      endTime: string,
      excludeSlotIndices?: Set<number>
    ): boolean => {
      const list = teacherDayIntervals.get(teacherId)?.get(day);
      if (!list || list.length === 0) return false;
      const startMins = this.timeToMinutes(startTime);
      const endMins = this.timeToMinutes(endTime);
      if (startMins <= 0 || endMins <= startMins) return false;
      return list.some(
        (iv) =>
          !(excludeSlotIndices && excludeSlotIndices.has(iv.slotIdx)) &&
          startMins < iv.endMins &&
          iv.startMins < endMins
      );
    };

    const bumpClassSubjectDay = (classId: string, subjectId: string, day: string, delta: number) => {
      const key = `${classId}_${subjectId}_${day}`;
      classSubjectDayCount.set(key, Math.max(0, (classSubjectDayCount.get(key) || 0) + delta));
    };

    const classSubjectPeriodCount = new Map<string, number>(); // `${classId}_${subjectId}_${periodIndex}` -> count
    const bumpClassSubjectPeriod = (
      classId: string,
      subjectId: string,
      periodIndex: number,
      delta: number
    ) => {
      const key = `${classId}_${subjectId}_${periodIndex}`;
      classSubjectPeriodCount.set(key, Math.max(0, (classSubjectPeriodCount.get(key) || 0) + delta));
    };

    const findSlotDef = (
      day: string,
      periodIndex: number,
      levelCategory?: string
    ): DayPeriodSlot | undefined => {
      const daySlots = getGridForLevel(levelCategory).get(day) || [];
      return daySlots.find((s) => !s.isBreak && s.periodIndex === periodIndex);
    };

    // Chronological consecutive-lessons check across mixed-level grids
    const wouldTeacherExceedConsecutive = (
      teacherId: string,
      day: string,
      addSlots: Array<{ startTime: string; endTime: string }>,
      removeSlotIndices?: Set<number>
    ): boolean => {
      const existing = teacherDayIntervals.get(teacherId)?.get(day) || [];
      const intervals: TimeInterval[] = [];
      for (const iv of existing) {
        if (removeSlotIndices && removeSlotIndices.has(iv.slotIdx)) continue;
        intervals.push({ startMins: iv.startMins, endMins: iv.endMins });
      }
      for (const s of addSlots) {
        const startMins = this.timeToMinutes(s.startTime);
        const endMins = this.timeToMinutes(s.endTime);
        if (startMins > 0 && endMins > startMins) {
          intervals.push({ startMins, endMins });
        }
      }
      const breaks = dayBreakIntervals.get(day) || [];
      return this.computeChronologicalMaxConsecutive(intervals, breaks) > maxConsecutive;
    };

    // 1. Mark co-curricular fixed slots as occupied for designated classes
    if (coCurriculars) {
      for (const cc of coCurriculars) {
        if (!cc || !Array.isArray(cc.classIds)) continue;
        const ccDays = getCoCurricularDays(cc);
        for (const dayUpper of ccDays) {
          for (const clsId of cc.classIds) {
            classOccupied.add(`${dayUpper}_${cc.periodIndex}_${clsId}`);
          }
        }
      }
    }

    const tasks: SchedulingTask[] = [];
    const teacherAssignedLessons = new Map<string, number>();
    let totalRequiredLessons = 0;

    const teacherTotalWorkload = new Map<string, number>();
    const classTotalWorkload = new Map<string, number>();
    for (const alloc of allocations) {
      teacherTotalWorkload.set(
        alloc.teacherId,
        (teacherTotalWorkload.get(alloc.teacherId) || 0) + alloc.lessonsPerWeek
      );
      classTotalWorkload.set(
        alloc.classId,
        (classTotalWorkload.get(alloc.classId) || 0) + alloc.lessonsPerWeek
      );
      ensureTeacherTrackers(alloc.teacherId);
    }

    // Build tasks with specialStaffLimits (explicit) & minFreePeriodsPerWeek enforcement
    let nextTaskIndex = 0;
    for (const alloc of allocations) {
      let remainingLessons = alloc.lessonsPerWeek;
      totalRequiredLessons += alloc.lessonsPerWeek;
      const doubleCount = alloc.doubleLessonsCount || 0;
      const isHighConc = isHighConcentrationSubject({ name: alloc.subjectName, code: alloc.subjectCode });

      const rawStaffCap = teacherConstraints?.specialStaffLimits?.[alloc.teacherId];
      const hasExplicitCap =
        rawStaffCap !== undefined &&
        rawStaffCap !== null &&
        Number.isFinite(Number(rawStaffCap)) &&
        Number(rawStaffCap) >= 0;

      const teacherCapSlots = getTeacherWeeklyCapacity(alloc.teacherId);
      const effectiveCap = hasExplicitCap
        ? Math.floor(Number(rawStaffCap))
        : minFreePeriods > 0
        ? Math.max(0, teacherCapSlots - minFreePeriods)
        : undefined;

      if (effectiveCap !== undefined) {
        const alreadyScheduled = teacherAssignedLessons.get(alloc.teacherId) || 0;
        const allowed = Math.max(0, effectiveCap - alreadyScheduled);
        if (remainingLessons > allowed) {
          const dropped = remainingLessons - allowed;
          remainingLessons = allowed;
          const capReason = hasExplicitCap
            ? `Staff workload limit reached (${effectiveCap} weekly lessons maximum configured for ${alloc.teacherName}; ${dropped} period(s) omitted)`
            : `Minimum free periods limit reached (at least ${minFreePeriods} free period(s)/week configured, capping regular teachers at ${effectiveCap} lessons; ${dropped} period(s) omitted for ${alloc.teacherName})`;
          unplacedLessons.push({
            className: alloc.className,
            subjectName: alloc.subjectName,
            teacherName: alloc.teacherName,
            periodsCount: dropped,
            reason: capReason,
          });
        }
      }

      for (let i = 0; i < doubleCount && remainingLessons >= 2; i++) {
        tasks.push({
          item: alloc,
          isDouble: true,
          isHighConcentration: isHighConc,
          taskIndex: nextTaskIndex++,
        });
        remainingLessons -= 2;
        teacherAssignedLessons.set(
          alloc.teacherId,
          (teacherAssignedLessons.get(alloc.teacherId) || 0) + 2
        );
      }

      for (let i = 0; i < remainingLessons; i++) {
        tasks.push({
          item: alloc,
          isDouble: false,
          isHighConcentration: isHighConc,
          taskIndex: nextTaskIndex++,
        });
        teacherAssignedLessons.set(
          alloc.teacherId,
          (teacherAssignedLessons.get(alloc.teacherId) || 0) + 1
        );
      }
    }

    const tieBreak = (a: SchedulingTask, b: SchedulingTask) => {
      if (a.item.classId !== b.item.classId) return a.item.classId.localeCompare(b.item.classId);
      if (a.item.subjectId !== b.item.subjectId) return a.item.subjectId.localeCompare(b.item.subjectId);
      return a.taskIndex - b.taskIndex;
    };

    tasks.sort((a, b) => {
      if (attemptIndex === 1) {
        const wA = teacherTotalWorkload.get(a.item.teacherId) || 0;
        const wB = teacherTotalWorkload.get(b.item.teacherId) || 0;
        if (wB !== wA) return wB - wA;
        if (a.isDouble !== b.isDouble) return a.isDouble ? -1 : 1;
        if (a.isHighConcentration !== b.isHighConcentration) return a.isHighConcentration ? -1 : 1;
        return tieBreak(a, b);
      }
      if (attemptIndex === 2) {
        const cA = classTotalWorkload.get(a.item.classId) || 0;
        const cB = classTotalWorkload.get(b.item.classId) || 0;
        if (cB !== cA) return cB - cA;
        if (a.isDouble !== b.isDouble) return a.isDouble ? -1 : 1;
        const wA = teacherTotalWorkload.get(a.item.teacherId) || 0;
        const wB = teacherTotalWorkload.get(b.item.teacherId) || 0;
        if (wB !== wA) return wB - wA;
        return tieBreak(a, b);
      }
      if (attemptIndex === 3) {
        if (a.isDouble !== b.isDouble) return a.isDouble ? -1 : 1;
        const hA = hashString(`3:${a.item.classId}:${a.item.subjectId}:${a.taskIndex}`);
        const hB = hashString(`3:${b.item.classId}:${b.item.subjectId}:${b.taskIndex}`);
        if (hA !== hB) return hA - hB;
        return tieBreak(a, b);
      }
      if (a.isDouble !== b.isDouble) return a.isDouble ? -1 : 1;
      if (a.isHighConcentration !== b.isHighConcentration) return a.isHighConcentration ? -1 : 1;
      const wA = teacherTotalWorkload.get(a.item.teacherId) || 0;
      const wB = teacherTotalWorkload.get(b.item.teacherId) || 0;
      if (wB !== wA) return wB - wA;
      if (b.item.lessonsPerWeek !== a.item.lessonsPerWeek) {
        return b.item.lessonsPerWeek - a.item.lessonsPerWeek;
      }
      return tieBreak(a, b);
    });

    const computeSlotPenalty = (task: SchedulingTask, day: string, slot: DayPeriodSlot): number => {
      let penalty = 0;
      const { item, isHighConcentration } = task;
      const teacherId = item.teacherId;
      const session = slot.sessionTier || 'EARLY_MORNING';
      const totalWeekly = teacherTotalWorkload.get(teacherId) || 1;
      const tSessions = teacherSessionCounts.get(teacherId) || {
        EARLY_MORNING: 0,
        MID_MORNING: 0,
        AFTERNOON: 0,
      };

      if (isHighConcentration) {
        if (session === 'EARLY_MORNING') penalty -= 50;
        else if (session === 'MID_MORNING') penalty -= 35;
        else if (session === 'AFTERNOON') penalty += 75;
      } else {
        if (session === 'MID_MORNING') penalty -= 20;
        else if (session === 'AFTERNOON') penalty -= 25;
        else if (session === 'EARLY_MORNING') penalty += 15;
      }

      const curMorning = tSessions.EARLY_MORNING + tSessions.MID_MORNING;
      const curAfternoon = tSessions.AFTERNOON;

      if (session === 'AFTERNOON') {
        if (curMorning === 0 && curAfternoon >= 1) penalty += 110;
        else if (curAfternoon > curMorning + 2) penalty += 55;
      } else {
        if (curMorning === 0) penalty -= 70;
        else if (curMorning < curAfternoon) penalty -= 35;
      }

      const dailyTarget = Math.max(1, Math.ceil(totalWeekly / Math.max(1, schoolDays.length)));
      const dayCount = teacherDayCounts.get(teacherId)?.get(day) || 0;
      if (dayCount >= dailyTarget) penalty += 25 * (dayCount - dailyTarget + 1);
      else if (dayCount === 0) penalty -= 30;

      const lastPeriodOnDay = getLastPeriodOnDay(day, item.levelCategory);
      if (
        dayCount === 0 &&
        (session === 'AFTERNOON' || slot.periodIndex >= Math.max(2, lastPeriodOnDay - 1))
      ) {
        penalty += 65;
      }

      const samePeriodCount =
        classSubjectPeriodCount.get(`${item.classId}_${item.subjectId}_${slot.periodIndex}`) || 0;
      if (samePeriodCount > 0) {
        penalty += samePeriodCount * 38;
      }

      const jitter =
        (hashString(`${attemptIndex}:${item.classId}:${item.subjectId}:${day}:${slot.periodIndex}`) %
          100) *
        0.003;
      penalty += slot.periodIndex * 0.4 + jitter;
      return penalty;
    };

    const relocateSingleOccupant = (
      occupantIdx: number,
      altDay: string,
      altSlot: DayPeriodSlot
    ) => {
      const occupant = resultSlots[occupantIdx];
      const occLevel = classLevelById.get(occupant.classId);
      const oldDay = occupant.dayOfWeek;
      const oldPeriodIndex = occupant.periodIndex;
      const oldSlotDef = findSlotDef(oldDay, oldPeriodIndex, occLevel);

      classOccupied.delete(`${oldDay}_${oldPeriodIndex}_${occupant.classId}`);
      classSlotMap.delete(`${oldDay}_${oldPeriodIndex}_${occupant.classId}`);
      removeTeacherSlotTracker(occupant.teacherId, oldDay, oldSlotDef, occupantIdx);
      bumpClassSubjectDay(occupant.classId, occupant.subjectId, oldDay, -1);
      bumpClassSubjectPeriod(occupant.classId, occupant.subjectId, oldPeriodIndex, -1);

      occupant.dayOfWeek = altDay;
      occupant.periodIndex = altSlot.periodIndex;
      occupant.startTime = altSlot.startTime;
      occupant.endTime = altSlot.endTime;

      classOccupied.add(`${altDay}_${altSlot.periodIndex}_${occupant.classId}`);
      classSlotMap.set(`${altDay}_${altSlot.periodIndex}_${occupant.classId}`, occupantIdx);
      addTeacherSlotTracker(occupant.teacherId, altDay, altSlot, occupantIdx);
      bumpClassSubjectDay(occupant.classId, occupant.subjectId, altDay, 1);
      bumpClassSubjectPeriod(occupant.classId, occupant.subjectId, altSlot.periodIndex, 1);
    };

    const placeSingleTask = (task: SchedulingTask): boolean => {
      const { item } = task;
      const grid = getGridForLevel(item.levelCategory);
      const candidateDays = [...schoolDays].sort((dayA, dayB) => {
        const countA = classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${dayA}`) || 0;
        const countB = classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${dayB}`) || 0;
        if (countA !== countB) return countA - countB;
        const tCountA = teacherDayCounts.get(item.teacherId)?.get(dayA) || 0;
        const tCountB = teacherDayCounts.get(item.teacherId)?.get(dayB) || 0;
        if (tCountA !== tCountB) return tCountA - tCountB;
        return dayA.localeCompare(dayB);
      });

      const tryDirectSingle = (allowMultipleOnSameDay: boolean): boolean => {
        const validCandidates: Array<{ day: string; slot: DayPeriodSlot; penalty: number }> = [];

        for (const day of candidateDays) {
          const existingOnDay =
            classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${day}`) || 0;
          if (!allowMultipleOnSameDay && existingOnDay > 0) continue;

          const teachingSlots = (grid.get(day) || []).filter((s) => !s.isBreak);
          for (const slot of teachingSlots) {
            if (classOccupied.has(`${day}_${slot.periodIndex}_${item.classId}`)) continue;
            if (isTeacherBusyAt(item.teacherId, day, slot.startTime, slot.endTime)) continue;
            if (wouldTeacherExceedConsecutive(item.teacherId, day, [slot])) continue;

            validCandidates.push({ day, slot, penalty: computeSlotPenalty(task, day, slot) });
          }
        }

        if (validCandidates.length > 0) {
          validCandidates.sort((a, b) => {
            if (a.penalty !== b.penalty) return a.penalty - b.penalty;
            if (a.day !== b.day) return a.day.localeCompare(b.day);
            return a.slot.periodIndex - b.slot.periodIndex;
          });
          const best = validCandidates[0];
          const newIdx = resultSlots.length;
          resultSlots.push({
            classId: item.classId,
            subjectId: item.subjectId,
            teacherId: item.teacherId,
            dayOfWeek: best.day,
            periodIndex: best.slot.periodIndex,
            startTime: best.slot.startTime,
            endTime: best.slot.endTime,
            isDoubleLesson: false,
          });
          classOccupied.add(`${best.day}_${best.slot.periodIndex}_${item.classId}`);
          classSlotMap.set(`${best.day}_${best.slot.periodIndex}_${item.classId}`, newIdx);
          addTeacherSlotTracker(item.teacherId, best.day, best.slot, newIdx);
          bumpClassSubjectDay(item.classId, item.subjectId, best.day, 1);
          bumpClassSubjectPeriod(item.classId, item.subjectId, best.slot.periodIndex, 1);
          return true;
        }
        return false;
      };

      // Pass 3: 1-Step Ejection Chain
      const tryEjectSingle = (enforceSameDay: boolean): boolean => {
        for (const day of candidateDays) {
          if (
            enforceSameDay &&
            (classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${day}`) || 0) > 0
          ) {
            continue;
          }
          const teachingSlots = (grid.get(day) || []).filter((s) => !s.isBreak);

          for (const s of teachingSlots) {
            if (isTeacherBusyAt(item.teacherId, day, s.startTime, s.endTime)) continue;
            if (wouldTeacherExceedConsecutive(item.teacherId, day, [s])) continue;

            const occupantIdx = classSlotMap.get(`${day}_${s.periodIndex}_${item.classId}`);
            if (occupantIdx === undefined) continue;
            const occupant = resultSlots[occupantIdx];
            if (!occupant || occupant.isDoubleLesson) continue;

            const occExclude = new Set<number>([occupantIdx]);
            for (const altDay of schoolDays) {
              if (
                enforceSameDay &&
                altDay !== day &&
                (classSubjectDayCount.get(`${occupant.classId}_${occupant.subjectId}_${altDay}`) || 0) > 0
              ) {
                continue;
              }
              const altDaySlots = (grid.get(altDay) || []).filter((sl) => !sl.isBreak);
              for (const altS of altDaySlots) {
                if (altDay === day && altS.periodIndex === s.periodIndex) continue;
                if (classOccupied.has(`${altDay}_${altS.periodIndex}_${item.classId}`)) continue;
                if (
                  isTeacherBusyAt(
                    occupant.teacherId,
                    altDay,
                    altS.startTime,
                    altS.endTime,
                    altDay === day ? occExclude : undefined
                  )
                ) {
                  continue;
                }
                if (
                  wouldTeacherExceedConsecutive(
                    occupant.teacherId,
                    altDay,
                    [altS],
                    altDay === day ? occExclude : undefined
                  )
                ) {
                  continue;
                }

                relocateSingleOccupant(occupantIdx, altDay, altS);

                const newIdx = resultSlots.length;
                resultSlots.push({
                  classId: item.classId,
                  subjectId: item.subjectId,
                  teacherId: item.teacherId,
                  dayOfWeek: day,
                  periodIndex: s.periodIndex,
                  startTime: s.startTime,
                  endTime: s.endTime,
                  isDoubleLesson: false,
                });
                classOccupied.add(`${day}_${s.periodIndex}_${item.classId}`);
                classSlotMap.set(`${day}_${s.periodIndex}_${item.classId}`, newIdx);
                addTeacherSlotTracker(item.teacherId, day, s, newIdx);
                bumpClassSubjectDay(item.classId, item.subjectId, day, 1);
                bumpClassSubjectPeriod(item.classId, item.subjectId, s.periodIndex, 1);
                return true;
              }
            }
          }
        }
        return false;
      };

      if (tryDirectSingle(false)) return true;
      if (tryEjectSingle(true)) return true;
      if (tryDirectSingle(true)) return true;
      if (tryEjectSingle(false)) return true;
      return false;
    };

    const placeDoubleTask = (task: SchedulingTask): boolean => {
      const { item } = task;
      const grid = getGridForLevel(item.levelCategory);
      const candidateDays = [...schoolDays].sort((dayA, dayB) => {
        const countA = classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${dayA}`) || 0;
        const countB = classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${dayB}`) || 0;
        if (countA !== countB) return countA - countB;
        const tCountA = teacherDayCounts.get(item.teacherId)?.get(dayA) || 0;
        const tCountB = teacherDayCounts.get(item.teacherId)?.get(dayB) || 0;
        if (tCountA !== tCountB) return tCountA - tCountB;
        return dayA.localeCompare(dayB);
      });

      const commitDouble = (day: string, slot1: DayPeriodSlot, slot2: DayPeriodSlot) => {
        const idx1 = resultSlots.length;
        resultSlots.push({
          classId: item.classId,
          subjectId: item.subjectId,
          teacherId: item.teacherId,
          dayOfWeek: day,
          periodIndex: slot1.periodIndex,
          startTime: slot1.startTime,
          endTime: slot1.endTime,
          isDoubleLesson: true,
          doubleLessonPart: 1,
        });
        const idx2 = resultSlots.length;
        resultSlots.push({
          classId: item.classId,
          subjectId: item.subjectId,
          teacherId: item.teacherId,
          dayOfWeek: day,
          periodIndex: slot2.periodIndex,
          startTime: slot2.startTime,
          endTime: slot2.endTime,
          isDoubleLesson: true,
          doubleLessonPart: 2,
        });

        classOccupied.add(`${day}_${slot1.periodIndex}_${item.classId}`);
        classOccupied.add(`${day}_${slot2.periodIndex}_${item.classId}`);
        classSlotMap.set(`${day}_${slot1.periodIndex}_${item.classId}`, idx1);
        classSlotMap.set(`${day}_${slot2.periodIndex}_${item.classId}`, idx2);
        addTeacherSlotTracker(item.teacherId, day, slot1, idx1);
        addTeacherSlotTracker(item.teacherId, day, slot2, idx2);
        bumpClassSubjectDay(item.classId, item.subjectId, day, 2);
        bumpClassSubjectPeriod(item.classId, item.subjectId, slot1.periodIndex, 1);
        bumpClassSubjectPeriod(item.classId, item.subjectId, slot2.periodIndex, 1);
      };

      const tryDirectDouble = (allowMultipleOnSameDay: boolean): boolean => {
        const validCandidates: Array<{
          day: string;
          slot1: DayPeriodSlot;
          slot2: DayPeriodSlot;
          penalty: number;
        }> = [];

        for (const day of candidateDays) {
          const existingOnDay =
            classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${day}`) || 0;
          if (!allowMultipleOnSameDay && existingOnDay > 0) continue;

          const teachingSlots = (grid.get(day) || []).filter((s) => !s.isBreak);
          for (let i = 0; i < teachingSlots.length - 1; i++) {
            const slot1 = teachingSlots[i];
            const slot2 = teachingSlots[i + 1];

            if (!TimetableEngine.areContiguousTeachingSlots(slot1, slot2)) continue;
            if (classOccupied.has(`${day}_${slot1.periodIndex}_${item.classId}`)) continue;
            if (classOccupied.has(`${day}_${slot2.periodIndex}_${item.classId}`)) continue;
            if (isTeacherBusyAt(item.teacherId, day, slot1.startTime, slot1.endTime)) continue;
            if (isTeacherBusyAt(item.teacherId, day, slot2.startTime, slot2.endTime)) continue;
            if (wouldTeacherExceedConsecutive(item.teacherId, day, [slot1, slot2])) continue;

            validCandidates.push({
              day,
              slot1,
              slot2,
              penalty: computeSlotPenalty(task, day, slot1),
            });
          }
        }

        if (validCandidates.length > 0) {
          validCandidates.sort((a, b) => {
            if (a.penalty !== b.penalty) return a.penalty - b.penalty;
            if (a.day !== b.day) return a.day.localeCompare(b.day);
            return a.slot1.periodIndex - b.slot1.periodIndex;
          });
          const best = validCandidates[0];
          commitDouble(best.day, best.slot1, best.slot2);
          return true;
        }
        return false;
      };

      // Pass 3b: 2-Slot Ejection for double lessons
      const tryEjectDouble = (enforceSameDay: boolean): boolean => {
        for (const day of candidateDays) {
          if (
            enforceSameDay &&
            (classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${day}`) || 0) > 0
          ) {
            continue;
          }
          const teachingSlots = (grid.get(day) || []).filter((s) => !s.isBreak);
          for (let i = 0; i < teachingSlots.length - 1; i++) {
            const slot1 = teachingSlots[i];
            const slot2 = teachingSlots[i + 1];
            if (!TimetableEngine.areContiguousTeachingSlots(slot1, slot2)) continue;
            if (isTeacherBusyAt(item.teacherId, day, slot1.startTime, slot1.endTime)) continue;
            if (isTeacherBusyAt(item.teacherId, day, slot2.startTime, slot2.endTime)) continue;
            if (wouldTeacherExceedConsecutive(item.teacherId, day, [slot1, slot2])) continue;

            const occTargets: Array<{ idx: number; fromSlot: DayPeriodSlot }> = [];
            let blocked = false;
            for (const s of [slot1, slot2]) {
              const key = `${day}_${s.periodIndex}_${item.classId}`;
              if (!classOccupied.has(key)) continue;
              const occIdx = classSlotMap.get(key);
              if (occIdx === undefined) {
                blocked = true;
                break;
              }
              const occ = resultSlots[occIdx];
              if (!occ || occ.isDoubleLesson) {
                blocked = true;
                break;
              }
              occTargets.push({ idx: occIdx, fromSlot: s });
            }
            if (blocked || occTargets.length === 0) continue;

            const allOccIndices = new Set(occTargets.map((t) => t.idx));

            const findMoves = (
              pos: number,
              chosen: Array<{ idx: number; altDay: string; altSlot: DayPeriodSlot }>
            ): Array<{ idx: number; altDay: string; altSlot: DayPeriodSlot }> | null => {
              if (pos >= occTargets.length) return chosen;
              const target = occTargets[pos];
              const occ = resultSlots[target.idx];

              for (const altDay of schoolDays) {
                if (
                  enforceSameDay &&
                  altDay !== day &&
                  (classSubjectDayCount.get(`${occ.classId}_${occ.subjectId}_${altDay}`) || 0) > 0
                ) {
                  continue;
                }
                const altSlots = (grid.get(altDay) || []).filter((sl) => !sl.isBreak);
                for (const altS of altSlots) {
                  if (
                    altDay === day &&
                    (altS.periodIndex === slot1.periodIndex ||
                      altS.periodIndex === slot2.periodIndex)
                  ) {
                    continue;
                  }
                  if (classOccupied.has(`${altDay}_${altS.periodIndex}_${item.classId}`)) continue;
                  if (
                    isTeacherBusyAt(
                      occ.teacherId,
                      altDay,
                      altS.startTime,
                      altS.endTime,
                      altDay === day ? allOccIndices : undefined
                    )
                  ) {
                    continue;
                  }
                  if (
                    chosen.some(
                      (c) =>
                        c.altDay === altDay &&
                        (c.altSlot.periodIndex === altS.periodIndex ||
                          (resultSlots[c.idx].teacherId === occ.teacherId &&
                            TimetableEngine.timesOverlap(
                              c.altSlot.startTime,
                              c.altSlot.endTime,
                              altS.startTime,
                              altS.endTime
                            )))
                    )
                  ) {
                    continue;
                  }

                  const addSlots: Array<{ startTime: string; endTime: string }> = [altS];
                  const removeSet = new Set<number>();
                  for (const t of occTargets) {
                    if (resultSlots[t.idx].teacherId === occ.teacherId && altDay === day) {
                      removeSet.add(t.idx);
                    }
                  }
                  for (const c of chosen) {
                    if (resultSlots[c.idx].teacherId === occ.teacherId && c.altDay === altDay) {
                      addSlots.push(c.altSlot);
                    }
                  }
                  if (wouldTeacherExceedConsecutive(occ.teacherId, altDay, addSlots, removeSet)) {
                    continue;
                  }

                  const result = findMoves(pos + 1, [
                    ...chosen,
                    { idx: target.idx, altDay, altSlot: altS },
                  ]);
                  if (result) return result;
                }
              }
              return null;
            };

            const moves = findMoves(0, []);
            if (moves) {
              for (const m of moves) {
                relocateSingleOccupant(m.idx, m.altDay, m.altSlot);
              }
              commitDouble(day, slot1, slot2);
              return true;
            }
          }
        }
        return false;
      };

      if (tryDirectDouble(false)) return true;
      if (tryEjectDouble(true)) return true;
      if (tryDirectDouble(true)) return true;
      if (tryEjectDouble(false)) return true;
      return false;
    };

    for (const task of tasks) {
      if (task.isDouble) {
        const placedDouble = placeDoubleTask(task);
        if (!placedDouble) {
          const singleTask1: SchedulingTask = { ...task, isDouble: false };
          const singleTask2: SchedulingTask = { ...task, isDouble: false };
          const placed1 = placeSingleTask(singleTask1);
          const placed2 = placeSingleTask(singleTask2);

          if (placed1 && placed2) {
            warnings.push({
              className: task.item.className,
              subjectName: task.item.subjectName,
              teacherName: task.item.teacherName,
              periodsCount: 2,
              reason:
                'Could not fit as a contiguous double period without clashes or crossing a break; scheduled as 2 separate single periods.',
            });
          } else if (placed1 || placed2) {
            warnings.push({
              className: task.item.className,
              subjectName: task.item.subjectName,
              teacherName: task.item.teacherName,
              periodsCount: 1,
              reason:
                'Double period could not fit contiguously; 1 period was scheduled as a single lesson and 1 period remained unplaced.',
            });
            unplacedLessons.push({
              className: task.item.className,
              subjectName: task.item.subjectName,
              teacherName: task.item.teacherName,
              periodsCount: 1,
              reason: `Schedule clash: 1 of 2 periods from double lesson in ${task.item.className} overlapped with ${task.item.teacherName}'s schedule or consecutive-lesson limit.`,
            });
          } else {
            unplacedLessons.push({
              className: task.item.className,
              subjectName: task.item.subjectName,
              teacherName: task.item.teacherName,
              periodsCount: 2,
              reason: `Schedule clash: double lesson (2 periods) for ${task.item.className} could not be placed even after splitting into single periods.`,
            });
          }
        }
      } else {
        const placed = placeSingleTask(task);
        if (!placed) {
          unplacedLessons.push({
            className: task.item.className,
            subjectName: task.item.subjectName,
            teacherName: task.item.teacherName,
            periodsCount: 1,
            reason: `Schedule clash: all available teaching periods for ${task.item.className} overlap with ${task.item.teacherName}'s schedule or maxConsecutiveLessons (${maxConsecutive}).`,
          });
        }
      }
    }

    // Stage 4: Deterministic Post-Placement Local Search Swap Optimizer
    this.optimizePostPlacementSwaps({
      resultSlots,
      schoolDays,
      periodsGrid,
      periodsGridByLevel,
      classLevelById,
      dayBreakIntervals,
      allocations,
      maxConsecutive,
    });

    const teacherSummaries = this.buildTeacherSummaries({
      resultSlots,
      allocations,
      periodsGrid,
      periodsGridByLevel,
      classLevelById,
      dayBreakIntervals,
      getTeacherWeeklyCapacity,
    });

    const sameDayDupCount = this.countUnintendedSameDayDuplicates(resultSlots);

    const totalDisparity = teacherSummaries.reduce((sum, ts) => {
      const morning = ts.earlyMorning + ts.midMorning;
      const maDisp = ts.afternoon > morning + 1 ? (ts.afternoon - morning) * 10 : 0;
      const counts = schoolDays.map((d) => ts.dailyDistribution[d] || 0);
      const maxD = counts.length ? Math.max(...counts) : 0;
      const minD = counts.length ? Math.min(...counts) : 0;
      const spreadPenalty = maxD - minD > 1 ? (maxD - minD - 1) * 18 : 0;
      return sum + maDisp + spreadPenalty;
    }, 0);

    const totalPlacedLessons = resultSlots.length;
    const unplacedPeriodsCount = totalRequiredLessons - totalPlacedLessons;

    return {
      slots: resultSlots,
      totalRequiredLessons,
      totalPlacedLessons,
      unplacedPeriodsCount,
      sameDayDupCount,
      unplacedLessons,
      warnings,
      teacherSummaries,
      totalDisparity,
    };
  }

  /**
   * Counts unintended same-day duplicate periods for a class + subject.
   * A single contiguous 2-slot double-lesson pair on a day counts as 0 duplicates.
   */
  static countUnintendedSameDayDuplicates(slots: GeneratedSlot[]): number {
    const groups = new Map<string, GeneratedSlot[]>();
    for (const s of slots) {
      const key = `${s.classId}|${s.subjectId}|${s.dayOfWeek}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(s);
    }

    let dupCount = 0;
    for (const list of groups.values()) {
      if (list.length <= 1) continue;
      const sorted = [...list].sort((a, b) => a.periodIndex - b.periodIndex);
      const isCleanDouble =
        sorted.length === 2 &&
        sorted[0].isDoubleLesson &&
        sorted[1].isDoubleLesson &&
        sorted[1].periodIndex === sorted[0].periodIndex + 1 &&
        sorted[0].endTime === sorted[1].startTime;
      if (isCleanDouble) continue;

      let hasValidDoublePair = false;
      for (let i = 0; i < sorted.length - 1; i++) {
        if (
          sorted[i].isDoubleLesson &&
          sorted[i + 1].isDoubleLesson &&
          sorted[i + 1].periodIndex === sorted[i].periodIndex + 1 &&
          sorted[i].endTime === sorted[i + 1].startTime
        ) {
          hasValidDoublePair = true;
          break;
        }
      }
      dupCount += sorted.length - (hasValidDoublePair ? 2 : 1);
    }

    return dupCount;
  }

  /**
   * Deterministic post-placement local search optimizer.
   * Stage 4a eliminates unintended same-day duplicate subjects via valid intra-class swaps.
   * Stage 4b optimizes morning/afternoon disparity, teacher daily load spread, high-concentration
   * session placement, and period-index diversity while STRICTLY preserving clock-time teacher
   * separation, chronological maxConsecutiveLessons, and zero newly created same-day duplicates.
   */
  private static optimizePostPlacementSwaps(ctx: {
    resultSlots: GeneratedSlot[];
    schoolDays: string[];
    periodsGrid: Map<string, DayPeriodSlot[]>;
    periodsGridByLevel?: Record<string, Map<string, DayPeriodSlot[]>>;
    classLevelById: Map<string, string | undefined>;
    dayBreakIntervals: Map<string, TimeInterval[]>;
    allocations: ClassSubjectTeacherItem[];
    maxConsecutive: number;
  }) {
    const {
      resultSlots,
      schoolDays,
      periodsGrid,
      periodsGridByLevel,
      classLevelById,
      dayBreakIntervals,
      allocations,
      maxConsecutive,
    } = ctx;
    if (resultSlots.length < 2) return;

    const rand = createMulberry32(0x5f3759df ^ resultSlots.length);

    const getSlotTier = (classId: string, day: string, periodIndex: number): DaySessionTier => {
      const lvl = classLevelById.get(classId);
      const grid = (lvl && periodsGridByLevel?.[lvl]) || periodsGrid;
      const ds = (grid.get(day) || []).find((s) => !s.isBreak && s.periodIndex === periodIndex);
      return ds?.sessionTier || 'EARLY_MORNING';
    };

    const isHighConcSubjectId = new Map<string, boolean>();
    for (const a of allocations) {
      isHighConcSubjectId.set(
        a.subjectId,
        isHighConcentrationSubject({ name: a.subjectName, code: a.subjectCode })
      );
    }

    const teacherDayIntervals = new Map<
      string,
      Map<string, Array<{ slotIdx: number; startMins: number; endMins: number }>>
    >();
    const teacherSessionStats = new Map<string, { morning: number; afternoon: number }>();
    const teacherDayCounts = new Map<string, Map<string, number>>();
    const classSubjectDayCount = new Map<string, number>();
    const classSubjectPeriodCount = new Map<string, number>();
    const singleSlotsByClass = new Map<string, number[]>();

    for (let i = 0; i < resultSlots.length; i++) {
      const s = resultSlots[i];
      if (!teacherDayIntervals.has(s.teacherId)) teacherDayIntervals.set(s.teacherId, new Map());
      const byDay = teacherDayIntervals.get(s.teacherId)!;
      if (!byDay.has(s.dayOfWeek)) byDay.set(s.dayOfWeek, []);
      byDay.get(s.dayOfWeek)!.push({
        slotIdx: i,
        startMins: this.timeToMinutes(s.startTime),
        endMins: this.timeToMinutes(s.endTime),
      });

      if (!teacherDayCounts.has(s.teacherId)) teacherDayCounts.set(s.teacherId, new Map());
      const dMap = teacherDayCounts.get(s.teacherId)!;
      dMap.set(s.dayOfWeek, (dMap.get(s.dayOfWeek) || 0) + 1);

      if (!teacherSessionStats.has(s.teacherId)) {
        teacherSessionStats.set(s.teacherId, { morning: 0, afternoon: 0 });
      }
      const tier = getSlotTier(s.classId, s.dayOfWeek, s.periodIndex);
      const stats = teacherSessionStats.get(s.teacherId)!;
      if (tier === 'AFTERNOON') stats.afternoon++;
      else stats.morning++;

      const csKey = `${s.classId}_${s.subjectId}_${s.dayOfWeek}`;
      classSubjectDayCount.set(csKey, (classSubjectDayCount.get(csKey) || 0) + 1);

      const cpKey = `${s.classId}_${s.subjectId}_${s.periodIndex}`;
      classSubjectPeriodCount.set(cpKey, (classSubjectPeriodCount.get(cpKey) || 0) + 1);

      if (!s.isDoubleLesson) {
        if (!singleSlotsByClass.has(s.classId)) singleSlotsByClass.set(s.classId, []);
        singleSlotsByClass.get(s.classId)!.push(i);
      }
    }

    const isBusy = (
      teacherId: string,
      day: string,
      startMins: number,
      endMins: number,
      excludeIdx: number
    ): boolean => {
      const list = teacherDayIntervals.get(teacherId)?.get(day);
      if (!list) return false;
      return list.some(
        (iv) => iv.slotIdx !== excludeIdx && startMins < iv.endMins && iv.startMins < endMins
      );
    };

    const exceedsConsecutiveOnDay = (
      teacherId: string,
      day: string,
      addIv: TimeInterval,
      removeIdx?: number
    ): boolean => {
      const list = teacherDayIntervals.get(teacherId)?.get(day) || [];
      const intervals: TimeInterval[] = [];
      for (const iv of list) {
        if (removeIdx !== undefined && iv.slotIdx === removeIdx) continue;
        intervals.push({ startMins: iv.startMins, endMins: iv.endMins });
      }
      intervals.push(addIv);
      const breaks = dayBreakIntervals.get(day) || [];
      return this.computeChronologicalMaxConsecutive(intervals, breaks) > maxConsecutive;
    };

    const getDisparity = (m: number, a: number) => (a > m + 1 ? (a - m) * 10 : 0);

    const getTeacherSpreadPenalty = (
      teacherId: string,
      overrideFromDay?: string,
      overrideToDay?: string
    ): number => {
      const dMap = teacherDayCounts.get(teacherId);
      if (!dMap || schoolDays.length === 0) return 0;
      let sumSq = 0;
      let maxD = 0;
      let minD = Infinity;
      for (const d of schoolDays) {
        let c = dMap.get(d) || 0;
        if (overrideFromDay !== undefined && d === overrideFromDay) c = Math.max(0, c - 1);
        if (overrideToDay !== undefined && d === overrideToDay) c += 1;
        sumSq += c * c;
        if (c > maxD) maxD = c;
        if (c < minD) minD = c;
      }
      const range = maxD - minD;
      return sumSq * 10 + (range > 1 ? (range - 1) * 18 : 0);
    };

    const periodPenaltyForCount = (count: number) => {
      const excess = Math.max(0, count - 1);
      return 14 * excess * excess;
    };

    const executeSingleSwap = (
      idxA: number,
      idxB: number,
      aStart: number,
      aEnd: number,
      bStart: number,
      bEnd: number,
      tierA: DaySessionTier,
      tierB: DaySessionTier
    ) => {
      const slotA = resultSlots[idxA];
      const slotB = resultSlots[idxB];
      const oldDayA = slotA.dayOfWeek;
      const oldPIdxA = slotA.periodIndex;
      const oldStartA = slotA.startTime;
      const oldEndA = slotA.endTime;
      const oldDayB = slotB.dayOfWeek;
      const oldPIdxB = slotB.periodIndex;

      // 1. Update teacherDayIntervals
      const listAOld = teacherDayIntervals.get(slotA.teacherId)?.get(oldDayA);
      if (listAOld) {
        const p = listAOld.findIndex((iv) => iv.slotIdx === idxA);
        if (p !== -1) listAOld.splice(p, 1);
      }
      if (!teacherDayIntervals.get(slotA.teacherId)!.has(oldDayB)) {
        teacherDayIntervals.get(slotA.teacherId)!.set(oldDayB, []);
      }
      teacherDayIntervals.get(slotA.teacherId)!.get(oldDayB)!.push({
        slotIdx: idxA,
        startMins: bStart,
        endMins: bEnd,
      });

      const listBOld = teacherDayIntervals.get(slotB.teacherId)?.get(oldDayB);
      if (listBOld) {
        const p = listBOld.findIndex((iv) => iv.slotIdx === idxB);
        if (p !== -1) listBOld.splice(p, 1);
      }
      if (!teacherDayIntervals.get(slotB.teacherId)!.has(oldDayA)) {
        teacherDayIntervals.get(slotB.teacherId)!.set(oldDayA, []);
      }
      teacherDayIntervals.get(slotB.teacherId)!.get(oldDayA)!.push({
        slotIdx: idxB,
        startMins: aStart,
        endMins: aEnd,
      });

      // 2. Update teacherSessionStats
      const statsA = teacherSessionStats.get(slotA.teacherId)!;
      const statsB = teacherSessionStats.get(slotB.teacherId)!;
      statsA.morning += (tierB === 'AFTERNOON' ? 0 : 1) - (tierA === 'AFTERNOON' ? 0 : 1);
      statsA.afternoon += (tierB === 'AFTERNOON' ? 1 : 0) - (tierA === 'AFTERNOON' ? 1 : 0);
      statsB.morning += (tierA === 'AFTERNOON' ? 0 : 1) - (tierB === 'AFTERNOON' ? 0 : 1);
      statsB.afternoon += (tierA === 'AFTERNOON' ? 1 : 0) - (tierB === 'AFTERNOON' ? 1 : 0);

      // 3. Update teacherDayCounts
      if (oldDayA !== oldDayB && slotA.teacherId !== slotB.teacherId) {
        const dA = teacherDayCounts.get(slotA.teacherId)!;
        dA.set(oldDayA, Math.max(0, (dA.get(oldDayA) || 0) - 1));
        dA.set(oldDayB, (dA.get(oldDayB) || 0) + 1);

        const dB = teacherDayCounts.get(slotB.teacherId)!;
        dB.set(oldDayB, Math.max(0, (dB.get(oldDayB) || 0) - 1));
        dB.set(oldDayA, (dB.get(oldDayA) || 0) + 1);
      }

      // 4. Update classSubjectDayCount
      if (oldDayA !== oldDayB && slotA.subjectId !== slotB.subjectId) {
        const kAA = `${slotA.classId}_${slotA.subjectId}_${oldDayA}`;
        const kAB = `${slotA.classId}_${slotA.subjectId}_${oldDayB}`;
        const kBB = `${slotB.classId}_${slotB.subjectId}_${oldDayB}`;
        const kBA = `${slotB.classId}_${slotB.subjectId}_${oldDayA}`;
        classSubjectDayCount.set(kAA, Math.max(0, (classSubjectDayCount.get(kAA) || 0) - 1));
        classSubjectDayCount.set(kAB, (classSubjectDayCount.get(kAB) || 0) + 1);
        classSubjectDayCount.set(kBB, Math.max(0, (classSubjectDayCount.get(kBB) || 0) - 1));
        classSubjectDayCount.set(kBA, (classSubjectDayCount.get(kBA) || 0) + 1);
      }

      // 5. Update classSubjectPeriodCount
      if (oldPIdxA !== oldPIdxB && slotA.subjectId !== slotB.subjectId) {
        const pAA = `${slotA.classId}_${slotA.subjectId}_${oldPIdxA}`;
        const pAB = `${slotA.classId}_${slotA.subjectId}_${oldPIdxB}`;
        const pBB = `${slotB.classId}_${slotB.subjectId}_${oldPIdxB}`;
        const pBA = `${slotB.classId}_${slotB.subjectId}_${oldPIdxA}`;
        classSubjectPeriodCount.set(pAA, Math.max(0, (classSubjectPeriodCount.get(pAA) || 0) - 1));
        classSubjectPeriodCount.set(pAB, (classSubjectPeriodCount.get(pAB) || 0) + 1);
        classSubjectPeriodCount.set(pBB, Math.max(0, (classSubjectPeriodCount.get(pBB) || 0) - 1));
        classSubjectPeriodCount.set(pBA, (classSubjectPeriodCount.get(pBA) || 0) + 1);
      }

      // 6. Commit slot positions
      slotA.dayOfWeek = oldDayB;
      slotA.periodIndex = oldPIdxB;
      slotA.startTime = slotB.startTime;
      slotA.endTime = slotB.endTime;

      slotB.dayOfWeek = oldDayA;
      slotB.periodIndex = oldPIdxA;
      slotB.startTime = oldStartA;
      slotB.endTime = oldEndA;
    };

    const classEntries = Array.from(singleSlotsByClass.entries()).sort(([a], [b]) =>
      a.localeCompare(b)
    );

    // Stage 4a: Deterministic Same-Day Deduplication Pass
    for (let pass = 0; pass < 20; pass++) {
      let improved = false;
      for (const [classId, classIndices] of classEntries) {
        for (const idxA of classIndices) {
          const slotA = resultSlots[idxA];
          const curDayCount =
            classSubjectDayCount.get(`${classId}_${slotA.subjectId}_${slotA.dayOfWeek}`) || 0;
          if (curDayCount <= 1) continue;

          const aStart = this.timeToMinutes(slotA.startTime);
          const aEnd = this.timeToMinutes(slotA.endTime);
          const tierA = getSlotTier(slotA.classId, slotA.dayOfWeek, slotA.periodIndex);

          let bestIdxB = -1;
          let bestScore = Infinity;

          for (const idxB of classIndices) {
            if (idxB === idxA) continue;
            const slotB = resultSlots[idxB];
            if (slotB.dayOfWeek === slotA.dayOfWeek) continue;
            if (slotB.subjectId === slotA.subjectId) continue;

            const aOnB =
              classSubjectDayCount.get(`${classId}_${slotA.subjectId}_${slotB.dayOfWeek}`) || 0;
            const bOnA =
              classSubjectDayCount.get(`${classId}_${slotB.subjectId}_${slotA.dayOfWeek}`) || 0;
            if (aOnB > 0 || bOnA > 0) continue;

            const bStart = this.timeToMinutes(slotB.startTime);
            const bEnd = this.timeToMinutes(slotB.endTime);
            if (isBusy(slotA.teacherId, slotB.dayOfWeek, bStart, bEnd, idxA)) continue;
            if (isBusy(slotB.teacherId, slotA.dayOfWeek, aStart, aEnd, idxB)) continue;
            if (
              exceedsConsecutiveOnDay(slotA.teacherId, slotB.dayOfWeek, {
                startMins: bStart,
                endMins: bEnd,
              })
            ) {
              continue;
            }
            if (
              exceedsConsecutiveOnDay(slotB.teacherId, slotA.dayOfWeek, {
                startMins: aStart,
                endMins: aEnd,
              })
            ) {
              continue;
            }

            const tierB = getSlotTier(slotB.classId, slotB.dayOfWeek, slotB.periodIndex);
            let score = 0;
            if (isHighConcSubjectId.get(slotA.subjectId) && tierB === 'AFTERNOON') score += 30;
            if (isHighConcSubjectId.get(slotB.subjectId) && tierA === 'AFTERNOON') score += 30;
            if (slotA.teacherId !== slotB.teacherId) {
              score +=
                getTeacherSpreadPenalty(slotA.teacherId, slotA.dayOfWeek, slotB.dayOfWeek) -
                getTeacherSpreadPenalty(slotA.teacherId) +
                getTeacherSpreadPenalty(slotB.teacherId, slotB.dayOfWeek, slotA.dayOfWeek) -
                getTeacherSpreadPenalty(slotB.teacherId);
            }

            if (score < bestScore) {
              bestScore = score;
              bestIdxB = idxB;
            }
          }

          if (bestIdxB !== -1) {
            const slotB = resultSlots[bestIdxB];
            const bStart = this.timeToMinutes(slotB.startTime);
            const bEnd = this.timeToMinutes(slotB.endTime);
            const tierB = getSlotTier(slotB.classId, slotB.dayOfWeek, slotB.periodIndex);
            executeSingleSwap(idxA, bestIdxB, aStart, aEnd, bStart, bEnd, tierA, tierB);
            improved = true;
          }
        }
      }
      if (!improved) break;
    }

    // Stage 4b: Multi-Objective Local Search Swap Optimizer
    // Minimizes: morning/afternoon disparity + teacher daily load spread + high-conc afternoon
    // penalty + same-period-index repetition across days.
    const maxIters = 600;
    for (let iter = 0; iter < maxIters; iter++) {
      for (const [, classIndices] of classEntries) {
        if (classIndices.length < 2) continue;

        const idxA = classIndices[Math.floor(rand() * classIndices.length)];
        const idxB = classIndices[Math.floor(rand() * classIndices.length)];
        if (idxA === idxB) continue;

        const slotA = resultSlots[idxA];
        const slotB = resultSlots[idxB];
        if (slotA.teacherId === slotB.teacherId) continue;
        if (slotA.dayOfWeek === slotB.dayOfWeek && slotA.periodIndex === slotB.periodIndex) {
          continue;
        }

        const tierA = getSlotTier(slotA.classId, slotA.dayOfWeek, slotA.periodIndex);
        const tierB = getSlotTier(slotB.classId, slotB.dayOfWeek, slotB.periodIndex);

        const aStart = this.timeToMinutes(slotA.startTime);
        const aEnd = this.timeToMinutes(slotA.endTime);
        const bStart = this.timeToMinutes(slotB.startTime);
        const bEnd = this.timeToMinutes(slotB.endTime);

        if (isBusy(slotA.teacherId, slotB.dayOfWeek, bStart, bEnd, idxA)) continue;
        if (isBusy(slotB.teacherId, slotA.dayOfWeek, aStart, aEnd, idxB)) continue;

        if (slotA.dayOfWeek !== slotB.dayOfWeek && slotA.subjectId !== slotB.subjectId) {
          const aOnB =
            classSubjectDayCount.get(`${slotA.classId}_${slotA.subjectId}_${slotB.dayOfWeek}`) || 0;
          const bOnA =
            classSubjectDayCount.get(`${slotB.classId}_${slotB.subjectId}_${slotA.dayOfWeek}`) || 0;
          if (aOnB > 0 || bOnA > 0) continue;
        }

        const sameDay = slotA.dayOfWeek === slotB.dayOfWeek;
        if (
          exceedsConsecutiveOnDay(
            slotA.teacherId,
            slotB.dayOfWeek,
            { startMins: bStart, endMins: bEnd },
            sameDay ? idxA : undefined
          )
        ) {
          continue;
        }
        if (
          exceedsConsecutiveOnDay(
            slotB.teacherId,
            slotA.dayOfWeek,
            { startMins: aStart, endMins: aEnd },
            sameDay ? idxB : undefined
          )
        ) {
          continue;
        }

        const statsA = teacherSessionStats.get(slotA.teacherId)!;
        const statsB = teacherSessionStats.get(slotB.teacherId)!;

        let before =
          getDisparity(statsA.morning, statsA.afternoon) +
          getDisparity(statsB.morning, statsB.afternoon);

        const nextAMorning =
          statsA.morning + (tierB === 'AFTERNOON' ? 0 : 1) - (tierA === 'AFTERNOON' ? 0 : 1);
        const nextAAfternoon =
          statsA.afternoon + (tierB === 'AFTERNOON' ? 1 : 0) - (tierA === 'AFTERNOON' ? 1 : 0);
        const nextBMorning =
          statsB.morning + (tierA === 'AFTERNOON' ? 0 : 1) - (tierB === 'AFTERNOON' ? 0 : 1);
        const nextBAfternoon =
          statsB.afternoon + (tierA === 'AFTERNOON' ? 1 : 0) - (tierB === 'AFTERNOON' ? 1 : 0);

        let after =
          getDisparity(nextAMorning, nextAAfternoon) +
          getDisparity(nextBMorning, nextBAfternoon);

        // Daily load spread delta (when moving across days)
        if (!sameDay) {
          before +=
            getTeacherSpreadPenalty(slotA.teacherId) +
            getTeacherSpreadPenalty(slotB.teacherId);
          after +=
            getTeacherSpreadPenalty(slotA.teacherId, slotA.dayOfWeek, slotB.dayOfWeek) +
            getTeacherSpreadPenalty(slotB.teacherId, slotB.dayOfWeek, slotA.dayOfWeek);
        }

        // High-concentration afternoon avoidance delta
        const isToughA = isHighConcSubjectId.get(slotA.subjectId) || false;
        const isToughB = isHighConcSubjectId.get(slotB.subjectId) || false;
        if (tierA !== tierB) {
          if (isToughA && tierB === 'AFTERNOON') after += 15;
          if (isToughB && tierA === 'AFTERNOON') after += 15;
          if (isToughA && tierA === 'AFTERNOON') after -= 15;
          if (isToughB && tierB === 'AFTERNOON') after -= 15;
        }

        // Period-index diversity delta (discourage repeating the same subject in the same period across days)
        if (slotA.periodIndex !== slotB.periodIndex && slotA.subjectId !== slotB.subjectId) {
          const cAA =
            classSubjectPeriodCount.get(
              `${slotA.classId}_${slotA.subjectId}_${slotA.periodIndex}`
            ) || 0;
          const cAB =
            classSubjectPeriodCount.get(
              `${slotA.classId}_${slotA.subjectId}_${slotB.periodIndex}`
            ) || 0;
          const cBB =
            classSubjectPeriodCount.get(
              `${slotB.classId}_${slotB.subjectId}_${slotB.periodIndex}`
            ) || 0;
          const cBA =
            classSubjectPeriodCount.get(
              `${slotB.classId}_${slotB.subjectId}_${slotA.periodIndex}`
            ) || 0;
          before +=
            periodPenaltyForCount(cAA) +
            periodPenaltyForCount(cAB) +
            periodPenaltyForCount(cBB) +
            periodPenaltyForCount(cBA);
          after +=
            periodPenaltyForCount(cAA - 1) +
            periodPenaltyForCount(cAB + 1) +
            periodPenaltyForCount(cBB - 1) +
            periodPenaltyForCount(cBA + 1);
        }

        if (after < before) {
          executeSingleSwap(idxA, idxB, aStart, aEnd, bStart, bEnd, tierA, tierB);
        }
      }
    }
  }

  /**
   * Compiles detailed teacher-by-teacher diagnostic metrics for administrative review.
   */
  private static buildTeacherSummaries(ctx: {
    resultSlots: GeneratedSlot[];
    allocations: ClassSubjectTeacherItem[];
    periodsGrid: Map<string, DayPeriodSlot[]>;
    periodsGridByLevel?: Record<string, Map<string, DayPeriodSlot[]>>;
    classLevelById: Map<string, string | undefined>;
    dayBreakIntervals: Map<string, TimeInterval[]>;
    getTeacherWeeklyCapacity: (teacherId: string) => number;
  }): TeacherSessionSummary[] {
    const {
      resultSlots,
      allocations,
      periodsGrid,
      periodsGridByLevel,
      classLevelById,
      dayBreakIntervals,
      getTeacherWeeklyCapacity,
    } = ctx;

    const teacherMap = new Map<string, string>();
    for (const a of allocations) {
      teacherMap.set(a.teacherId, a.teacherName);
    }

    const getSlotTier = (classId: string, day: string, periodIndex: number): DaySessionTier => {
      const lvl = classLevelById.get(classId);
      const grid = (lvl && periodsGridByLevel?.[lvl]) || periodsGrid;
      const ds = (grid.get(day) || []).find((s) => !s.isBreak && s.periodIndex === periodIndex);
      return ds?.sessionTier || 'EARLY_MORNING';
    };

    const summaries: TeacherSessionSummary[] = [];

    for (const [tId, tName] of teacherMap) {
      const tSlots = resultSlots.filter((s) => s.teacherId === tId);
      let earlyMorning = 0;
      let midMorning = 0;
      let afternoon = 0;
      const dailyDistribution: Record<string, number> = {};
      const dayIntervalsMap = new Map<string, TimeInterval[]>();

      for (const s of tSlots) {
        const tier = getSlotTier(s.classId, s.dayOfWeek, s.periodIndex);
        if (tier === 'EARLY_MORNING') earlyMorning++;
        else if (tier === 'MID_MORNING') midMorning++;
        else afternoon++;

        dailyDistribution[s.dayOfWeek] = (dailyDistribution[s.dayOfWeek] || 0) + 1;

        if (!dayIntervalsMap.has(s.dayOfWeek)) dayIntervalsMap.set(s.dayOfWeek, []);
        dayIntervalsMap.get(s.dayOfWeek)!.push({
          startMins: this.timeToMinutes(s.startTime),
          endMins: this.timeToMinutes(s.endTime),
        });
      }

      let maxConsecutive = 0;
      for (const [day, intervals] of dayIntervalsMap) {
        const breaks = dayBreakIntervals.get(day) || [];
        const dayMax = this.computeChronologicalMaxConsecutive(intervals, breaks);
        if (dayMax > maxConsecutive) maxConsecutive = dayMax;
      }

      summaries.push({
        teacherId: tId,
        teacherName: tName,
        totalLessons: tSlots.length,
        freePeriods: Math.max(0, getTeacherWeeklyCapacity(tId) - tSlots.length),
        earlyMorning,
        midMorning,
        afternoon,
        maxConsecutiveExperienced: maxConsecutive,
        dailyDistribution,
      });
    }

    return summaries.sort((a, b) => {
      if (b.totalLessons !== a.totalLessons) return b.totalLessons - a.totalLessons;
      return a.teacherName.localeCompare(b.teacherName);
    });
  }
}

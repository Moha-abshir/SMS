import {
  TimetableBreak,
  FridaySpecialSchedule,
  TimetableCoCurricular,
  TimetableTeacherConstraints,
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
      const dayUpper = (cc.day || '').toUpperCase();
      const daySlots = periodsGrid.get(dayUpper) || periodsGrid.get(cc.day) || [];
      const matchingSlot = daySlots.find((s) => !s.isBreak && s.periodIndex === cc.periodIndex);
      if (matchingSlot) {
        reservedKeys.add(`${matchingSlot.day}_${matchingSlot.periodIndex}`);
      }
    }
    return reservedKeys.size;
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
    const lessonDuration = Math.max(15, Number(config.lessonDurationMinutes) || 40);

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

    for (const day of config.schoolDays) {
      const slots: DayPeriodSlot[] = [];
      const isFriday = day.toUpperCase() === 'FRIDAY';
      const dayStartMins = this.timeToMinutes(config.startTime) || 480;
      const defaultEndMins = this.timeToMinutes(config.endTime) || 960;

      const dayEndMins =
        isFriday && validJummah && fridayDismissalMins > dayStartMins
          ? fridayDismissalMins
          : defaultEndMins;

      if (dayEndMins <= dayStartMins + lessonDuration) {
        gridByDay.set(day, []);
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

      gridByDay.set(day, slots);
    }

    return gridByDay;
  }

  /**
   * Generates a conflict-free, pedagogically balanced, deterministic weekly timetable.
   * Features:
   * 1. Contiguous double lessons (never straddles breaks/lunch/Jummah).
   * 2. Hard enforcement of maxConsecutiveLessons across ALL passes (including ejection & swap optimizer).
   * 3. Enforcement of minFreePeriodsPerWeek and explicit specialStaffLimits.
   * 4. Full tracker integrity in 1-step and 2-slot ejection chains, plus split-to-singles double fallback.
   * 5. Deterministic multi-attempt retry when greedy ordering leaves unplaced periods.
   */
  static generate(params: {
    periodsGrid: Map<string, DayPeriodSlot[]>;
    allocations: ClassSubjectTeacherItem[];
    coCurriculars?: TimetableCoCurricular[];
    teacherConstraints?: TimetableTeacherConstraints;
  }): GenerationResult {
    const { periodsGrid, allocations } = params;
    if (
      periodsGrid.size > 7 ||
      [...periodsGrid.values()].some((slots) => slots.length > 96) ||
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

    if (best.unplacedPeriodsCount > 0) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        const candidate = this.runSingleAttempt(params, attempt);
        const isBetter =
          candidate.unplacedPeriodsCount < best.unplacedPeriodsCount ||
          (candidate.unplacedPeriodsCount === best.unplacedPeriodsCount &&
            candidate.warnings.length < best.warnings.length) ||
          (candidate.unplacedPeriodsCount === best.unplacedPeriodsCount &&
            candidate.warnings.length === best.warnings.length &&
            candidate.totalDisparity < best.totalDisparity);

        if (isBetter) {
          best = candidate;
        }
        if (best.unplacedPeriodsCount === 0 && best.warnings.length === 0) break;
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
      allocations: ClassSubjectTeacherItem[];
      coCurriculars?: TimetableCoCurricular[];
      teacherConstraints?: TimetableTeacherConstraints;
    },
    attemptIndex: number
  ): SingleAttemptResult {
    const { periodsGrid, allocations, coCurriculars, teacherConstraints } = params;

    const resultSlots: GeneratedSlot[] = [];
    const unplacedLessons: GenerationReportItem[] = [];
    const warnings: GenerationReportItem[] = [];

    // Max consecutive teaching periods before requiring a break or free period (default: 3)
    const maxConsecutive = Math.max(1, Number(teacherConstraints?.maxConsecutiveLessons) || 3);

    // Total weekly teaching slots available per teacher/class
    let totalWeeklyTeachingSlots = 0;
    const dayLastPeriodIndex = new Map<string, number>();
    for (const [day, daySlots] of periodsGrid) {
      const teaching = daySlots.filter((s) => !s.isBreak);
      totalWeeklyTeachingSlots += teaching.length;
      const lastIdx = teaching.reduce((max, s) => (s.periodIndex > max ? s.periodIndex : max), 0);
      dayLastPeriodIndex.set(day, lastIdx);
    }

    const minFreePeriodsRaw = Number(teacherConstraints?.minFreePeriodsPerWeek);
    const minFreePeriods =
      Number.isFinite(minFreePeriodsRaw) && minFreePeriodsRaw > 0 ? Math.floor(minFreePeriodsRaw) : 0;

    // Conflict Tracking Sets & Maps
    const teacherOccupied = new Set<string>(); // `${day}_${periodIndex}_${teacherId}`
    const classOccupied = new Set<string>(); // `${day}_${periodIndex}_${classId}`
    const classSubjectDayCount = new Map<string, number>(); // `${classId}_${subjectId}_${day}` -> count
    const classSlotMap = new Map<string, number>(); // `${day}_${periodIndex}_${classId}` -> index in resultSlots

    // Live Teacher Workload & Session Distribution Trackers
    const teacherSessionCounts = new Map<
      string,
      { EARLY_MORNING: number; MID_MORNING: number; AFTERNOON: number }
    >();
    const teacherDayCounts = new Map<string, Map<string, number>>();
    const teacherDayPeriods = new Map<string, Map<string, Set<number>>>();

    const ensureTeacherTrackers = (teacherId: string) => {
      if (!teacherSessionCounts.has(teacherId)) {
        teacherSessionCounts.set(teacherId, { EARLY_MORNING: 0, MID_MORNING: 0, AFTERNOON: 0 });
      }
      if (!teacherDayCounts.has(teacherId)) {
        teacherDayCounts.set(teacherId, new Map());
      }
      if (!teacherDayPeriods.has(teacherId)) {
        teacherDayPeriods.set(teacherId, new Map());
      }
    };

    // Helper: add/remove period in teacher's live trackers
    const addTeacherSlotTracker = (teacherId: string, day: string, slot: DayPeriodSlot) => {
      ensureTeacherTrackers(teacherId);
      teacherOccupied.add(`${day}_${slot.periodIndex}_${teacherId}`);
      const tDayMap = teacherDayCounts.get(teacherId)!;
      tDayMap.set(day, (tDayMap.get(day) || 0) + 1);
      const tPeriodsByDay = teacherDayPeriods.get(teacherId)!;
      if (!tPeriodsByDay.has(day)) tPeriodsByDay.set(day, new Set());
      tPeriodsByDay.get(day)!.add(slot.periodIndex);
      const tier = slot.sessionTier || 'EARLY_MORNING';
      const sMap = teacherSessionCounts.get(teacherId)!;
      sMap[tier] = (sMap[tier] || 0) + 1;
    };

    const removeTeacherSlotTracker = (teacherId: string, day: string, slot: DayPeriodSlot) => {
      teacherOccupied.delete(`${day}_${slot.periodIndex}_${teacherId}`);
      const tDayMap = teacherDayCounts.get(teacherId);
      if (tDayMap) {
        const next = Math.max(0, (tDayMap.get(day) || 0) - 1);
        tDayMap.set(day, next);
      }
      const tPeriodsByDay = teacherDayPeriods.get(teacherId);
      tPeriodsByDay?.get(day)?.delete(slot.periodIndex);
      const tier = slot.sessionTier || 'EARLY_MORNING';
      const sMap = teacherSessionCounts.get(teacherId);
      if (sMap) {
        sMap[tier] = Math.max(0, (sMap[tier] || 0) - 1);
      }
    };

    const bumpClassSubjectDay = (classId: string, subjectId: string, day: string, delta: number) => {
      const key = `${classId}_${subjectId}_${day}`;
      const next = Math.max(0, (classSubjectDayCount.get(key) || 0) + delta);
      classSubjectDayCount.set(key, next);
    };

    const findSlotDef = (day: string, periodIndex: number): DayPeriodSlot | undefined => {
      const daySlots = periodsGrid.get(day) || [];
      return daySlots.find((s) => !s.isBreak && s.periodIndex === periodIndex);
    };

    // 1. Mark co-curricular fixed slots as occupied for designated classes
    if (coCurriculars) {
      for (const cc of coCurriculars) {
        if (!cc || !Array.isArray(cc.classIds)) continue;
        for (const clsId of cc.classIds) {
          classOccupied.add(`${cc.day}_${cc.periodIndex}_${clsId}`);
        }
      }
    }

    const tasks: SchedulingTask[] = [];
    const teacherAssignedLessons = new Map<string, number>();
    let totalRequiredLessons = 0;

    // Precompute teacher and class total workloads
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

      const effectiveCap = hasExplicitCap
        ? Math.floor(Number(rawStaffCap))
        : minFreePeriods > 0
        ? Math.max(0, totalWeeklyTeachingSlots - minFreePeriods)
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

      // Add double periods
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

      // Add single periods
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

    // Deterministic sorting strategies per attempt
    const tieBreak = (a: SchedulingTask, b: SchedulingTask) => {
      if (a.item.classId !== b.item.classId) return a.item.classId.localeCompare(b.item.classId);
      if (a.item.subjectId !== b.item.subjectId) return a.item.subjectId.localeCompare(b.item.subjectId);
      return a.taskIndex - b.taskIndex;
    };

    tasks.sort((a, b) => {
      if (attemptIndex === 1) {
        // Attempt 1: Heaviest teacher workload first, then doubles
        const wA = teacherTotalWorkload.get(a.item.teacherId) || 0;
        const wB = teacherTotalWorkload.get(b.item.teacherId) || 0;
        if (wB !== wA) return wB - wA;
        if (a.isDouble !== b.isDouble) return a.isDouble ? -1 : 1;
        if (a.isHighConcentration !== b.isHighConcentration) return a.isHighConcentration ? -1 : 1;
        return tieBreak(a, b);
      }
      if (attemptIndex === 2) {
        // Attempt 2: Most-constrained class first, then doubles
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
        // Attempt 3: Doubles first, deterministic hash perturbation on remaining order
        if (a.isDouble !== b.isDouble) return a.isDouble ? -1 : 1;
        const hA = hashString(`3:${a.item.classId}:${a.item.subjectId}:${a.taskIndex}`);
        const hB = hashString(`3:${b.item.classId}:${b.item.subjectId}:${b.taskIndex}`);
        if (hA !== hB) return hA - hB;
        return tieBreak(a, b);
      }
      // Attempt 0 (Default): High-Conc Doubles -> Other Doubles -> Teacher Workload -> High-Conc -> Lessons/wk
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

    const schoolDays = Array.from(periodsGrid.keys());

    // Helper: checks if adding/removing periods on day violates maxConsecutiveLessons
    const wouldTeacherExceedConsecutive = (
      teacherId: string,
      day: string,
      addPeriods: number[],
      removePeriods: number[] = []
    ): boolean => {
      const dayPeriods = teacherDayPeriods.get(teacherId)?.get(day);
      const testSet = new Set<number>(dayPeriods ? dayPeriods : []);
      for (const r of removePeriods) testSet.delete(r);
      for (const p of addPeriods) testSet.add(p);
      if (testSet.size === 0) return false;

      const daySlots = periodsGrid.get(day) || [];
      let consecutiveCount = 0;
      let maxSeen = 0;

      for (const slot of daySlots) {
        if (slot.isBreak) {
          consecutiveCount = 0;
        } else if (testSet.has(slot.periodIndex)) {
          consecutiveCount++;
          if (consecutiveCount > maxSeen) maxSeen = consecutiveCount;
        } else {
          consecutiveCount = 0;
        }
      }
      return maxSeen > maxConsecutive;
    };

    // Helper: Multi-objective slot penalty (lower is better)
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

      // 1. Pedagogical High-Concentration Alignment
      if (isHighConcentration) {
        if (session === 'EARLY_MORNING') penalty -= 50;
        else if (session === 'MID_MORNING') penalty -= 35;
        else if (session === 'AFTERNOON') penalty += 75;
      } else {
        if (session === 'MID_MORNING') penalty -= 20;
        else if (session === 'AFTERNOON') penalty -= 25;
        else if (session === 'EARLY_MORNING') penalty += 15;
      }

      // 2. Teacher Day-Part Balance
      const curMorning = tSessions.EARLY_MORNING + tSessions.MID_MORNING;
      const curAfternoon = tSessions.AFTERNOON;

      if (session === 'AFTERNOON') {
        if (curMorning === 0 && curAfternoon >= 1) penalty += 110;
        else if (curAfternoon > curMorning + 2) penalty += 55;
      } else {
        if (curMorning === 0) penalty -= 70;
        else if (curMorning < curAfternoon) penalty -= 35;
      }

      // 3. Teacher Daily Load Smoothing
      const dailyTarget = Math.max(1, Math.ceil(totalWeekly / Math.max(1, schoolDays.length)));
      const dayCount = teacherDayCounts.get(teacherId)?.get(day) || 0;
      if (dayCount >= dailyTarget + 1) penalty += 45 * (dayCount - dailyTarget);
      else if (dayCount === 0) penalty -= 30;

      // 4. Dynamic Late-Period Staffroom Idling Gap Penalty
      const lastPeriodOnDay = dayLastPeriodIndex.get(day) || 0;
      if (
        dayCount === 0 &&
        (session === 'AFTERNOON' || slot.periodIndex >= Math.max(2, lastPeriodOnDay - 1))
      ) {
        penalty += 65;
      }

      // 5. Slight tie-breaker favoring earlier periods within same session
      penalty += slot.periodIndex * 0.4;

      return penalty;
    };

    // Helper: commit relocating an existing single slot occupant to (altDay, altSlot)
    const relocateSingleOccupant = (
      occupantIdx: number,
      altDay: string,
      altSlot: DayPeriodSlot
    ) => {
      const occupant = resultSlots[occupantIdx];
      const oldDay = occupant.dayOfWeek;
      const oldPeriodIndex = occupant.periodIndex;
      const oldSlotDef = findSlotDef(oldDay, oldPeriodIndex);

      classOccupied.delete(`${oldDay}_${oldPeriodIndex}_${occupant.classId}`);
      classSlotMap.delete(`${oldDay}_${oldPeriodIndex}_${occupant.classId}`);
      if (oldSlotDef) {
        removeTeacherSlotTracker(occupant.teacherId, oldDay, oldSlotDef);
      } else {
        teacherOccupied.delete(`${oldDay}_${oldPeriodIndex}_${occupant.teacherId}`);
      }
      bumpClassSubjectDay(occupant.classId, occupant.subjectId, oldDay, -1);

      occupant.dayOfWeek = altDay;
      occupant.periodIndex = altSlot.periodIndex;
      occupant.startTime = altSlot.startTime;
      occupant.endTime = altSlot.endTime;

      classOccupied.add(`${altDay}_${altSlot.periodIndex}_${occupant.classId}`);
      classSlotMap.set(`${altDay}_${altSlot.periodIndex}_${occupant.classId}`, occupantIdx);
      addTeacherSlotTracker(occupant.teacherId, altDay, altSlot);
      bumpClassSubjectDay(occupant.classId, occupant.subjectId, altDay, 1);
    };

    // Helper: place a single lesson directly via Pass 1, Pass 2, and Pass 3 (ejection chain)
    const placeSingleTask = (task: SchedulingTask): boolean => {
      const { item } = task;
      const candidateDays = [...schoolDays].sort((dayA, dayB) => {
        const countA = classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${dayA}`) || 0;
        const countB = classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${dayB}`) || 0;
        if (countA !== countB) return countA - countB;
        const tCountA = teacherDayCounts.get(item.teacherId)?.get(dayA) || 0;
        const tCountB = teacherDayCounts.get(item.teacherId)?.get(dayB) || 0;
        if (tCountA !== tCountB) return tCountA - tCountB;
        return dayA.localeCompare(dayB);
      });

      // Pass 1 (strict day spread) & Pass 2 (allow same-day duplicate if tightly packed)
      for (const allowMultipleOnSameDay of [false, true]) {
        const validCandidates: Array<{ day: string; slot: DayPeriodSlot; penalty: number }> = [];

        for (const day of candidateDays) {
          const existingOnDay =
            classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${day}`) || 0;
          if (!allowMultipleOnSameDay && existingOnDay > 0) continue;

          const teachingSlots = (periodsGrid.get(day) || []).filter((s) => !s.isBreak);
          for (const slot of teachingSlots) {
            if (classOccupied.has(`${day}_${slot.periodIndex}_${item.classId}`)) continue;
            if (teacherOccupied.has(`${day}_${slot.periodIndex}_${item.teacherId}`)) continue;
            if (wouldTeacherExceedConsecutive(item.teacherId, day, [slot.periodIndex])) continue;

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
          addTeacherSlotTracker(item.teacherId, best.day, best.slot);
          bumpClassSubjectDay(item.classId, item.subjectId, best.day, 1);
          return true;
        }
      }

      // Pass 3: 1-Step Ejection Chain (strict same-day rule first, then relaxed; ALWAYS enforces maxConsecutive)
      for (const enforceSameDay of [true, false]) {
        for (const day of candidateDays) {
          if (
            enforceSameDay &&
            (classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${day}`) || 0) > 0
          ) {
            continue;
          }
          const teachingSlots = (periodsGrid.get(day) || []).filter((s) => !s.isBreak);

          for (const s of teachingSlots) {
            if (teacherOccupied.has(`${day}_${s.periodIndex}_${item.teacherId}`)) continue;
            if (wouldTeacherExceedConsecutive(item.teacherId, day, [s.periodIndex])) continue;

            const occupantIdx = classSlotMap.get(`${day}_${s.periodIndex}_${item.classId}`);
            if (occupantIdx === undefined) continue; // Empty or co-curricular slot
            const occupant = resultSlots[occupantIdx];
            if (!occupant || occupant.isDoubleLesson) continue;

            for (const altDay of schoolDays) {
              if (
                enforceSameDay &&
                altDay !== day &&
                (classSubjectDayCount.get(`${occupant.classId}_${occupant.subjectId}_${altDay}`) || 0) > 0
              ) {
                continue;
              }
              const altDaySlots = (periodsGrid.get(altDay) || []).filter((sl) => !sl.isBreak);
              for (const altS of altDaySlots) {
                if (altDay === day && altS.periodIndex === s.periodIndex) continue;
                if (classOccupied.has(`${altDay}_${altS.periodIndex}_${item.classId}`)) continue;
                if (teacherOccupied.has(`${altDay}_${altS.periodIndex}_${occupant.teacherId}`)) continue;
                const removeOld = altDay === day ? [s.periodIndex] : [];
                if (
                  wouldTeacherExceedConsecutive(
                    occupant.teacherId,
                    altDay,
                    [altS.periodIndex],
                    removeOld
                  )
                ) {
                  continue;
                }

                // Relocate occupant & update all trackers
                relocateSingleOccupant(occupantIdx, altDay, altS);

                // Place our single task into vacated slot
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
                addTeacherSlotTracker(item.teacherId, day, s);
                bumpClassSubjectDay(item.classId, item.subjectId, day, 1);
                return true;
              }
            }
          }
        }
      }

      return false;
    };

    // Helper: place a double lesson (Pass 1, Pass 2, Pass 3b 2-slot ejection)
    const placeDoubleTask = (task: SchedulingTask): boolean => {
      const { item } = task;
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
        addTeacherSlotTracker(item.teacherId, day, slot1);
        addTeacherSlotTracker(item.teacherId, day, slot2);
        bumpClassSubjectDay(item.classId, item.subjectId, day, 2);
      };

      // Pass 1 (strict day spread) & Pass 2 (relaxed day spread)
      for (const allowMultipleOnSameDay of [false, true]) {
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

          const teachingSlots = (periodsGrid.get(day) || []).filter((s) => !s.isBreak);
          for (let i = 0; i < teachingSlots.length - 1; i++) {
            const slot1 = teachingSlots[i];
            const slot2 = teachingSlots[i + 1];

            // Contiguous check: MUST be adjacent periodIndex AND exact endTime === startTime (no break!)
            if (!TimetableEngine.areContiguousTeachingSlots(slot1, slot2)) continue;

            if (classOccupied.has(`${day}_${slot1.periodIndex}_${item.classId}`)) continue;
            if (classOccupied.has(`${day}_${slot2.periodIndex}_${item.classId}`)) continue;
            if (teacherOccupied.has(`${day}_${slot1.periodIndex}_${item.teacherId}`)) continue;
            if (teacherOccupied.has(`${day}_${slot2.periodIndex}_${item.teacherId}`)) continue;
            if (
              wouldTeacherExceedConsecutive(item.teacherId, day, [
                slot1.periodIndex,
                slot2.periodIndex,
              ])
            ) {
              continue;
            }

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
      }

      // Pass 3b: 2-Slot Ejection for double lessons (only eject single non-double occupants)
      for (const enforceSameDay of [true, false]) {
        for (const day of candidateDays) {
          if (
            enforceSameDay &&
            (classSubjectDayCount.get(`${item.classId}_${item.subjectId}_${day}`) || 0) > 0
          ) {
            continue;
          }
          const teachingSlots = (periodsGrid.get(day) || []).filter((s) => !s.isBreak);
          for (let i = 0; i < teachingSlots.length - 1; i++) {
            const slot1 = teachingSlots[i];
            const slot2 = teachingSlots[i + 1];
            if (!TimetableEngine.areContiguousTeachingSlots(slot1, slot2)) continue;
            if (teacherOccupied.has(`${day}_${slot1.periodIndex}_${item.teacherId}`)) continue;
            if (teacherOccupied.has(`${day}_${slot2.periodIndex}_${item.teacherId}`)) continue;
            if (
              wouldTeacherExceedConsecutive(item.teacherId, day, [
                slot1.periodIndex,
                slot2.periodIndex,
              ])
            ) {
              continue;
            }

            const occTargets: Array<{ idx: number; fromSlot: DayPeriodSlot }> = [];
            let blocked = false;
            for (const s of [slot1, slot2]) {
              const key = `${day}_${s.periodIndex}_${item.classId}`;
              if (!classOccupied.has(key)) continue;
              const occIdx = classSlotMap.get(key);
              if (occIdx === undefined) {
                blocked = true; // Co-curricular slot
                break;
              }
              const occ = resultSlots[occIdx];
              if (!occ || occ.isDoubleLesson) {
                blocked = true; // Never displace another double lesson
                break;
              }
              occTargets.push({ idx: occIdx, fromSlot: s });
            }
            if (blocked || occTargets.length === 0) continue;

            // Find valid non-overlapping relocation targets for all occupants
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
                const altSlots = (periodsGrid.get(altDay) || []).filter((sl) => !sl.isBreak);
                for (const altS of altSlots) {
                  // Cannot land on either vacated slot of our double
                  if (
                    altDay === day &&
                    (altS.periodIndex === slot1.periodIndex ||
                      altS.periodIndex === slot2.periodIndex)
                  ) {
                    continue;
                  }
                  if (classOccupied.has(`${altDay}_${altS.periodIndex}_${item.classId}`)) continue;
                  if (teacherOccupied.has(`${altDay}_${altS.periodIndex}_${occ.teacherId}`)) continue;
                  if (
                    chosen.some(
                      (c) => c.altDay === altDay && c.altSlot.periodIndex === altS.periodIndex
                    )
                  ) {
                    continue;
                  }

                  // Compute consecutive check considering all occupants moved so far
                  const removePeriods: number[] = [];
                  const addPeriods: number[] = [altS.periodIndex];
                  for (const t of occTargets) {
                    if (
                      resultSlots[t.idx].teacherId === occ.teacherId &&
                      altDay === day
                    ) {
                      removePeriods.push(t.fromSlot.periodIndex);
                    }
                  }
                  for (const c of chosen) {
                    if (
                      resultSlots[c.idx].teacherId === occ.teacherId &&
                      c.altDay === altDay
                    ) {
                      addPeriods.push(c.altSlot.periodIndex);
                    }
                  }
                  if (
                    wouldTeacherExceedConsecutive(
                      occ.teacherId,
                      altDay,
                      addPeriods,
                      removePeriods
                    )
                  ) {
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
      }

      return false;
    };

    // Main scheduling loop
    for (const task of tasks) {
      if (task.isDouble) {
        const placedDouble = placeDoubleTask(task);
        if (!placedDouble) {
          // Pass 3c: Split-to-Singles Fallback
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
      periodsGrid,
      teacherOccupied,
      allocations,
      maxConsecutive,
    });

    const teacherSummaries = this.buildTeacherSummaries({
      resultSlots,
      allocations,
      periodsGrid,
      totalWeeklyTeachingSlots,
    });

    const totalDisparity = teacherSummaries.reduce((sum, ts) => {
      const morning = ts.earlyMorning + ts.midMorning;
      return sum + (ts.afternoon > morning + 1 ? (ts.afternoon - morning) * 10 : 0);
    }, 0);

    const totalPlacedLessons = resultSlots.length;
    const unplacedPeriodsCount = totalRequiredLessons - totalPlacedLessons;

    return {
      slots: resultSlots,
      totalRequiredLessons,
      totalPlacedLessons,
      unplacedPeriodsCount,
      unplacedLessons,
      warnings,
      teacherSummaries,
      totalDisparity,
    };
  }

  /**
   * Deterministic post-placement local search optimizer.
   * Performs conflict-free intra-class swaps on single lessons while STRICTLY preserving
   * maxConsecutiveLessons and preventing new same-day subject duplications.
   */
  private static optimizePostPlacementSwaps(ctx: {
    resultSlots: GeneratedSlot[];
    periodsGrid: Map<string, DayPeriodSlot[]>;
    teacherOccupied: Set<string>;
    allocations: ClassSubjectTeacherItem[];
    maxConsecutive: number;
  }) {
    const { resultSlots, periodsGrid, teacherOccupied, allocations, maxConsecutive } = ctx;
    if (resultSlots.length < 2) return;

    const rand = createMulberry32(0x5f3759df ^ resultSlots.length);

    // Lookup: `${day}_${periodIndex}` -> sessionTier
    const slotTierLookup = new Map<string, DaySessionTier>();
    for (const [day, daySlots] of periodsGrid) {
      for (const s of daySlots) {
        if (!s.isBreak && s.sessionTier) {
          slotTierLookup.set(`${day}_${s.periodIndex}`, s.sessionTier);
        }
      }
    }

    const isHighConcSubjectId = new Map<string, boolean>();
    for (const a of allocations) {
      isHighConcSubjectId.set(
        a.subjectId,
        isHighConcentrationSubject({ name: a.subjectName, code: a.subjectCode })
      );
    }

    // Live trackers built from resultSlots
    const teacherDayPeriods = new Map<string, Map<string, Set<number>>>();
    const teacherSessionStats = new Map<string, { morning: number; afternoon: number }>();
    const classSubjectDayCount = new Map<string, number>();
    const singleSlotsByClass = new Map<string, number[]>();

    for (let i = 0; i < resultSlots.length; i++) {
      const s = resultSlots[i];
      if (!teacherDayPeriods.has(s.teacherId)) teacherDayPeriods.set(s.teacherId, new Map());
      const byDay = teacherDayPeriods.get(s.teacherId)!;
      if (!byDay.has(s.dayOfWeek)) byDay.set(s.dayOfWeek, new Set());
      byDay.get(s.dayOfWeek)!.add(s.periodIndex);

      if (!teacherSessionStats.has(s.teacherId)) {
        teacherSessionStats.set(s.teacherId, { morning: 0, afternoon: 0 });
      }
      const tier = slotTierLookup.get(`${s.dayOfWeek}_${s.periodIndex}`) || 'EARLY_MORNING';
      const stats = teacherSessionStats.get(s.teacherId)!;
      if (tier === 'AFTERNOON') stats.afternoon++;
      else stats.morning++;

      const csKey = `${s.classId}_${s.subjectId}_${s.dayOfWeek}`;
      classSubjectDayCount.set(csKey, (classSubjectDayCount.get(csKey) || 0) + 1);

      if (!s.isDoubleLesson) {
        if (!singleSlotsByClass.has(s.classId)) singleSlotsByClass.set(s.classId, []);
        singleSlotsByClass.get(s.classId)!.push(i);
      }
    }

    const getDisparity = (m: number, a: number) => (a > m + 1 ? (a - m) * 10 : 0);

    const exceedsConsecutiveOnDay = (
      teacherId: string,
      day: string,
      addPeriod: number,
      removePeriod?: number
    ): boolean => {
      const daySet = teacherDayPeriods.get(teacherId)?.get(day);
      const testSet = new Set<number>(daySet ? daySet : []);
      if (removePeriod !== undefined) testSet.delete(removePeriod);
      testSet.add(addPeriod);

      const daySlots = periodsGrid.get(day) || [];
      let cur = 0;
      for (const ds of daySlots) {
        if (ds.isBreak) {
          cur = 0;
        } else if (testSet.has(ds.periodIndex)) {
          cur++;
          if (cur > maxConsecutive) return true;
        } else {
          cur = 0;
        }
      }
      return false;
    };

    const classEntries = Array.from(singleSlotsByClass.entries()).sort(([a], [b]) =>
      a.localeCompare(b)
    );

    const maxIters = 300;
    for (let iter = 0; iter < maxIters; iter++) {
      for (const [, classIndices] of classEntries) {
        if (classIndices.length < 2) continue;

        const idxA = classIndices[Math.floor(rand() * classIndices.length)];
        const idxB = classIndices[Math.floor(rand() * classIndices.length)];
        if (idxA === idxB) continue;

        const slotA = resultSlots[idxA];
        const slotB = resultSlots[idxB];
        if (slotA.teacherId === slotB.teacherId) continue;

        const tierA =
          slotTierLookup.get(`${slotA.dayOfWeek}_${slotA.periodIndex}`) || 'EARLY_MORNING';
        const tierB =
          slotTierLookup.get(`${slotB.dayOfWeek}_${slotB.periodIndex}`) || 'EARLY_MORNING';
        if (tierA === tierB) continue;

        // Check cross-class teacher collisions
        if (teacherOccupied.has(`${slotB.dayOfWeek}_${slotB.periodIndex}_${slotA.teacherId}`)) {
          continue;
        }
        if (teacherOccupied.has(`${slotA.dayOfWeek}_${slotA.periodIndex}_${slotB.teacherId}`)) {
          continue;
        }

        // Prevent introducing same-day subject duplicates when crossing days
        if (slotA.dayOfWeek !== slotB.dayOfWeek && slotA.subjectId !== slotB.subjectId) {
          const aOnB =
            classSubjectDayCount.get(`${slotA.classId}_${slotA.subjectId}_${slotB.dayOfWeek}`) || 0;
          const bOnA =
            classSubjectDayCount.get(`${slotB.classId}_${slotB.subjectId}_${slotA.dayOfWeek}`) || 0;
          if (aOnB > 0 || bOnA > 0) continue;
        }

        // STRICT maxConsecutiveLessons guard for both teachers
        const sameDay = slotA.dayOfWeek === slotB.dayOfWeek;
        if (
          exceedsConsecutiveOnDay(
            slotA.teacherId,
            slotB.dayOfWeek,
            slotB.periodIndex,
            sameDay ? slotA.periodIndex : undefined
          )
        ) {
          continue;
        }
        if (
          exceedsConsecutiveOnDay(
            slotB.teacherId,
            slotA.dayOfWeek,
            slotA.periodIndex,
            sameDay ? slotB.periodIndex : undefined
          )
        ) {
          continue;
        }

        // Compute before/after disparity + pedagogical penalty
        const statsA = teacherSessionStats.get(slotA.teacherId)!;
        const statsB = teacherSessionStats.get(slotB.teacherId)!;
        const before =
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

        const isToughA = isHighConcSubjectId.get(slotA.subjectId) || false;
        const isToughB = isHighConcSubjectId.get(slotB.subjectId) || false;

        let pedPenalty = 0;
        if (isToughA && tierB === 'AFTERNOON') pedPenalty += 15;
        if (isToughB && tierA === 'AFTERNOON') pedPenalty += 15;
        if (isToughA && tierA === 'AFTERNOON') pedPenalty -= 15;
        if (isToughB && tierB === 'AFTERNOON') pedPenalty -= 15;

        const after =
          getDisparity(nextAMorning, nextAAfternoon) +
          getDisparity(nextBMorning, nextBAfternoon) +
          pedPenalty;

        if (after < before) {
          const oldDayA = slotA.dayOfWeek;
          const oldPIdxA = slotA.periodIndex;
          const oldStartA = slotA.startTime;
          const oldEndA = slotA.endTime;
          const oldDayB = slotB.dayOfWeek;
          const oldPIdxB = slotB.periodIndex;

          // Update teacherOccupied
          teacherOccupied.delete(`${oldDayA}_${oldPIdxA}_${slotA.teacherId}`);
          teacherOccupied.delete(`${oldDayB}_${oldPIdxB}_${slotB.teacherId}`);
          teacherOccupied.add(`${oldDayB}_${oldPIdxB}_${slotA.teacherId}`);
          teacherOccupied.add(`${oldDayA}_${oldPIdxA}_${slotB.teacherId}`);

          // Update teacherDayPeriods
          teacherDayPeriods.get(slotA.teacherId)?.get(oldDayA)?.delete(oldPIdxA);
          if (!teacherDayPeriods.get(slotA.teacherId)!.has(oldDayB)) {
            teacherDayPeriods.get(slotA.teacherId)!.set(oldDayB, new Set());
          }
          teacherDayPeriods.get(slotA.teacherId)!.get(oldDayB)!.add(oldPIdxB);

          teacherDayPeriods.get(slotB.teacherId)?.get(oldDayB)?.delete(oldPIdxB);
          if (!teacherDayPeriods.get(slotB.teacherId)!.has(oldDayA)) {
            teacherDayPeriods.get(slotB.teacherId)!.set(oldDayA, new Set());
          }
          teacherDayPeriods.get(slotB.teacherId)!.get(oldDayA)!.add(oldPIdxA);

          // Update session stats
          statsA.morning = nextAMorning;
          statsA.afternoon = nextAAfternoon;
          statsB.morning = nextBMorning;
          statsB.afternoon = nextBAfternoon;

          // Update classSubjectDayCount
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

          // Commit coordinate swap
          slotA.dayOfWeek = oldDayB;
          slotA.periodIndex = oldPIdxB;
          slotA.startTime = slotB.startTime;
          slotA.endTime = slotB.endTime;

          slotB.dayOfWeek = oldDayA;
          slotB.periodIndex = oldPIdxA;
          slotB.startTime = oldStartA;
          slotB.endTime = oldEndA;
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
    totalWeeklyTeachingSlots: number;
  }): TeacherSessionSummary[] {
    const { resultSlots, allocations, periodsGrid, totalWeeklyTeachingSlots } = ctx;

    const teacherMap = new Map<string, string>();
    for (const a of allocations) {
      teacherMap.set(a.teacherId, a.teacherName);
    }

    const slotTierLookup = new Map<string, DaySessionTier>();
    for (const [day, daySlots] of periodsGrid) {
      for (const s of daySlots) {
        if (!s.isBreak && s.sessionTier) {
          slotTierLookup.set(`${day}_${s.periodIndex}`, s.sessionTier);
        }
      }
    }

    const summaries: TeacherSessionSummary[] = [];

    for (const [tId, tName] of teacherMap) {
      const tSlots = resultSlots.filter((s) => s.teacherId === tId);
      let earlyMorning = 0;
      let midMorning = 0;
      let afternoon = 0;
      const dailyDistribution: Record<string, number> = {};
      const daySlotsMap = new Map<string, number[]>();

      for (const s of tSlots) {
        const tier = slotTierLookup.get(`${s.dayOfWeek}_${s.periodIndex}`) || 'EARLY_MORNING';
        if (tier === 'EARLY_MORNING') earlyMorning++;
        else if (tier === 'MID_MORNING') midMorning++;
        else afternoon++;

        dailyDistribution[s.dayOfWeek] = (dailyDistribution[s.dayOfWeek] || 0) + 1;

        if (!daySlotsMap.has(s.dayOfWeek)) daySlotsMap.set(s.dayOfWeek, []);
        daySlotsMap.get(s.dayOfWeek)!.push(s.periodIndex);
      }

      let maxConsecutive = 0;
      for (const [day, periods] of daySlotsMap) {
        const daySlots = periodsGrid.get(day) || [];
        const pSet = new Set(periods);
        let cur = 0;
        for (const ds of daySlots) {
          if (ds.isBreak) {
            cur = 0;
          } else if (pSet.has(ds.periodIndex)) {
            cur++;
            if (cur > maxConsecutive) maxConsecutive = cur;
          } else {
            cur = 0;
          }
        }
      }

      summaries.push({
        teacherId: tId,
        teacherName: tName,
        totalLessons: tSlots.length,
        freePeriods: Math.max(0, totalWeeklyTeachingSlots - tSlots.length),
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

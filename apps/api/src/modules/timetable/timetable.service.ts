import { enqueueStaffNotification } from '../notifications/notifications.triggers.js';
import { sql } from '@school/shared';
import argon2 from 'argon2';
import { db } from '../../config/db.js';
import { AcademicTermsService } from '../academic-terms/academicTerms.service.js';
import {
  timetableSettings,
  timetableSlots,
  classes,
  subjects,
  users,
  userSubjects,
  teacherSubjectAllocations,
  systemSettings,
  academicTerms,
  roles,
  eq,
  and,
  ne,
  isNull,
  inArray,
  not,
  asc,
  SubjectLessonRequirement,
  FridaySpecialSchedule,
  TimetableCoCurricular,
  TimetableTeacherConstraints,
  TimetableLevelSchedules,
  getDefaultTimetableRequirement,
  getCoCurricularDays,
} from '@school/shared';
import { TimetableEngine, ClassSubjectTeacherItem, DayPeriodSlot, TimetableGridConfig } from './timetable.engine.js';

export class TimetableService {
  static async getCurrentAcademicYearAndTerm() {
    const currentTermRecord = await AcademicTermsService.getActiveTerm();

    if (currentTermRecord) {
      return { academicYear: currentTermRecord.year, term: currentTermRecord.termNumber };
    }

    const [settings] = await db.select().from(systemSettings).limit(1);
    const academicYear = settings?.currentAcademicYear || new Date().getFullYear();
    return { academicYear, term: 1 };
  }

  /**
   * Returns clean target classes list for Grades 4 to 9.
   */
  static async getTargetClasses() {
    return db
      .select({
        id: classes.id,
        name: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
      })
      .from(classes)
      .where(
        and(
          inArray(classes.levelCategory, ['UPPER_PRIMARY', 'JUNIOR']),
          isNull(classes.deletedAt)
        )
      )
      .orderBy(classes.numericOrder);
  }

  /**
   * Returns clean target teachers list for Grades 4 to 9.
   * Excludes class teachers of classes we do NOT design timetable for (Playgroup, PP1, PP2, Grade 1 to 3).
   */
  static async getTargetTeachers() {
    // 1. Find class teachers of non-target classes (Playgroup, Pre-Primary, Lower Primary)
    const nonTargetClasses = await db
      .select({ classTeacherId: classes.classTeacherId })
      .from(classes)
      .where(
        and(
          not(inArray(classes.levelCategory, ['UPPER_PRIMARY', 'JUNIOR'])),
          isNull(classes.deletedAt)
        )
      );

    const excludedTeacherIds = new Set(
      nonTargetClasses
        .map((c) => c.classTeacherId)
        .filter((id): id is string => Boolean(id))
    );

    // 2. Fetch active teachers belonging to teaching roles
    const allTeachers = await db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        phoneNumber: users.phoneNumber,
        roleName: roles.name,
      })
      .from(users)
      .leftJoin(roles, eq(users.roleId, roles.id))
      .where(
        and(
          eq(users.isActive, true),
          isNull(users.deletedAt),
          sql`(${roles.name} IN ('TEACHER','CLASS_TEACHER','SUBJECT_TEACHER','HEAD_TEACHER','DEPUTY_HEAD','DEPUTY_HEAD_TEACHER','DOS') OR EXISTS (SELECT 1 FROM user_subjects WHERE user_id = ${users.id}) OR EXISTS (SELECT 1 FROM classes WHERE class_teacher_id = ${users.id} AND deleted_at IS NULL))`
        )
      )
      .orderBy(asc(users.firstName), asc(users.lastName));

    // 3. Exclude teachers who are class teachers of non-target classes
    return allTeachers.filter((t) => !excludedTeacherIds.has(t.id));
  }

  /**
   * Verifies whether all subjects for Grades 4 to 9 have assigned teachers before timetable creation.
   */
  static async checkAllocationsStatus(academicYear?: number) {
    const current = await this.getCurrentAcademicYearAndTerm();
    const year = academicYear || current.academicYear;

    const targetClasses = await this.getTargetClasses();
    if (targetClasses.length === 0) {
      return {
        isReady: false,
        totalRequired: 0,
        totalAllocated: 0,
        missing: [],
        message: 'No Upper Primary or Junior Secondary classes found.',
      };
    }

    const classIds = targetClasses.map((c) => c.id);
    const targetSubjects = await db
      .select()
      .from(subjects)
      .where(isNull(subjects.deletedAt));

    const currentAllocations = await db
      .select({
        classId: teacherSubjectAllocations.classId,
        subjectId: teacherSubjectAllocations.subjectId,
        teacherId: teacherSubjectAllocations.teacherId,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(teacherSubjectAllocations)
      .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
      .where(
        and(
          inArray(teacherSubjectAllocations.classId, classIds),
          eq(teacherSubjectAllocations.academicYear, year),
          isNull(teacherSubjectAllocations.deletedAt)
        )
      );

    const qualifications = await db
      .select({
        userId: userSubjects.userId,
        subjectId: userSubjects.subjectId,
      })
      .from(userSubjects);

    const qualifiedSet = new Set(qualifications.map((q) => `${q.userId}_${q.subjectId}`));

    const missing: Array<{ className: string; subjectName: string; subjectCode: string }> = [];
    const unqualified: Array<{ className: string; subjectName: string; subjectCode: string; teacherName: string }> = [];
    let totalRequired = 0;

    targetClasses.forEach((cls) => {
      const levelSubjects = targetSubjects.filter((s) => s.levelCategory === cls.levelCategory);
      levelSubjects.forEach((sub) => {
        totalRequired++;
        const alloc = currentAllocations.find(
          (a) => a.classId === cls.id && a.subjectId === sub.id
        );
        if (!alloc) {
          missing.push({
            className: cls.name,
            subjectName: sub.name,
            subjectCode: sub.code,
          });
        } else if (!qualifiedSet.has(`${alloc.teacherId}_${alloc.subjectId}`)) {
          unqualified.push({
            className: cls.name,
            subjectName: sub.name,
            subjectCode: sub.code,
            teacherName: `${alloc.teacherFirstName} ${alloc.teacherLastName}`,
          });
        }
      });
    });

    const isReady = missing.length === 0 && unqualified.length === 0 && currentAllocations.length > 0;

    return {
      isReady,
      totalRequired,
      totalAllocated: currentAllocations.length,
      missing,
      unqualified,
      message:
        unqualified.length > 0
          ? `${unqualified.length} subject allocation(s) are assigned to teachers without valid subject certifications.`
          : undefined,
    };
  }

  /**
   * Fetches timetable configuration for a given term, or returns standard defaults.
   */
  static async getConfig(academicYear?: number, term?: number) {
    const current = await this.getCurrentAcademicYearAndTerm();
    const year = academicYear || current.academicYear;
    const t = term || current.term;

    const [existing] = await db
      .select()
      .from(timetableSettings)
      .where(and(eq(timetableSettings.academicYear, year), eq(timetableSettings.term, t), isNull(timetableSettings.deletedAt)))
      .limit(1);

    if (existing) {
      return existing;
    }

    // Default configuration (Kenyan CBC Standard Schedule with Friday Jumuaa)
    return {
      academicYear: year,
      term: t,
      schoolDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
      startTime: '08:00',
      endTime: '15:40',
      lessonDurationMinutes: 40,
      breaks: [
        {
          id: 'break-1',
          name: 'Morning Tea Break',
          startTime: '10:00',
          endTime: '10:30',
          days: ['ALL'],
        },
        {
          id: 'break-2',
          name: 'Lunch & Dhuhr Break',
          startTime: '12:30',
          endTime: '13:30',
          days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        },
      ],
      fridaySchedule: {
        isSpecial: true,
        jummahBreakStart: '12:30',
        afternoonReturnTime: '14:00', // Return at 2:00 PM for afternoon class
        afternoonDismissalTime: '15:30',
      },
      coCurriculars: [],
      subjectRequirements: {},
      teacherConstraints: {
        maxConsecutiveLessons: 3,
        minFreePeriodsPerWeek: 0,
        specialStaffLimits: {},
      },
      levelSchedules: {
        useLevelSpecificDurations: false,
        lessonsPerDay: 9,
        UPPER_PRIMARY: { lessonDurationMinutes: 35, lessonsPerDay: 7, endTime: '14:05' },
        JUNIOR: { lessonDurationMinutes: 40, lessonsPerDay: 9, endTime: '15:40' },
      },
      isActive: true,
    };
  }

  /**
   * Builds per-level period grids ('UPPER_PRIMARY' and 'JUNIOR') from config.
   */
  private static buildGridsByLevel(config: {
    schoolDays: string[];
    startTime: string;
    endTime: string;
    lessonDurationMinutes: number;
    breaks: any[];
    fridaySchedule?: unknown;
    levelSchedules?: unknown;
  }): Record<string, Map<string, DayPeriodSlot[]>> {
    const gridCfg: TimetableGridConfig = {
      schoolDays: config.schoolDays,
      startTime: config.startTime,
      endTime: config.endTime,
      lessonDurationMinutes: config.lessonDurationMinutes,
      breaks: config.breaks,
      fridaySchedule: (config.fridaySchedule as FridaySpecialSchedule | undefined) || undefined,
      levelSchedules: (config.levelSchedules as TimetableLevelSchedules | undefined) || undefined,
    };
    return {
      UPPER_PRIMARY: TimetableEngine.computePeriodsGridForLevel(gridCfg, 'UPPER_PRIMARY'),
      JUNIOR: TimetableEngine.computePeriodsGridForLevel(gridCfg, 'JUNIOR'),
    };
  }

  /**
   * Serializes a Map<day, DayPeriodSlot[]> into a plain JSON object.
   */
  private static serializeGrid(grid: Map<string, DayPeriodSlot[]>): Record<string, DayPeriodSlot[]> {
    const obj: Record<string, DayPeriodSlot[]> = {};
    for (const [day, slots] of grid.entries()) obj[day] = slots;
    return obj;
  }

  /**
   * Sanitizes levelSchedules payload so durations stay within 15–180 minutes and times stay valid.
   */
  private static sanitizeLevelSchedules(
    raw: any,
    fallbackDuration: number,
    fallbackEndTime: string,
    rawTopLevelLessonsPerDay?: any
  ): TimetableLevelSchedules {
    const useLevelSpecific = Boolean(raw?.useLevelSpecificDurations);
    const parseDuration = (v: any, def: number) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 15 || n > 180) {
        if (useLevelSpecific && v !== undefined && v !== null && v !== '') {
          throw new Error('Per-level lesson duration must be between 15 and 180 minutes.');
        }
        return def;
      }
      return Math.round(n);
    };
    const parseLessonsPerDay = (v: any, strict: boolean): number | undefined => {
      if (v === undefined || v === null || v === '') return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 1 || n > 20) {
        if (strict) {
          throw new Error('Lessons per day must be between 1 and 20.');
        }
        return undefined;
      }
      return Math.round(n);
    };
    const parseEndTime = (v: any, def: string) =>
      typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v) ? v : def;

    return {
      useLevelSpecificDurations: useLevelSpecific,
      lessonsPerDay: parseLessonsPerDay(rawTopLevelLessonsPerDay ?? raw?.lessonsPerDay, !useLevelSpecific),
      UPPER_PRIMARY: {
        lessonDurationMinutes: parseDuration(
          raw?.UPPER_PRIMARY?.lessonDurationMinutes,
          useLevelSpecific ? 35 : fallbackDuration
        ),
        lessonsPerDay: parseLessonsPerDay(raw?.UPPER_PRIMARY?.lessonsPerDay, useLevelSpecific),
        endTime: parseEndTime(raw?.UPPER_PRIMARY?.endTime, fallbackEndTime),
      },
      JUNIOR: {
        lessonDurationMinutes: parseDuration(
          raw?.JUNIOR?.lessonDurationMinutes,
          useLevelSpecific ? 40 : fallbackDuration
        ),
        lessonsPerDay: parseLessonsPerDay(raw?.JUNIOR?.lessonsPerDay, useLevelSpecific),
        endTime: parseEndTime(raw?.JUNIOR?.endTime, fallbackEndTime),
      },
    };
  }

  /**
   * Checks whether two clock-time intervals ("HH:mm") overlap.
   */
  private static timesOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
    return TimetableEngine.timesOverlap(startA, endA, startB, endB);
  }

  /**
   * Finds the contiguous partner slot of a double lesson within the same class & day.
   */
  private static findDoublePartner<
    T extends {
      id: string;
      classId: string;
      subjectId: string;
      dayOfWeek: string;
      periodIndex: number;
      startTime: string;
      endTime: string;
      isDoubleLesson: boolean;
    }
  >(
    classSlots: T[],
    slot: {
      id: string;
      classId: string;
      subjectId: string;
      dayOfWeek: string;
      periodIndex: number;
      startTime: string;
      endTime: string;
      isDoubleLesson: boolean;
    }
  ): T | null {
    if (!slot.isDoubleLesson) return null;
    return (
      classSlots.find(
        (s) =>
          s.id !== slot.id &&
          s.classId === slot.classId &&
          s.subjectId === slot.subjectId &&
          s.dayOfWeek === slot.dayOfWeek &&
          s.isDoubleLesson &&
          ((slot.periodIndex + 1 === s.periodIndex && slot.endTime === s.startTime) ||
            (s.periodIndex + 1 === slot.periodIndex && s.endTime === slot.startTime))
      ) || null
    );
  }

  /**
   * Checks soft pedagogical constraints after a tentative swap:
   * - maxConsecutiveLessons for affected teachers on affected days
   * - duplicate same-day subject for the class (excluding intentional double pairs)
   */
  private static checkSoftSwapWarnings(
    allTermSlots: Array<{
      id: string;
      classId: string;
      subjectId: string;
      subjectName?: string;
      teacherId: string;
      teacherFirstName?: string;
      teacherLastName?: string;
      dayOfWeek: string;
      periodIndex: number;
      startTime: string;
      endTime: string;
      isDoubleLesson: boolean;
    }>,
    periodsGrids: Map<string, DayPeriodSlot[]> | Array<Map<string, DayPeriodSlot[]>>,
    maxConsecutive: number,
    movedSlots: Array<{
      id: string;
      classId: string;
      subjectId: string;
      teacherId: string;
      dayOfWeek: string;
      periodIndex: number;
      startTime?: string;
      endTime?: string;
    }>
  ): string[] {
    const movedMap = new Map(movedSlots.map((m) => [m.id, m]));
    const warnings = new Set<string>();
    const affectedTeacherDays = new Set<string>();
    const affectedClassDays = new Set<string>();

    for (const m of movedSlots) {
      affectedTeacherDays.add(`${m.teacherId}|${m.dayOfWeek}`);
      affectedClassDays.add(`${m.classId}|${m.dayOfWeek}`);
    }

    const simulated = allTermSlots.map((s) => {
      const m = movedMap.get(s.id);
      return m
        ? {
            ...s,
            dayOfWeek: m.dayOfWeek,
            periodIndex: m.periodIndex,
            startTime: m.startTime ?? s.startTime,
            endTime: m.endTime ?? s.endTime,
          }
        : s;
    });

    const gridsList = Array.isArray(periodsGrids) ? periodsGrids : [periodsGrids];
    const dayBreaksMap = TimetableEngine.collectDayBreakIntervals(gridsList);

    // 1. Chronological consecutive-lesson check for affected teachers (works across mixed levels)
    for (const key of affectedTeacherDays) {
      const [teacherId, day] = key.split('|');
      const teacherDayIntervals = simulated
        .filter((s) => s.teacherId === teacherId && s.dayOfWeek === day)
        .map((s) => ({
          startMins: TimetableEngine.timeToMinutes(s.startTime),
          endMins: TimetableEngine.timeToMinutes(s.endTime),
        }))
        .filter((iv) => iv.startMins > 0 && iv.endMins > iv.startMins);

      const maxSeen = TimetableEngine.computeChronologicalMaxConsecutive(
        teacherDayIntervals,
        dayBreaksMap.get(day) || []
      );
      if (maxSeen > maxConsecutive) {
        const sample = allTermSlots.find((s) => s.teacherId === teacherId);
        const tName = sample
          ? `${sample.teacherFirstName || ''} ${sample.teacherLastName || ''}`.trim() || 'Teacher'
          : 'Teacher';
        warnings.add(
          `${tName} would have ${maxSeen} consecutive lessons on ${day} (limit: ${maxConsecutive}).`
        );
      }
    }

    // 2. Same-day duplicate subject check for affected class days
    for (const key of affectedClassDays) {
      const [classId, day] = key.split('|');
      const dayClassSlots = simulated.filter((s) => s.classId === classId && s.dayOfWeek === day);
      const bySubject = new Map<string, typeof dayClassSlots>();
      for (const s of dayClassSlots) {
        const list = bySubject.get(s.subjectId) || [];
        list.push(s);
        bySubject.set(s.subjectId, list);
      }
      for (const [, list] of bySubject) {
        if (list.length <= 1) continue;
        // Allow exactly 1 double lesson pair
        if (list.length === 2 && list.every((item) => item.isDoubleLesson)) continue;
        const subName = list[0].subjectName || 'Subject';
        warnings.add(`${subName} would appear ${list.length} periods on ${day} in this class.`);
      }
    }

    return Array.from(warnings);
  }

  /**
   * Saves or updates the timetable configuration for a term.
   */
  static async saveConfig(data: any) {
    const current = await this.getCurrentAcademicYearAndTerm();
    const year = data.academicYear || current.academicYear;
    const t = data.term || current.term;

    const targetClasses = await this.getTargetClasses();
    const validClassIds = new Set(targetClasses.map((c) => c.id));
    const activeSubjects = await db
      .select({ id: subjects.id, code: subjects.code, levelCategory: subjects.levelCategory })
      .from(subjects)
      .where(
        and(
          inArray(subjects.levelCategory, ['UPPER_PRIMARY', 'JUNIOR']),
          isNull(subjects.deletedAt)
        )
      );
    const validSubjectIds = new Set(activeSubjects.map((s) => s.id));

    // Prune stale subjectRequirements for deleted classes/subjects
    let sanitizedSubjectRequirements: Record<string, Record<string, SubjectLessonRequirement>> = {};
    if (data.subjectRequirements && typeof data.subjectRequirements === 'object') {
      for (const [classId, classReqs] of Object.entries(
        data.subjectRequirements as Record<string, Record<string, any>>
      )) {
        if (!validClassIds.has(classId) || !classReqs || typeof classReqs !== 'object') continue;
        const cleanClassReqs: Record<string, SubjectLessonRequirement> = {};
        for (const [subjectId, req] of Object.entries(classReqs)) {
          if (!validSubjectIds.has(subjectId) || !req || typeof req !== 'object') continue;
          const lessonsPerWeek = Math.max(0, Number(req.lessonsPerWeek ?? req.weeklyLessons ?? 0) || 0);
          const doubleLessonsCount = Math.max(
            0,
            Number(req.doubleLessonsCount ?? req.doubleLessonCount ?? 0) || 0
          );
          cleanClassReqs[subjectId] = {
            ...(req as any),
            lessonsPerWeek,
            doubleLessonsCount,
          };
        }
        sanitizedSubjectRequirements[classId] = cleanClassReqs;
      }
    }

    const allowedDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
    const filteredDays = Array.isArray(data.schoolDays)
      ? data.schoolDays
          .map((d: any) => String(d).toUpperCase())
          .filter((d: string, i: number, arr: string[]) => allowedDays.includes(d) && arr.indexOf(d) === i)
      : [];
    const sanitizedSchoolDays = filteredDays.length > 0 ? filteredDays : allowedDays;

    const sanitizedCoCurriculars: TimetableCoCurricular[] = Array.isArray(data.coCurriculars)
      ? data.coCurriculars
          .filter((cc: any) => cc && typeof cc === 'object')
          .map((cc: any, idx: number) => {
            const cleanDays = getCoCurricularDays(cc).filter((d) => sanitizedSchoolDays.includes(d));
            const primaryDay = cleanDays[0] || sanitizedSchoolDays[0] || 'THURSDAY';
            return {
              id: typeof cc.id === 'string' && cc.id.trim() ? cc.id : `cocurr-${Date.now()}-${idx}`,
              name: typeof cc.name === 'string' && cc.name.trim() ? cc.name.trim() : 'Co-Curricular',
              day: primaryDay,
              days: cleanDays.length > 0 ? cleanDays : [primaryDay],
              periodIndex: Math.max(1, Math.floor(Number(cc.periodIndex) || 1)),
              classIds: Array.isArray(cc.classIds) ? cc.classIds.filter((id: any) => typeof id === 'string') : [],
            };
          })
      : [];

    // Clean specialStaffLimits to finite non-negative integers only
    const rawConstraints = data.teacherConstraints || {};
    const cleanSpecialStaffLimits: Record<string, number> = {};
    if (rawConstraints.specialStaffLimits && typeof rawConstraints.specialStaffLimits === 'object') {
      for (const [teacherId, limit] of Object.entries(rawConstraints.specialStaffLimits)) {
        if (limit === null || limit === undefined || limit === '') continue;
        const num = Number(limit);
        if (Number.isFinite(num) && num >= 0) {
          cleanSpecialStaffLimits[teacherId] = Math.floor(num);
        }
      }
    }
    const sanitizedTeacherConstraints: TimetableTeacherConstraints = {
      maxConsecutiveLessons: Math.max(1, Number(rawConstraints.maxConsecutiveLessons) || 3),
      minFreePeriodsPerWeek: Math.max(0, Number(rawConstraints.minFreePeriodsPerWeek) || 0),
      specialStaffLimits: cleanSpecialStaffLimits,
    };

    const sanitizedLevelSchedules = this.sanitizeLevelSchedules(
      data.levelSchedules,
      Number(data.lessonDurationMinutes) || 40,
      data.endTime || '15:40',
      data.lessonsPerDay
    );

    const startTimeStr = data.startTime || '08:00';
    const baseDuration = Number(data.lessonDurationMinutes) || 40;
    const baseBreaks = data.breaks || [];
    let resolvedEndTime = data.endTime || '15:40';
    const hasSubjectReqs = Object.keys(sanitizedSubjectRequirements).length > 0;

    // Validate Friday Jummah prayer routine if enabled
    if (data.fridaySchedule?.isSpecial) {
      const jStart = TimetableEngine.timeToMinutes(data.fridaySchedule.jummahBreakStart);
      const jReturn = TimetableEngine.timeToMinutes(data.fridaySchedule.afternoonReturnTime);
      const jDismissal = TimetableEngine.timeToMinutes(data.fridaySchedule.afternoonDismissalTime);
      if (jStart <= 0) {
        throw new Error('Friday Jummah break start time must be a valid time (HH:mm).');
      }
      if (jReturn <= jStart) {
        throw new Error('Friday afternoon return time must be after Jummah break start time.');
      }
      if (jDismissal <= 0 || jDismissal < jReturn) {
        throw new Error('Friday afternoon dismissal time is required and must be on or after the afternoon return time.');
      }
    }

    // Derive regular weekday end time(s) from explicit lessonsPerDay (preferred)
    // or fallback to subjectRequirements weekly demand for backward compatibility.
    const getClassDemand = (classId: string, classReqs: Record<string, SubjectLessonRequirement>) => {
      let total = 0;
      for (const req of Object.values(classReqs)) {
        total += Number(req?.lessonsPerWeek ?? 0) || 0;
      }
      const ccKeys = new Set<string>();
      for (const cc of sanitizedCoCurriculars) {
        if (!cc || !Array.isArray(cc.classIds) || !cc.classIds.includes(classId)) continue;
        for (const dayUpper of getCoCurricularDays(cc)) {
          if (sanitizedSchoolDays.includes(dayUpper)) {
            ccKeys.add(`${dayUpper}_${cc.periodIndex}`);
          }
        }
      }
      return total + ccKeys.size;
    };

    if (sanitizedLevelSchedules.useLevelSpecificDurations) {
      const hasLevelLessons =
        sanitizedLevelSchedules.UPPER_PRIMARY?.lessonsPerDay !== undefined ||
        sanitizedLevelSchedules.JUNIOR?.lessonsPerDay !== undefined;
      if (hasLevelLessons || hasSubjectReqs) {
        let maxUpDemand = 0;
        let maxJssDemand = 0;
        for (const [classId, classReqs] of Object.entries(sanitizedSubjectRequirements)) {
          const cls = targetClasses.find((c) => c.id === classId);
          const demand = getClassDemand(classId, classReqs);
          if (cls?.levelCategory === 'UPPER_PRIMARY') {
            if (demand > maxUpDemand) maxUpDemand = demand;
          } else if (cls?.levelCategory === 'JUNIOR') {
            if (demand > maxJssDemand) maxJssDemand = demand;
          }
        }
        const upDerived = TimetableEngine.deriveRegularEndTime({
          schoolDays: sanitizedSchoolDays,
          startTime: startTimeStr,
          lessonDurationMinutes: sanitizedLevelSchedules.UPPER_PRIMARY!.lessonDurationMinutes,
          breaks: baseBreaks,
          fridaySchedule: data.fridaySchedule,
          lessonsPerDay: sanitizedLevelSchedules.UPPER_PRIMARY!.lessonsPerDay,
          requiredWeeklyPeriods: maxUpDemand > 0 ? maxUpDemand : 35,
        });
        const jssDerived = TimetableEngine.deriveRegularEndTime({
          schoolDays: sanitizedSchoolDays,
          startTime: startTimeStr,
          lessonDurationMinutes: sanitizedLevelSchedules.JUNIOR!.lessonDurationMinutes,
          breaks: baseBreaks,
          fridaySchedule: data.fridaySchedule,
          lessonsPerDay: sanitizedLevelSchedules.JUNIOR!.lessonsPerDay,
          requiredWeeklyPeriods: maxJssDemand > 0 ? maxJssDemand : 40,
        });
        sanitizedLevelSchedules.UPPER_PRIMARY!.endTime = upDerived.endTime;
        sanitizedLevelSchedules.JUNIOR!.endTime = jssDerived.endTime;
        resolvedEndTime =
          TimetableEngine.timeToMinutes(upDerived.endTime) >=
          TimetableEngine.timeToMinutes(jssDerived.endTime)
            ? upDerived.endTime
            : jssDerived.endTime;
      }

      // Always validate the 20:00 cap in separate mode even if lessonsPerDay & subjectRequirements were omitted
      const maxSeparateEnd =
        TimetableEngine.timeToMinutes(sanitizedLevelSchedules.UPPER_PRIMARY!.endTime) >=
        TimetableEngine.timeToMinutes(sanitizedLevelSchedules.JUNIOR!.endTime)
          ? sanitizedLevelSchedules.UPPER_PRIMARY!.endTime
          : sanitizedLevelSchedules.JUNIOR!.endTime;
      const effectiveSeparateEnd =
        TimetableEngine.timeToMinutes(resolvedEndTime) >= TimetableEngine.timeToMinutes(maxSeparateEnd)
          ? resolvedEndTime
          : maxSeparateEnd;
      if (TimetableEngine.timeToMinutes(effectiveSeparateEnd) > 20 * 60) {
        throw new Error(
          `Calculated school day end time (${effectiveSeparateEnd}) exceeds 20:00. Please reduce lessons per day, lesson duration, or breaks.`
        );
      }
    } else if (sanitizedLevelSchedules.lessonsPerDay !== undefined || hasSubjectReqs) {
      let maxDemand = 0;
      for (const [classId, classReqs] of Object.entries(sanitizedSubjectRequirements)) {
        const demand = getClassDemand(classId, classReqs);
        if (demand > maxDemand) maxDemand = demand;
      }
      const uniformDerived = TimetableEngine.deriveRegularEndTime({
        schoolDays: sanitizedSchoolDays,
        startTime: startTimeStr,
        lessonDurationMinutes: baseDuration,
        breaks: baseBreaks,
        fridaySchedule: data.fridaySchedule,
        lessonsPerDay: sanitizedLevelSchedules.lessonsPerDay,
        requiredWeeklyPeriods: maxDemand > 0 ? maxDemand : 40,
      });
      resolvedEndTime = uniformDerived.endTime;

      if (TimetableEngine.timeToMinutes(resolvedEndTime) > 20 * 60) {
        throw new Error(
          `Calculated school day end time (${resolvedEndTime}) exceeds 20:00. Please reduce lessons per day, lesson duration, or breaks.`
        );
      }
    }

    const gridsByLevel = this.buildGridsByLevel({
      schoolDays: sanitizedSchoolDays,
      startTime: startTimeStr,
      endTime: resolvedEndTime,
      lessonDurationMinutes: baseDuration,
      breaks: baseBreaks,
      fridaySchedule: data.fridaySchedule,
      levelSchedules: sanitizedLevelSchedules,
    });

    // Validate subject lesson requirements against each class's own level grid (accounting for co-curriculars)
    if (Object.keys(sanitizedSubjectRequirements).length > 0) {
      for (const [classId, classReqs] of Object.entries(sanitizedSubjectRequirements)) {
        const cls = targetClasses.find((c) => c.id === classId);
        const clsGrid =
          (cls?.levelCategory && gridsByLevel[cls.levelCategory]) || gridsByLevel.JUNIOR;
        let clsWeeklySlots = 0;
        for (const [, slots] of clsGrid) {
          clsWeeklySlots += slots.filter((s) => !s.isBreak).length;
        }
        if (clsWeeklySlots <= 0) continue;

        const reservedCount = TimetableEngine.countReservedCoCurricularSlots(
          sanitizedCoCurriculars,
          clsGrid,
          classId
        );
        const availableForClass = Math.max(0, clsWeeklySlots - reservedCount);
        let classLessonsTotal = 0;
        for (const req of Object.values(classReqs)) {
          classLessonsTotal += Number(req?.lessonsPerWeek ?? 0) || 0;
        }
        if (classLessonsTotal > availableForClass) {
          const className = cls?.name || classId;
          const coCurrNote = reservedCount > 0 ? ` (${reservedCount} reserved for co-curriculars)` : '';
          throw new Error(
            `Class ${className} has ${classLessonsTotal} lessons allocated, which exceeds the ${availableForClass} available teaching periods in the weekly schedule${coCurrNote}. Please adjust subject lessons or school hours.`
          );
        }
      }
    }

    const [existing] = await db
      .select()
      .from(timetableSettings)
      .where(and(eq(timetableSettings.academicYear, year), eq(timetableSettings.term, t), isNull(timetableSettings.deletedAt)))
      .limit(1);

    if (existing) {
      const [updated] = await db
        .update(timetableSettings)
        .set({
          schoolDays: sanitizedSchoolDays,
          startTime: startTimeStr,
          endTime: resolvedEndTime,
          lessonDurationMinutes: baseDuration,
          breaks: baseBreaks,
          fridaySchedule: data.fridaySchedule,
          coCurriculars: sanitizedCoCurriculars,
          subjectRequirements: sanitizedSubjectRequirements,
          teacherConstraints: sanitizedTeacherConstraints,
          levelSchedules: sanitizedLevelSchedules,
          isActive: data.isActive ?? true,
          updatedAt: new Date(),
        })
        .where(eq(timetableSettings.id, existing.id))
        .returning();

      return updated;
    }

    const [created] = await db
      .insert(timetableSettings)
      .values({
        academicYear: year,
        term: t,
        schoolDays: sanitizedSchoolDays,
        startTime: startTimeStr,
        endTime: resolvedEndTime,
        lessonDurationMinutes: baseDuration,
        breaks: baseBreaks,
        fridaySchedule: data.fridaySchedule,
        coCurriculars: sanitizedCoCurriculars,
        subjectRequirements: sanitizedSubjectRequirements,
        teacherConstraints: sanitizedTeacherConstraints,
        levelSchedules: sanitizedLevelSchedules,
        isActive: data.isActive ?? true,
      })
      .returning();

    return created;
  }

  /**
   * Generates and commits a live timetable for Grades 4 through 9 with password authorization.
   */
  static async generate(academicYear?: number, term?: number, userId?: string, password?: string) {
    if (userId) {
      if (!password || typeof password !== 'string' || password.trim() === '') {
        const err: any = new Error('Deputy password is required to authorize timetable generation.');
        err.statusCode = 403;
        throw err;
      }
      const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!user) {
        const err: any = new Error('User not found.');
        err.statusCode = 404;
        throw err;
      }
      const isMatch = await argon2.verify(user.passwordHash, password);
      if (!isMatch) {
        const err: any = new Error('Incorrect password. Deputy authorization is required to generate the timetable.');
        err.statusCode = 403;
        throw err;
      }
    }

    const current = await this.getCurrentAcademicYearAndTerm();
    const year = academicYear || current.academicYear;
    const t = term || current.term;

    // 1. Get or create timetable configuration
    const config = await this.getConfig(year, t);

    // 2. Fetch target classes: Grades 4 to 9 (UPPER_PRIMARY and JUNIOR)
    const targetClasses = await db
      .select()
      .from(classes)
      .where(
        and(
          inArray(classes.levelCategory, ['UPPER_PRIMARY', 'JUNIOR']),
          isNull(classes.deletedAt)
        )
      )
      .orderBy(classes.numericOrder);

    if (targetClasses.length === 0) {
      throw new Error('No Upper Primary or Junior Secondary classes found to generate timetable for.');
    }

    const classIds = targetClasses.map((c) => c.id);

    // 3. Fetch active teacher-subject allocations for these classes
    const allocations = await db
      .select({
        classId: teacherSubjectAllocations.classId,
        className: classes.name,
        classLevelCategory: classes.levelCategory,
        subjectId: teacherSubjectAllocations.subjectId,
        subjectCode: subjects.code,
        subjectName: subjects.name,
        teacherId: teacherSubjectAllocations.teacherId,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(teacherSubjectAllocations)
      .innerJoin(classes, eq(teacherSubjectAllocations.classId, classes.id))
      .innerJoin(subjects, eq(teacherSubjectAllocations.subjectId, subjects.id))
      .innerJoin(users, eq(teacherSubjectAllocations.teacherId, users.id))
      .where(
        and(
          inArray(teacherSubjectAllocations.classId, classIds),
          eq(teacherSubjectAllocations.academicYear, year),
          isNull(teacherSubjectAllocations.deletedAt)
        )
      );

    if (allocations.length === 0) {
      throw new Error(
        'No subject teacher allocations found for Grades 4 to 9. Please allocate teachers in the Academic Allocations workspace first.'
      );
    }

    // 3b. Strict Teacher Qualification Validation: Teachers must hold certification in user_subjects
    const qualifications = await db
      .select({
        userId: userSubjects.userId,
        subjectId: userSubjects.subjectId,
      })
      .from(userSubjects);

    const qualifiedSet = new Set(qualifications.map((q) => `${q.userId}_${q.subjectId}`));
    const unqualifiedAllocations = allocations.filter(
      (a) => !qualifiedSet.has(`${a.teacherId}_${a.subjectId}`)
    );

    if (unqualifiedAllocations.length > 0) {
      const violations = unqualifiedAllocations
        .map(
          (u) =>
            `${u.teacherFirstName} ${u.teacherLastName} assigned to ${u.subjectName} (${u.subjectCode}) in ${u.className}`
        )
        .slice(0, 5)
        .join('; ');
      const extra =
        unqualifiedAllocations.length > 5
          ? ` and ${unqualifiedAllocations.length - 5} more.`
          : '.';
      const err: any = new Error(
        `Cannot generate timetable: ${unqualifiedAllocations.length} teacher allocation(s) violate subject qualifications (${violations}${extra}). Please assign certified specialists in the Allocations module.`
      );
      err.statusCode = 400;
      throw err;
    }

    // 4. Shared CBC default lesson allocations per subject code if not overridden
    const reqMap = (config.subjectRequirements as Record<string, Record<string, SubjectLessonRequirement>>) || {};

    // 5. Build allocation items list
    const schedulingItems: ClassSubjectTeacherItem[] = allocations.map((a) => {
      const customReq = reqMap[a.classId]?.[a.subjectId];
      const defaultReq = getDefaultTimetableRequirement(a.subjectCode);

      return {
        classId: a.classId,
        className: a.className,
        levelCategory: a.classLevelCategory,
        subjectId: a.subjectId,
        subjectCode: a.subjectCode,
        subjectName: a.subjectName,
        teacherId: a.teacherId,
        teacherName: `${a.teacherFirstName} ${a.teacherLastName}`,
        lessonsPerWeek: customReq?.lessonsPerWeek ?? (customReq as any)?.weeklyLessons ?? defaultReq.lessons,
        doubleLessonsCount: customReq?.doubleLessonsCount ?? (customReq as any)?.doubleLessonCount ?? defaultReq.doubleLessons,
      };
    });

    // 6. Compute per-level period grids (shares schoolwide start time, breaks & Friday Jummah)
    const gridsByLevel = this.buildGridsByLevel(config);
    const periodsGrid = gridsByLevel.JUNIOR;

    const coCurricularsList = (config.coCurriculars as TimetableCoCurricular[] | undefined) || [];

    // Verify no class exceeds its own level's available teaching slots (accounting for co-curricular reservations)
    const lessonsByClass = new Map<string, number>();
    for (const item of schedulingItems) {
      lessonsByClass.set(item.classId, (lessonsByClass.get(item.classId) || 0) + item.lessonsPerWeek);
    }
    for (const [clsId, totalLessons] of lessonsByClass) {
      const sample = schedulingItems.find((s) => s.classId === clsId);
      const clsGrid =
        (sample?.levelCategory && gridsByLevel[sample.levelCategory]) || periodsGrid;
      let clsWeeklySlots = 0;
      for (const [, slots] of clsGrid) {
        clsWeeklySlots += slots.filter((s) => !s.isBreak).length;
      }
      const reservedCount = TimetableEngine.countReservedCoCurricularSlots(
        coCurricularsList,
        clsGrid,
        clsId
      );
      const availableForClass = Math.max(0, clsWeeklySlots - reservedCount);
      if (totalLessons > availableForClass) {
        const clsName = sample?.className || clsId;
        const coCurrNote = reservedCount > 0 ? ` (${reservedCount} reserved for co-curriculars)` : '';
        throw new Error(
          `Cannot generate timetable: ${clsName} has ${totalLessons} lessons requested, but the weekly schedule only has ${availableForClass} available teaching periods${coCurrNote}.`
        );
      }
    }

    // 7. Run generation algorithm with per-level grids & clock-time overlap protection
    const genResult = TimetableEngine.generate({
      periodsGrid,
      periodsGridByLevel: gridsByLevel,
      allocations: schedulingItems,
      coCurriculars: coCurricularsList.length > 0 ? coCurricularsList : undefined,
      teacherConstraints: (config.teacherConstraints as TimetableTeacherConstraints | undefined) || undefined,
    });
    const generatedSlots = genResult.slots;

    // 8. Atomic commit: clear existing slots and insert generated ones
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`timetable:${year}:${t}`}, 0))`);
      const previous = await tx.select().from(timetableSlots).where(and(
        eq(timetableSlots.academicYear, year), eq(timetableSlots.term, t), isNull(timetableSlots.deletedAt),
      ));
      type Lesson = Pick<typeof timetableSlots.$inferSelect, 'classId' | 'teacherId' | 'subjectId' | 'dayOfWeek' | 'periodIndex' | 'startTime' | 'endTime'>;
      const byTeacher = (lessons: Lesson[]) => {
        const result = new Map<string, string[]>();
        for (const lesson of lessons) {
          const signatures = result.get(lesson.teacherId) ?? [];
          signatures.push(JSON.stringify([lesson.classId, lesson.subjectId, lesson.dayOfWeek, lesson.periodIndex, lesson.startTime, lesson.endTime]));
          result.set(lesson.teacherId, signatures);
        }
        return result;
      };
      const before = byTeacher(previous);
      const after = byTeacher(generatedSlots);
      const changed = [...new Set([...before.keys(), ...after.keys()])].filter(id =>
        JSON.stringify(before.get(id)?.sort()) !== JSON.stringify(after.get(id)?.sort()));

      await tx
        .delete(timetableSlots)
        .where(and(eq(timetableSlots.academicYear, year), eq(timetableSlots.term, t)));

      if (generatedSlots.length > 0) {
        for (let i = 0; i < generatedSlots.length; i += 500) {
          const batch = generatedSlots.slice(i, i + 500).map((s) => ({
            academicYear: year,
            term: t,
            classId: s.classId,
            subjectId: s.subjectId,
            teacherId: s.teacherId,
            dayOfWeek: s.dayOfWeek,
            periodIndex: s.periodIndex,
            startTime: s.startTime,
            endTime: s.endTime,
            isDoubleLesson: s.isDoubleLesson,
            doubleLessonPart: s.doubleLessonPart || null,
          }));

          await tx.insert(timetableSlots).values(batch);
        }
      }
      await enqueueStaffNotification(tx, changed, {
        key: `timetable:${year}:${t}`, category: 'teaching', title: 'Your timetable was updated',
        message: `The Deputy Head updated your lessons for Term ${t}, ${year}.`, href: '/my-timetable',
      });
    });

    const unplacedPeriodsCount =
      genResult.unplacedPeriodsCount ?? genResult.totalRequiredLessons - genResult.totalPlacedLessons;
    const warnings = genResult.warnings || [];

    return {
      success: true,
      count: generatedSlots.length,
      academicYear: year,
      term: t,
      totalRequiredLessons: genResult.totalRequiredLessons,
      totalPlacedLessons: genResult.totalPlacedLessons,
      unplacedPeriodsCount,
      unplacedLessons: genResult.unplacedLessons,
      warnings,
      teacherSummaries: genResult.teacherSummaries,
      message:
        unplacedPeriodsCount === 0 && warnings.length === 0
          ? `Successfully generated 100% full timetable schedule (${generatedSlots.length} periods) with zero free periods.`
          : unplacedPeriodsCount === 0
          ? `Generated ${generatedSlots.length} periods with ${warnings.length} scheduling notice(s) (e.g. split double periods).`
          : `Generated ${generatedSlots.length} periods. Note: ${unplacedPeriodsCount} period(s) could not be scheduled due to constraints.`,
    };
  }

  /**
   * Fetches the Master School Timetable for the Deputy Head Teacher.
   */
  static async getMasterTimetable(academicYear?: number, term?: number) {
    const current = await this.getCurrentAcademicYearAndTerm();
    const year = academicYear || current.academicYear;
    const t = term || current.term;

    const config = await this.getConfig(year, t);
    const gridsByLevel = this.buildGridsByLevel(config);
    const periodsObj = this.serializeGrid(gridsByLevel.JUNIOR);
    const periodsGridByLevelObj = {
      UPPER_PRIMARY: this.serializeGrid(gridsByLevel.UPPER_PRIMARY),
      JUNIOR: this.serializeGrid(gridsByLevel.JUNIOR),
    };

    const targetClasses = await db
      .select({
        id: classes.id,
        name: classes.name,
        levelCategory: classes.levelCategory,
        numericOrder: classes.numericOrder,
      })
      .from(classes)
      .where(and(inArray(classes.levelCategory, ['UPPER_PRIMARY', 'JUNIOR']), isNull(classes.deletedAt)))
      .orderBy(classes.numericOrder);

    const slots = await db
      .select({
        id: timetableSlots.id,
        classId: timetableSlots.classId,
        subjectId: timetableSlots.subjectId,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        teacherId: timetableSlots.teacherId,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
        dayOfWeek: timetableSlots.dayOfWeek,
        periodIndex: timetableSlots.periodIndex,
        startTime: timetableSlots.startTime,
        endTime: timetableSlots.endTime,
        isDoubleLesson: timetableSlots.isDoubleLesson,
        doubleLessonPart: timetableSlots.doubleLessonPart,
      })
      .from(timetableSlots)
      .innerJoin(subjects, eq(timetableSlots.subjectId, subjects.id))
      .innerJoin(users, eq(timetableSlots.teacherId, users.id))
      .where(and(eq(timetableSlots.academicYear, year), eq(timetableSlots.term, t), isNull(timetableSlots.deletedAt)));

    return {
      academicYear: year,
      term: t,
      config,
      periodsGrid: periodsObj,
      periodsGridByLevel: periodsGridByLevelObj,
      classes: targetClasses,
      slots,
    };
  }

  /**
   * Fetches the weekly timetable for a specific class (e.g., Grade 7).
   */
  static async getClassTimetable(classId: string, academicYear?: number, term?: number) {
    const current = await this.getCurrentAcademicYearAndTerm();
    const year = academicYear || current.academicYear;
    const t = term || current.term;

    const [classInfo] = await db.select().from(classes).where(eq(classes.id, classId));
    if (!classInfo) throw new Error('Class not found');

    const config = await this.getConfig(year, t);
    const gridsByLevel = this.buildGridsByLevel(config);
    const classGrid =
      (classInfo.levelCategory && gridsByLevel[classInfo.levelCategory]) || gridsByLevel.JUNIOR;
    const periodsObj = this.serializeGrid(classGrid);

    const slots = await db
      .select({
        id: timetableSlots.id,
        classId: timetableSlots.classId,
        subjectId: timetableSlots.subjectId,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        teacherId: timetableSlots.teacherId,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
        dayOfWeek: timetableSlots.dayOfWeek,
        periodIndex: timetableSlots.periodIndex,
        startTime: timetableSlots.startTime,
        endTime: timetableSlots.endTime,
        isDoubleLesson: timetableSlots.isDoubleLesson,
        doubleLessonPart: timetableSlots.doubleLessonPart,
      })
      .from(timetableSlots)
      .innerJoin(subjects, eq(timetableSlots.subjectId, subjects.id))
      .innerJoin(users, eq(timetableSlots.teacherId, users.id))
      .where(
        and(
          eq(timetableSlots.classId, classId),
          eq(timetableSlots.academicYear, year),
          eq(timetableSlots.term, t),
          isNull(timetableSlots.deletedAt)
        )
      );

    return {
      class: classInfo,
      academicYear: year,
      term: t,
      config,
      periodsGrid: periodsObj,
      slots,
    };
  }

  /**
   * Fetches personal weekly timetable for a teacher.
   */
  static async getTeacherTimetable(teacherId: string, academicYear?: number, term?: number) {
    const current = await this.getCurrentAcademicYearAndTerm();
    const year = academicYear || current.academicYear;
    const t = term || current.term;

    const [teacherInfo] = await db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        phoneNumber: users.phoneNumber,
        tscNumber: users.tscNumber,
      })
      .from(users)
      .where(eq(users.id, teacherId));

    if (!teacherInfo) throw new Error('Teacher not found');

    const config = await this.getConfig(year, t);
    const gridsByLevel = this.buildGridsByLevel(config);
    const periodsObj = this.serializeGrid(gridsByLevel.JUNIOR);
    const periodsGridByLevelObj = {
      UPPER_PRIMARY: this.serializeGrid(gridsByLevel.UPPER_PRIMARY),
      JUNIOR: this.serializeGrid(gridsByLevel.JUNIOR),
    };

    const slots = await db
      .select({
        id: timetableSlots.id,
        classId: timetableSlots.classId,
        className: classes.name,
        classLevelCategory: classes.levelCategory,
        subjectId: timetableSlots.subjectId,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        dayOfWeek: timetableSlots.dayOfWeek,
        periodIndex: timetableSlots.periodIndex,
        startTime: timetableSlots.startTime,
        endTime: timetableSlots.endTime,
        isDoubleLesson: timetableSlots.isDoubleLesson,
        doubleLessonPart: timetableSlots.doubleLessonPart,
      })
      .from(timetableSlots)
      .innerJoin(classes, eq(timetableSlots.classId, classes.id))
      .innerJoin(subjects, eq(timetableSlots.subjectId, subjects.id))
      .where(
        and(
          eq(timetableSlots.teacherId, teacherId),
          eq(timetableSlots.academicYear, year),
          eq(timetableSlots.term, t),
          isNull(timetableSlots.deletedAt)
        )
      );

    const levelCfg = config.levelSchedules as TimetableLevelSchedules | undefined;
    const distinctLevels = [...new Set(slots.map((s) => s.classLevelCategory).filter(Boolean))];
    const teachesBothLevels =
      distinctLevels.includes('UPPER_PRIMARY') && distinctLevels.includes('JUNIOR');

    let hasSharedPeriodIndex = false;
    let hasDifferingDurations = false;
    if (teachesBothLevels) {
      const seenDayPeriod = new Set<string>();
      const seenDurations = new Set<number>();
      for (const s of slots) {
        const dpKey = `${s.dayOfWeek}|${s.periodIndex}`;
        if (seenDayPeriod.has(dpKey)) hasSharedPeriodIndex = true;
        seenDayPeriod.add(dpKey);

        const startMins = TimetableEngine.timeToMinutes(s.startTime);
        const endMins = TimetableEngine.timeToMinutes(s.endTime);
        if (startMins > 0 && endMins > startMins) {
          seenDurations.add(endMins - startMins);
        }
      }
      hasDifferingDurations = seenDurations.size > 1;
    }

    const hasConfiguredDurationDifference =
      Boolean(levelCfg?.useLevelSpecificDurations) &&
      levelCfg?.UPPER_PRIMARY?.lessonDurationMinutes !== levelCfg?.JUNIOR?.lessonDurationMinutes;

    const isMixedLevelSchedule =
      teachesBothLevels &&
      (hasSharedPeriodIndex || hasDifferingDurations || hasConfiguredDurationDifference);

    const mergeBreaksIntoGrid = (
      primaryGrid: Map<string, DayPeriodSlot[]>,
      secondaryGrid: Map<string, DayPeriodSlot[]>
    ): Map<string, DayPeriodSlot[]> => {
      const merged = new Map<string, DayPeriodSlot[]>();
      const allDays = new Set<string>([...primaryGrid.keys(), ...secondaryGrid.keys()]);
      for (const day of allDays) {
        const primarySlots = primaryGrid.get(day) || [];
        const secondarySlots = secondaryGrid.get(day) || [];
        const teachingSlots = primarySlots.filter((s) => !s.isBreak);
        const seenBreaks = new Set<string>();
        const breakSlots: DayPeriodSlot[] = [];
        for (const s of [...primarySlots, ...secondarySlots]) {
          if (!s.isBreak) continue;
          const bKey = `${s.startTime}|${s.endTime}|${(s.breakName || '').trim().toLowerCase()}`;
          if (seenBreaks.has(bKey)) continue;
          seenBreaks.add(bKey);
          breakSlots.push(s);
        }
        const combined = [...teachingSlots, ...breakSlots].sort((a, b) => {
          const am = TimetableEngine.timeToMinutes(a.startTime);
          const bm = TimetableEngine.timeToMinutes(b.startTime);
          if (am !== bm) return am - bm;
          return a.isBreak === b.isBreak ? a.periodIndex - b.periodIndex : a.isBreak ? -1 : 1;
        });
        merged.set(day, combined);
      }
      return merged;
    };

    const chosenGrid = isMixedLevelSchedule
      ? mergeBreaksIntoGrid(gridsByLevel.JUNIOR, gridsByLevel.UPPER_PRIMARY)
      : distinctLevels.length === 1 && gridsByLevel[distinctLevels[0]]
      ? gridsByLevel[distinctLevels[0]]
      : gridsByLevel.JUNIOR;

    return {
      teacher: teacherInfo,
      academicYear: year,
      term: t,
      config,
      periodsGrid: this.serializeGrid(chosenGrid),
      periodsGridByLevel: periodsGridByLevelObj,
      isMixedLevelSchedule,
      slots,
    };
  }

  /**
   * Validates whether swapping or moving a slot causes a teacher double-booking
   * (checks both periodIndex AND overlapping clock times for shifted days like Friday).
   */
  static async validateMovement(
    slotId: string,
    targetDay: string,
    targetPeriodIndex: number,
    excludeSlotIdOrIds?: string | string[],
    targetStartTime?: string,
    targetEndTime?: string
  ) {
    const [sourceSlot] = await db
      .select({
        id: timetableSlots.id,
        academicYear: timetableSlots.academicYear,
        term: timetableSlots.term,
        teacherId: timetableSlots.teacherId,
        classId: timetableSlots.classId,
        levelCategory: classes.levelCategory,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(timetableSlots)
      .innerJoin(users, eq(timetableSlots.teacherId, users.id))
      .innerJoin(classes, eq(timetableSlots.classId, classes.id))
      .where(and(eq(timetableSlots.id, slotId), isNull(timetableSlots.deletedAt)));

    if (!sourceSlot) throw new Error('Slot not found');

    let resolvedStartTime = targetStartTime;
    let resolvedEndTime = targetEndTime;
    if (!resolvedStartTime || !resolvedEndTime) {
      const config = await this.getConfig(sourceSlot.academicYear, sourceSlot.term);
      const gridsByLevel = this.buildGridsByLevel(config);
      const levelGrid =
        (sourceSlot.levelCategory && gridsByLevel[sourceSlot.levelCategory]) || gridsByLevel.JUNIOR;
      const daySlots = levelGrid.get(String(targetDay).toUpperCase()) || levelGrid.get(targetDay) || [];
      const matchingSlot = daySlots.find(
        (slot) => !slot.isBreak && slot.periodIndex === Number(targetPeriodIndex)
      );
      if (matchingSlot) {
        resolvedStartTime = matchingSlot.startTime;
        resolvedEndTime = matchingSlot.endTime;
      }
    }

    const excluded = new Set<string>([slotId]);
    if (Array.isArray(excludeSlotIdOrIds)) {
      for (const id of excludeSlotIdOrIds) excluded.add(id);
    } else if (excludeSlotIdOrIds) {
      excluded.add(excludeSlotIdOrIds);
    }

    const teacherDaySlots = await db
      .select({
        id: timetableSlots.id,
        periodIndex: timetableSlots.periodIndex,
        startTime: timetableSlots.startTime,
        endTime: timetableSlots.endTime,
        className: classes.name,
        subjectName: subjects.name,
      })
      .from(timetableSlots)
      .innerJoin(classes, eq(timetableSlots.classId, classes.id))
      .innerJoin(subjects, eq(timetableSlots.subjectId, subjects.id))
      .where(
        and(
          eq(timetableSlots.academicYear, sourceSlot.academicYear),
          eq(timetableSlots.term, sourceSlot.term),
          eq(timetableSlots.teacherId, sourceSlot.teacherId),
          eq(timetableSlots.dayOfWeek, targetDay),
          isNull(timetableSlots.deletedAt)
        )
      );

    const clashingTeacherSlot = teacherDaySlots.find((s) => {
      if (excluded.has(s.id)) return false;
      if (resolvedStartTime && resolvedEndTime && s.startTime && s.endTime) {
        return this.timesOverlap(resolvedStartTime, resolvedEndTime, s.startTime, s.endTime);
      }
      return s.periodIndex === targetPeriodIndex;
    });

    if (clashingTeacherSlot) {
      const timeDetail =
        clashingTeacherSlot.periodIndex !== targetPeriodIndex && resolvedStartTime && resolvedEndTime
          ? ` (${clashingTeacherSlot.startTime}–${clashingTeacherSlot.endTime} overlaps ${resolvedStartTime}–${resolvedEndTime})`
          : '';
      return {
        hasConflict: true,
        message: `${sourceSlot.teacherFirstName} ${sourceSlot.teacherLastName} is already scheduled to teach ${clashingTeacherSlot.className} (${clashingTeacherSlot.subjectName}) during Period ${clashingTeacherSlot.periodIndex} on ${targetDay}${timeDetail}.`,
      };
    }

    return { hasConflict: false };
  }

  /**
   * Swaps two timetable slots (or paired double-lesson blocks) with collision safety checks.
   * Never splits a double lesson across disconnected periods or breaks.
   */
  static async swapSlots(slotAId: string, slotBId: string, force: boolean = false) {
    const [slotA] = await db
      .select()
      .from(timetableSlots)
      .where(and(eq(timetableSlots.id, slotAId), isNull(timetableSlots.deletedAt)));
    const [slotB] = await db
      .select()
      .from(timetableSlots)
      .where(and(eq(timetableSlots.id, slotBId), isNull(timetableSlots.deletedAt)));

    if (!slotA || !slotB) throw new Error('One or both slots not found');

    if (slotA.academicYear !== slotB.academicYear || slotA.term !== slotB.term) {
      throw new Error('Cannot swap slots from different academic years or terms.');
    }

    if (slotA.classId !== slotB.classId) {
      throw new Error(
        'Cannot swap slots between different classes. Timetable swapping must be performed within the same class schedule to prevent cascading conflicts.'
      );
    }

    if (slotAId === slotBId) return { success: true, hasConflict: false, message: 'The timetable is unchanged.' };

    // Guard: never allow swapping a single lesson into half of a double lesson
    if (!slotA.isDoubleLesson && slotB.isDoubleLesson) {
      throw new Error(
        'Cannot split a double lesson by swapping a single period into it. Select the double lesson first to move both periods together.'
      );
    }

    // Paired swap path when slotA is part of a double lesson
    if (slotA.isDoubleLesson) {
      const classSlots = await db
        .select()
        .from(timetableSlots)
        .where(
          and(
            eq(timetableSlots.academicYear, slotA.academicYear),
            eq(timetableSlots.term, slotA.term),
            eq(timetableSlots.classId, slotA.classId),
            isNull(timetableSlots.deletedAt)
          )
        );

      const srcPartner = this.findDoublePartner(classSlots, slotA);
      if (!srcPartner) {
        throw new Error('Double lesson partner slot could not be located on the same day.');
      }
      if (slotB.id === srcPartner.id) {
        return { success: true, hasConflict: false, message: 'The timetable is unchanged.' };
      }

      const [src1, src2] = [slotA, srcPartner].sort((a, b) => a.periodIndex - b.periodIndex);

      let tgt1: typeof slotA | null = null;
      let tgt2: typeof slotA | null = null;

      if (slotB.isDoubleLesson) {
        const tgtPartner = this.findDoublePartner(classSlots, slotB);
        if (!tgtPartner) {
          throw new Error('Target double lesson is incomplete or not contiguous.');
        }
        [tgt1, tgt2] = [slotB, tgtPartner].sort((a, b) => a.periodIndex - b.periodIndex);
      } else {
        const nextSingle = classSlots.find(
          (s) =>
            s.dayOfWeek === slotB.dayOfWeek &&
            s.periodIndex === slotB.periodIndex + 1 &&
            !s.isDoubleLesson &&
            slotB.endTime === s.startTime &&
            s.id !== src1.id &&
            s.id !== src2.id
        );
        if (!nextSingle) {
          throw new Error(
            'Double lessons must stay contiguous without crossing a break. Select the first of two consecutive non-break periods, or another double lesson.'
          );
        }
        tgt1 = slotB;
        tgt2 = nextSingle;
      }

      // Ensure source and target pairs do not overlap
      const srcIds = new Set([src1.id, src2.id]);
      if (srcIds.has(tgt1.id) || srcIds.has(tgt2.id)) {
        throw new Error('Cannot swap a double lesson with a period that overlaps itself.');
      }

      const excludeAll = [src1.id, src2.id, tgt1.id, tgt2.id];
      const checks = await Promise.all([
        this.validateMovement(src1.id, tgt1.dayOfWeek, tgt1.periodIndex, excludeAll, tgt1.startTime, tgt1.endTime),
        this.validateMovement(src2.id, tgt2.dayOfWeek, tgt2.periodIndex, excludeAll, tgt2.startTime, tgt2.endTime),
        this.validateMovement(tgt1.id, src1.dayOfWeek, src1.periodIndex, excludeAll, src1.startTime, src1.endTime),
        this.validateMovement(tgt2.id, src2.dayOfWeek, src2.periodIndex, excludeAll, src2.startTime, src2.endTime),
      ]);
      const firstConflict = checks.find((c) => c.hasConflict);
      if (firstConflict && !force) {
        return { success: false, hasConflict: true, message: firstConflict.message };
      }

      const teacherIds = [...new Set([src1.teacherId, src2.teacherId, tgt1.teacherId, tgt2.teacherId])];
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`timetable:${slotA.academicYear}:${slotA.term}`}, 0))`);
        // Park both source slots to satisfy unique (year, term, classId, dayOfWeek, periodIndex)
        await tx
          .update(timetableSlots)
          .set({ periodIndex: -999, updatedAt: new Date() })
          .where(eq(timetableSlots.id, src1.id));
        await tx
          .update(timetableSlots)
          .set({ periodIndex: -998, updatedAt: new Date() })
          .where(eq(timetableSlots.id, src2.id));

        // Move target pair to source coordinates
        await tx
          .update(timetableSlots)
          .set({
            dayOfWeek: src1.dayOfWeek,
            periodIndex: src1.periodIndex,
            startTime: src1.startTime,
            endTime: src1.endTime,
            updatedAt: new Date(),
          })
          .where(eq(timetableSlots.id, tgt1!.id));
        await tx
          .update(timetableSlots)
          .set({
            dayOfWeek: src2.dayOfWeek,
            periodIndex: src2.periodIndex,
            startTime: src2.startTime,
            endTime: src2.endTime,
            updatedAt: new Date(),
          })
          .where(eq(timetableSlots.id, tgt2!.id));

        // Move source pair to target coordinates
        await tx
          .update(timetableSlots)
          .set({
            dayOfWeek: tgt1!.dayOfWeek,
            periodIndex: tgt1!.periodIndex,
            startTime: tgt1!.startTime,
            endTime: tgt1!.endTime,
            updatedAt: new Date(),
          })
          .where(eq(timetableSlots.id, src1.id));
        await tx
          .update(timetableSlots)
          .set({
            dayOfWeek: tgt2!.dayOfWeek,
            periodIndex: tgt2!.periodIndex,
            startTime: tgt2!.startTime,
            endTime: tgt2!.endTime,
            updatedAt: new Date(),
          })
          .where(eq(timetableSlots.id, src2.id));

        await enqueueStaffNotification(tx, teacherIds, {
          key: `timetable-swap:${src1.id}:${tgt1!.id}`,
          category: 'teaching',
          title: 'Lesson times changed',
          message: `A double-lesson swap changed your timetable for Term ${slotA.term}, ${slotA.academicYear}.`,
          href: '/my-timetable',
        });
      });

      return {
        success: true,
        hasConflict: false,
        message: firstConflict
          ? 'Double lesson swapped with collision acknowledged.'
          : 'Double lesson swapped as a paired block.',
      };
    }

    // Standard single-slot swap path
    const validationA = await this.validateMovement(
      slotAId,
      slotB.dayOfWeek,
      slotB.periodIndex,
      slotBId,
      slotB.startTime,
      slotB.endTime
    );
    if (validationA.hasConflict && !force) {
      return { success: false, hasConflict: true, message: validationA.message };
    }

    const validationB = await this.validateMovement(
      slotBId,
      slotA.dayOfWeek,
      slotA.periodIndex,
      slotAId,
      slotA.startTime,
      slotA.endTime
    );
    if (validationB.hasConflict && !force) {
      return { success: false, hasConflict: true, message: validationB.message };
    }

    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`timetable:${slotA.academicYear}:${slotA.term}`}, 0))`);
      // Step 1: Temporarily park slot A at periodIndex = -999 to free its slot for slot B
      await tx
        .update(timetableSlots)
        .set({
          periodIndex: -999,
          updatedAt: new Date(),
        })
        .where(eq(timetableSlots.id, slotA.id));

      // Step 2: Move slot B to slot A's original position
      await tx
        .update(timetableSlots)
        .set({
          dayOfWeek: slotA.dayOfWeek,
          periodIndex: slotA.periodIndex,
          startTime: slotA.startTime,
          endTime: slotA.endTime,
          updatedAt: new Date(),
        })
        .where(eq(timetableSlots.id, slotB.id));

      // Step 3: Move slot A from temporary position to slot B's original position
      await tx
        .update(timetableSlots)
        .set({
          dayOfWeek: slotB.dayOfWeek,
          periodIndex: slotB.periodIndex,
          startTime: slotB.startTime,
          endTime: slotB.endTime,
          updatedAt: new Date(),
        })
        .where(eq(timetableSlots.id, slotA.id));
      await enqueueStaffNotification(tx, [...new Set([slotA.teacherId, slotB.teacherId])], {
        key: `timetable-swap:${slotA.id}:${slotB.id}`, category: 'teaching', title: 'Lesson times changed',
        message: `A lesson swap changed your timetable for Term ${slotA.term}, ${slotA.academicYear}.`, href: '/my-timetable',
      });
    });

    return {
      success: true,
      hasConflict: false,
      message: (validationA.hasConflict || validationB.hasConflict)
        ? 'Slots swapped with collision acknowledged.'
        : 'Slots swapped successfully.',
    };
  }

  /**
   * Evaluates all other slots in the same class to determine compatibility for swapping with slotId.
   * Returns compatibility status (COMPATIBLE, WARNING, CONFLICT) and reason for each candidate slot.
   * Protects double lessons from being split and checks clock-time overlaps + soft constraints.
   */
  static async getCompatibleSwaps(slotId: string) {
    const [sourceSlot] = await db
      .select({
        id: timetableSlots.id,
        academicYear: timetableSlots.academicYear,
        term: timetableSlots.term,
        classId: timetableSlots.classId,
        subjectId: timetableSlots.subjectId,
        teacherId: timetableSlots.teacherId,
        dayOfWeek: timetableSlots.dayOfWeek,
        periodIndex: timetableSlots.periodIndex,
        startTime: timetableSlots.startTime,
        endTime: timetableSlots.endTime,
        isDoubleLesson: timetableSlots.isDoubleLesson,
        doubleLessonPart: timetableSlots.doubleLessonPart,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(timetableSlots)
      .innerJoin(users, eq(timetableSlots.teacherId, users.id))
      .where(and(eq(timetableSlots.id, slotId), isNull(timetableSlots.deletedAt)));

    if (!sourceSlot) throw new Error('Slot not found');

    const config = await this.getConfig(sourceSlot.academicYear, sourceSlot.term);
    const gridsByLevel = this.buildGridsByLevel(config);
    const allLevelGrids = [gridsByLevel.UPPER_PRIMARY, gridsByLevel.JUNIOR];
    const maxConsecutive = Math.max(
      1,
      Number((config.teacherConstraints as TimetableTeacherConstraints | undefined)?.maxConsecutiveLessons) || 3
    );

    const allTermSlots = await db
      .select({
        id: timetableSlots.id,
        classId: timetableSlots.classId,
        subjectId: timetableSlots.subjectId,
        teacherId: timetableSlots.teacherId,
        dayOfWeek: timetableSlots.dayOfWeek,
        periodIndex: timetableSlots.periodIndex,
        startTime: timetableSlots.startTime,
        endTime: timetableSlots.endTime,
        isDoubleLesson: timetableSlots.isDoubleLesson,
        doubleLessonPart: timetableSlots.doubleLessonPart,
        className: classes.name,
        subjectName: subjects.name,
        subjectCode: subjects.code,
        teacherFirstName: users.firstName,
        teacherLastName: users.lastName,
      })
      .from(timetableSlots)
      .innerJoin(classes, eq(timetableSlots.classId, classes.id))
      .innerJoin(subjects, eq(timetableSlots.subjectId, subjects.id))
      .innerJoin(users, eq(timetableSlots.teacherId, users.id))
      .where(
        and(
          eq(timetableSlots.academicYear, sourceSlot.academicYear),
          eq(timetableSlots.term, sourceSlot.term),
          isNull(timetableSlots.deletedAt)
        )
      );

    // Group teacher slots by `${teacherId}_${dayOfWeek}` for fast periodIndex + clock-time overlap checks
    const teacherDayMap = new Map<string, typeof allTermSlots>();
    for (const slot of allTermSlots) {
      const key = `${slot.teacherId}_${slot.dayOfWeek}`;
      const list = teacherDayMap.get(key) || [];
      list.push(slot);
      teacherDayMap.set(key, list);
    }

    const findTeacherClash = (
      teacherId: string,
      day: string,
      periodIndex: number,
      startTime: string,
      endTime: string,
      excludeIds: Set<string>
    ) => {
      const list = teacherDayMap.get(`${teacherId}_${day}`) || [];
      return list.find((s) => {
        if (excludeIds.has(s.id)) return false;
        if (startTime && endTime && s.startTime && s.endTime) {
          return this.timesOverlap(startTime, endTime, s.startTime, s.endTime);
        }
        return s.periodIndex === periodIndex;
      });
    };

    const classSlots = allTermSlots.filter((s) => s.classId === sourceSlot.classId);
    const sourcePartner = sourceSlot.isDoubleLesson
      ? this.findDoublePartner(classSlots, sourceSlot)
      : null;

    const candidates: Array<{
      slotId: string;
      dayOfWeek: string;
      periodIndex: number;
      status: 'COMPATIBLE' | 'WARNING' | 'CONFLICT';
      reason: string;
      nonOverridable?: boolean;
    }> = [];

    for (const targetSlot of classSlots) {
      if (targetSlot.id === slotId) continue;
      if (sourcePartner && targetSlot.id === sourcePartner.id) continue;

      if (!sourceSlot.isDoubleLesson) {
        // Guard: single cannot swap into double lesson
        if (targetSlot.isDoubleLesson) {
          candidates.push({
            slotId: targetSlot.id,
            dayOfWeek: targetSlot.dayOfWeek,
            periodIndex: targetSlot.periodIndex,
            status: 'CONFLICT',
            nonOverridable: true,
            reason: `Cannot swap a single lesson with half of a double lesson (${targetSlot.subjectName}). Select the double lesson first to move both periods together.`,
          });
          continue;
        }

        const excludeIds = new Set([sourceSlot.id, targetSlot.id]);
        const sourceClash = findTeacherClash(
          sourceSlot.teacherId,
          targetSlot.dayOfWeek,
          targetSlot.periodIndex,
          targetSlot.startTime,
          targetSlot.endTime,
          excludeIds
        );
        const targetClash = findTeacherClash(
          targetSlot.teacherId,
          sourceSlot.dayOfWeek,
          sourceSlot.periodIndex,
          sourceSlot.startTime,
          sourceSlot.endTime,
          excludeIds
        );

        if (sourceClash) {
          candidates.push({
            slotId: targetSlot.id,
            dayOfWeek: targetSlot.dayOfWeek,
            periodIndex: targetSlot.periodIndex,
            status: 'CONFLICT',
            reason: `${sourceSlot.teacherFirstName} ${sourceSlot.teacherLastName} is already teaching ${sourceClash.className} (${sourceClash.subjectName}) at ${targetSlot.dayOfWeek} P${sourceClash.periodIndex}.`,
          });
        } else if (targetClash) {
          candidates.push({
            slotId: targetSlot.id,
            dayOfWeek: targetSlot.dayOfWeek,
            periodIndex: targetSlot.periodIndex,
            status: 'CONFLICT',
            reason: `${targetSlot.teacherFirstName} ${targetSlot.teacherLastName} is already teaching ${targetClash.className} (${targetClash.subjectName}) at ${sourceSlot.dayOfWeek} P${targetClash.periodIndex}.`,
          });
        } else {
          const softWarnings = this.checkSoftSwapWarnings(allTermSlots, allLevelGrids, maxConsecutive, [
            {
              id: sourceSlot.id,
              classId: sourceSlot.classId,
              subjectId: sourceSlot.subjectId,
              teacherId: sourceSlot.teacherId,
              dayOfWeek: targetSlot.dayOfWeek,
              periodIndex: targetSlot.periodIndex,
              startTime: targetSlot.startTime,
              endTime: targetSlot.endTime,
            },
            {
              id: targetSlot.id,
              classId: targetSlot.classId,
              subjectId: targetSlot.subjectId,
              teacherId: targetSlot.teacherId,
              dayOfWeek: sourceSlot.dayOfWeek,
              periodIndex: sourceSlot.periodIndex,
              startTime: sourceSlot.startTime,
              endTime: sourceSlot.endTime,
            },
          ]);

          if (softWarnings.length > 0) {
            candidates.push({
              slotId: targetSlot.id,
              dayOfWeek: targetSlot.dayOfWeek,
              periodIndex: targetSlot.periodIndex,
              status: 'WARNING',
              reason: `No double-booking, but note: ${softWarnings.join(' ')}`,
            });
          } else {
            candidates.push({
              slotId: targetSlot.id,
              dayOfWeek: targetSlot.dayOfWeek,
              periodIndex: targetSlot.periodIndex,
              status: 'COMPATIBLE',
              reason: 'Compatible: Both teachers are completely free for this swap.',
            });
          }
        }
      } else {
        // Source is a double lesson — evaluate paired swap
        if (!sourcePartner) {
          candidates.push({
            slotId: targetSlot.id,
            dayOfWeek: targetSlot.dayOfWeek,
            periodIndex: targetSlot.periodIndex,
            status: 'CONFLICT',
            nonOverridable: true,
            reason: 'Double lesson partner slot could not be located on the same day.',
          });
          continue;
        }

        const [src1, src2] = [sourceSlot, sourcePartner].sort((a, b) => a.periodIndex - b.periodIndex);
        let tgt1: (typeof allTermSlots)[number] | null = null;
        let tgt2: (typeof allTermSlots)[number] | null = null;

        if (targetSlot.isDoubleLesson) {
          const tgtPartner = this.findDoublePartner(classSlots, targetSlot);
          if (!tgtPartner) {
            candidates.push({
              slotId: targetSlot.id,
              dayOfWeek: targetSlot.dayOfWeek,
              periodIndex: targetSlot.periodIndex,
              status: 'CONFLICT',
              nonOverridable: true,
              reason: 'Target double lesson is incomplete or not contiguous.',
            });
            continue;
          }
          [tgt1, tgt2] = [targetSlot, tgtPartner].sort((a, b) => a.periodIndex - b.periodIndex);
        } else {
          const nextSingle = classSlots.find(
            (s) =>
              s.dayOfWeek === targetSlot.dayOfWeek &&
              s.periodIndex === targetSlot.periodIndex + 1 &&
              !s.isDoubleLesson &&
              targetSlot.endTime === s.startTime &&
              s.id !== src1.id &&
              s.id !== src2.id
          );
          if (!nextSingle) {
            candidates.push({
              slotId: targetSlot.id,
              dayOfWeek: targetSlot.dayOfWeek,
              periodIndex: targetSlot.periodIndex,
              status: 'CONFLICT',
              nonOverridable: true,
              reason:
                'Double lessons must stay contiguous without crossing a break. Select the first of two consecutive non-break periods, or another double lesson.',
            });
            continue;
          }
          tgt1 = targetSlot;
          tgt2 = nextSingle;
        }

        const excludeIds = new Set([src1.id, src2.id, tgt1.id, tgt2.id]);
        const clash1 = findTeacherClash(
          src1.teacherId,
          tgt1.dayOfWeek,
          tgt1.periodIndex,
          tgt1.startTime,
          tgt1.endTime,
          excludeIds
        );
        const clash2 = findTeacherClash(
          src2.teacherId,
          tgt2.dayOfWeek,
          tgt2.periodIndex,
          tgt2.startTime,
          tgt2.endTime,
          excludeIds
        );
        const clash3 = findTeacherClash(
          tgt1.teacherId,
          src1.dayOfWeek,
          src1.periodIndex,
          src1.startTime,
          src1.endTime,
          excludeIds
        );
        const clash4 = findTeacherClash(
          tgt2.teacherId,
          src2.dayOfWeek,
          src2.periodIndex,
          src2.startTime,
          src2.endTime,
          excludeIds
        );

        const firstClash = clash1 || clash2 || clash3 || clash4;
        if (firstClash) {
          const busyTeacher = clash1 || clash2
            ? `${sourceSlot.teacherFirstName} ${sourceSlot.teacherLastName}`
            : clash3
            ? `${tgt1.teacherFirstName} ${tgt1.teacherLastName}`
            : `${tgt2.teacherFirstName} ${tgt2.teacherLastName}`;
          candidates.push({
            slotId: targetSlot.id,
            dayOfWeek: targetSlot.dayOfWeek,
            periodIndex: targetSlot.periodIndex,
            status: 'CONFLICT',
            reason: `${busyTeacher} is already teaching ${firstClash.className} (${firstClash.subjectName}) at ${firstClash.dayOfWeek} P${firstClash.periodIndex}.`,
          });
        } else {
          const softWarnings = this.checkSoftSwapWarnings(allTermSlots, allLevelGrids, maxConsecutive, [
            {
              id: src1.id,
              classId: src1.classId,
              subjectId: src1.subjectId,
              teacherId: src1.teacherId,
              dayOfWeek: tgt1.dayOfWeek,
              periodIndex: tgt1.periodIndex,
              startTime: tgt1.startTime,
              endTime: tgt1.endTime,
            },
            {
              id: src2.id,
              classId: src2.classId,
              subjectId: src2.subjectId,
              teacherId: src2.teacherId,
              dayOfWeek: tgt2.dayOfWeek,
              periodIndex: tgt2.periodIndex,
              startTime: tgt2.startTime,
              endTime: tgt2.endTime,
            },
            {
              id: tgt1.id,
              classId: tgt1.classId,
              subjectId: tgt1.subjectId,
              teacherId: tgt1.teacherId,
              dayOfWeek: src1.dayOfWeek,
              periodIndex: src1.periodIndex,
              startTime: src1.startTime,
              endTime: src1.endTime,
            },
            {
              id: tgt2.id,
              classId: tgt2.classId,
              subjectId: tgt2.subjectId,
              teacherId: tgt2.teacherId,
              dayOfWeek: src2.dayOfWeek,
              periodIndex: src2.periodIndex,
              startTime: src2.startTime,
              endTime: src2.endTime,
            },
          ]);

          if (softWarnings.length > 0) {
            candidates.push({
              slotId: targetSlot.id,
              dayOfWeek: targetSlot.dayOfWeek,
              periodIndex: targetSlot.periodIndex,
              status: 'WARNING',
              reason: `Paired swap possible, but note: ${softWarnings.join(' ')}`,
            });
          } else {
            candidates.push({
              slotId: targetSlot.id,
              dayOfWeek: targetSlot.dayOfWeek,
              periodIndex: targetSlot.periodIndex,
              status: 'COMPATIBLE',
              reason: 'Paired swap: moves both periods of the double lesson together safely.',
            });
          }
        }
      }
    }

    return {
      sourceSlot,
      candidates,
    };
  }
}

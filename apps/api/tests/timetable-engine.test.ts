import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TimetableEngine, type ClassSubjectTeacherItem, type DayPeriodSlot } from '../src/modules/timetable/timetable.engine.js';

function makeStandardConfig() {
  return {
    schoolDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
    startTime: '08:00',
    endTime: '15:40',
    lessonDurationMinutes: 40,
    breaks: [
      {
        id: 'tea',
        name: 'Morning Tea Break',
        startTime: '10:00',
        endTime: '10:30',
        days: ['ALL'],
      },
      {
        id: 'lunch',
        name: 'Lunch & Dhuhr Break',
        startTime: '12:30',
        endTime: '13:30',
        days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
      },
    ],
    fridaySchedule: {
      isSpecial: true,
      jummahBreakStart: '12:30',
      afternoonReturnTime: '14:00',
      afternoonDismissalTime: '15:30',
    },
  };
}

function maxConsecutiveForTeacher(
  slots: Array<{ teacherId: string; dayOfWeek: string; periodIndex: number }>,
  teacherId: string,
  periodsGrid: Map<string, DayPeriodSlot[]>
): number {
  let maxSeen = 0;
  for (const [day, daySlots] of periodsGrid) {
    const pSet = new Set(
      slots.filter((s) => s.teacherId === teacherId && s.dayOfWeek === day).map((s) => s.periodIndex)
    );
    let cur = 0;
    for (const ds of daySlots) {
      if (ds.isBreak) {
        cur = 0;
      } else if (pSet.has(ds.periodIndex)) {
        cur++;
        if (cur > maxSeen) maxSeen = cur;
      } else {
        cur = 0;
      }
    }
  }
  return maxSeen;
}

test('double lessons never straddle Morning Tea, Lunch, or Friday Jummah breaks', () => {
  const periodsGrid = TimetableEngine.computePeriodsGrid(makeStandardConfig());

  const allocations: ClassSubjectTeacherItem[] = [
    {
      classId: 'c1',
      className: 'Grade 6',
      subjectId: 's-sci',
      subjectCode: 'UP-SCITECH',
      subjectName: 'Science & Technology',
      teacherId: 't1',
      teacherName: 'Teacher One',
      lessonsPerWeek: 6,
      doubleLessonsCount: 3,
    },
    {
      classId: 'c1',
      className: 'Grade 6',
      subjectId: 's-art',
      subjectCode: 'UP-ARTS',
      subjectName: 'Creative Arts',
      teacherId: 't2',
      teacherName: 'Teacher Two',
      lessonsPerWeek: 6,
      doubleLessonsCount: 3,
    },
  ];

  const result = TimetableEngine.generate({
    periodsGrid,
    allocations,
    teacherConstraints: { maxConsecutiveLessons: 4, minFreePeriodsPerWeek: 0 },
  });

  const doubleSlots = result.slots.filter((s) => s.isDoubleLesson);
  assert.ok(doubleSlots.length > 0, 'Expected double lessons to be placed');

  for (const part1 of doubleSlots.filter((s) => s.doubleLessonPart === 1)) {
    const part2 = doubleSlots.find(
      (s) =>
        s.classId === part1.classId &&
        s.subjectId === part1.subjectId &&
        s.dayOfWeek === part1.dayOfWeek &&
        s.doubleLessonPart === 2 &&
        s.periodIndex === part1.periodIndex + 1
    );
    assert.ok(part2, `Missing contiguous part 2 for double lesson on ${part1.dayOfWeek} P${part1.periodIndex}`);
    assert.equal(
      part1.endTime,
      part2.startTime,
      `Double lesson straddled a break: ${part1.startTime}-${part1.endTime} and ${part2.startTime}-${part2.endTime}`
    );
  }
});

test('Friday Jummah suppresses overlapping Lunch break even if Lunch starts earlier', () => {
  const cfg = makeStandardConfig();
  cfg.breaks = [
    {
      id: 'tea',
      name: 'Morning Tea Break',
      startTime: '10:00',
      endTime: '10:30',
      days: ['ALL'],
    },
    {
      id: 'lunch',
      name: 'Midday Break',
      startTime: '12:20',
      endTime: '13:20',
      days: ['ALL'],
    },
  ];

  const periodsGrid = TimetableEngine.computePeriodsGrid(cfg);
  const fridaySlots = periodsGrid.get('FRIDAY') || [];
  const fridayBreaks = fridaySlots.filter((s) => s.isBreak);

  assert.equal(
    fridayBreaks.filter((b) => (b.breakName || '').toLowerCase().includes('jummah')).length,
    1,
    'Expected exactly one Jummah break on Friday'
  );
  assert.equal(
    fridayBreaks.filter((b) => (b.breakName || '').toLowerCase().includes('midday')).length,
    0,
    'Overlapping regular break must be suppressed on Friday when Jummah is enabled'
  );
});

test('minFreePeriodsPerWeek caps regular teachers and specialStaffLimits overrides it', () => {
  const periodsGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: ['MONDAY', 'TUESDAY'],
    startTime: '08:00',
    endTime: '10:40',
    lessonDurationMinutes: 40,
    breaks: [],
  });
  // 2 days * 4 periods = 8 weekly teaching slots total
  // minFreePeriodsPerWeek = 3 -> regular teachers capped at 5 lessons
  // specialStaffLimits['t-head'] = 2 -> Head Teacher capped at 2 lessons
  const allocations: ClassSubjectTeacherItem[] = [
    {
      classId: 'c1',
      className: 'Grade 4',
      subjectId: 's1',
      subjectCode: 'UP-MATH',
      subjectName: 'Mathematics',
      teacherId: 't-reg',
      teacherName: 'Regular Teacher',
      lessonsPerWeek: 7,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c2',
      className: 'Grade 5',
      subjectId: 's2',
      subjectCode: 'UP-ENG',
      subjectName: 'English',
      teacherId: 't-head',
      teacherName: 'Head Teacher',
      lessonsPerWeek: 4,
      doubleLessonsCount: 0,
    },
  ];

  const result = TimetableEngine.generate({
    periodsGrid,
    allocations,
    teacherConstraints: {
      maxConsecutiveLessons: 4,
      minFreePeriodsPerWeek: 3,
      specialStaffLimits: { 't-head': 2 },
    },
  });

  const regPlaced = result.slots.filter((s) => s.teacherId === 't-reg').length;
  const headPlaced = result.slots.filter((s) => s.teacherId === 't-head').length;

  assert.equal(regPlaced, 5, 'Regular teacher should be capped at 8 - 3 = 5 lessons');
  assert.equal(headPlaced, 2, 'Explicit specialStaffLimits should cap Head Teacher at 2 lessons');
  assert.equal(result.totalRequiredLessons, 11);
  assert.equal(result.totalPlacedLessons, 7);
  assert.equal(result.unplacedPeriodsCount, 4);

  const reportedPeriods = result.unplacedLessons.reduce((sum, item) => sum + (item.periodsCount ?? 1), 0);
  assert.equal(reportedPeriods, 4, 'Sum of unplacedLessons.periodsCount must match unplacedPeriodsCount');
});

test('maxConsecutiveLessons is strictly enforced across placement, ejection chains, and swap optimizer', () => {
  const periodsGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY'],
    startTime: '08:00',
    endTime: '12:00',
    lessonDurationMinutes: 40,
    breaks: [],
  });
  // 3 days * 6 periods = 18 slots per class; limit teachers to 2 consecutive
  const allocations: ClassSubjectTeacherItem[] = [
    {
      classId: 'c1',
      className: 'Grade 7',
      subjectId: 's1',
      subjectCode: 'JSS-MATH',
      subjectName: 'Math',
      teacherId: 't1',
      teacherName: 'T1',
      lessonsPerWeek: 6,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c1',
      className: 'Grade 7',
      subjectId: 's2',
      subjectCode: 'JSS-ENG',
      subjectName: 'English',
      teacherId: 't2',
      teacherName: 'T2',
      lessonsPerWeek: 6,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c2',
      className: 'Grade 8',
      subjectId: 's1',
      subjectCode: 'JSS-MATH',
      subjectName: 'Math',
      teacherId: 't1',
      teacherName: 'T1',
      lessonsPerWeek: 6,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c2',
      className: 'Grade 8',
      subjectId: 's3',
      subjectCode: 'JSS-KISW',
      subjectName: 'Kiswahili',
      teacherId: 't3',
      teacherName: 'T3',
      lessonsPerWeek: 6,
      doubleLessonsCount: 0,
    },
  ];

  const result = TimetableEngine.generate({
    periodsGrid,
    allocations,
    teacherConstraints: { maxConsecutiveLessons: 2, minFreePeriodsPerWeek: 0 },
  });

  for (const tid of ['t1', 't2', 't3']) {
    const maxRun = maxConsecutiveForTeacher(result.slots, tid, periodsGrid);
    assert.ok(maxRun <= 2, `Teacher ${tid} exceeded maxConsecutiveLessons=2 (got ${maxRun})`);
  }
});

test('TimetableEngine.generate is deterministic across identical runs', () => {
  const periodsGrid = TimetableEngine.computePeriodsGrid(makeStandardConfig());
  const allocations: ClassSubjectTeacherItem[] = [
    {
      classId: 'c1',
      className: 'Grade 4',
      subjectId: 's1',
      subjectCode: 'UP-MATH',
      subjectName: 'Mathematics',
      teacherId: 't1',
      teacherName: 'Alice',
      lessonsPerWeek: 5,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c1',
      className: 'Grade 4',
      subjectId: 's2',
      subjectCode: 'UP-SCITECH',
      subjectName: 'Science & Tech',
      teacherId: 't2',
      teacherName: 'Bob',
      lessonsPerWeek: 4,
      doubleLessonsCount: 1,
    },
    {
      classId: 'c2',
      className: 'Grade 5',
      subjectId: 's1',
      subjectCode: 'UP-MATH',
      subjectName: 'Mathematics',
      teacherId: 't1',
      teacherName: 'Alice',
      lessonsPerWeek: 5,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c2',
      className: 'Grade 5',
      subjectId: 's3',
      subjectCode: 'UP-ARTS',
      subjectName: 'Creative Arts',
      teacherId: 't2',
      teacherName: 'Bob',
      lessonsPerWeek: 4,
      doubleLessonsCount: 1,
    },
  ];

  const run1 = TimetableEngine.generate({
    periodsGrid,
    allocations,
    teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0 },
  });
  const run2 = TimetableEngine.generate({
    periodsGrid,
    allocations,
    teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0 },
  });

  assert.deepEqual(run1.slots, run2.slots, 'Two identical runs must produce identical schedules');
});

test('double lesson splits into singles with warning when no contiguous pair is possible', () => {
  // 2 days, 2 periods each separated by a break -> NO contiguous double slot exists anywhere
  const periodsGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: ['MONDAY', 'TUESDAY'],
    startTime: '08:00',
    endTime: '10:00',
    lessonDurationMinutes: 40,
    breaks: [
      { id: 'b1', name: 'Mid Break', startTime: '08:40', endTime: '09:20', days: ['ALL'] },
    ],
  });

  const result = TimetableEngine.generate({
    periodsGrid,
    allocations: [
      {
        classId: 'c1',
        className: 'Grade 6',
        subjectId: 's1',
        subjectCode: 'UP-SCITECH',
        subjectName: 'Science & Tech',
        teacherId: 't1',
        teacherName: 'Teacher One',
        lessonsPerWeek: 2,
        doubleLessonsCount: 1,
      },
    ],
    teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0 },
  });

  assert.equal(result.totalPlacedLessons, 2, 'Split fallback should still place both periods');
  assert.equal(result.unplacedPeriodsCount, 0);
  assert.equal(result.slots.some((s) => s.isDoubleLesson), false, 'Should not mark split periods as double');
  assert.ok((result.warnings?.length || 0) >= 1, 'Expected a scheduling notice about split double period');
});

test('co-curricular slots are strictly reserved and never overwritten', () => {
  const periodsGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: ['MONDAY'],
    startTime: '08:00',
    endTime: '09:20',
    lessonDurationMinutes: 40,
    breaks: [],
  });

  const result = TimetableEngine.generate({
    periodsGrid,
    allocations: [
      {
        classId: 'c1',
        className: 'Grade 4',
        subjectId: 's1',
        subjectCode: 'UP-MATH',
        subjectName: 'Math',
        teacherId: 't1',
        teacherName: 'Teacher One',
        lessonsPerWeek: 1,
        doubleLessonsCount: 0,
      },
    ],
    coCurriculars: [
      { id: 'cc1', name: 'Games', day: 'MONDAY', periodIndex: 1, classIds: ['c1'] },
    ],
    teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0 },
  });

  assert.equal(result.slots.length, 1);
  assert.equal(result.slots[0].periodIndex, 2, 'Period 1 reserved for co-curricular; lesson must land on Period 2');
});

test('deadlines trigger reads afternoonDismissalTime for Friday schedule', () => {
  const triggerPath = path.resolve(
    import.meta.dirname,
    '../src/modules/notifications/deadlines.triggers.ts'
  );
  const content = fs.readFileSync(triggerPath, 'utf8');
  assert.ok(
    content.includes("afternoonDismissalTime"),
    'Expected deadlines.triggers.ts to read afternoonDismissalTime from friday_schedule'
  );
});

test('per-level durations (35m Upper Primary / 40m Junior) share breaks and prevent clock-time overlaps', () => {
  const config = {
    ...makeStandardConfig(),
    levelSchedules: {
      useLevelSpecificDurations: true,
      UPPER_PRIMARY: { lessonDurationMinutes: 35, endTime: '15:10' },
      JUNIOR: { lessonDurationMinutes: 40, endTime: '15:40' },
    },
  };

  const upGrid = TimetableEngine.computePeriodsGridForLevel(config, 'UPPER_PRIMARY');
  const jssGrid = TimetableEngine.computePeriodsGridForLevel(config, 'JUNIOR');

  const upMonTeaching = (upGrid.get('MONDAY') || []).filter((s) => !s.isBreak);
  const jssMonTeaching = (jssGrid.get('MONDAY') || []).filter((s) => !s.isBreak);

  assert.ok(upMonTeaching.length > 0 && jssMonTeaching.length > 0);
  for (const s of upMonTeaching) {
    assert.equal(
      TimetableEngine.timeToMinutes(s.endTime) - TimetableEngine.timeToMinutes(s.startTime),
      35,
      'Upper Primary periods must be 35 minutes'
    );
  }
  for (const s of jssMonTeaching) {
    assert.equal(
      TimetableEngine.timeToMinutes(s.endTime) - TimetableEngine.timeToMinutes(s.startTime),
      40,
      'Junior School periods must be 40 minutes'
    );
  }

  // Schoolwide breaks must match identically across both levels
  const upMonBreaks = (upGrid.get('MONDAY') || []).filter((s) => s.isBreak).map((b) => `${b.startTime}-${b.endTime}`);
  const jssMonBreaks = (jssGrid.get('MONDAY') || []).filter((s) => s.isBreak).map((b) => `${b.startTime}-${b.endTime}`);
  assert.deepEqual(upMonBreaks, jssMonBreaks, 'Breaks must remain schoolwide across levels');

  // Generate schedule with shared teacher across Grade 5 (35m) and Grade 7 (40m)
  const allocations: ClassSubjectTeacherItem[] = [
    {
      classId: 'up-5',
      className: 'Grade 5',
      levelCategory: 'UPPER_PRIMARY',
      subjectId: 's-math-up',
      subjectCode: 'UP-MATH',
      subjectName: 'Mathematics',
      teacherId: 'shared-t1',
      teacherName: 'Shared Teacher',
      lessonsPerWeek: 6,
      doubleLessonsCount: 0,
    },
    {
      classId: 'jss-7',
      className: 'Grade 7',
      levelCategory: 'JUNIOR',
      subjectId: 's-math-jss',
      subjectCode: 'JSS-MATH',
      subjectName: 'Mathematics',
      teacherId: 'shared-t1',
      teacherName: 'Shared Teacher',
      lessonsPerWeek: 6,
      doubleLessonsCount: 0,
    },
    {
      classId: 'up-5',
      className: 'Grade 5',
      levelCategory: 'UPPER_PRIMARY',
      subjectId: 's-eng-up',
      subjectCode: 'UP-ENG',
      subjectName: 'English',
      teacherId: 't-up',
      teacherName: 'UP Teacher',
      lessonsPerWeek: 5,
      doubleLessonsCount: 0,
    },
    {
      classId: 'jss-7',
      className: 'Grade 7',
      levelCategory: 'JUNIOR',
      subjectId: 's-eng-jss',
      subjectCode: 'JSS-ENG',
      subjectName: 'English',
      teacherId: 't-jss',
      teacherName: 'JSS Teacher',
      lessonsPerWeek: 5,
      doubleLessonsCount: 0,
    },
  ];

  const result = TimetableEngine.generate({
    periodsGrid: jssGrid,
    periodsGridByLevel: { UPPER_PRIMARY: upGrid, JUNIOR: jssGrid },
    allocations,
    teacherConstraints: { maxConsecutiveLessons: 2, minFreePeriodsPerWeek: 0 },
  });

  const sharedSlots = result.slots.filter((s) => s.teacherId === 'shared-t1');
  assert.equal(sharedSlots.length, 12, 'All 12 shared teacher lessons should be placed without clash');

  // Verify exact clock duration per class level
  for (const s of result.slots) {
    const dur = TimetableEngine.timeToMinutes(s.endTime) - TimetableEngine.timeToMinutes(s.startTime);
    assert.equal(dur, s.classId === 'up-5' ? 35 : 40);
  }

  // Verify ZERO clock-time overlaps for shared-t1 across all days
  for (let i = 0; i < sharedSlots.length; i++) {
    for (let j = i + 1; j < sharedSlots.length; j++) {
      if (sharedSlots[i].dayOfWeek !== sharedSlots[j].dayOfWeek) continue;
      assert.equal(
        TimetableEngine.timesOverlap(
          sharedSlots[i].startTime,
          sharedSlots[i].endTime,
          sharedSlots[j].startTime,
          sharedSlots[j].endTime
        ),
        false,
        `Shared teacher has overlapping cross-level lessons on ${sharedSlots[i].dayOfWeek}: ${sharedSlots[i].startTime}-${sharedSlots[i].endTime} vs ${sharedSlots[j].startTime}-${sharedSlots[j].endTime}`
      );
    }
  }

  // Verify chronological maxConsecutiveLessons <= 2 across mixed 35m + 40m lessons
  const dayBreaks = TimetableEngine.collectDayBreakIntervals([upGrid, jssGrid]);
  for (const day of config.schoolDays) {
    const intervals = sharedSlots
      .filter((s) => s.dayOfWeek === day)
      .map((s) => ({
        startMins: TimetableEngine.timeToMinutes(s.startTime),
        endMins: TimetableEngine.timeToMinutes(s.endTime),
      }));
    const run = TimetableEngine.computeChronologicalMaxConsecutive(intervals, dayBreaks.get(day) || []);
    assert.ok(run <= 2, `Shared teacher exceeded chronological maxConsecutiveLessons=2 on ${day} (got ${run})`);
  }
});

test('per-level durations support arbitrary editable minutes (e.g. 32m and 45m)', () => {
  const config = {
    ...makeStandardConfig(),
    levelSchedules: {
      useLevelSpecificDurations: true,
      UPPER_PRIMARY: { lessonDurationMinutes: 32, endTime: '15:00' },
      JUNIOR: { lessonDurationMinutes: 45, endTime: '16:00' },
    },
  };
  const upMon = (TimetableEngine.computePeriodsGridForLevel(config, 'UPPER_PRIMARY').get('MONDAY') || []).filter((s) => !s.isBreak);
  const jssMon = (TimetableEngine.computePeriodsGridForLevel(config, 'JUNIOR').get('MONDAY') || []).filter((s) => !s.isBreak);
  assert.ok(upMon.length > 0 && jssMon.length > 0);
  assert.equal(TimetableEngine.timeToMinutes(upMon[0].endTime) - TimetableEngine.timeToMinutes(upMon[0].startTime), 32);
  assert.equal(TimetableEngine.timeToMinutes(jssMon[0].endTime) - TimetableEngine.timeToMinutes(jssMon[0].startTime), 45);
});

test('deriveRegularEndTime calculates exact dismissal time for Upper Primary (35m/35) and Junior (40m/40)', () => {
  const std = makeStandardConfig();

  const up = TimetableEngine.deriveRegularEndTime({
    schoolDays: std.schoolDays,
    startTime: std.startTime,
    lessonDurationMinutes: 35,
    breaks: std.breaks,
    fridaySchedule: std.fridaySchedule,
    requiredWeeklyPeriods: 35,
  });
  assert.equal(up.regularDayPeriods, 7);
  assert.equal(up.fridayPeriods, 7);
  assert.equal(up.totalWeeklySlots, 35);
  assert.equal(up.endTime, '14:05');

  const upGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: std.schoolDays,
    startTime: std.startTime,
    endTime: up.endTime,
    lessonDurationMinutes: 35,
    breaks: std.breaks,
    fridaySchedule: std.fridaySchedule,
  });
  const upTotal = [...upGrid.values()].reduce((s, d) => s + d.filter((x) => !x.isBreak).length, 0);
  assert.equal(upTotal, 35, 'Feeding derived Upper Primary endTime back into computePeriodsGrid must yield 35 slots');

  const jss = TimetableEngine.deriveRegularEndTime({
    schoolDays: std.schoolDays,
    startTime: std.startTime,
    lessonDurationMinutes: 40,
    breaks: std.breaks,
    fridaySchedule: std.fridaySchedule,
    requiredWeeklyPeriods: 40,
  });
  assert.equal(jss.regularDayPeriods, 8);
  assert.equal(jss.fridayPeriods, 8);
  assert.equal(jss.totalWeeklySlots, 40);
  assert.equal(jss.endTime, '14:50');

  const jssGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: std.schoolDays,
    startTime: std.startTime,
    endTime: jss.endTime,
    lessonDurationMinutes: 40,
    breaks: std.breaks,
    fridaySchedule: std.fridaySchedule,
  });
  const jssTotal = [...jssGrid.values()].reduce((s, d) => s + d.filter((x) => !x.isBreak).length, 0);
  assert.equal(jssTotal, 40, 'Feeding derived Junior endTime back into computePeriodsGrid must yield 40 slots');

  // Early Friday dismissal (12:30 -> 6 Friday periods) forces 9 periods on Mon–Thu (4*9 + 6 = 42, ends 15:30)
  const earlyFri = TimetableEngine.deriveRegularEndTime({
    schoolDays: std.schoolDays,
    startTime: std.startTime,
    lessonDurationMinutes: 40,
    breaks: std.breaks,
    fridaySchedule: {
      isSpecial: true,
      jummahBreakStart: '12:30',
      afternoonReturnTime: '14:00',
      afternoonDismissalTime: '12:30',
    },
    requiredWeeklyPeriods: 40,
  });
  assert.equal(earlyFri.regularDayPeriods, 9);
  assert.equal(earlyFri.fridayPeriods, 6);
  assert.equal(earlyFri.totalWeeklySlots, 42);
  assert.equal(earlyFri.endTime, '15:30');
});

test('multi-day co-curricular activity reserves all selected days and counts accurately', () => {
  const periodsGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
    startTime: '08:00',
    endTime: '09:20',
    lessonDurationMinutes: 40,
    breaks: [],
  });

  const coCurriculars = [
    {
      id: 'cc-multi',
      name: 'Games & Sports',
      day: 'TUESDAY',
      days: ['TUESDAY', 'THURSDAY'],
      periodIndex: 1,
      classIds: ['c1'],
    },
  ];

  assert.equal(
    TimetableEngine.countReservedCoCurricularSlots(coCurriculars, periodsGrid, 'c1'),
    2,
    'Multi-day co-curricular on Tue & Thu must count as 2 reserved slots'
  );
  assert.equal(
    TimetableEngine.countReservedCoCurricularSlots(coCurriculars, periodsGrid, 'c2'),
    0,
    'Unselected class must have 0 reserved slots'
  );

  // c1 has 8 total slots - 2 reserved = 6 available academic slots
  const result = TimetableEngine.generate({
    periodsGrid,
    allocations: [
      {
        classId: 'c1',
        className: 'Grade 4',
        subjectId: 's1',
        subjectCode: 'UP-MATH',
        subjectName: 'Math',
        teacherId: 't1',
        teacherName: 'Teacher One',
        lessonsPerWeek: 6,
        doubleLessonsCount: 0,
      },
      {
        classId: 'c2',
        className: 'Grade 5',
        subjectId: 's2',
        subjectCode: 'UP-ENG',
        subjectName: 'English',
        teacherId: 't2',
        teacherName: 'Teacher Two',
        lessonsPerWeek: 2,
        doubleLessonsCount: 0,
      },
    ],
    coCurriculars,
    teacherConstraints: { maxConsecutiveLessons: 4, minFreePeriodsPerWeek: 0 },
  });

  const c1Slots = result.slots.filter((s) => s.classId === 'c1');
  assert.equal(c1Slots.length, 6, 'All 6 available slots for c1 should be placed');
  assert.equal(
    c1Slots.some((s) => s.dayOfWeek === 'TUESDAY' && s.periodIndex === 1),
    false,
    'Tuesday P1 must remain reserved for co-curricular'
  );
  assert.equal(
    c1Slots.some((s) => s.dayOfWeek === 'THURSDAY' && s.periodIndex === 1),
    false,
    'Thursday P1 must remain reserved for co-curricular'
  );
});

test('deriveRegularEndTime and computePeriodsGrid honor explicit lessonsPerDay across asymmetric breaks and levels', () => {
  const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
  const breaks = [
    { id: 'b1', name: 'Short Break', startTime: '08:50', endTime: '09:00', days: ['ALL'] },
    { id: 'b2', name: 'Long Break', startTime: '11:00', endTime: '11:20', days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'] },
    { id: 'b3', name: 'Lunch Break', startTime: '12:40', endTime: '13:40', days: ['ALL'] },
  ];

  // Uniform: 07:30 start, 40m lessons, 9 lessons/day, Jummah disabled -> 15:00 end, 45/week
  const derived = TimetableEngine.deriveRegularEndTime({
    schoolDays: days,
    startTime: '07:30',
    lessonDurationMinutes: 40,
    lessonsPerDay: 9,
    breaks,
    fridaySchedule: {
      isSpecial: false,
      jummahBreakStart: '12:30',
      afternoonReturnTime: '14:00',
      afternoonDismissalTime: '15:30',
    },
  });
  assert.equal(derived.endTime, '15:00');
  assert.equal(derived.regularDayPeriods, 9);
  assert.equal(derived.fridayPeriods, 9);
  assert.equal(derived.totalWeeklySlots, 45);

  // Feeding lessonsPerDay: 9 + endTime: '15:00' must yield EXACTLY 9 teaching periods every day (including Friday without Long Break)
  const grid = TimetableEngine.computePeriodsGrid({
    schoolDays: days,
    startTime: '07:30',
    endTime: derived.endTime,
    lessonDurationMinutes: 40,
    lessonsPerDay: 9,
    breaks,
    fridaySchedule: {
      isSpecial: false,
      jummahBreakStart: '12:30',
      afternoonReturnTime: '14:00',
      afternoonDismissalTime: '15:30',
    },
  });
  for (const d of days) {
    const count = (grid.get(d) || []).filter((s) => !s.isBreak).length;
    assert.equal(count, 9, `Expected exactly 9 teaching periods on ${d}, got ${count}`);
  }

  // Asymmetric Friday (no breaks at all on Friday vs 90m breaks Mon-Thu), lessonsPerDay: 8 -> Friday still capped at 8
  const asymBreaks = [
    { id: 'm1', name: 'Morning', startTime: '09:20', endTime: '09:50', days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'] },
    { id: 'm2', name: 'Lunch', startTime: '12:30', endTime: '13:30', days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'] },
  ];
  const asymDerived = TimetableEngine.deriveRegularEndTime({
    schoolDays: days,
    startTime: '08:00',
    lessonDurationMinutes: 40,
    lessonsPerDay: 8,
    breaks: asymBreaks,
  });
  assert.equal(asymDerived.totalWeeklySlots, 40);
  const asymGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: days,
    startTime: '08:00',
    endTime: asymDerived.endTime,
    lessonDurationMinutes: 40,
    lessonsPerDay: 8,
    breaks: asymBreaks,
  });
  assert.equal((asymGrid.get('FRIDAY') || []).filter((s) => !s.isBreak).length, 8);
  assert.equal((asymGrid.get('MONDAY') || []).filter((s) => !s.isBreak).length, 8);

  // Separate-by-level: UP (35m, 7/day), JSS (40m, 9/day)
  const upDerived = TimetableEngine.deriveRegularEndTime({
    schoolDays: days,
    startTime: '07:30',
    lessonDurationMinutes: 35,
    lessonsPerDay: 7,
    breaks,
  });
  const jssDerived = TimetableEngine.deriveRegularEndTime({
    schoolDays: days,
    startTime: '07:30',
    lessonDurationMinutes: 40,
    lessonsPerDay: 9,
    breaks,
  });
  const levelConfig = {
    schoolDays: days,
    startTime: '07:30',
    endTime: jssDerived.endTime,
    lessonDurationMinutes: 40,
    breaks,
    levelSchedules: {
      useLevelSpecificDurations: true,
      UPPER_PRIMARY: { lessonDurationMinutes: 35, lessonsPerDay: 7, endTime: upDerived.endTime },
      JUNIOR: { lessonDurationMinutes: 40, lessonsPerDay: 9, endTime: jssDerived.endTime },
    },
  };
  const upGrid = TimetableEngine.computePeriodsGridForLevel(levelConfig, 'UPPER_PRIMARY');
  const jssGrid = TimetableEngine.computePeriodsGridForLevel(levelConfig, 'JUNIOR');
  for (const d of days) {
    assert.equal((upGrid.get(d) || []).filter((s) => !s.isBreak).length, 7);
    assert.equal((jssGrid.get(d) || []).filter((s) => !s.isBreak).length, 9);
  }

  // Early Friday Jummah dismissal (12:30) with lessonsPerDay: 9 caps Friday while Mon-Thu remain at 9
  const jummahDerived = TimetableEngine.deriveRegularEndTime({
    schoolDays: days,
    startTime: '07:30',
    lessonDurationMinutes: 40,
    lessonsPerDay: 9,
    breaks,
    fridaySchedule: {
      isSpecial: true,
      jummahBreakStart: '12:30',
      afternoonReturnTime: '14:00',
      afternoonDismissalTime: '12:30',
    },
  });
  assert.equal(jummahDerived.regularDayPeriods, 9);
  assert.ok(jummahDerived.fridayPeriods < 9, 'Friday periods should be capped by 12:30 dismissal');
  assert.equal(jummahDerived.totalWeeklySlots, 4 * 9 + jummahDerived.fridayPeriods);
});

test('engine avoids unintended same-day duplicates, rotates morning periods, and balances teacher daily load', () => {
  const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
  const breaks = [
    { id: 'b1', name: 'Short Break', startTime: '08:50', endTime: '09:00', days: ['ALL'] },
    { id: 'b2', name: 'Long Break', startTime: '11:00', endTime: '11:20', days: ['ALL'] },
    { id: 'b3', name: 'Lunch Break', startTime: '13:00', endTime: '14:00', days: ['ALL'] },
  ];
  const periodsGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: days,
    startTime: '08:10',
    endTime: '16:00',
    lessonDurationMinutes: 40,
    lessonsPerDay: 9,
    breaks,
  });

  // 3 classes x 45 lessons (every subject <= 5/wk, 0 doubles) sharing specialists
  const subjects = [
    { id: 's-math', code: 'UP-MATH', name: 'Mathematics', teacherId: 't-math', lessons: 5 },
    { id: 's-eng', code: 'UP-ENG', name: 'English', teacherId: 't-eng', lessons: 5 },
    { id: 's-kisw', code: 'UP-KISW', name: 'Kiswahili', teacherId: 't-kisw', lessons: 5 },
    { id: 's-sci', code: 'UP-SCITECH', name: 'Science & Tech', teacherId: 't-sci', lessons: 5 },
    { id: 's-agri', code: 'UP-AGRINUT', name: 'Agriculture & Nutrition', teacherId: 't-agri', lessons: 5 },
    { id: 's-soc', code: 'UP-SOC', name: 'Social Studies', teacherId: 't-soc', lessons: 4 },
    { id: 's-ire', code: 'UP-IRE', name: 'Islamic Religious Education', teacherId: 't-ire', lessons: 4 },
    { id: 's-art', code: 'UP-ARTS', name: 'Creative Arts', teacherId: 't-art', lessons: 4 },
    { id: 's-arab', code: 'UP-ARAB', name: 'Arabic', teacherId: 't-arab', lessons: 4 },
    { id: 's-phe', code: 'UP-PHE', name: 'Physical Education', teacherId: 't-phe', lessons: 4 },
  ];
  const classList = [
    { id: 'c4', name: 'Grade 4' },
    { id: 'c5', name: 'Grade 5' },
    { id: 'c6', name: 'Grade 6' },
  ];
  const allocations: ClassSubjectTeacherItem[] = [];
  for (const c of classList) {
    for (const s of subjects) {
      allocations.push({
        classId: c.id,
        className: c.name,
        subjectId: s.id,
        subjectCode: s.code,
        subjectName: s.name,
        teacherId: s.teacherId,
        teacherName: s.teacherId,
        lessonsPerWeek: s.lessons,
        doubleLessonsCount: 0,
      });
    }
  }
  // Add a lighter teacher (6/wk across 3 classes) to verify no clumping into 2 days
  allocations.push(
    {
      classId: 'c4',
      className: 'Grade 4',
      subjectId: 's-hlth',
      subjectCode: 'JSS-HLTH',
      subjectName: 'Health Ed',
      teacherId: 't-light',
      teacherName: 't-light',
      lessonsPerWeek: 2,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c5',
      className: 'Grade 5',
      subjectId: 's-hlth',
      subjectCode: 'JSS-HLTH',
      subjectName: 'Health Ed',
      teacherId: 't-light',
      teacherName: 't-light',
      lessonsPerWeek: 2,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c6',
      className: 'Grade 6',
      subjectId: 's-hlth',
      subjectCode: 'JSS-HLTH',
      subjectName: 'Health Ed',
      teacherId: 't-light',
      teacherName: 't-light',
      lessonsPerWeek: 2,
      doubleLessonsCount: 0,
    }
  );
  // Adjust s-phe down by 2 per class to keep exact 45/class
  for (const a of allocations) {
    if (a.subjectId === 's-phe') a.lessonsPerWeek = 2;
  }

  const result = TimetableEngine.generate({
    periodsGrid,
    allocations,
    teacherConstraints: { maxConsecutiveLessons: 3, minFreePeriodsPerWeek: 0 },
  });

  assert.equal(result.unplacedPeriodsCount, 0, 'All lessons must be placed');

  // #1: Zero unintended same-day duplicate subjects
  const sameDayDups = TimetableEngine.countUnintendedSameDayDuplicates(result.slots);
  assert.equal(sameDayDups, 0, `Expected 0 unintended same-day duplicates, got ${sameDayDups}`);

  // #3: Morning period diversity — 5/wk core subjects should not lock into the same period all 5 days
  for (const c of classList) {
    for (const subId of ['s-math', 's-eng', 's-kisw']) {
      const pCounts = new Map<number, number>();
      for (const s of result.slots) {
        if (s.classId === c.id && s.subjectId === subId) {
          pCounts.set(s.periodIndex, (pCounts.get(s.periodIndex) || 0) + 1);
        }
      }
      const maxSamePeriod = Math.max(...pCounts.values());
      assert.ok(
        maxSamePeriod <= 3 && pCounts.size >= 2,
        `Expected ${c.name} ${subId} to rotate periods across days (got maxSamePeriod=${maxSamePeriod}, distinct=${pCounts.size})`
      );
    }
  }

  // #4: Teacher daily load spread
  for (const ts of result.teacherSummaries || []) {
    const counts = days.map((d) => ts.dailyDistribution[d] || 0);
    const spread = Math.max(...counts) - Math.min(...counts);
    assert.ok(
      spread <= 2,
      `Teacher ${ts.teacherId} daily spread too uneven: ${JSON.stringify(counts)} (spread=${spread})`
    );
    if (ts.teacherId === 't-light') {
      const zeroDays = counts.filter((c) => c === 0).length;
      assert.ok(
        zeroDays <= 1,
        `Light teacher (6/wk) should be spread across >=4 days (got ${JSON.stringify(counts)})`
      );
    }
  }
});

test('mixed-level teacher weekly capacity uses max across taught levels so freePeriods are not zeroed out', () => {
  const upGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: ['MONDAY'],
    startTime: '08:00',
    endTime: '10:20', // 4 * 35m = 140m -> 4 periods
    lessonDurationMinutes: 35,
    breaks: [],
  });
  const jssGrid = TimetableEngine.computePeriodsGrid({
    schoolDays: ['MONDAY'],
    startTime: '08:00',
    endTime: '12:00', // 6 * 40m = 240m -> 6 periods
    lessonDurationMinutes: 40,
    breaks: [],
  });

  const allocations: ClassSubjectTeacherItem[] = [
    {
      classId: 'c-up',
      className: 'Grade 4',
      levelCategory: 'UPPER_PRIMARY',
      subjectId: 's-math-up',
      subjectCode: 'UP-MATH',
      subjectName: 'Math',
      teacherId: 't-mixed',
      teacherName: 'Mixed Teacher',
      lessonsPerWeek: 3,
      doubleLessonsCount: 0,
    },
    {
      classId: 'c-jss',
      className: 'Grade 7',
      levelCategory: 'JUNIOR',
      subjectId: 's-math-jss',
      subjectCode: 'JSS-MATH',
      subjectName: 'Math',
      teacherId: 't-mixed',
      teacherName: 'Mixed Teacher',
      lessonsPerWeek: 2,
      doubleLessonsCount: 0,
    },
  ];

  const result = TimetableEngine.generate({
    periodsGrid: jssGrid,
    periodsGridByLevel: { UPPER_PRIMARY: upGrid, JUNIOR: jssGrid },
    allocations,
    teacherConstraints: { maxConsecutiveLessons: 6, minFreePeriodsPerWeek: 0 },
  });

  const summary = result.teacherSummaries?.find((t) => t.teacherId === 't-mixed');
  assert.ok(summary, 'Expected teacher summary for mixed-level teacher');
  assert.equal(summary.totalLessons, 5);
  // max(4, 6) = 6, so 6 - 5 = 1 free period (NOT min(4, 6) - 5 -> clamped to 0)
  assert.equal(summary.freePeriods, 1);
});

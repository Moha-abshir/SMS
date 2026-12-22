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

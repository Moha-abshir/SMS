import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSummativeCell, selectSummativeExams } from '../src/modules/exams/summativeReports.js';

test('formatSummativeCell formats primary 4-tier rubric levels and codes', () => {
  assert.deepEqual(formatSummativeCell(82, 100, false), {
    marksObtained: 82,
    maxMarks: 100,
    percentage: 82,
    scoreValue: 4,
    commentCode: 'EE',
    isAbsent: false,
  });
  assert.deepEqual(formatSummativeCell(60, 100, false), {
    marksObtained: 60,
    maxMarks: 100,
    percentage: 60,
    scoreValue: 3,
    commentCode: 'ME',
    isAbsent: false,
  });
  assert.deepEqual(formatSummativeCell(42, 100, false), {
    marksObtained: 42,
    maxMarks: 100,
    percentage: 42,
    scoreValue: 2,
    commentCode: 'AE',
    isAbsent: false,
  });
  assert.deepEqual(formatSummativeCell(30, 100, false), {
    marksObtained: 30,
    maxMarks: 100,
    percentage: 30,
    scoreValue: 1,
    commentCode: 'BE',
    isAbsent: false,
  });
});

test('formatSummativeCell formats junior secondary 8-point scale and normalizes maxMarks', () => {
  assert.deepEqual(formatSummativeCell(46, 50, true), {
    marksObtained: 46,
    maxMarks: 50,
    percentage: 92,
    scoreValue: 8,
    commentCode: 'EE1',
    isAbsent: false,
  });
  assert.deepEqual(formatSummativeCell('75', 100, true), {
    marksObtained: 75,
    maxMarks: 100,
    percentage: 75,
    scoreValue: 7,
    commentCode: 'EE2',
    isAbsent: false,
  });
  assert.deepEqual(formatSummativeCell(25, 100, true), {
    marksObtained: 25,
    maxMarks: 100,
    percentage: 25,
    scoreValue: 3,
    commentCode: 'AE2',
    isAbsent: false,
  });
  assert.equal(formatSummativeCell(NaN, 100, false), null);
});

test('selectSummativeExams auto-maps first 3 chronologically and respects explicit picker order', () => {
  const exams = [
    { id: 'e1', title: 'Opener' },
    { id: 'e2', title: 'Midterm' },
    { id: 'e3', title: 'Endterm' },
    { id: 'e4', title: 'Extra' },
  ];
  assert.deepEqual(selectSummativeExams(exams).map((e) => e.id), ['e1', 'e2', 'e3']);
  assert.deepEqual(selectSummativeExams(exams, ['e4', 'e2', 'e4', 'unknown', 'e1', 'e3']).map((e) => e.id), ['e4', 'e2', 'e1']);
  assert.deepEqual(selectSummativeExams(exams, ['nonexistent']).map((e) => e.id), ['e1', 'e2', 'e3']);
});

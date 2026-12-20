import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isClassIncludedInExam,
  isPlaygroupClass,
  normalizeExcludedClassIds,
  validateExcludedClassIds,
} from '../src/modules/exams/examScope.js';

test('isPlaygroupClass matches Playgroup by name or numericOrder 1', () => {
  assert.equal(isPlaygroupClass({ name: 'Playgroup', numericOrder: 1 }), true);
  assert.equal(isPlaygroupClass({ name: ' playgroup ', numericOrder: 1 }), true);
  assert.equal(isPlaygroupClass({ name: 'PP1', numericOrder: 2 }), false);
  assert.equal(isPlaygroupClass({ name: 'Grade 3', numericOrder: 6 }), false);
  assert.equal(isPlaygroupClass({ name: 'Grade 9', numericOrder: 12 }), false);
});

test('normalizeExcludedClassIds deduplicates and drops empty entries', () => {
  assert.deepEqual(normalizeExcludedClassIds(['a', ' b ', 'a', '', null, 123]), ['a', 'b']);
  assert.deepEqual(normalizeExcludedClassIds(undefined), []);
});

test('isClassIncludedInExam always excludes Playgroup and any excluded class ID', () => {
  const playgroup = { id: 'pg', name: 'Playgroup', numericOrder: 1 };
  const grade3 = { id: 'g3', name: 'Grade 3', numericOrder: 6 };
  const grade6 = { id: 'g6', name: 'Grade 6', numericOrder: 9 };
  const grade9 = { id: 'g9', name: 'Grade 9', numericOrder: 12 };

  assert.equal(isClassIncludedInExam(playgroup, []), false);
  assert.equal(isClassIncludedInExam(grade3, ['g6', 'g9']), true);
  assert.equal(isClassIncludedInExam(grade6, ['g6', 'g9']), false);
  assert.equal(isClassIncludedInExam(grade9, ['g6', 'g9']), false);
});

function makeMockReader(termNumber: number, classRows: Array<{ id: string; name: string; numericOrder: number; levelCategory: string }>) {
  let call = 0;
  return {
    select: () => ({
      from: () => ({
        where: async () => {
          call++;
          if (call === 1) return [{ id: 'term-id', termNumber }];
          return classRows;
        },
      }),
    }),
  } as any;
}

test('validateExcludedClassIds rejects exclusions outside Term 3', async () => {
  const reader = makeMockReader(2, [
    { id: 'g6', name: 'Grade 6', numericOrder: 9, levelCategory: 'UPPER_PRIMARY' },
  ]);
  await assert.rejects(
    () => validateExcludedClassIds(reader, 'term-id', ['g6']),
    /only available for Term 3/i,
  );
});

test('validateExcludedClassIds rejects non-national classes even in Term 3', async () => {
  const reader = makeMockReader(3, [
    { id: 'g5', name: 'Grade 5', numericOrder: 8, levelCategory: 'UPPER_PRIMARY' },
  ]);
  await assert.rejects(
    () => validateExcludedClassIds(reader, 'term-id', ['g5']),
    /Only national examination cohorts/i,
  );
});

test('validateExcludedClassIds allows individual Grade 3/6/9 exclusions in Term 3', async () => {
  const reader = makeMockReader(3, [
    { id: 'g6', name: 'Grade 6', numericOrder: 9, levelCategory: 'UPPER_PRIMARY' },
    { id: 'g9', name: 'Grade 9', numericOrder: 12, levelCategory: 'JUNIOR' },
  ]);
  const validated = await validateExcludedClassIds(reader, 'term-id', ['g6', 'g9', 'g6']);
  assert.deepEqual(validated, ['g6', 'g9']);
});

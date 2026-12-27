import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSubjectCode, getSubjectLevelPrefix } from '@school/shared';

test('getSubjectLevelPrefix maps school levels to canonical prefixes', () => {
  assert.equal(getSubjectLevelPrefix('PPE'), 'PPE');
  assert.equal(getSubjectLevelPrefix('LOWER_PRIMARY'), 'LP');
  assert.equal(getSubjectLevelPrefix('PRIMARY'), 'LP');
  assert.equal(getSubjectLevelPrefix('UPPER_PRIMARY'), 'UP');
  assert.equal(getSubjectLevelPrefix('JUNIOR'), 'JSS');
});

test('generateSubjectCode generates clean CBC-style codes from subject names', () => {
  assert.equal(generateSubjectCode('Mathematical Activities', 'PPE'), 'PPE-MATH');
  assert.equal(generateSubjectCode('Mathematical Activities', 'LOWER_PRIMARY'), 'LP-MATH');
  assert.equal(generateSubjectCode('English Language Activities', 'LOWER_PRIMARY'), 'LP-ENG');
  assert.equal(generateSubjectCode('Science & Technology', 'UPPER_PRIMARY'), 'UP-SCITECH');
  assert.equal(generateSubjectCode('Agriculture & Nutrition', 'UPPER_PRIMARY'), 'UP-AGRINUT');
  assert.equal(generateSubjectCode('Islamic Religious Education (IRE)', 'UPPER_PRIMARY'), 'UP-IRE');
  assert.equal(generateSubjectCode('Physical & Health Education (PHE)', 'UPPER_PRIMARY'), 'UP-PHE');
  assert.equal(generateSubjectCode('Pre-Technical Studies', 'JUNIOR'), 'JSS-PRETECH');
  assert.equal(generateSubjectCode('Language Activities', 'PPE'), 'PPE-LANG');
  assert.equal(generateSubjectCode('Coding & Robotics', 'JUNIOR'), 'JSS-CODROB');
});

test('generateSubjectCode resolves collisions sequentially within varchar(20)', () => {
  assert.equal(
    generateSubjectCode('History', 'UPPER_PRIMARY', ['UP-HIST']),
    'UP-HIST2',
  );
  assert.equal(
    generateSubjectCode('History', 'UPPER_PRIMARY', ['UP-HIST', 'up-hist2']),
    'UP-HIST3',
  );

  const longCode = generateSubjectCode(
    'EnvironmentalConservation Fundamentals',
    'JUNIOR',
    [],
  );
  assert.ok(longCode.length <= 20, `expected <= 20 chars, got ${longCode.length}: ${longCode}`);
  assert.ok(longCode.startsWith('JSS-'));
});

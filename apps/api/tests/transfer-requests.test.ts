import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTransferRequestInput,
  rejectTransferRequestInput,
} from '../src/modules/admissions/admissions.service.js';

test('createTransferRequestInput validates studentId, reason, and optional destinationSchool', () => {
  const parsed = createTransferRequestInput.parse({
    studentId: '11111111-1111-4111-8111-111111111111',
    reason: '  Parent relocated to Mombasa  ',
    destinationSchool: '   ',
  });

  assert.equal(parsed.studentId, '11111111-1111-4111-8111-111111111111');
  assert.equal(parsed.reason, 'Parent relocated to Mombasa');
  assert.equal(parsed.destinationSchool, null);

  const withDest = createTransferRequestInput.parse({
    studentId: '11111111-1111-4111-8111-111111111111',
    reason: 'Family relocation',
    destinationSchool: '  Greenview Academy  ',
  });
  assert.equal(withDest.destinationSchool, 'Greenview Academy');

  assert.throws(() =>
    createTransferRequestInput.parse({
      studentId: 'not-a-uuid',
      reason: 'Relocation',
    }),
  );
  assert.throws(() =>
    createTransferRequestInput.parse({
      studentId: '11111111-1111-4111-8111-111111111111',
      reason: 'no',
    }),
  );
});

test('rejectTransferRequestInput requires a clear decline reason', () => {
  assert.equal(rejectTransferRequestInput.parse({ reason: '  Pending meeting with guardian  ' }).reason, 'Pending meeting with guardian');
  assert.throws(() => rejectTransferRequestInput.parse({ reason: '' }));
  assert.throws(() => rejectTransferRequestInput.parse({ reason: 'x' }));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createVisitorInput,
  formatVisitorNotificationMessage,
  listVisitorsQuery,
  nairobiCurrentTime,
  nairobiTodayDate,
  updateVisitorInput,
} from '../src/modules/visitors/visitors.service.js';

test('createVisitorInput requires name, phone, purpose, and valid visitDate', () => {
  const parsed = createVisitorInput.parse({
    fullName: '  Dr. Amina Noor  ',
    phoneNumber: '0712345678',
    purpose: 'Ministry quality assurance inspection',
    visitDate: '2026-12-20',
    idNumber: '',
    organization: '  Ministry of Education  ',
    timeIn: '09:30',
  });

  assert.equal(parsed.fullName, 'Dr. Amina Noor');
  assert.equal(parsed.idNumber, null);
  assert.equal(parsed.organization, 'Ministry of Education');
  assert.equal(parsed.timeIn, '09:30');
  assert.equal(parsed.timeOut, null);

  assert.throws(() =>
    createVisitorInput.parse({
      fullName: 'A',
      phoneNumber: '0712345678',
      purpose: 'Visit',
      visitDate: '2026-12-20',
    }),
  );

  assert.throws(() =>
    createVisitorInput.parse({
      fullName: 'Valid Name',
      phoneNumber: '0712345678',
      purpose: 'Visit',
      visitDate: '20/12/2026',
    }),
  );

  assert.throws(() =>
    createVisitorInput.parse({
      fullName: 'Valid Name',
      phoneNumber: '0712345678',
      purpose: 'Visit',
      visitDate: '2026-12-20',
      timeIn: '25:99',
    }),
  );
});

test('updateVisitorInput rejects empty payloads and listVisitorsQuery applies defaults', () => {
  assert.throws(() => updateVisitorInput.parse({}));
  assert.equal(updateVisitorInput.parse({ timeOut: '14:15' }).timeOut, '14:15');

  const query = listVisitorsQuery.parse({});
  assert.equal(query.limit, 50);
  assert.equal(query.offset, 0);
});

test('Nairobi date and time helpers format UTC timestamps in Africa/Nairobi', () => {
  const sample = new Date('2026-12-20T22:15:00Z'); // 2026-12-21 01:15 EAT
  assert.equal(nairobiTodayDate(sample), '2026-12-21');
  assert.equal(nairobiCurrentTime(sample), '01:15');
});

test('formatVisitorNotificationMessage includes visitor name, phone, and purpose', () => {
  const msg = formatVisitorNotificationMessage({
    fullName: '  Dr. Amina Noor  ',
    phoneNumber: ' 0712345678 ',
    purpose: ' Ministry inspection ',
  });
  assert.equal(msg, 'Dr. Amina Noor (0712345678) — Ministry inspection');

  const longMsg = formatVisitorNotificationMessage({
    fullName: 'Visitor',
    phoneNumber: '0700000000',
    purpose: 'P'.repeat(600),
  });
  assert.ok(longMsg.length <= 440);
  assert.ok(longMsg.endsWith('...'));
});

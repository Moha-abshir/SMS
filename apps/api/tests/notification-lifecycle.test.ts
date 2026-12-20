import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getNotificationListenerState,
  hasActiveNotificationStreams,
  startNotificationListener,
} from '../src/modules/notifications/notifications.stream.js';
import { notificationReadiness } from '../src/modules/notifications/notifications.health.js';

test('demand-driven notification listener stays idle with zero SSE clients and readiness does not wake DB', async () => {
  const stop = startNotificationListener(() => {
    throw new Error('Listener must not eagerly connect when no SSE streams exist');
  });
  try {
    assert.equal(hasActiveNotificationStreams(), false);
    assert.equal(getNotificationListenerState(), 'idle');

    let statusCode = 0;
    let body: any = null;
    const mockRes: any = {
      set: () => {},
      status: (code: number) => {
        statusCode = code;
        return mockRes;
      },
      json: (payload: any) => {
        body = payload;
        return mockRes;
      },
    };
    await notificationReadiness({} as any, mockRes);
    assert.equal(statusCode, 200);
    assert.deepEqual(body, { status: 'ready', listener: 'idle' });
  } finally {
    await stop();
  }
});

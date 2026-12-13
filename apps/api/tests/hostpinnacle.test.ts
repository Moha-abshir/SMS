import assert from 'node:assert/strict';
import { test } from 'node:test';
import { env } from '../src/config/env.js';
import { HostPinnacleService } from '../src/services/hostpinnacle.service.js';

const transactionId = '6305583318236810379';

test('HostPinnacle authentication, submissions and recipient delivery reports', async (context) => {
  const apiKey = 'test-hostpinnacle-key';
  context.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(options.method, 'POST');
    assert.equal(new Headers(options.headers).get('apikey'), apiKey);
    assert.equal(options.redirect, 'error');
    const fields = new URLSearchParams(options.body as URLSearchParams);
    assert.equal(fields.get('output'), 'json');
    switch (new URL(url).pathname) {
      case '/SMSApi/account/readstatus':
        assert.deepEqual([...fields.keys()], ['output']);
        return Response.json({ response: { status: 'success', code: '200', account: { smsBalance: '0' } } });
      case '/SMSApi/info/msg':
        assert.equal(fields.get('msg'), 'Live test');
        return Response.json({ response: { status: 'success', code: '200', msgList: { credit: '1' } } });
      case '/SMSApi/send':
        assert.equal(fields.get('mobile'), '254712345678');
        assert.equal(fields.get('senderid'), 'SCHOOL');
        assert.equal(fields.get('sendMethod'), 'quick');
        if (fields.get('msg') === 'Message – dry run') {
          assert.equal(fields.get('msgType'), 'unicode');
          assert.equal(fields.get('testMessage'), 'true');
        } else {
          assert.equal(fields.get('msgType'), 'text');
          assert.equal(fields.get('testMessage'), 'false');
        }
        return fields.get('msg') === 'Rejected'
          ? Response.json({ status: 'error', statusCode: '403', reason: 'Rejected' })
          : Response.json({ status: 'success', statusCode: '200', invalidMobile: '', transactionId });
      case '/SMSApi/reports/status':
        assert.equal(fields.get('uuid'), transactionId);
        assert.equal(fields.get('fromdate'), '2026-12-13');
        assert.equal(fields.get('todate'), '2026-12-13');
        return Response.json({ response: {
          status: 'success', code: '200', report_statusList: [{ status: { Status: 'DELIVERED' } }],
        } });
      default:
        assert.fail(`Unexpected SMS endpoint ${url}`);
    }
  });

  const previousKey = env.HOSTPINNACLE_API_KEY;
  const previousSender = env.HOSTPINNACLE_SENDER_ID;
  try {
    env.HOSTPINNACLE_API_KEY = apiKey;
    env.HOSTPINNACLE_SENDER_ID = '';
    assert.deepEqual(await HostPinnacleService.checkConnection(), { smsBalance: '0' });
    await assert.rejects(HostPinnacleService.send('0712345678', 'Test'), /approved HostPinnacle Sender ID/);
    env.HOSTPINNACLE_SENDER_ID = 'SCHOOL';
    assert.equal(await HostPinnacleService.estimateMessageCredits('Live test'), 1);
    await assert.rejects(HostPinnacleService.send('071234567x', 'Test'), /valid Kenyan mobile number/);
    assert.deepEqual(await HostPinnacleService.send('(0712) 345-678', 'Message – dry run', true), { transactionId });
    assert.deepEqual(await HostPinnacleService.send('+254712345678', 'Live test'), { transactionId });
    await assert.rejects(HostPinnacleService.send('712345678', 'Rejected'), /did not confirm SMS acceptance/);
    assert.deepEqual(await HostPinnacleService.getDeliveryStatuses(transactionId, '2026-12-13'), ['DELIVERED']);
  } finally {
    env.HOSTPINNACLE_API_KEY = previousKey;
    env.HOSTPINNACLE_SENDER_ID = previousSender;
  }
});

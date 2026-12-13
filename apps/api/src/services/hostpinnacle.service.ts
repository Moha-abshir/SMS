import { measureSms } from '@school/shared/types';
import { z } from 'zod';
import { env } from '../config/env.js';

const baseUrl = 'https://smsportal.hostpinnacle.co.ke/SMSApi';
const gatewayCode = z.union([z.string(), z.number()]);
const transactionIdSchema = z.string().regex(/^\d+$/);

const sendResponse = z.object({
  status: z.literal('success'),
  statusCode: gatewayCode,
  invalidMobile: z.string().optional(),
  transactionId: transactionIdSchema,
});

const accountResponse = z.object({
  status: z.literal('success'),
  code: gatewayCode,
  account: z.object({ smsBalance: z.union([z.string().regex(/^\d+(?:\.\d+)?$/), z.number().nonnegative()]) }),
});

const reportResponse = z.object({
  status: z.literal('success'),
  code: gatewayCode,
  report_statusList: z.array(z.object({
    status: z.object({ Status: z.string().regex(/^[a-z_ -]{1,40}$/i) }),
  })).optional(),
});

const costResponse = z.object({ response: z.object({
  status: z.literal('success'), code: gatewayCode,
  msgList: z.object({ credit: z.union([z.number(), z.string().regex(/^\d+$/)]) }),
}) });

async function post(path: string, fields: Record<string, string>) {
  if (!env.HOSTPINNACLE_API_KEY) throw new Error('Set HOSTPINNACLE_API_KEY on the backend to use SMS.');

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/${path}`, {
      method: 'POST',
      headers: { apikey: env.HOSTPINNACLE_API_KEY, accept: 'application/json' },
      body: new URLSearchParams({ ...fields, output: 'json' }),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
  } catch {
    throw new Error('Could not reach HostPinnacle. Check the provider before retrying a send.');
  }
  if (!response.ok) throw new Error(`HostPinnacle returned HTTP ${response.status}.`);

  const payload: unknown = await response.json().catch(() => {
    throw new Error('HostPinnacle returned an unreadable response.');
  });
  return payload;
}

export function formatKenyanSmsNumber(phone: string): string {
  const cleaned = phone.trim().replace(/[\s()-]/g, '').replace(/^\+/, '');
  const national = cleaned.replace(/^(254|0)/, '');
  return /^[17]\d{8}$/.test(national) ? `+254${national}` : '';
}

export class HostPinnacleService {
  static async estimateMessageCredits(message: string) {
    const result = costResponse.safeParse(await post('info/msg', { msg: message }));
    const credits = result.success && String(result.data.response.code) === '200' ? Number(result.data.response.msgList.credit) : 0;
    if (!Number.isSafeInteger(credits) || credits < 1) throw new Error('HostPinnacle could not estimate SMS credits.');
    return credits;
  }

  static async checkConnection() {
    const result = z.object({ response: accountResponse }).safeParse(await post('account/readstatus', {}));
    if (!result.success || String(result.data.response.code) !== '200') {
      throw new Error('HostPinnacle could not verify the account. Check the API key and account status.');
    }
    return { smsBalance: result.data.response.account.smsBalance };
  }

  static async send(phone: string, message: string, testMessage = false) {
    const mobile = formatKenyanSmsNumber(phone);
    if (!mobile) throw new Error('Enter a valid Kenyan mobile number for SMS.');
    if (!env.HOSTPINNACLE_SENDER_ID) throw new Error('Set HOSTPINNACLE_SENDER_ID to an approved HostPinnacle Sender ID before sending SMS.');

    const result = sendResponse.safeParse(await post('send', {
      sendMethod: 'quick',
      mobile: mobile.slice(1),
      msg: message,
      msgType: measureSms(message).encoding,
      senderid: env.HOSTPINNACLE_SENDER_ID,
      testMessage: String(testMessage),
    }));
    if (!result.success || String(result.data.statusCode) !== '200' || result.data.invalidMobile?.trim()) {
      throw new Error('HostPinnacle did not confirm SMS acceptance. Check the Sender ID, recipient and SMS balance.');
    }
    return { transactionId: result.data.transactionId };
  }

  static async getDeliveryStatuses(transactionId: string, date: string) {
    if (!transactionIdSchema.safeParse(transactionId).success || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error('Supply the HostPinnacle transaction ID and send date (YYYY-MM-DD).');
    }
    const result = z.object({ response: reportResponse }).safeParse(await post('reports/status', {
      uuid: transactionId, fromdate: date, todate: date,
    }));
    if (!result.success || String(result.data.response.code) !== '200') {
      throw new Error('HostPinnacle did not return a delivery report. Check the transaction ID and send date.');
    }
    return result.data.response.report_statusList?.map(({ status }) => status.Status) ?? [];
  }
}

import { absenceSmsLogs } from '@school/shared';
import { db } from '../config/db.js';
import { formatKenyanSmsNumber, HostPinnacleService } from './hostpinnacle.service.js';

export class SmsService {
  static async sendSms(toPhone: string, message: string, studentId: string, guardianId: string) {
    let result: Awaited<ReturnType<typeof HostPinnacleService.send>> | undefined;
    let failure: unknown;
    try {
      result = await HostPinnacleService.send(toPhone, message);
    } catch (error) {
      failure = error;
    }

    const [log] = await db.insert(absenceSmsLogs).values({
      studentId,
      guardianId,
      phoneNumber: formatKenyanSmsNumber(toPhone) || toPhone?.slice(0, 20) || 'UNKNOWN',
      consecutiveAbsences: 1,
      smsMessage: message,
      status: result ? 'SENT' : 'FAILED',
    }).returning();

    if (!result) throw failure;
    return { ...log, transactionId: result.transactionId };
  }
}

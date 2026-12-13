import { absenceSmsLogs } from '@school/shared';
import { db } from '../config/db.js';
import { enqueueStaffNotification } from '../modules/notifications/notifications.triggers.js';
import { formatKenyanSmsNumber, HostPinnacleService } from './hostpinnacle.service.js';

export class SmsService {
  static async sendSms(toPhone: string, message: string, studentId: string, guardianId: string, actorId?: string) {
    let result: Awaited<ReturnType<typeof HostPinnacleService.send>> | undefined;
    let failure: unknown;
    try {
      result = await HostPinnacleService.send(toPhone, message);
    } catch (error) {
      failure = error;
    }

    const log = await db.transaction(async (tx) => {
      const [entry] = await tx.insert(absenceSmsLogs).values({
        studentId,
        guardianId,
        phoneNumber: formatKenyanSmsNumber(toPhone) || toPhone?.slice(0, 20) || 'UNKNOWN',
        consecutiveAbsences: 1,
        smsMessage: message,
        status: result ? 'SENT' : 'FAILED',
      }).returning();
      if (!result && actorId) {
        await enqueueStaffNotification(tx, [actorId], {
          key: `attendance-sms:${entry.id}`, category: 'communication', title: 'Attendance message needs attention',
          message: 'An absence SMS could not be sent. Open Attendance Oversight to review it.', href: '/attendance',
        });
      }
      return entry;
    });

    if (!result) throw failure;
    return { ...log, transactionId: result.transactionId };
  }
}

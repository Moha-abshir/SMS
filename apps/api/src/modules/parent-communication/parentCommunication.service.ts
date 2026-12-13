import { and, classes, desc, eq, guardians, ilike, isNull, or, parentSmsMessages, sql, students, systemSettings, users } from '@school/shared';
import type { ParentSmsReason } from '@school/shared/types';
import { db } from '../../config/db.js';
import { formatKenyanSmsNumber, HostPinnacleService } from '../../services/hostpinnacle.service.js';

export class ParentCommunicationError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const learnerName = sql<string>`concat_ws(' ', ${students.firstName}, nullif(${students.middleName}, ''), ${students.lastName})`;
const contacts = () => db.select({
  studentId: students.id,
  studentName: learnerName,
  studentStatus: students.status,
  className: classes.name,
  guardianId: guardians.id,
  guardianName: guardians.fullName,
  phoneNumber: guardians.phoneNumber,
}).from(students)
  .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
  .innerJoin(classes, eq(students.classId, classes.id));

function eligibleLearners(reason: ParentSmsReason) {
  return and(
    isNull(students.deletedAt), isNull(guardians.deletedAt), isNull(classes.deletedAt),
    reason === 'ADMISSIONS' ? or(eq(students.status, 'ACTIVE'), eq(students.status, 'PENDING')) : eq(students.status, 'ACTIVE'),
  );
}

interface SendParentSms {
  requestId: string;
  studentId: string;
  guardianId: string;
  phoneNumber: string;
  reason: ParentSmsReason;
  message: string;
}

export class ParentCommunicationService {
  static async search(query: string, reason: ParentSmsReason) {
    const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
    const [learners, [settings]] = await Promise.all([
      contacts().where(and(
        eligibleLearners(reason),
        or(ilike(learnerName, pattern), ilike(students.assessmentNumber, pattern), ilike(students.admissionNumber, pattern), ilike(guardians.fullName, pattern)),
      )).orderBy(students.firstName, students.lastName, students.id).limit(20),
      db.select({ schoolName: systemSettings.schoolName }).from(systemSettings).limit(1),
    ]);
    return { learners, schoolName: settings?.schoolName || 'Eldoret Muslim Academy' };
  }

  static async history(studentId: string) {
    return db.select({
      id: parentSmsMessages.id,
      reason: parentSmsMessages.reason,
      guardianName: parentSmsMessages.guardianName,
      phoneNumber: parentSmsMessages.phoneNumber,
      message: parentSmsMessages.message,
      status: parentSmsMessages.status,
      createdAt: parentSmsMessages.createdAt,
      deliveryStatus: parentSmsMessages.deliveryStatus,
      sentByName: sql<string>`concat_ws(' ', ${users.firstName}, ${users.lastName})`,
    }).from(parentSmsMessages).innerJoin(users, eq(users.id, parentSmsMessages.sentBy))
      .where(eq(parentSmsMessages.studentId, studentId)).orderBy(desc(parentSmsMessages.createdAt), desc(parentSmsMessages.id)).limit(25);
  }

  static async send(input: SendParentSms, sentBy: string) {
    const [recipient] = await contacts().where(and(eligibleLearners(input.reason), eq(students.id, input.studentId)));
    if (!recipient) throw new ParentCommunicationError('No eligible learner and guardian found.', 404);
    const phoneNumber = formatKenyanSmsNumber(recipient.phoneNumber);
    if (!phoneNumber) throw new ParentCommunicationError('Update the guardian’s mobile number before sending.', 400);
    if (recipient.guardianId !== input.guardianId || phoneNumber !== formatKenyanSmsNumber(input.phoneNumber)) {
      throw new ParentCommunicationError('The guardian’s contact details changed. Search for the learner again.', 409);
    }

    const [record] = await db.insert(parentSmsMessages).values({
      id: input.requestId,
      studentId: input.studentId,
      guardianId: recipient.guardianId,
      guardianName: recipient.guardianName,
      phoneNumber,
      sentBy,
      reason: input.reason,
      message: input.message,
    }).onConflictDoNothing().returning();
    if (!record) {
      const [existing] = await db.select().from(parentSmsMessages).where(eq(parentSmsMessages.id, input.requestId));
      if (!existing || existing.sentBy !== sentBy || existing.studentId !== input.studentId ||
          existing.guardianId !== input.guardianId || existing.phoneNumber !== phoneNumber ||
          existing.reason !== input.reason || existing.message !== input.message) {
        throw new ParentCommunicationError('This send request has already been used. Review the message history.', 409);
      }
      return { id: existing.id, status: existing.status };
    }

    let transactionId: string;
    try {
      ({ transactionId } = await HostPinnacleService.send(phoneNumber, input.message));
    } catch (error) {
      await db.update(parentSmsMessages).set({ status: 'FAILED' }).where(eq(parentSmsMessages.id, record.id));
      throw new ParentCommunicationError(error instanceof Error ? error.message : 'Could not confirm SMS submission.', 502);
    }
    await db.update(parentSmsMessages).set({ status: 'SENT', transactionId }).where(eq(parentSmsMessages.id, record.id));
    return { id: record.id, status: 'SENT' as const };
  }

  static async refreshDelivery(id: string) {
    const [entry] = await db.select().from(parentSmsMessages).where(eq(parentSmsMessages.id, id));
    if (!entry) throw new ParentCommunicationError('Message not found.', 404);
    if (!entry.transactionId || ['DELIVERED', 'FAILED'].includes(entry.deliveryStatus || '')) return;

    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(entry.createdAt);
    const [status] = await HostPinnacleService.getDeliveryStatuses(entry.transactionId, date);
    if (status) await db.update(parentSmsMessages).set({ deliveryStatus: status.toUpperCase() }).where(and(
      eq(parentSmsMessages.id, id),
      or(isNull(parentSmsMessages.deliveryStatus), eq(parentSmsMessages.deliveryStatus, entry.deliveryStatus ?? '')),
    ));
  }
}

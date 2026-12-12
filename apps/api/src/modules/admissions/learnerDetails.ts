import { and, auditLogs, eq, guardians, isNull, students } from '@school/shared';
import { z } from 'zod';
import { db } from '../../config/db.js';

const optionalText = (max: number) => z.string().trim().max(max).transform((value) => value || null);
const learnerFields = {
  firstName: z.string().trim().min(1).max(100),
  middleName: optionalText(100),
  lastName: z.string().trim().min(1).max(100),
};
const guardianFields = {
  fullName: z.string().trim().min(1).max(150),
  phoneNumber: z.string().trim().min(1).max(20),
  relationship: optionalText(50),
  address: optionalText(500),
  emergencyContact: optionalText(20),
};

export const learnerDetailsInput = z.strictObject({
  studentUpdatedAt: z.iso.datetime(),
  guardianUpdatedAt: z.iso.datetime(),
  student: z.strictObject(learnerFields),
  guardian: z.strictObject(guardianFields),
});

export class LearnerDetailsError extends Error {
  constructor(readonly status: 404 | 409, message: string) {
    super(message);
  }
}

type Reader = Pick<typeof db, 'select'>;
const details = (reader: Reader, studentId: string, secretary: boolean) =>
  reader.select({
    student: {
      id: students.id,
      firstName: students.firstName,
      middleName: students.middleName,
      lastName: students.lastName,
      updatedAt: students.updatedAt,
    },
    guardian: {
      id: guardians.id,
      fullName: guardians.fullName,
      phoneNumber: guardians.phoneNumber,
      relationship: guardians.relationship,
      address: guardians.address,
      emergencyContact: guardians.emergencyContact,
      updatedAt: guardians.updatedAt,
    },
  }).from(students)
    .innerJoin(guardians, eq(guardians.id, students.primaryGuardianId))
    .where(and(
      eq(students.id, studentId),
      isNull(students.deletedAt),
      isNull(guardians.deletedAt),
      secretary ? eq(students.status, 'ACTIVE') : undefined,
    ));

export async function getLearnerDetails(studentId: string, secretary: boolean) {
  const [result] = await details(db, studentId, secretary);
  if (!result) throw new LearnerDetailsError(404, 'Learner details could not be found.');
  return result;
}

function changedFields<T extends Record<string, string | null>>(before: NoInfer<T>, after: T) {
  return (Object.keys(after) as (keyof T)[]).filter((key) => before[key] !== after[key]);
}

const nextTimestamp = (previous: Date) => new Date(Math.max(Date.now(), previous.getTime() + 1));

export async function updateLearnerDetails(
  studentId: string,
  actor: { id: string; roleName: string },
  input: z.output<typeof learnerDetailsInput>,
) {
  await db.transaction(async (tx) => {
    const [result] = await details(tx, studentId, actor.roleName === 'SECRETARY')
      .for('update', { of: [students, guardians] });
    if (!result) throw new LearnerDetailsError(404, 'Learner details could not be found.');
    const { student, guardian } = result;
    if (student.updatedAt.toISOString() !== input.studentUpdatedAt || guardian.updatedAt.toISOString() !== input.guardianUpdatedAt) {
      throw new LearnerDetailsError(409, 'These details were updated by someone else. Reload the record before saving.');
    }

    const changedLearnerFields = changedFields(student, input.student);
    const changedGuardianFields = changedFields(guardian, input.guardian);
    if (changedLearnerFields.length) {
      await tx.update(students).set({ ...input.student, updatedBy: actor.id, updatedAt: nextTimestamp(student.updatedAt) })
        .where(eq(students.id, student.id));
      await tx.insert(auditLogs).values({
        actorId: actor.id, userIdentifier: actor.id, entityName: 'students', entityId: student.id,
        action: 'LEARNER_DETAILS_UPDATED', newValues: { fields: changedLearnerFields },
      });
    }
    if (changedGuardianFields.length) {
      await tx.update(guardians).set({ ...input.guardian, updatedBy: actor.id, updatedAt: nextTimestamp(guardian.updatedAt) })
        .where(eq(guardians.id, guardian.id));
      await tx.insert(auditLogs).values({
        actorId: actor.id, userIdentifier: actor.id, entityName: 'guardians', entityId: guardian.id,
        action: 'GUARDIAN_DETAILS_UPDATED', newValues: { fields: changedGuardianFields },
      });
    }
  });
}

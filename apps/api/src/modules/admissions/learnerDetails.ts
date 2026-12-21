import { and, auditLogs, eq, guardians, isNull, ne, sql, students } from '@school/shared';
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
  idNumber: z.string().trim().min(1).max(50).optional(),
  relationship: optionalText(50),
  address: optionalText(500),
  emergencyContact: optionalText(20),
};

export const learnerDetailsInput = z.strictObject({
  studentUpdatedAt: z.iso.datetime(),
  guardianUpdatedAt: z.iso.datetime(),
  student: z.strictObject(learnerFields),
  guardian: z.strictObject(guardianFields),
  relinkGuardianId: z.uuid().optional(),
});

export class LearnerDetailsError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409, message: string) {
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
      idNumber: guardians.idNumber,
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

export async function getLearnerDetails(
  studentId: string,
  secretary: boolean,
  canManageGuardianIdentity = false,
) {
  const [result] = await details(db, studentId, secretary);
  if (!result) throw new LearnerDetailsError(404, 'Learner details could not be found.');
  const [{ linkedCount }] = await db
    .select({ linkedCount: sql<number>`count(*)::int` })
    .from(students)
    .where(and(eq(students.primaryGuardianId, result.guardian.id), isNull(students.deletedAt)));
  const { idNumber, ...publicGuardian } = result.guardian;
  return {
    student: result.student,
    guardian: canManageGuardianIdentity ? { ...publicGuardian, idNumber } : publicGuardian,
    canManageGuardianIdentity,
    linkedLearnerCount: linkedCount ?? 1,
  };
}

function changedFields<T extends Record<string, string | null | undefined>>(before: NoInfer<T>, after: T) {
  return (Object.keys(after) as (keyof T)[]).filter((key) => after[key] !== undefined && before[key] !== after[key]);
}

const nextTimestamp = (previous: Date) => new Date(Math.max(Date.now(), previous.getTime() + 1));

export async function updateLearnerDetails(
  studentId: string,
  actor: { id: string; roleName: string },
  input: z.output<typeof learnerDetailsInput>,
) {
  const touchesGuardianIdentity =
    input.guardian.idNumber !== undefined || input.relinkGuardianId !== undefined;
  if (touchesGuardianIdentity && actor.roleName !== 'HEAD_TEACHER') {
    throw new LearnerDetailsError(
      403,
      'Only the Head Teacher can update a guardian ID number or re-link a learner to another guardian.',
    );
  }

  await db.transaction(async (tx) => {
    const [result] = await details(tx, studentId, actor.roleName === 'SECRETARY')
      .for('update', { of: [students, guardians] });
    if (!result) throw new LearnerDetailsError(404, 'Learner details could not be found.');
    const { student, guardian } = result;
    if (student.updatedAt.toISOString() !== input.studentUpdatedAt || guardian.updatedAt.toISOString() !== input.guardianUpdatedAt) {
      throw new LearnerDetailsError(409, 'These details were updated by someone else. Reload the record before saving.');
    }

    const changedLearnerFields = changedFields(student, input.student);

    if (input.relinkGuardianId && input.relinkGuardianId !== guardian.id) {
      const [targetGuardian] = await tx
        .select({
          id: guardians.id,
          idNumber: guardians.idNumber,
          fullName: guardians.fullName,
          phoneNumber: guardians.phoneNumber,
        })
        .from(guardians)
        .where(and(eq(guardians.id, input.relinkGuardianId), isNull(guardians.deletedAt)));
      if (!targetGuardian) {
        throw new LearnerDetailsError(404, 'Selected guardian record could not be found.');
      }

      await tx.update(students).set({
        ...input.student,
        primaryGuardianId: targetGuardian.id,
        updatedBy: actor.id,
        updatedAt: nextTimestamp(student.updatedAt),
      }).where(eq(students.id, student.id));

      if (changedLearnerFields.length) {
        await tx.insert(auditLogs).values({
          actorId: actor.id, userIdentifier: actor.id, entityName: 'students', entityId: student.id,
          action: 'LEARNER_DETAILS_UPDATED', newValues: { fields: changedLearnerFields },
        });
      }
      await tx.insert(auditLogs).values({
        actorId: actor.id,
        userIdentifier: actor.id,
        entityName: 'students',
        entityId: student.id,
        action: 'LEARNER_GUARDIAN_RELINKED',
        oldValues: {
          guardianId: guardian.id,
          idNumber: guardian.idNumber,
          fullName: guardian.fullName,
        },
        newValues: {
          guardianId: targetGuardian.id,
          idNumber: targetGuardian.idNumber,
          fullName: targetGuardian.fullName,
        },
      });
      return;
    }

    const nextIdNumber = input.guardian.idNumber;
    if (nextIdNumber !== undefined && nextIdNumber.trim().toLowerCase() !== guardian.idNumber.trim().toLowerCase()) {
      const [conflict] = await tx
        .select({
          id: guardians.id,
          fullName: guardians.fullName,
          phoneNumber: guardians.phoneNumber,
        })
        .from(guardians)
        .where(and(
          ne(guardians.id, guardian.id),
          sql`lower(trim(${guardians.idNumber})) = lower(${nextIdNumber.trim()})`,
          isNull(guardians.deletedAt),
        ));
      if (conflict) {
        throw new LearnerDetailsError(
          409,
          `Another guardian ('${conflict.fullName}', ${conflict.phoneNumber}) already uses ID number '${nextIdNumber}'. Use "Link to a different existing guardian" instead to combine siblings under that record.`,
        );
      }
    }

    const guardianUpdatePayload: {
      fullName: string;
      phoneNumber: string;
      relationship: string | null;
      address: string | null;
      emergencyContact: string | null;
      idNumber?: string;
    } = {
      fullName: input.guardian.fullName,
      phoneNumber: input.guardian.phoneNumber,
      relationship: input.guardian.relationship,
      address: input.guardian.address,
      emergencyContact: input.guardian.emergencyContact,
      ...(nextIdNumber !== undefined ? { idNumber: nextIdNumber } : {}),
    };
    const changedGuardianFields = changedFields(guardian, guardianUpdatePayload);
    if (changedLearnerFields.length) {
      await tx.update(students).set({ ...input.student, updatedBy: actor.id, updatedAt: nextTimestamp(student.updatedAt) })
        .where(eq(students.id, student.id));
      await tx.insert(auditLogs).values({
        actorId: actor.id, userIdentifier: actor.id, entityName: 'students', entityId: student.id,
        action: 'LEARNER_DETAILS_UPDATED', newValues: { fields: changedLearnerFields },
      });
    }
    if (changedGuardianFields.length) {
      await tx.update(guardians).set({ ...guardianUpdatePayload, updatedBy: actor.id, updatedAt: nextTimestamp(guardian.updatedAt) })
        .where(eq(guardians.id, guardian.id));
      await tx.insert(auditLogs).values({
        actorId: actor.id, userIdentifier: actor.id, entityName: 'guardians', entityId: guardian.id,
        action: 'GUARDIAN_DETAILS_UPDATED', newValues: { fields: changedGuardianFields },
      });
    }
  });
}

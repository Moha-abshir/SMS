import argon2 from 'argon2';
import { db } from '../../config/db.js';
import { users, roles, classes, eq, and, desc, invitations, ne, sql, subjects, userSubjects, invitationSubjects, inArray, isNull, isNotNull, leadershipSeat } from '@school/shared';
import { assertLeadershipSeatAvailable, lockStaffRoleChanges, LeadershipSeatError } from './leadershipSeats.js';
import { invitationDeliveryStatus } from './invitations.service.js';
import { invalidateUserSessionCache } from '../../middleware/auth.js';
import { parseSalaryPaymentDay } from './salaryPaymentDay.js';

let cachedRoles: { id: string; name: string }[] | null = null;
let rolesCachedAt = 0;

export class LowerClassTeacherRoleError extends Error {
  readonly code = 'LOWER_CLASS_TEACHER_ROLE_CONFLICT';
}

export class StaffService {
  static async getAllRoles() {
    const now = Date.now();
    if (cachedRoles && (now - rolesCachedAt < 600000)) { // 10 minutes cache
      return cachedRoles;
    }
    const rolesList = await db.select({ id: roles.id, name: roles.name }).from(roles).orderBy(desc(roles.createdAt));
    cachedRoles = rolesList;
    rolesCachedAt = now;
    return rolesList;
  }

  static async getAllStaff() {
    const [staffList, invitationList, allUserSubjects, allInvSubjects, allAssignedClasses] = await Promise.all([
      db
        .select({
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          middleName: users.middleName,
          lastName: users.lastName,
          phoneNumber: users.phoneNumber,
          nationalId: users.nationalId,
          address: users.address,
          tscNumber: users.tscNumber,
          dateOfEmployment: users.dateOfEmployment,
          salaryAmount: users.salaryAmount,
          salaryPaymentDay: users.salaryPaymentDay,
          isActive: users.isActive,
          twoFactorResetRequired: users.twoFactorResetRequired,
          lastLoginAt: users.lastLoginAt,
          roleId: users.roleId,
          roleName: roles.name,
        })
        .from(users)
        .innerJoin(roles, eq(users.roleId, roles.id))
        .orderBy(desc(users.createdAt)),

      db
        .select({
          id: invitations.id,
          email: invitations.email,
          firstName: invitations.firstName,
          middleName: invitations.middleName,
          lastName: invitations.lastName,
          phoneNumber: invitations.phoneNumber,
          nationalId: invitations.nationalId,
          address: invitations.address,
          tscNumber: invitations.tscNumber,
          dateOfEmployment: sql<Date | null>`null`.as('dateOfEmployment'),
          salaryAmount: invitations.salaryAmount,
          salaryPaymentDay: invitations.salaryPaymentDay,
          isActive: sql<boolean>`false`.as('isActive'),
          twoFactorResetRequired: sql<boolean>`false`.as('twoFactorResetRequired'),
          lastLoginAt: sql<Date | null>`null`.as('lastLoginAt'),
          roleId: invitations.roleId,
          roleName: roles.name,
          invitationStatus: invitations.status,
          emailDeliveryStatus: invitations.emailDeliveryStatus,
          updatedAt: invitations.updatedAt,
          expiresAt: invitations.expiresAt,
          createdAt: invitations.createdAt,
        })
        .from(invitations)
        .innerJoin(roles, eq(invitations.roleId, roles.id))
        .where(ne(invitations.status, 'ACCEPTED'))
        .orderBy(desc(invitations.createdAt)),

      db
        .select({
          userId: userSubjects.userId,
          subjectId: subjects.id,
          subjectName: subjects.name,
          subjectCode: subjects.code,
        })
        .from(userSubjects)
        .innerJoin(subjects, eq(userSubjects.subjectId, subjects.id)),

      db
        .select({
          invitationId: invitationSubjects.invitationId,
          subjectId: subjects.id,
          subjectName: subjects.name,
          subjectCode: subjects.code,
        })
        .from(invitationSubjects)
        .innerJoin(subjects, eq(invitationSubjects.subjectId, subjects.id)),

      db
        .select({
          id: classes.id,
          name: classes.name,
          classTeacherId: classes.classTeacherId,
        })
        .from(classes)
        .where(and(isNotNull(classes.classTeacherId), isNull(classes.deletedAt))),
    ]);

    // Group user subjects by userId
    const userSubMap = new Map<string, { id: string; name: string; code: string }[]>();
    for (const us of allUserSubjects) {
      if (!userSubMap.has(us.userId)) userSubMap.set(us.userId, []);
      userSubMap.get(us.userId)!.push({ id: us.subjectId, name: us.subjectName, code: us.subjectCode });
    }

    // Group invitation subjects by invitationId
    const invSubMap = new Map<string, { id: string; name: string; code: string }[]>();
    for (const isub of allInvSubjects) {
      if (!invSubMap.has(isub.invitationId)) invSubMap.set(isub.invitationId, []);
      invSubMap.get(isub.invitationId)!.push({ id: isub.subjectId, name: isub.subjectName, code: isub.subjectCode });
    }

    // Group classes by classTeacherId
    const classTeacherMap = new Map<string, { id: string; name: string }[]>();
    for (const c of allAssignedClasses) {
      if (c.classTeacherId) {
        if (!classTeacherMap.has(c.classTeacherId)) classTeacherMap.set(c.classTeacherId, []);
        classTeacherMap.get(c.classTeacherId)!.push({ id: c.id, name: c.name });
      }
    }

    // Map both lists to a unified format
    const unifiedStaff = [
      ...staffList.map(s => ({
        ...s,
        isInvitation: false,
        invitationStatus: null,
        qualifiedSubjects: userSubMap.get(s.id) || [],
        assignedSubjects: userSubMap.get(s.id) || [],
        classTeacherFor: classTeacherMap.get(s.id) || [],
      })),
      ...invitationList.map(i => {
        const isExpired = i.invitationStatus === 'PENDING' && i.expiresAt && new Date() > new Date(i.expiresAt);
        return {
          ...i,
          isInvitation: true,
          invitationStatus: isExpired ? 'EXPIRED' : i.invitationStatus,
          emailDeliveryStatus: invitationDeliveryStatus(i),
          qualifiedSubjects: invSubMap.get(i.id) || [],
          assignedSubjects: invSubMap.get(i.id) || [],
          classTeacherFor: [],
        };
      })
    ];

    return unifiedStaff;
  }

  static async updateStaff(id: string, data: any) {
    const updateData: any = {
      firstName: data.firstName,
      lastName: data.lastName,
      middleName: data.middleName === undefined ? undefined : data.middleName || null,
      phoneNumber: data.phoneNumber,
      nationalId: data.nationalId,
      address: data.address === undefined ? undefined : data.address || null,
      tscNumber: data.tscNumber === undefined ? undefined : data.tscNumber?.trim() || null,
      roleId: data.roleId,
      tokenVersion: sql`CASE WHEN ${users.roleId} <> ${data.roleId || sql`${users.roleId}`} OR ${users.email} <> ${data.email?.toLowerCase() || sql`${users.email}`} THEN ${users.tokenVersion} + 1 ELSE ${users.tokenVersion} END`,
      salaryAmount: data.salaryAmount === undefined ? undefined : data.salaryAmount ? data.salaryAmount.toString() : null,
      salaryPaymentDay: parseSalaryPaymentDay(data.salaryPaymentDay),
      dateOfEmployment: data.dateOfEmployment === undefined ? undefined : data.dateOfEmployment ? new Date(data.dateOfEmployment) : null,
      updatedAt: new Date(),
    };
    
    if (data.email) {
      updateData.email = data.email.toLowerCase();
    }

    const updatedStaff = await db.transaction(async (tx) => {
      await lockStaffRoleChanges(tx);
      const [current] = await tx.select({ roleId: users.roleId, roleName: roles.name })
        .from(users).innerJoin(roles, eq(roles.id, users.roleId))
        .where(and(eq(users.id, id), isNull(users.deletedAt))).for('update', { of: users });
      if (!current) return [];
      if (data.roleId && data.roleId !== current.roleId) {
        const [role] = await tx.select({ id: roles.id, name: roles.name }).from(roles)
          .where(and(eq(roles.id, data.roleId), isNull(roles.deletedAt)));
        if (!role) throw new Error('Invalid Role ID');
        if (current.roleName === 'HEAD_TEACHER') {
          const [replacement] = await tx.select({ id: users.id }).from(users)
            .where(and(eq(users.roleId, current.roleId), ne(users.id, id), eq(users.isActive, true), isNull(users.deletedAt)))
            .limit(1);
          if (!replacement) throw new LeadershipSeatError('The school must retain an active Head Teacher. The sole Head Teacher can only be changed through a role handover.');
        }
        const targetSeat = leadershipSeat(role.name);
        if (targetSeat) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`class-teacher:${id}`}, 0))`);
          const lowerClasses = await tx
            .select({ id: classes.id, name: classes.name })
            .from(classes)
            .where(
              and(
                eq(classes.classTeacherId, id),
                isNull(classes.deletedAt),
                inArray(classes.levelCategory, ['PPE', 'LOWER_PRIMARY']),
              ),
            );
          if (lowerClasses.length > 0) {
            const classNames = lowerClasses.map((c) => c.name).join(', ');
            throw new LowerClassTeacherRoleError(
              `Cannot assign the ${targetSeat} role while this teacher is the Class Teacher of ${classNames}. Reassign ${classNames} first — special/administrative roles can only be Class Teachers for Grades 4–9.`,
            );
          }
        }
        await assertLeadershipSeatAvailable(tx, role, { userId: id });
      }

      const updated = await tx.update(users).set(updateData).where(eq(users.id, id)).returning();
      if (Array.isArray(data.subjectIds)) {
        await tx.delete(userSubjects).where(eq(userSubjects.userId, id));
        if (data.subjectIds.length > 0) {
          await tx.insert(userSubjects).values(
            [...new Set<string>(data.subjectIds)].map((subjectId) => ({ userId: id, subjectId })),
          );
        }
      }
      return updated;
    });
    invalidateUserSessionCache(id);

    if (!updatedStaff[0]) return undefined;
    const { passwordHash, twoFactorOtp, twoFactorExpiresAt, ...publicStaff } = updatedStaff[0];
    return publicStaff;
  }

  static async toggleStatus(id: string, isActive: boolean) {
    if (!isActive) {
      // Check if user is currently assigned as class teacher
      const assignedClasses = await db
        .select({ id: classes.id, name: classes.name })
        .from(classes)
        .where(and(eq(classes.classTeacherId, id), isNull(classes.deletedAt)));

      if (assignedClasses.length > 0) {
        const classNames = assignedClasses.map(c => c.name).join(', ');
        const error: any = new Error(
          `Cannot deactivate staff member. This teacher is currently assigned as the Class Teacher for ${classNames}. Please contact the Deputy Head Teacher to unassign or reassign them before deactivating.`
        );
        error.code = 'CANNOT_DEACTIVATE_CLASS_TEACHER';
        error.assignedClasses = assignedClasses;
        throw error;
      }
    }

    const updatedStaff = await db.transaction(async (tx) => {
      await lockStaffRoleChanges(tx);
      const [current] = await tx.select({ roleId: users.roleId, roleName: roles.name, isActive: users.isActive })
        .from(users).innerJoin(roles, eq(roles.id, users.roleId))
        .where(and(eq(users.id, id), isNull(users.deletedAt))).for('update', { of: users });
      if (!current) return [];
      if (isActive && !current.isActive) {
        await assertLeadershipSeatAvailable(tx, { id: current.roleId, name: current.roleName }, { userId: id });
      }
      if (!isActive && current.isActive && current.roleName === 'HEAD_TEACHER') {
        const [other] = await tx.select({ id: users.id }).from(users)
          .where(and(eq(users.roleId, current.roleId), ne(users.id, id), eq(users.isActive, true), isNull(users.deletedAt)))
          .limit(1);
        if (!other) throw new LeadershipSeatError('The sole active Head Teacher cannot be deactivated.');
      }
      return tx.update(users).set({
        isActive,
        tokenVersion: sql`${users.tokenVersion} + 1`,
        updatedAt: new Date(),
      }).where(eq(users.id, id)).returning();
    });

    invalidateUserSessionCache(id);
    if (!updatedStaff[0]) return undefined;
    const { passwordHash, twoFactorOtp, twoFactorExpiresAt, ...publicStaff } = updatedStaff[0];
    return publicStaff;
  }

  static async resetPassword(id: string) {
    const defaultPassword = 'Password123!';
    const passwordHash = await argon2.hash(defaultPassword);
    await db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, id));
    return defaultPassword;
  }
}

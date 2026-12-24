import { db } from '../../config/db.js';
import { invalidateUserSessionCache } from '../../middleware/auth.js';
import {
  teacherLeaveRequests,
  teacherSubjectAllocations,
  userSubjects,
  leadershipSeat,
  users,
  classes,
  roles,
  systemSettings,
  invigilatorAllocations,
  examSessions,
  examinations,
  subjects,
  eq,
  and,
  ne,
  gte,
  lte,
  isNull,
  desc,
  inArray,
  sql,
} from '@school/shared';

function computeEffectiveEndDate(startDate: string, endDate?: string, duration?: string): string {
  if (endDate && endDate > startDate) return endDate;
  const match = typeof duration === 'string' ? duration.trim().match(/^(\d+)\s*days?$/i) : null;
  const days = match ? parseInt(match[1], 10) : 0;
  if (Number.isFinite(days) && days >= 1) {
    const parsed = new Date(`${startDate}T00:00:00.000Z`);
    if (Number.isFinite(parsed.getTime())) {
      parsed.setUTCDate(parsed.getUTCDate() + days);
      return parsed.toISOString().slice(0, 10);
    }
  }
  return startDate;
}

const isLowerLevel = (level?: string | null) => level === 'PPE' || level === 'LOWER_PRIMARY';
const isUpperLevel = (level?: string | null) => level === 'UPPER_PRIMARY' || level === 'JUNIOR';

export class LeaveRequestsService {
  static async getFormData() {
    const [settings] = await db
      .select({ currentAcademicYear: systemSettings.currentAcademicYear })
      .from(systemSettings)
      .limit(1);
    const activeAcademicYear = settings?.currentAcademicYear || new Date().getFullYear();

    // 1. Fetch active teachers and staff with their roles
    const teachersList = await db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        phoneNumber: users.phoneNumber,
        roleId: users.roleId,
        roleName: roles.name,
      })
      .from(users)
      .leftJoin(roles, eq(users.roleId, roles.id))
      .where(and(eq(users.isActive, true), isNull(users.deletedAt)))
      .orderBy(users.firstName, users.lastName);

    // 2. Fetch all classes with assigned class teacher details
    const classesList = await db
      .select({
        id: classes.id,
        name: classes.name,
        levelCategory: classes.levelCategory,
        classTeacherId: classes.classTeacherId,
        classTeacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          phoneNumber: users.phoneNumber,
        },
      })
      .from(classes)
      .leftJoin(users, eq(classes.classTeacherId, users.id))
      .where(isNull(classes.deletedAt))
      .orderBy(classes.numericOrder);

    // 3. Identify upper (Grades 4-9 timetable pool) vs lower (PP/Grades 1-3) teachers
    //    and non-teaching BURSAR/SECRETARY accounts (no allocated/qualified subjects)
    const [activeAllocations, qualifiedSubjectRows] = await Promise.all([
      db
        .select({
          teacherId: teacherSubjectAllocations.teacherId,
          levelCategory: classes.levelCategory,
        })
        .from(teacherSubjectAllocations)
        .innerJoin(classes, eq(teacherSubjectAllocations.classId, classes.id))
        .where(
          and(
            eq(teacherSubjectAllocations.academicYear, activeAcademicYear),
            isNull(teacherSubjectAllocations.deletedAt),
            isNull(classes.deletedAt)
          )
        ),
      db.select({ userId: userSubjects.userId }).from(userSubjects),
    ]);

    const upperTeacherSet = new Set<string>();
    const lowerTeacherSet = new Set<string>();
    const hasTeachingSubjectsSet = new Set<string>(qualifiedSubjectRows.map((row) => row.userId));
    for (const alloc of activeAllocations) {
      hasTeachingSubjectsSet.add(alloc.teacherId);
      if (isUpperLevel(alloc.levelCategory)) upperTeacherSet.add(alloc.teacherId);
      if (isLowerLevel(alloc.levelCategory)) lowerTeacherSet.add(alloc.teacherId);
    }
    for (const cls of classesList) {
      if (!cls.classTeacherId) continue;
      if (isLowerLevel(cls.levelCategory)) lowerTeacherSet.add(cls.classTeacherId);
      if (isUpperLevel(cls.levelCategory)) upperTeacherSet.add(cls.classTeacherId);
    }

    const nonTeachingStaffIds = teachersList
      .filter(
        (t) =>
          (t.roleName === 'BURSAR' || t.roleName === 'SECRETARY') &&
          !hasTeachingSubjectsSet.has(t.id)
      )
      .map((t) => t.id);

    return {
      teachers: teachersList,
      classes: classesList,
      upperTeachingTeacherIds: [...upperTeacherSet],
      lowerTeachingTeacherIds: [...lowerTeacherSet],
      nonTeachingStaffIds,
    };
  }

  static async getLeaveRequests() {
    const list = await db
      .select({
        request: teacherLeaveRequests,
        teacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(teacherLeaveRequests)
      .innerJoin(users, eq(teacherLeaveRequests.teacherId, users.id))
      .where(isNull(teacherLeaveRequests.deletedAt))
      .orderBy(desc(teacherLeaveRequests.createdAt));

    // Fetch teachers and classes to map standing-in teachers and class teacher assignments
    const [allUsers, allClasses] = await Promise.all([
      db.select({ id: users.id, firstName: users.firstName, lastName: users.lastName }).from(users),
      db.select({ id: classes.id, name: classes.name, classTeacherId: classes.classTeacherId }).from(classes).where(isNull(classes.deletedAt)),
    ]);
    const usersMap = new Map(allUsers.map((u) => [u.id, u]));
    const classTeacherMap = new Map<string, { id: string; name: string }>();
    for (const c of allClasses) {
      if (c.classTeacherId) {
        classTeacherMap.set(c.classTeacherId, { id: c.id, name: c.name });
      }
    }

    return list.map((item) => {
      let parsedNotes: any = {};
      try {
        if (item.request.notes && item.request.notes.startsWith('{')) {
          parsedNotes = JSON.parse(item.request.notes);
        }
      } catch (e) {}

      const standingInId = (item.request as any).standingInTeacherId || parsedNotes.standingInTeacherId;
      const standingInTeacher = standingInId ? usersMap.get(standingInId) : null;
      const isReturned = Boolean(parsedNotes.isReturned);
      const returnedAt = parsedNotes.returnedAt || null;
      const classTeacherOf = classTeacherMap.get(item.teacher.id) || null;

      return {
        ...item,
        standingInTeacher,
        departureTime: (item.request as any).departureTime || parsedNotes.departureTime || '08:00 AM',
        duration: (item.request as any).duration || parsedNotes.duration || '1 day',
        reasons: parsedNotes.reasons || [item.request.reason],
        deputyReason: (item.request as any).deputyReason || parsedNotes.deputyReason || 'Approved',
        isReturned,
        returnedAt,
        classTeacherOf,
      };
    });
  }

  static async createLeaveRequest(data: {
    teacherId: string;
    leaveType?: string;
    startDate: string;
    endDate?: string;
    departureTime?: string;
    duration?: string;
    standingInTeacherId?: string;
    reason: string;
    reasons?: string[];
    deputyReason?: string;
    notes?: string;
  }, createdById: string) {
    const [targetTeacher] = await db
      .select({
        firstName: users.firstName,
        lastName: users.lastName,
        roleName: roles.name,
      })
      .from(users)
      .leftJoin(roles, eq(users.roleId, roles.id))
      .where(and(eq(users.id, data.teacherId), eq(users.isActive, true), isNull(users.deletedAt)))
      .limit(1);
    if (!targetTeacher) {
      throw new Error('Selected teacher not found.');
    }
    const targetSeat = leadershipSeat(targetTeacher.roleName);
    if (targetSeat) {
      const targetTeacherName = `${targetTeacher.firstName} ${targetTeacher.lastName}`.trim();
      throw new Error(
        `${targetTeacherName} (${targetSeat}) cannot be placed on a teacher leave-out sheet. Leave-out sheets apply to teaching staff only.`
      );
    }

    if (data.standingInTeacherId) {
      if (data.standingInTeacherId === data.teacherId) {
        throw new Error('The teacher going on leave cannot be their own substitute.');
      }

      const [standIn] = await db
        .select({
          firstName: users.firstName,
          lastName: users.lastName,
          roleName: roles.name,
        })
        .from(users)
        .leftJoin(roles, eq(users.roleId, roles.id))
        .where(eq(users.id, data.standingInTeacherId))
        .limit(1);
      const standInName = standIn ? `${standIn.firstName} ${standIn.lastName}`.trim() : 'This teacher';

      // Rule A: Existing Class Teachers cannot stand in for another class
      const [existingStandInClass] = await db
        .select({ id: classes.id, name: classes.name })
        .from(classes)
        .where(and(eq(classes.classTeacherId, data.standingInTeacherId), isNull(classes.deletedAt)))
        .limit(1);
      if (existingStandInClass) {
        throw new Error(
          `${standInName} is already the Class Teacher of ${existingStandInClass.name} and cannot stand in for another class.`
        );
      }

      const [settings] = await db
        .select({ currentAcademicYear: systemSettings.currentAcademicYear })
        .from(systemSettings)
        .limit(1);
      const activeAcademicYear = settings?.currentAcademicYear || new Date().getFullYear();

      // Rule B: BURSAR and SECRETARY are only eligible if they have teaching subjects
      if (standIn?.roleName === 'BURSAR' || standIn?.roleName === 'SECRETARY') {
        const [qualifiedSubj, activeAlloc] = await Promise.all([
          db
            .select({ userId: userSubjects.userId })
            .from(userSubjects)
            .where(eq(userSubjects.userId, data.standingInTeacherId))
            .limit(1),
          db
            .select({ id: teacherSubjectAllocations.id })
            .from(teacherSubjectAllocations)
            .where(
              and(
                eq(teacherSubjectAllocations.teacherId, data.standingInTeacherId),
                eq(teacherSubjectAllocations.academicYear, activeAcademicYear),
                isNull(teacherSubjectAllocations.deletedAt)
              )
            )
            .limit(1),
        ]);
        if (qualifiedSubj.length === 0 && activeAlloc.length === 0) {
          throw new Error(
            `${standInName} (${standIn.roleName}) has no allocated teaching subjects and cannot stand in as a Class Teacher.`
          );
        }
      }

      const [targetClass] = await db
        .select({
          id: classes.id,
          name: classes.name,
          levelCategory: classes.levelCategory,
        })
        .from(classes)
        .where(and(eq(classes.classTeacherId, data.teacherId), isNull(classes.deletedAt)))
        .limit(1);

      if (targetClass) {
        if (isLowerLevel(targetClass.levelCategory)) {
          // Rule C: Grades 4-9 timetable teachers cannot cover Pre-Primary or Lower Primary classes
          const upperAllocs = await db
            .select({ className: classes.name })
            .from(teacherSubjectAllocations)
            .innerJoin(classes, eq(teacherSubjectAllocations.classId, classes.id))
            .where(
              and(
                eq(teacherSubjectAllocations.teacherId, data.standingInTeacherId),
                eq(teacherSubjectAllocations.academicYear, activeAcademicYear),
                isNull(teacherSubjectAllocations.deletedAt),
                isNull(classes.deletedAt),
                inArray(classes.levelCategory, ['UPPER_PRIMARY', 'JUNIOR'])
              )
            );
          if (upperAllocs.length > 0) {
            const classNames = [...new Set(upperAllocs.map((a) => a.className))].join(', ');
            throw new Error(
              `${standInName} is scheduled on the Grades 4–9 timetable (${classNames}) and cannot stand in for ${targetClass.name}. Select a teacher who does not teach Upper Primary or Junior School classes.`
            );
          }
        } else if (isUpperLevel(targetClass.levelCategory)) {
          // Rule D: Pre-Primary / Lower Primary teachers cannot cover Grades 4-9
          const [lowerClasses, lowerAllocs] = await Promise.all([
            db
              .select({ name: classes.name })
              .from(classes)
              .where(
                and(
                  eq(classes.classTeacherId, data.standingInTeacherId),
                  inArray(classes.levelCategory, ['PPE', 'LOWER_PRIMARY']),
                  isNull(classes.deletedAt)
                )
              ),
            db
              .select({ className: classes.name })
              .from(teacherSubjectAllocations)
              .innerJoin(classes, eq(teacherSubjectAllocations.classId, classes.id))
              .where(
                and(
                  eq(teacherSubjectAllocations.teacherId, data.standingInTeacherId),
                  eq(teacherSubjectAllocations.academicYear, activeAcademicYear),
                  isNull(teacherSubjectAllocations.deletedAt),
                  isNull(classes.deletedAt),
                  inArray(classes.levelCategory, ['PPE', 'LOWER_PRIMARY'])
                )
              ),
          ]);
          const lowerClassNames = [
            ...new Set([
              ...lowerClasses.map((c) => c.name),
              ...lowerAllocs.map((a) => a.className),
            ]),
          ];
          if (lowerClassNames.length > 0) {
            throw new Error(
              `${standInName} teaches Pre-Primary/Lower Primary (${lowerClassNames.join(', ')}) and cannot stand in for ${targetClass.name}. Select an Upper Primary or Junior School teacher.`
            );
          }
        }
      }
    }

    const reasonsList = data.reasons && data.reasons.length > 0
      ? data.reasons.filter(Boolean)
      : [data.reason];

    const notesPayload = JSON.stringify({
      departureTime: data.departureTime || '08:00 AM',
      duration: data.duration || '1 day',
      standingInTeacherId: data.standingInTeacherId || null,
      reasons: reasonsList,
      deputyReason: data.deputyReason || 'Approved',
      customNotes: data.notes || '',
    });

    const effectiveEndDate = computeEffectiveEndDate(data.startDate, data.endDate, data.duration);

    const [created] = await db
      .insert(teacherLeaveRequests)
      .values({
        teacherId: data.teacherId,
        leaveType: data.leaveType || 'PERSONAL',
        startDate: data.startDate,
        endDate: effectiveEndDate,
        reason: reasonsList.join('; '),
        notes: notesPayload,
        status: 'APPROVED', // Deputy recording or approving leave
        approvedById: createdById,
        approvedAt: new Date(),
      })
      .returning();

    const invigilationConflicts = await db
      .select({
        examId: examinations.id,
        examTitle: examinations.title,
        className: classes.name,
        subjectName: subjects.name,
        sessionDate: examSessions.sessionDate,
        sessionTime: examSessions.sessionTime,
      })
      .from(invigilatorAllocations)
      .innerJoin(examSessions, eq(invigilatorAllocations.examSessionId, examSessions.id))
      .innerJoin(examinations, eq(examSessions.examId, examinations.id))
      .innerJoin(subjects, eq(examSessions.subjectId, subjects.id))
      .innerJoin(classes, eq(invigilatorAllocations.classId, classes.id))
      .where(
        and(
          eq(invigilatorAllocations.teacherId, data.teacherId),
          isNull(invigilatorAllocations.deletedAt),
          isNull(examSessions.deletedAt),
          isNull(examinations.deletedAt),
          ne(examinations.status, 'LOCKED'),
          gte(examSessions.sessionDate, data.startDate),
          lte(examSessions.sessionDate, effectiveEndDate),
        )
      )
      .orderBy(examSessions.sessionDate, examSessions.sessionTime);

    invalidateUserSessionCache(data.teacherId);
    return { ...created, invigilationConflicts };
  }

  static async updateLeaveStatus(id: string, status: 'APPROVED' | 'REJECTED', approvedById: string, notes?: string) {
    const [updated] = await db
      .update(teacherLeaveRequests)
      .set({
        status,
        approvedById,
        approvedAt: new Date(),
        notes,
        updatedAt: new Date(),
      })
      .where(eq(teacherLeaveRequests.id, id))
      .returning();

    if (updated?.teacherId) invalidateUserSessionCache(updated.teacherId);
    return updated;
  }

  static async markReportedBack(id: string, reportedById: string) {
    const [request] = await db
      .select()
      .from(teacherLeaveRequests)
      .where(eq(teacherLeaveRequests.id, id));

    if (!request) throw new Error('Leave request not found');

    let parsedNotes: any = {};
    try {
      if (request.notes && request.notes.startsWith('{')) {
        parsedNotes = JSON.parse(request.notes);
      }
    } catch (e) {}

    parsedNotes.isReturned = true;
    parsedNotes.returnedAt = new Date().toISOString();
    parsedNotes.returnedRecordedById = reportedById;

    const [updated] = await db
      .update(teacherLeaveRequests)
      .set({
        notes: JSON.stringify(parsedNotes),
        updatedAt: new Date(),
      })
      .where(eq(teacherLeaveRequests.id, id))
      .returning();

    if (updated?.teacherId) invalidateUserSessionCache(updated.teacherId);
    return updated;
  }

  static async getActiveLeaveIdForTeacher(userId: string, reader: Pick<typeof db, 'select'> = db): Promise<string | null> {
    const rows = await reader
      .select({ id: teacherLeaveRequests.id, notes: teacherLeaveRequests.notes })
      .from(teacherLeaveRequests)
      .where(
        and(
          eq(teacherLeaveRequests.teacherId, userId),
          eq(teacherLeaveRequests.status, 'APPROVED'),
          sql`${teacherLeaveRequests.startDate} <= (now() AT TIME ZONE 'Africa/Nairobi')::date`,
          isNull(teacherLeaveRequests.deletedAt),
        )
      )
      .orderBy(desc(teacherLeaveRequests.createdAt));

    for (const row of rows) {
      let parsedNotes: any = {};
      try {
        if (row.notes && row.notes.startsWith('{')) parsedNotes = JSON.parse(row.notes);
      } catch {
        parsedNotes = {};
      }
      if (!parsedNotes || parsedNotes.isReturned !== true) {
        return row.id;
      }
    }
    return null;
  }

  static async getActiveLeaveForTeacher(userId: string) {
    const activeId = await this.getActiveLeaveIdForTeacher(userId);
    if (!activeId) return null;
    return this.getLeaveSlipPrintData(activeId);
  }

  static async getActiveStandInDelegationsForTeacher(userId: string, reader: Pick<typeof db, 'select'> = db) {
    const approvedRequests = await reader
      .select({
        request: teacherLeaveRequests,
        originalTeacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
        },
      })
      .from(teacherLeaveRequests)
      .innerJoin(users, eq(teacherLeaveRequests.teacherId, users.id))
      .where(
        and(
          eq(teacherLeaveRequests.status, 'APPROVED'),
          sql`${teacherLeaveRequests.startDate} <= (now() AT TIME ZONE 'Africa/Nairobi')::date`,
          isNull(teacherLeaveRequests.deletedAt)
        )
      )
      .orderBy(desc(teacherLeaveRequests.createdAt));

    const candidates = approvedRequests.flatMap(item => {
      let notes: any = {};
      try { notes = JSON.parse(item.request.notes || '{}'); } catch { return []; }
      if (!notes || typeof notes !== 'object' || Array.isArray(notes)) return [];
      return notes.standingInTeacherId === userId && !notes.isReturned ? [{ item, notes }] : [];
    });
    const assignedClasses = candidates.length ? await reader.select().from(classes)
      .where(and(inArray(classes.classTeacherId, candidates.map(({ item }) => item.originalTeacher.id)), isNull(classes.deletedAt))) : [];
    const classesByTeacher = new Map<string, typeof assignedClasses[number]>();
    for (const cls of assignedClasses) if (cls.classTeacherId && !classesByTeacher.has(cls.classTeacherId)) classesByTeacher.set(cls.classTeacherId, cls);
    const seenClassIds = new Set<string>();
    const delegations: Array<{
      assignedClass: typeof assignedClasses[number];
      originalTeacher: { id: string; firstName: string; lastName: string };
      leaveRequestId: string;
      departureTime: any;
      duration: any;
    }> = [];
    for (const { item, notes } of candidates) {
      const assignedClass = classesByTeacher.get(item.originalTeacher.id);
      if (assignedClass && !seenClassIds.has(assignedClass.id)) {
        seenClassIds.add(assignedClass.id);
        delegations.push({
          assignedClass,
          originalTeacher: item.originalTeacher,
          leaveRequestId: item.request.id,
          departureTime: notes.departureTime,
          duration: notes.duration,
        });
      }
    }
    return delegations;
  }

  static async getActiveStandInDelegationForTeacher(userId: string, reader: Pick<typeof db, 'select'> = db) {
    const delegations = await this.getActiveStandInDelegationsForTeacher(userId, reader);
    return delegations[0] ?? null;
  }

  static async isEffectiveClassTeacher(userId: string, classId: string, reader: Pick<typeof db, 'select'> = db): Promise<boolean> {
    const [cls] = await reader
      .select()
      .from(classes)
      .where(and(eq(classes.id, classId), isNull(classes.deletedAt)));

    if (!cls) return false;
    if (cls.classTeacherId === userId) {
      return !(await this.getActiveLeaveIdForTeacher(userId, reader));
    }

    const delegations = await this.getActiveStandInDelegationsForTeacher(userId, reader);
    return delegations.some((d) => d.assignedClass.id === classId);
  }

  static async getLeaveSlipPrintData(id: string) {
    const [request] = await db
      .select({
        leave: teacherLeaveRequests,
        teacher: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        },
      })
      .from(teacherLeaveRequests)
      .innerJoin(users, eq(teacherLeaveRequests.teacherId, users.id))
      .where(eq(teacherLeaveRequests.id, id));

    if (!request) throw new Error('Leave request not found');

    let parsedNotes: any = {};
    try {
      if (request.leave.notes && request.leave.notes.startsWith('{')) {
        parsedNotes = JSON.parse(request.leave.notes);
      }
    } catch (e) {}

    let standingInTeacher: any = null;
    const standingInId = (request.leave as any).standingInTeacherId || parsedNotes.standingInTeacherId;
    if (standingInId) {
      const [st] = await db
        .select({
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          phoneNumber: users.phoneNumber,
        })
        .from(users)
        .where(eq(users.id, standingInId));
      standingInTeacher = st || null;
    }

    // Check if teacher is class teacher of any class
    const [assignedClass] = await db
      .select({ id: classes.id, name: classes.name })
      .from(classes)
      .where(and(eq(classes.classTeacherId, request.teacher.id), isNull(classes.deletedAt)));

    const [settings] = await db.select().from(systemSettings).limit(1);

    const reasons = parsedNotes.reasons && parsedNotes.reasons.length > 0
      ? parsedNotes.reasons
      : [request.leave.reason];

    const departureTime = (request.leave as any).departureTime || parsedNotes.departureTime || '08:00 AM';
    const duration = (request.leave as any).duration || parsedNotes.duration || '1 day';
    const deputyReason = (request.leave as any).deputyReason || parsedNotes.deputyReason || 'Approved';

    const requestData = {
      ...request.leave,
      departureTime,
      duration,
      reasons,
      deputyReason,
    };

    return {
      leave: request.leave,
      request: requestData,
      teacher: request.teacher,
      standingInTeacher,
      departureTime,
      duration,
      reasons,
      deputyReason,
      isReturned: Boolean(parsedNotes.isReturned),
      returnedAt: parsedNotes.returnedAt || null,
      classTeacherOf: assignedClass || null,
      settings: settings || {
        schoolName: 'Eldoret Muslim Academy',
        postalAddress: 'P.O BOX 5080-30100',
        city: 'ELDORET.',
      },
    };
  }
}

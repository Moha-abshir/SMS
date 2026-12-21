import { enqueueStaffNotification } from '../notifications/notifications.triggers.js';
import { db } from '../../config/db.js';
import { attendanceRegisters, attendanceRecords, students, guardians, classes, users, absenceSmsLogs, systemSettings, sql, eq, inArray, isNull, and, desc, lte } from '@school/shared';
import { recordedAttendance, summarizeAttendance } from './recordedAttendance.js';
import { SmsService } from '../../services/sms.service.js';

const schoolDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());

export class AttendanceService {
  static async getSchoolWideAttendance(targetDate?: string) {
    const dateStr = targetDate || schoolDate();

    // 1. Fetch all classes ordered with assigned class teacher
    const totalClasses = await db
      .select({
        class: classes,
        classTeacher: {
          firstName: users.firstName,
          lastName: users.lastName,
        },
      })
      .from(classes)
      .leftJoin(users, and(eq(classes.classTeacherId, users.id), isNull(users.deletedAt)))
      .where(isNull(classes.deletedAt))
      .orderBy(classes.numericOrder);

    // 2. Fetch all active students count per class
    const allActiveStudents = await db
      .select({
        id: students.id,
        classId: students.classId,
      })
      .from(students)
      .where(and(eq(students.status, 'ACTIVE'), isNull(students.deletedAt), lte(students.admissionDate, dateStr)));

    // 3. Fetch all class registers for the date with submitted teacher details
    const registers = await db
      .select({
        register: attendanceRegisters,
        class: classes,
        takenByUser: {
          firstName: users.firstName,
          lastName: users.lastName,
        },
      })
      .from(attendanceRegisters)
      .innerJoin(classes, eq(attendanceRegisters.classId, classes.id))
      .leftJoin(users, eq(attendanceRegisters.takenById, users.id))
      .where(and(eq(attendanceRegisters.date, dateStr), isNull(attendanceRegisters.deletedAt)))
      .orderBy(classes.numericOrder);

    const registerIds = registers.filter((r) => r.register.isSubmitted).map((r) => r.register.id);

    // 4. Fetch all records for these registers
    let records: any[] = [];
    if (registerIds.length > 0) {
      records = await db
        .select({
          record: attendanceRecords,
          student: students,
          guardian: guardians,
          class: classes,
        })
        .from(attendanceRecords)
        .innerJoin(students, eq(attendanceRecords.studentId, students.id))
        .leftJoin(guardians, eq(students.primaryGuardianId, guardians.id))
        .innerJoin(attendanceRegisters, eq(attendanceRecords.registerId, attendanceRegisters.id))
        .innerJoin(classes, eq(attendanceRegisters.classId, classes.id))
        .where(and(inArray(attendanceRecords.registerId, registerIds), isNull(attendanceRecords.deletedAt), lte(students.admissionDate, dateStr)));
    }

    const totalPresent = records.filter((r) => ['PRESENT', 'LATE'].includes(r.record.status)).length;
    const totalAbsentRecords = records.filter((r) => r.record.status === 'ABSENT');

    // Fetch SMS logs and match ONLY logs dispatched for this specific target date
    const smsLogs = await db
      .select()
      .from(absenceSmsLogs)
      .orderBy(desc(absenceSmsLogs.createdAt));

    const absentStudents = totalAbsentRecords.map((r) => {
      const smsSent = smsLogs.find((s) => {
        if (s.studentId !== r.student.id) return false;
        if (!s.sentAt) return false;
        // Format log sentAt to YYYY-MM-DD in school timezone (Africa/Nairobi)
        const logDate = new Date(s.sentAt).toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
        return logDate === dateStr;
      });

      return {
        recordId: r.record.id,
        studentId: r.student.id,
        studentName: `${r.student.firstName} ${r.student.lastName}`,
        assessmentNumber: r.student.assessmentNumber,
        className: r.class.name,
        guardianName: r.guardian?.fullName || 'Parent / Guardian',
        guardianPhone: r.guardian?.phoneNumber || '',
        guardianId: r.guardian?.id || null,
        smsSentStatus: smsSent ? smsSent.status : null,
        remarks: r.record.remarks || null,
      };
    });

    // 5. Group by class summary for read-only oversight
    const classSummaries = totalClasses.map(({ class: c, classTeacher }) => {
      const reg = registers.find((r) => r.class.id === c.id);
      const classRecords = reg ? records.filter((r) => r.class.id === c.id) : [];
      const present = classRecords.filter((r) => ['PRESENT', 'LATE'].includes(r.record.status)).length;
      const absent = classRecords.filter((r) => r.record.status === 'ABSENT').length;
      const enrolledCount = reg?.register.isSubmitted ? new Set(classRecords.map(({ record }) => record.studentId)).size : allActiveStudents.filter((s) => s.classId === c.id).length;
      const teacherName = reg?.takenByUser?.firstName ? `${reg.takenByUser.firstName} ${reg.takenByUser.lastName}`.trim() : null;
      const classTeacherName = classTeacher?.firstName
        ? `${classTeacher.firstName} ${classTeacher.lastName || ''}`.trim()
        : null;

      return {
        classId: c.id,
        className: c.name,
        levelCategory: c.levelCategory,
        numericOrder: c.numericOrder,
        isSubmitted: Boolean(reg?.register?.isSubmitted ?? !!reg),
        submitted: Boolean(reg?.register?.isSubmitted ?? !!reg),
        registerId: reg?.register.id || null,
        totalEnrolled: enrolledCount,
        totalStudents: enrolledCount,
        presentCount: present,
        absentCount: absent,
        submittedAt: reg?.register.updatedAt || reg?.register.createdAt || null,
        submittedByTeacher: teacherName,
        classTeacherName,
      };
    }).sort((a, b) => a.numericOrder - b.numericOrder);

    return {
      date: dateStr,
      totalClassesCount: totalClasses.length,
      registersSubmittedCount: registers.filter((r) => r.register.isSubmitted).length,
      totalPresent,
      totalAbsent: totalAbsentRecords.length,
      absentStudents,
      classSummaries,
    };
  }

  static async getClassRegister(classId: string, targetDate?: string) {
    const dateStr = targetDate || schoolDate();

    const [targetClass] = await db
      .select()
      .from(classes)
      .where(eq(classes.id, classId));

    if (!targetClass) throw new Error('Class not found');

    const [registerData] = await db
      .select({
        register: attendanceRegisters,
        takenByUser: {
          firstName: users.firstName,
          lastName: users.lastName,
        },
      })
      .from(attendanceRegisters)
      .leftJoin(users, eq(attendanceRegisters.takenById, users.id))
      .where(
        and(
          eq(attendanceRegisters.classId, classId),
          eq(attendanceRegisters.date, dateStr),
          isNull(attendanceRegisters.deletedAt)
        )
      );

    const register = registerData?.register;
    const takenByUser = registerData?.takenByUser;

    // Submitted registers keep the original recorded roster. Open registers use
    // the learners admitted by the date of the roll call.
    const existingRecords = register ? await db.select().from(attendanceRecords)
      .where(and(eq(attendanceRecords.registerId, register.id), isNull(attendanceRecords.deletedAt))) : [];
    const recordsMap = new Map(existingRecords.map((record) => [record.studentId, record]));
    const classStudents = await db.select({ student: students, guardian: guardians })
      .from(students).leftJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .where(and(
        lte(students.admissionDate, dateStr),
        register?.isSubmitted
          ? inArray(students.id, [...recordsMap.keys()])
          : and(eq(students.classId, classId), eq(students.status, 'ACTIVE'), isNull(students.deletedAt)),
      ))
      .orderBy(students.firstName, students.lastName);

    const studentRows = classStudents.map((cs) => {
      const rec = recordsMap.get(cs.student.id);
      return {
        studentId: cs.student.id,
        firstName: cs.student.firstName,
        middleName: cs.student.middleName,
        lastName: cs.student.lastName,
        studentName: `${cs.student.firstName} ${cs.student.lastName}`.trim(),
        assessmentNumber: cs.student.assessmentNumber || cs.student.admissionNumber || cs.student.id.slice(0, 8),
        admissionNumber: cs.student.admissionNumber || cs.student.assessmentNumber || cs.student.id.slice(0, 8),
        gender: cs.student.gender,
        guardianName: cs.guardian?.fullName || 'Parent / Guardian',
        guardianPhone: cs.guardian?.phoneNumber || '',
        status: rec?.status || 'PRESENT',
        remarks: rec?.remarks || '',
      };
    });

    const presentCount = studentRows.filter((s) => ['PRESENT', 'LATE'].includes(s.status)).length;
    const absentCount = studentRows.filter((s) => s.status === 'ABSENT').length;

    const records = studentRows.map((s) => ({
      studentId: s.studentId,
      admissionNumber: s.admissionNumber,
      studentName: s.studentName,
      status: s.status,
      remarks: s.remarks,
      gender: s.gender,
      guardianName: s.guardianName,
      guardianPhone: s.guardianPhone,
    }));

    return {
      class: targetClass,
      date: dateStr,
      isSubmitted: Boolean(register?.isSubmitted ?? !!register),
      submitted: Boolean(register?.isSubmitted ?? !!register),
      registerId: register?.id || null,
      submittedBy: takenByUser?.firstName ? `${takenByUser.firstName} ${takenByUser.lastName || ''}`.trim() : null,
      submittedAt: register?.updatedAt || register?.createdAt || null,
      students: studentRows,
      records,
      stats: {
        total: studentRows.length,
        present: presentCount,
        absent: absentCount,
      },
    };
  }

  static async saveClassRegister(
    classId: string,
    dateStr: string,
    records: Array<{ studentId: string; status: 'PRESENT' | 'ABSENT'; remarks?: string }>,
    takenById: string
  ) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || dateStr > schoolDate())
      throw new Error('Choose a valid attendance date on or before today.');

    for (const item of records) {
      if (item.status !== 'PRESENT' && item.status !== 'ABSENT') {
        throw new Error('Attendance status must be PRESENT or ABSENT.');
      }
    }

    return await db.transaction(async (tx) => {
      // New admissions take a foreign-key lock on the class. Serialize that
      // insert with final roster validation and submission.
      await tx.select({ id: classes.id }).from(classes).where(eq(classes.id, classId)).for('update');
      let [register] = await tx
        .select()
        .from(attendanceRegisters)
        .where(
          and(
            eq(attendanceRegisters.classId, classId),
            eq(attendanceRegisters.date, dateStr),
            isNull(attendanceRegisters.deletedAt)
          )
        ).for('update');

      if (register && register.isSubmitted) {
        throw new Error(
          `The attendance register for this class on ${dateStr} has already been submitted and locked. Resubmission is blocked to preserve audit integrity.`
        );
      }

      const ids = new Set(records.map((item) => item.studentId));
      if (ids.size !== records.length) throw new Error('Duplicate learners in attendance submission');
      const roster = await tx.select({ id: students.id }).from(students)
        .where(and(eq(students.classId, classId), eq(students.status, 'ACTIVE'), lte(students.admissionDate, dateStr), isNull(students.deletedAt)));
      const eligible = new Set(roster.map((learner) => learner.id));
      if ([...ids].some((id) => !eligible.has(id))) throw new Error('Attendance includes learners outside this class roster');
      if (ids.size !== eligible.size) throw new Error('The class roster has changed. Reload the register before submitting.');

      if (!register) {
        const [newRegister] = await tx
          .insert(attendanceRegisters)
          .values({
            classId,
            date: dateStr,
            takenById,
            isSubmitted: true,
          })
          .returning();
        register = newRegister;
      } else {
        await tx
          .update(attendanceRegisters)
          .set({
            takenById,
            isSubmitted: true,
            updatedAt: new Date(),
          })
          .where(eq(attendanceRegisters.id, register.id));
      }

      if (records.length) {
        // Keep existing record IDs/audit timestamps, and update all submitted rows in one statement.
        const payload = JSON.stringify(records.map(item => ({
          student_id: item.studentId,
          status: item.status,
          remarks: item.status === 'ABSENT' && typeof item.remarks === 'string'
            ? item.remarks.trim().slice(0, 500) || null
            : null,
        })));
        await tx.execute(sql`
          UPDATE attendance_records AS target
          SET status = source.status::attendance_status, remarks = source.remarks, updated_at = now()
          FROM jsonb_to_recordset(${payload}::jsonb) AS source(student_id uuid, status text, remarks text)
          WHERE target.register_id = ${register.id}::uuid AND target.student_id = source.student_id
        `);
        await tx.execute(sql`
          INSERT INTO attendance_records (register_id, student_id, status, remarks)
          SELECT ${register.id}::uuid, source.student_id, source.status::attendance_status, source.remarks
          FROM jsonb_to_recordset(${payload}::jsonb) AS source(student_id uuid, status text, remarks text)
          WHERE NOT EXISTS (SELECT 1 FROM attendance_records existing
            WHERE existing.register_id = ${register.id}::uuid AND existing.student_id = source.student_id)
        `);
      }

      return {
        registerId: register.id,
        date: dateStr,
        totalRecords: records.length,
        message: 'Class register saved successfully',
      };
    });
  }

  static async notifyAllUnnotifiedAbsent(targetDate?: string, actorId?: string) {
    const data = await this.getSchoolWideAttendance(targetDate);
    const unnotified = data.absentStudents.filter((s) => !s.smsSentStatus || s.smsSentStatus === 'FAILED');

    let notifiedCount = 0;
    const errors: string[] = [];

    for (const student of unnotified) {
      try {
        await this.notifyParentOfAbsence(
          student.studentId,
          student.guardianId,
          student.guardianPhone,
          student.studentName
        );
        notifiedCount++;
      } catch (err: any) {
        errors.push(`Failed to send SMS for ${student.studentName}: ${err.message}`);
      }
    }

    if (actorId && errors.length) {
      await db.transaction((tx) => enqueueStaffNotification(tx, [actorId], {
        key: `attendance-sms-batch:${data.date}`, category: 'communication', title: 'Attendance messages need attention',
        message: `${errors.length} absence SMS ${errors.length === 1 ? 'attempt needs' : 'attempts need'} review.`,
        href: `/attendance?date=${data.date}`,
      }));
    }

    return {
      totalAbsent: data.absentStudents.length,
      unnotifiedCount: unnotified.length,
      notifiedCount,
      errors,
    };
  }

  static async notifyParentOfAbsence(studentId: string, guardianId: string, guardianPhone: string, studentName: string, actorId?: string) {
    const [settings] = await db.select().from(systemSettings).limit(1);
    const schoolName = settings?.schoolName || 'Eldoret Muslim Academy';

    const message = `Dear Parent, your child ${studentName} was marked ABSENT at ${schoolName} today (${new Date().toLocaleDateString('en-KE', { timeZone: 'Africa/Nairobi' })}). Please contact the school if you have any questions.`;

    const smsLog = await SmsService.sendSms(guardianPhone, message, studentId, guardianId, actorId);
    return smsLog;
  }

  static async getClassAttendanceHistory(classId: string) {
    const [targetClass] = await db
      .select()
      .from(classes)
      .where(eq(classes.id, classId));

    if (!targetClass) throw new Error('Class not found');

    const registers = await db
      .select()
      .from(attendanceRegisters)
      .where(and(eq(attendanceRegisters.classId, classId), eq(attendanceRegisters.isSubmitted, true), isNull(attendanceRegisters.deletedAt)))
      .orderBy(desc(attendanceRegisters.date));

    const totalRegisters = registers.length;

    const classStudents = await db
      .select({
        student: students,
        guardian: guardians,
      })
      .from(students)
      .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
      .where(and(eq(students.classId, classId), eq(students.status, 'ACTIVE'), isNull(students.deletedAt)))
      .orderBy(students.firstName, students.lastName);

    const records = await recordedAttendance(classId);
    let totalPossibleAttendances = 0;
    let totalPresentAcrossAll = 0;

    const studentRows = classStudents.map((cs) => {
      const stats = summarizeAttendance(records.get(cs.student.id));
      totalPossibleAttendances += stats.totalDays;
      totalPresentAcrossAll += stats.presentDays;

      return {
        studentId: cs.student.id,
        admissionNumber: cs.student.admissionNumber,
        assessmentNumber: cs.student.assessmentNumber,
        fullName: `${cs.student.firstName} ${cs.student.middleName || ''} ${cs.student.lastName}`.replace(/\s+/g, ' ').trim(),
        gender: cs.student.gender,
        guardianName: cs.guardian.fullName,
        guardianPhone: cs.guardian.phoneNumber,
        stats,
      };
    });

    const overallAttendanceRate =
      totalPossibleAttendances > 0
        ? Math.round((totalPresentAcrossAll / totalPossibleAttendances) * 100)
        : null;

    return {
      class: targetClass,
      totalRegisters,
      overallAttendanceRate,
      students: studentRows,
      recentRegisters: registers.slice(0, 10),
    };
  }
}


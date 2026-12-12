import { and, attendanceRecords, attendanceRegisters, desc, eq, gte, isNull, lte, students } from '@school/shared';
import { db } from '../../config/db.js';

export async function recordedAttendance(
  classId: string,
  filters?: { studentId?: string; startDate?: string; endDate?: string },
) {
  const rows = await db.select({
    studentId: attendanceRecords.studentId,
    date: attendanceRegisters.date,
    status: attendanceRecords.status,
  }).from(attendanceRecords)
    .innerJoin(attendanceRegisters, eq(attendanceRegisters.id, attendanceRecords.registerId))
    .innerJoin(students, eq(students.id, attendanceRecords.studentId))
    .where(and(
      eq(attendanceRegisters.classId, classId),
      eq(attendanceRegisters.isSubmitted, true),
      isNull(attendanceRegisters.deletedAt),
      isNull(attendanceRecords.deletedAt),
      gte(attendanceRegisters.date, students.admissionDate),
      filters?.studentId ? eq(attendanceRecords.studentId, filters.studentId) : undefined,
      filters?.startDate ? gte(attendanceRegisters.date, filters.startDate) : undefined,
      filters?.endDate ? lte(attendanceRegisters.date, filters.endDate) : undefined,
    ))
    .orderBy(attendanceRecords.studentId, attendanceRegisters.date, desc(attendanceRecords.updatedAt), attendanceRecords.id);
  const byStudent = new Map<string, typeof rows>();
  for (const row of rows) {
    const records = byStudent.get(row.studentId) ?? [];
    if (records.at(-1)?.date === row.date) continue;
    records.push(row);
    byStudent.set(row.studentId, records);
  }
  return byStudent;
}

export function summarizeAttendance(records: ReadonlyArray<{ status: string }> = []) {
  const presentDays = records.filter(({ status }) => status === 'PRESENT' || status === 'LATE').length;
  const totalDays = records.length;
  const attendanceRate = totalDays ? Math.round(presentDays / totalDays * 100) : null;
  return {
    totalDays,
    presentDays,
    absentDays: records.filter(({ status }) => status === 'ABSENT').length,
    excusedDays: records.filter(({ status }) => status === 'EXCUSED').length,
    lateDays: records.filter(({ status }) => status === 'LATE').length,
    attendanceRate,
    isChronicAbsent: attendanceRate !== null && attendanceRate < 85 && totalDays >= 3,
  };
}

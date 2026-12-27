import { test } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { drizzle } from '@school/shared';
import { db } from '../src/config/db.js';
import { AttendanceService } from '../src/modules/attendance/attendance.service.js';
import { recordedAttendance, summarizeAttendance } from '../src/modules/attendance/recordedAttendance.js';

// Explicit isolated database only; never defaults to the application's database.
test('attendance batches preserve IDs, reject invalid rosters, and lock submissions', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const client = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
  const original = db.transaction;
  const originalSelect = db.select;
  const local = drizzle(client);
  const classId = '00000000-0000-4000-8000-000000000001';
  const learner = '00000000-0000-4000-8000-000000000002';
  const teacher = '00000000-0000-4000-8000-000000000003';
  try {
    await client`CREATE TYPE attendance_status AS ENUM ('PRESENT','ABSENT','EXCUSED','LATE')`;
    await client`CREATE TABLE classes (id uuid PRIMARY KEY)`;
    await client`INSERT INTO classes VALUES (${classId})`;
    await client`CREATE TABLE students (id uuid PRIMARY KEY, class_id uuid, status text, admission_date date, deleted_at timestamptz)`;
    await client`CREATE TABLE attendance_registers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), class_id uuid, date date, taken_by_id uuid, is_submitted boolean, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), deleted_at timestamptz, UNIQUE(class_id,date))`;
    await client`CREATE TABLE attendance_records (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), register_id uuid, student_id uuid, status attendance_status, remarks text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), deleted_at timestamptz)`;
    await client`INSERT INTO students VALUES (${learner},${classId},'ACTIVE','2026-11-18',NULL)`;
    db.transaction = local.transaction.bind(local) as any;
    db.select = local.select.bind(local) as typeof db.select;
    await AttendanceService.saveClassRegister(classId, '2026-11-18', [{ studentId: learner, status: 'PRESENT', remarks: 'stale note' }], teacher);
    await assert.rejects(() => AttendanceService.saveClassRegister(classId, '2026-11-18', [], teacher), /locked/);
    const [before] = await client`SELECT id, remarks FROM attendance_records`;
    assert.equal(before.remarks, null);
    await client`UPDATE attendance_registers SET is_submitted=false`;
    await assert.rejects(() => AttendanceService.saveClassRegister(classId, '2026-11-18', [{ studentId: learner, status: 'EXCUSED' as any }], teacher), /PRESENT or ABSENT/);
    await assert.rejects(() => AttendanceService.saveClassRegister(classId, '2026-11-18', [{ studentId: learner, status: 'LATE' as any }], teacher), /PRESENT or ABSENT/);
    await AttendanceService.saveClassRegister(classId, '2026-11-18', [{ studentId: learner, status: 'ABSENT', remarks: '  Sick leave  ' }], teacher);
    const [after] = await client`SELECT id,status,remarks FROM attendance_records`;
    assert.equal(after.id, before.id);
    assert.equal(after.status, 'ABSENT');
    assert.equal(after.remarks, 'Sick leave');
    await assert.rejects(() => AttendanceService.saveClassRegister(classId, '2026-11-19', [{ studentId: teacher, status: 'PRESENT' }], teacher), /outside/);
    await assert.rejects(() => AttendanceService.saveClassRegister(classId, '2026-11-19', [], teacher), /roster has changed/);
    await assert.rejects(() => AttendanceService.saveClassRegister(classId, '2026-11-17', [{ studentId: learner, status: 'PRESENT' }], teacher), /outside/);
    const [{ count }] = await client`SELECT count(*)::int AS count FROM attendance_registers`;
    assert.equal(count, 1); // invalid roster rolls back the register too
    await AttendanceService.saveClassRegister(classId, '2026-11-20', [{ studentId: learner, status: 'PRESENT' }], teacher);
    let stats = summarizeAttendance((await recordedAttendance(classId)).get(learner));
    assert.equal(stats.totalDays, 2);
    assert.equal(stats.attendanceRate, 50);
    await AttendanceService.saveClassRegister(classId, '2026-11-19', [{ studentId: learner, status: 'PRESENT' }], teacher);
    stats = summarizeAttendance((await recordedAttendance(classId)).get(learner));
    assert.equal(stats.totalDays, 3);
    assert.equal(stats.attendanceRate, 67);
    await client`UPDATE attendance_registers SET is_submitted = false WHERE date = '2026-11-18'`;
    assert.equal(summarizeAttendance((await recordedAttendance(classId)).get(learner)).attendanceRate, 100);
    assert.equal(summarizeAttendance().attendanceRate, null);
  } finally {
    db.transaction = original;
    db.select = originalSelect;
    await client`DROP TABLE IF EXISTS attendance_records, attendance_registers, students, classes`;
    await client`DROP TYPE IF EXISTS attendance_status`;
    await client.end({ timeout: 2 });
  }
});

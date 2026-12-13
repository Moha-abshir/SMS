import { publicErrorMessage } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { AttendanceService } from './attendance.service.js';
import { db } from '../../config/db.js';
import { classes, students, guardians, and, eq, isNull, ne } from '@school/shared';
import { LeaveRequestsService } from '../leave-requests/leaveRequests.service.js';

export class AttendanceController {
  static async getSchoolWideAttendance(req: Request, res: Response) {
    try {
      const dateStr = req.query.date as string;
      const data = await AttendanceService.getSchoolWideAttendance(dateStr);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch attendance oversight') });
    }
  }

  static async getClassRegister(req: Request, res: Response) {
    try {
      const { classId } = req.params;
      const dateStr = req.query.date as string;
      const data = await AttendanceService.getClassRegister(classId, dateStr);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch class register') });
    }
  }

  static async getClassAttendanceHistory(req: Request, res: Response) {
    try {
      const { classId } = req.params;
      const data = await AttendanceService.getClassAttendanceHistory(classId);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch class attendance history') });
    }
  }

  static async saveClassRegister(req: Request, res: Response) {
    try {
      const { classId } = req.params;
      const { date, records } = req.body;
      const userId = req.user!.id;
      const userRole = req.user?.roleName;
      const isPrivileged =
        userRole === 'HEAD_TEACHER' ||
        userRole === 'DEPUTY_HEAD' ||
        (!['SECRETARY', 'BURSAR'].includes(userRole ?? '') && req.user?.permissions?.includes('attendance:manage'));

      if (!isPrivileged) {
        // Verify user is assigned as Class Teacher for this class or active standing-in teacher
        const isAuthorized = await LeaveRequestsService.isEffectiveClassTeacher(userId, classId);
        if (!isAuthorized) {
          return res.status(403).json({
            success: false,
            message: 'You are only authorized to mark attendance for your assigned class',
          });
        }
      }

      if (!records || !Array.isArray(records)) {
        return res.status(400).json({ success: false, message: 'Student records array is required' });
      }
      const data = await AttendanceService.saveClassRegister(classId, date, records, userId);
      return res.status(200).json({ success: true, data, message: 'Class register saved successfully' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to save class register') });
    }
  }

  static async notifyParentOfAbsence(req: Request, res: Response) {
    try {
      const { studentId } = req.body;
      const [record] = await db.select({ student: students, guardian: guardians }).from(students)
        .innerJoin(guardians, eq(students.primaryGuardianId, guardians.id))
        .where(and(eq(students.id, studentId), ne(students.status, 'PENDING'), isNull(students.deletedAt)));
      if (!record) return res.status(404).json({ success: false, message: 'Learner not found' });
      const leadership = ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'].includes(req.user!.roleName);
      if (!leadership && (req.user!.roleName !== 'TEACHER' || !await LeaveRequestsService.isEffectiveClassTeacher(req.user!.id, record.student.classId)))
        return res.status(403).json({ success: false, message: 'Attendance access requires your assigned class' });
      const log = await AttendanceService.notifyParentOfAbsence(studentId, record.guardian.id, record.guardian.phoneNumber, `${record.student.firstName} ${record.student.lastName}`, req.user!.id);
      return res.status(200).json({ success: true, data: log, message: 'Absentee SMS accepted for delivery' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to send SMS') });
    }
  }

  static async notifyAllUnnotifiedAbsent(req: Request, res: Response) {
    try {
      const targetDate = typeof req.query.date === 'string' ? req.query.date : req.body?.date;
      const result = await AttendanceService.notifyAllUnnotifiedAbsent(targetDate, req.user!.id);
      return res.status(200).json({
        success: true,
        data: result,
        message: `Dispatched SMS to ${result.notifiedCount} absent learner parent(s)${result.errors.length ? ` with ${result.errors.length} error(s)` : ''}`,
      });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to notify absent parents') });
    }
  }
}

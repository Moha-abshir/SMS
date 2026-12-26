import { publicErrorMessage, logServerError } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { TimetableService } from './timetable.service.js';
import { hasDelegatedPermission } from '../../middleware/auth.js';

function canManageTimetable(req: Request): boolean {
  const role = (req as any).user?.roleName;
  return role === 'DEPUTY_HEAD' || role === 'DEPUTY_HEAD_TEACHER' || hasDelegatedPermission(req, 'timetable:manage');
}

export class TimetableController {
  static async getConfig(req: Request, res: Response) {
    try {
      const year = req.query.academicYear ? parseInt(req.query.academicYear as string, 10) : undefined;
      const term = req.query.term ? parseInt(req.query.term as string, 10) : undefined;

      const config = await TimetableService.getConfig(year, term);
      if (!canManageTimetable(req) && config && typeof config === 'object') {
        const { teacherConstraints: _tc, subjectRequirements: _sr, ...publicConfig } = config as any;
        return res.status(200).json({ success: true, data: publicConfig });
      }
      return res.status(200).json({ success: true, data: config });
    } catch (error: any) {
      logServerError('Error fetching timetable config:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch timetable config') });
    }
  }

  static async saveConfig(req: Request, res: Response) {
    try {
      const updated = await TimetableService.saveConfig(req.body);
      return res.status(200).json({
        success: true,
        data: updated,
        message: 'Timetable configuration saved successfully',
      });
    } catch (error: any) {
      logServerError('Error saving timetable config:', error);
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to save timetable config') });
    }
  }

  static async getTargetClasses(req: Request, res: Response) {
    try {
      const data = await TimetableService.getTargetClasses();
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('Error fetching target classes:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch target classes') });
    }
  }

  static async getTargetTeachers(req: Request, res: Response) {
    try {
      const data = await TimetableService.getTargetTeachers();
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('Error fetching target teachers:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch target teachers') });
    }
  }

  static async getAllocationsStatus(req: Request, res: Response) {
    try {
      const year = req.query.academicYear ? parseInt(req.query.academicYear as string, 10) : undefined;
      const data = await TimetableService.checkAllocationsStatus(year);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('Error checking allocations status:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to check allocations status') });
    }
  }

  static async generate(req: Request, res: Response) {
    try {
      const { academicYear, term, password } = req.body;
      const userId = (req as any).user?.id;
      const result = await TimetableService.generate(academicYear, term, userId, password);
      return res.status(200).json({
        success: true,
        data: result,
        message: result.message,
      });
    } catch (error: any) {
      logServerError('Error generating timetable:', error);
      const status = error.statusCode || 400;
      return res.status(status).json({ success: false, message: publicErrorMessage(error, 'Failed to generate timetable') });
    }
  }

  static async getMasterTimetable(req: Request, res: Response) {
    try {
      const year = req.query.academicYear ? parseInt(req.query.academicYear as string, 10) : undefined;
      const term = req.query.term ? parseInt(req.query.term as string, 10) : undefined;

      const data = await TimetableService.getMasterTimetable(year, term);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('Error fetching master timetable:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch master timetable') });
    }
  }

  static async getClassTimetable(req: Request, res: Response) {
    try {
      const { classId } = req.params;
      const year = req.query.academicYear ? parseInt(req.query.academicYear as string, 10) : undefined;
      const term = req.query.term ? parseInt(req.query.term as string, 10) : undefined;

      const data = await TimetableService.getClassTimetable(classId, year, term);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('Error fetching class timetable:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch class timetable') });
    }
  }

  static async getTeacherTimetable(req: Request, res: Response) {
    try {
      let { teacherId } = req.params;

      // Only Deputy Head Teacher or staff delegated timetable:manage may view another teacher's timetable
      if (!canManageTimetable(req)) {
        teacherId = (req as any).user?.id || teacherId;
      }

      const year = req.query.academicYear ? parseInt(req.query.academicYear as string, 10) : undefined;
      const term = req.query.term ? parseInt(req.query.term as string, 10) : undefined;

      const data = await TimetableService.getTeacherTimetable(teacherId, year, term);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('Error fetching teacher timetable:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch teacher timetable') });
    }
  }

  static async validateMovement(req: Request, res: Response) {
    try {
      const { slotId, targetDay, targetPeriodIndex, targetStartTime, targetEndTime } = req.body;
      const validation = await TimetableService.validateMovement(
        slotId,
        targetDay,
        targetPeriodIndex,
        undefined,
        targetStartTime,
        targetEndTime
      );
      return res.status(200).json({ success: true, data: validation });
    } catch (error: any) {
      logServerError('Error validating movement:', error);
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to validate slot movement') });
    }
  }

  static async swapSlots(req: Request, res: Response) {
    try {
      const { slotAId, slotBId, force } = req.body;
      const result = await TimetableService.swapSlots(slotAId, slotBId, force);
      if (result.hasConflict) {
        return res.status(409).json({
          success: false,
          hasConflict: true,
          message: result.message,
        });
      }
      return res.status(200).json({ success: true, message: result.message });
    } catch (error: any) {
      logServerError('Error swapping slots:', error);
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to swap timetable slots') });
    }
  }

  static async getCompatibleSwaps(req: Request, res: Response) {
    try {
      const { slotId } = req.params;
      const data = await TimetableService.getCompatibleSwaps(slotId);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('Error fetching compatible swaps:', error);
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to get compatible swaps') });
    }
  }
}

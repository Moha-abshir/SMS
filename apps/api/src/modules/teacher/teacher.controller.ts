import { publicErrorMessage } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { TeacherService } from './teacher.service.js';

export class TeacherController {
  static async getWorkstation(req: Request, res: Response) {
    try {
      const userId = req.user!.id;
      const data = await TeacherService.getTeacherWorkstation(userId);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(error.status || 500).json({
        success: false,
        message: publicErrorMessage(error, 'Failed to fetch teacher workstation overview'),
      });
    }
  }

  static async getClassLearners(req: Request, res: Response) {
    try {
      const userId = req.user!.id;
      const classId = req.query.classId as string | undefined;
      const data = await TeacherService.getClassLearners(userId, classId, req.user!);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(error.status || 400).json({
        success: false,
        message: publicErrorMessage(error, 'Failed to fetch class learners roster'),
      });
    }
  }

  static async getLearnerPerformance(req: Request, res: Response) {
    try {
      const { studentId } = req.params;
      const data = await TeacherService.getLearnerPerformance(studentId, req.user!);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(error.status || 400).json({
        success: false,
        message: publicErrorMessage(error, 'Failed to fetch learner academic performance'),
      });
    }
  }
}

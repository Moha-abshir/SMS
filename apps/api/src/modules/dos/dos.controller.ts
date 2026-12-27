import { publicErrorMessage } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { DosService } from './dos.service.js';

export class DosController {
  static async getSubjectAnalytics(req: Request, res: Response) {
    try {
      const data = await DosService.getSubjectAnalytics(req.user);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch subject analytics') });
    }
  }

  static async getExamAnalysis(req: Request, res: Response) {
    try {
      const examId = req.query.examId as string | undefined;
      const classId = req.query.classId as string | undefined;
      const data = await DosService.getExamAnalysis(examId, classId, req.user);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch exam analysis') });
    }
  }

  static async getAcademicInsights(req: Request, res: Response) {
    try {
      const examId = req.query.examId as string | undefined;
      const data = await DosService.getAcademicInsights(examId, req.user);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch academic insights') });
    }
  }

  static async getSubjectPerformance(req: Request, res: Response) {
    try {
      const examId = req.query.examId as string | undefined;
      const subjectId = req.query.subjectId as string | undefined;
      const classId = req.query.classId as string | undefined;
      const compareExamId = req.query.compareExamId as string | undefined;
      const data = await DosService.getSubjectPerformance(examId, subjectId, classId, req.user, compareExamId);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch subject performance') });
    }
  }

  static async getSchoolwideSubjectResults(req: Request, res: Response) {
    try {
      const examId = req.query.examId as string | undefined;
      const data = await DosService.getSchoolwideSubjectResults(examId);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch schoolwide subject results') });
    }
  }

  static async setSubjectTargetMean(req: Request, res: Response) {
    try {
      const { classId, subjectId } = req.params;
      const data = await DosService.setSubjectTargetMean(classId, subjectId, req.body, req.user);
      return res.status(200).json(data);
    } catch (error: any) {
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({ success: false, message: publicErrorMessage(error, 'Failed to save subject target mean') });
    }
  }
}


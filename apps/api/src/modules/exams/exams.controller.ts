import { publishedExam } from './examAccess.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { ExamsService } from './exams.service.js';

export class ExamsController {
  static async getExams(req: Request, res: Response) {
    try {
      const exams = await ExamsService.getExams(req.user!, req.query.publishedOnly === 'true');
      return res.status(200).json({ success: true, data: exams });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch exams') });
    }
  }

  static async getTerminationReadiness(req: Request, res: Response) {
    try {
      const data = await ExamsService.terminationReadiness(req.params.id);
      return res.json({ success: true, data });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Could not check class forwarding.') });
    }
  }

  static async createExam(req: Request, res: Response) {
    try {
      const exam = await ExamsService.createExam(req.body);
      return res.status(201).json({ success: true, data: exam, message: 'Examination created successfully' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to create exam') });
    }
  }

  static async updateExam(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const updated = await ExamsService.updateExam(id, req.body);
      return res.status(200).json({ success: true, data: updated, message: 'Examination updated successfully' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to update exam') });
    }
  }

  static async deleteExam(req: Request, res: Response) {
    try {
      const { id } = req.params;
      await ExamsService.deleteExam(id);
      return res.status(200).json({ success: true, message: 'Examination series removed successfully' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to delete exam') });
    }
  }

  static async updateExamStatus(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const { status } = req.body;
      const updated = await ExamsService.updateExamStatus(id, status);
      return res.status(200).json({ success: true, data: updated, message: `Exam status updated to ${status}` });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to update exam status') });
    }
  }

  static async terminateExamPeriod(req: Request, res: Response) {
    try {
      const { examId } = req.body || {};
      const result = await ExamsService.terminateExamPeriod(examId);
      return res.status(200).json({ success: true, message: result.message });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to deploy examination results') });
    }
  }

  static async deployExamResults(req: Request, res: Response) {
    try {
      const result = await ExamsService.deployExamResults(req.params.id);
      return res.status(200).json({ success: true, message: result.message });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to deploy examination results') });
    }
  }

  static async getExamSessions(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const classId = req.query.classId as string | undefined;
      if (req.user?.roleName !== 'DOS') await publishedExam(id);
      const sessions = await ExamsService.getExamSessions(id, classId);
      return res.status(200).json({ success: true, data: sessions });
    } catch (error: any) {
      return res.status(error.status || 500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch exam sessions') });
    }
  }

  static async getMyInvigilation(req: Request, res: Response) {
    try {
      const examId = typeof req.query.examId === 'string' && req.query.examId.trim() ? req.query.examId.trim() : undefined;
      const data = await ExamsService.getInvigilationAssignments(req.user!.id, examId);
      return res.json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch invigilation assignments') });
    }
  }

  static async generateExamTimetable(req: Request, res: Response) {
    try {
      const result = await ExamsService.generateExamTimetable(req.body);
      return res.status(200).json({
        success: true,
        data: result,
        message: `Successfully generated ${result.sessionsCount} examination sessions across ${result.classesCount} classes`,
      });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to generate exam timetable') });
    }
  }

  static async swapExamSessions(req: Request, res: Response) {
    try {
      const { sessionAId, sessionBId } = req.body;
      if (!sessionAId || !sessionBId) {
        return res.status(400).json({ success: false, message: 'Both sessionAId and sessionBId are required' });
      }
      const result = await ExamsService.swapExamSessions(sessionAId, sessionBId);
      return res.status(200).json({ success: true, data: result, message: result.message });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to swap exam sessions') });
    }
  }

  static async createExamSession(req: Request, res: Response) {
    try {
      const session = await ExamsService.createExamSession(req.body);
      return res.status(201).json({ success: true, data: session, message: 'Exam timetable session scheduled' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to schedule session') });
    }
  }

  static async updateExamSession(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const session = await ExamsService.updateExamSession(id, req.body);
      return res.status(200).json({ success: true, data: session, message: 'Exam session updated successfully' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to update exam session') });
    }
  }

  static async deleteExamSession(req: Request, res: Response) {
    try {
      const { id } = req.params;
      await ExamsService.deleteExamSession(id);
      return res.status(200).json({ success: true, message: 'Exam session removed' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to delete session') });
    }
  }

  static async getExamProgress(req: Request, res: Response) {
    try {
      const { id } = req.params;
      await publishedExam(id);
      const progress = await ExamsService.getExamProgress(id);
      return res.status(200).json({ success: true, data: progress });
    } catch (error: any) {
      return res.status(error.status || 500).json({ success: false, message: publicErrorMessage(error, 'Failed to load exam progress') });
    }
  }
}

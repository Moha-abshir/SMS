import { publicErrorMessage, logServerError } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { z } from 'zod';
import { AcademicAllocationsService } from './academicAllocations.service.js';

export class AcademicAllocationsController {
  // --- Invigilators ---
  static async getInvigilators(req: Request, res: Response) {
    try {
      const data = await AcademicAllocationsService.getInvigilators(req.user?.roleName);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch invigilators') });
    }
  }

  static async getAvailableInvigilators(req: Request, res: Response) {
    try {
      const sessionId = (req.query.examSessionId || req.query.sessionId) as string;
      if (!sessionId) {
        return res.status(400).json({ success: false, message: 'examSessionId query parameter is required' });
      }
      const data = await AcademicAllocationsService.getAvailableInvigilators(sessionId);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(error.status || error.statusCode || 500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch available invigilators') });
    }
  }

  static async assignInvigilator(req: Request, res: Response) {
    try {
      const created = await AcademicAllocationsService.assignInvigilator(req.body);
      return res.status(201).json({ success: true, data: created, message: 'Invigilator assigned successfully' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to assign invigilator') });
    }
  }

  static async removeInvigilator(req: Request, res: Response) {
    try {
      await AcademicAllocationsService.removeInvigilator(req.params.id);
      return res.status(200).json({ success: true, message: 'Invigilator assignment removed' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to remove invigilator') });
    }
  }

  // --- Marking Allocations ---
  static async getMarkingAllocations(req: Request, res: Response) {
    try {
      const data = await AcademicAllocationsService.getMarkingAllocations(req.user?.roleName);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch marking allocations') });
    }
  }

  static async getSelfContainedRoster(req: Request, res: Response) {
    try {
      const data = await AcademicAllocationsService.getSelfContainedRoster();
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch self-contained roster') });
    }
  }

  static async getEligibleMarkingTeachers(req: Request, res: Response) {
    try {
      const rawSubjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : undefined;
      const rawClassId = typeof req.query.classId === 'string' ? req.query.classId.trim() : undefined;
      const rawExamId = typeof req.query.examId === 'string' ? req.query.examId.trim() : undefined;

      const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const validSubjectId = rawSubjectId && UUID_REGEX.test(rawSubjectId) ? rawSubjectId : undefined;
      const validClassId = rawClassId && UUID_REGEX.test(rawClassId) ? rawClassId : undefined;
      const validExamId = rawExamId && UUID_REGEX.test(rawExamId) ? rawExamId : undefined;

      if (!validSubjectId && !validClassId) {
        return res.status(400).json({ success: false, message: 'Valid subjectId or classId query parameter is required' });
      }

      const data = await AcademicAllocationsService.getEligibleMarkingTeachers(validSubjectId, validClassId, validExamId);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('getEligibleMarkingTeachers error:', error);
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch eligible marking teachers') });
    }
  }

  static async assignMarking(req: Request, res: Response) {
    try {
      const created = await AcademicAllocationsService.assignMarking(req.body);
      return res.status(201).json({ success: true, data: created, message: 'Paper examiner assigned successfully' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to assign examiner') });
    }
  }

  static async removeMarking(req: Request, res: Response) {
    try {
      await AcademicAllocationsService.removeMarking(req.params.id);
      return res.status(200).json({ success: true, message: 'Marking allocation removed' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to remove marking allocation') });
    }
  }

  static async autoAssignMarking(req: Request, res: Response) {
    try {
      const parsed = z
        .object({
          examId: z.string().uuid(),
          classId: z.string().uuid().optional(),
          overwrite: z.boolean().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, message: 'Valid examId is required.' });
      }
      const result = await AcademicAllocationsService.autoAssignMarking(parsed.data);
      const parts: string[] = [];
      if (result.assigned > 0) parts.push(`${result.assigned} assigned`);
      if (result.reassigned > 0) parts.push(`${result.reassigned} reassigned`);
      if (result.alreadyAssigned > 0) parts.push(`${result.alreadyAssigned} kept`);
      if (result.skippedOnLeave > 0) parts.push(`${result.skippedOnLeave} skipped (teacher on leave)`);
      if (result.skippedNoTeacher > 0) parts.push(`${result.skippedNoTeacher} skipped (no allocated specialist)`);
      if (result.skippedHasMarks > 0) parts.push(`${result.skippedHasMarks} preserved (marks already entered)`);
      const summary = parts.length > 0 ? parts.join(' · ') : 'No slots updated.';
      return res.status(200).json({ success: true, data: result, message: summary });
    } catch (error: any) {
      return res.status(error.status || error.statusCode || 400).json({
        success: false,
        message: publicErrorMessage(error, 'Failed to auto-assign marking examiners'),
      });
    }
  }
}


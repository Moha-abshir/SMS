import { Request, Response } from 'express';
import { AcademicTermsService } from './academicTerms.service.js';
import { TermTransitionError } from './termTransition.js';

export class AcademicTermsController {
  static async getAllTerms(req: Request, res: Response) {
    try {
      let year: number | undefined;
      if (req.query.year !== undefined && req.query.year !== '') {
        const parsedYear = Number(req.query.year);
        if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
          return res.status(400).json({ success: false, message: 'Academic year must be between 2000 and 2100.' });
        }
        year = parsedYear;
      }
      const termsList = await AcademicTermsService.getAllTerms(year);
      res.json({ success: true, data: termsList });
    } catch (error: any) {
      res.status(500).json({ success: false, message: 'Failed to fetch academic terms' });
    }
  }

  static async getCurrentTerm(req: Request, res: Response) {
    try {
      let year: number | undefined;
      if (req.query.year !== undefined && req.query.year !== '') {
        const parsedYear = Number(req.query.year);
        if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
          return res.status(400).json({ success: false, message: 'Academic year must be between 2000 and 2100.' });
        }
        year = parsedYear;
      }
      const currentTerm = await AcademicTermsService.getCurrentTerm(year);
      res.json({ success: true, data: currentTerm });
    } catch (error: any) {
      res.status(500).json({ success: false, message: 'Failed to fetch current term' });
    }
  }

  static async updateTerm(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const { startDate, endDate, isCurrent, reviewToken, reason } = req.body;
      if (isCurrent !== undefined && req.user?.roleName !== "HEAD_TEACHER") return res.status(403).json({success:false,message:"Only the Head Teacher can select the current school term."});
      if (isCurrent !== undefined && typeof isCurrent !== 'boolean') {
        throw new TermTransitionError('The current-term status must be true or false.');
      }
      if (isCurrent === false) {
        throw new TermTransitionError('Review and select the replacement term to change the current term.');
      }
      if (isCurrent && (startDate !== undefined || endDate !== undefined)) {
        throw new TermTransitionError('Save the term dates before reviewing the transition.');
      }
      if (isCurrent && (typeof reviewToken !== 'string' || !/^[0-9a-f]{64}$/.test(reviewToken))) {
        throw new TermTransitionError('Review the term transition before setting the active term.');
      }
      if (isCurrent && reason !== undefined && (typeof reason !== 'string' || reason.trim().length > 1000)) {
        throw new TermTransitionError('The transition reason must be 1,000 characters or fewer.');
      }

      const updated = await AcademicTermsService.updateTerm(
        id, { startDate, endDate, isCurrent }, req.user?.id,
        isCurrent ? { reviewToken, reason } : undefined,
      );
      res.json({ success: true, message: 'Academic term updated successfully', data: updated });
    } catch (error) {
      const status = error instanceof TermTransitionError ? error.status : 400;
      const message = error instanceof TermTransitionError ? error.message : 'Failed to update the academic term.';
      res.status(status).json({ success: false, message });
    }
  }

  static async getTransitionReview(req: Request, res: Response) {
    if (req.user?.roleName !== 'HEAD_TEACHER') {
      return res.status(403).json({ success: false, message: 'Only the Head Teacher can review a term transition.' });
    }
    try {
      const data = await AcademicTermsService.getTransitionReview(req.params.id);
      return res.json({ success: true, data });
    } catch (error) {
      const status = error instanceof TermTransitionError ? error.status : 500;
      const message = error instanceof TermTransitionError ? error.message : 'Could not load the term transition review.';
      return res.status(status).json({ success: false, message });
    }
  }
}

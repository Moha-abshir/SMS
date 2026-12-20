import type { Request, Response } from 'express';
import { z } from 'zod';
import { logServerError, publicErrorMessage } from '../../utils/publicError.js';
import {
  VisitorsService,
  createVisitorInput,
  listVisitorsQuery,
  updateVisitorInput,
} from './visitors.service.js';

function handleError(res: Response, error: any, fallback: string) {
  if (error instanceof z.ZodError) {
    return res.status(400).json({
      success: false,
      message: error.issues[0]?.message || 'Check the visitor details and try again.',
    });
  }
  if (error?.status === 404) {
    return res.status(404).json({ success: false, message: error.message });
  }
  logServerError(fallback, error);
  return res.status(500).json({ success: false, message: publicErrorMessage(error, fallback) });
}

export class VisitorsController {
  static async list(req: Request, res: Response) {
    try {
      const query = listVisitorsQuery.parse(req.query);
      const data = await VisitorsService.list(query);
      return res.json({ success: true, data });
    } catch (error) {
      return handleError(res, error, 'Could not load visitor logbook.');
    }
  }

  static async create(req: Request, res: Response) {
    try {
      const input = createVisitorInput.parse(req.body);
      const data = await VisitorsService.create(input, req.user!.id);
      return res.status(201).json({ success: true, data, message: 'Visitor logged successfully.' });
    } catch (error) {
      return handleError(res, error, 'Could not save visitor entry.');
    }
  }

  static async update(req: Request, res: Response) {
    try {
      const id = z.uuid().parse(req.params.id);
      const input = updateVisitorInput.parse(req.body);
      const data = await VisitorsService.update(id, input);
      return res.json({ success: true, data, message: 'Visitor entry updated.' });
    } catch (error) {
      return handleError(res, error, 'Could not update visitor entry.');
    }
  }

  static async checkout(req: Request, res: Response) {
    try {
      const id = z.uuid().parse(req.params.id);
      const data = await VisitorsService.checkout(id);
      return res.json({ success: true, data, message: 'Visitor signed out.' });
    } catch (error) {
      return handleError(res, error, 'Could not sign out visitor.');
    }
  }

  static async remove(req: Request, res: Response) {
    try {
      const id = z.uuid().parse(req.params.id);
      await VisitorsService.remove(id);
      return res.json({ success: true, message: 'Visitor entry removed.' });
    } catch (error) {
      return handleError(res, error, 'Could not delete visitor entry.');
    }
  }
}

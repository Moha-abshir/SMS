import type { Request, Response } from 'express';
import { z } from 'zod';
import { logServerError, publicErrorMessage } from '../../utils/publicError.js';
import { PermissionsError, PermissionsService } from './permissions.service.js';

const userIdParam = z.uuid();

export class PermissionsController {
  static async listStaffPermissions(_req: Request, res: Response) {
    try {
      const data = await PermissionsService.listStaffPermissions();
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      logServerError('List staff permissions error:', error);
      return res.status(500).json({
        success: false,
        message: publicErrorMessage(error, 'Could not load staff permissions.'),
      });
    }
  }

  static async updateStaffPermissions(req: Request, res: Response) {
    try {
      const parsedId = userIdParam.safeParse(req.params.userId);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, message: 'Invalid staff member ID.' });
      }
      const actorId = req.user?.id;
      const actorEmail = req.user?.email || 'head-teacher';
      if (!actorId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
      }

      const data = await PermissionsService.updateStaffPermissions(
        parsedId.data,
        req.body?.permissions,
        actorId,
        actorEmail,
      );
      return res.status(200).json({
        success: true,
        message: 'Staff permissions updated successfully.',
        data,
      });
    } catch (error: any) {
      if (error instanceof PermissionsError) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      logServerError('Update staff permissions error:', error);
      return res.status(500).json({
        success: false,
        message: publicErrorMessage(error, 'Could not update staff permissions.'),
      });
    }
  }
}

import type { RequestHandler } from 'express';
import { hasDelegatedPermission } from './auth.js';

export const requireExamAccess: RequestHandler = (req, res, next) => {
  if (
    req.user?.roleName === 'SECRETARY' &&
    !hasDelegatedPermission(req, 'results:schoolwide') &&
    !hasDelegatedPermission(req, 'marks:review')
  ) {
    res.status(403).json({ success: false, message: 'Exam workspaces are unavailable to the Secretary.' });
    return;
  }
  next();
};

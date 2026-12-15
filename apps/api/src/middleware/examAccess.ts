import type { RequestHandler } from 'express';

export const requireExamAccess: RequestHandler = (req, res, next) => {
  if (req.user?.roleName === 'SECRETARY') {
    res.status(403).json({ success: false, message: 'Exam workspaces are unavailable to the Secretary.' });
    return;
  }
  next();
};

import { canSendParentSms } from '@school/shared';
import type { RequestHandler } from 'express';

export const requireParentSmsAccess: RequestHandler = (req, res, next) => {
  if (canSendParentSms(req.user?.roleName)) return next();
  res.status(403).json({ success: false, message: 'Parent SMS access denied.' });
};

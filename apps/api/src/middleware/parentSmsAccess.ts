import { canSendParentSms } from '@school/shared';
import type { RequestHandler } from 'express';
import { hasDelegatedPermission } from './auth.js';

export const requireParentSmsAccess: RequestHandler = (req, res, next) => {
  if (canSendParentSms(req.user?.roleName) || hasDelegatedPermission(req, 'parent_sms:send')) return next();
  res.status(403).json({ success: false, message: 'Parent SMS access denied.' });
};

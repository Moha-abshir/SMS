import type { RequestHandler } from 'express';
import { teachingScope } from '../modules/academic-access/teachingScope.js';
import { hasDelegatedPermission } from './auth.js';

export const requireExamAccess: RequestHandler = async (req, res, next) => {
  try {
    if (
      req.user?.roleName === 'SECRETARY' &&
      !hasDelegatedPermission(req, 'results:schoolwide') &&
      !hasDelegatedPermission(req, 'marks:review')
    ) {
      const scope = await teachingScope(req.user.id);
      if (scope.managedClasses.length === 0 && scope.allocations.length === 0) {
        res.status(403).json({ success: false, message: 'Exam workspaces are unavailable to the Secretary.' });
        return;
      }
    }
    next();
  } catch (error) {
    next(error);
  }
};

export const requireSchoolwideResultsAccess: RequestHandler = (req, res, next) => {
  const leadership = ['HEAD_TEACHER', 'DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER', 'DOS'].includes(
    req.user?.roleName || '',
  );
  if (!leadership && !hasDelegatedPermission(req, 'results:schoolwide')) {
    res.status(403).json({
      success: false,
      message: 'Schoolwide examination results are restricted to school leadership.',
    });
    return;
  }
  next();
};

export const requireDeputyHead: RequestHandler = (req, res, next) => {
  if (!['DEPUTY_HEAD', 'DEPUTY_HEAD_TEACHER'].includes(req.user?.roleName || '')) {
    res.status(403).json({
      success: false,
      message: 'Only the Deputy Head can deploy examination results.',
    });
    return;
  }
  next();
};

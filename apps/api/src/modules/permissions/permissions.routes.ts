import { Router, type RequestHandler } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { PermissionsController } from './permissions.controller.js';

const router = Router();

router.use(authenticate);

// Staff Permissions management is strictly non-delegable and exclusive to the Head Teacher.
const requireHeadTeacher: RequestHandler = (req, res, next) => {
  if (req.user?.roleName === 'HEAD_TEACHER') return next();
  return res.status(403).json({
    success: false,
    message: 'Only the Head Teacher can view or change staff permissions.',
  });
};

router.use(requireHeadTeacher);

router.get('/staff', PermissionsController.listStaffPermissions);
router.put('/staff/:userId', PermissionsController.updateStaffPermissions);

export default router;

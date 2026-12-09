import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { DashboardController } from './dashboard.controller.js';

const router = Router();

router.use(authenticate);
router.use((req, res, next) => {
  if (req.user?.roleName === 'SECRETARY')
    return res.status(403).json({ success: false, message: 'Management dashboard access denied.' });
  next();
});

router.get('/head-teacher', DashboardController.getHeadTeacherOverview);
router.get('/deputy', DashboardController.getDeputyOverview);
router.get('/dos', DashboardController.getDosOverview);

export default router;

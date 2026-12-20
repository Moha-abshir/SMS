import { Router, type RequestHandler } from 'express';
import { authenticate, hasDelegatedPermission } from '../../middleware/auth.js';
import { VisitorsController } from './visitors.controller.js';

const router = Router();

router.use(authenticate);

const requireVisitorRead: RequestHandler = (req, res, next) => {
  if (
    req.user?.roleName === 'SECRETARY' ||
    req.user?.roleName === 'HEAD_TEACHER' ||
    hasDelegatedPermission(req, 'visitors:read')
  ) {
    return next();
  }
  res.status(403).json({
    success: false,
    message: 'Visitor logbook access is restricted to the Secretary and Head Teacher.',
  });
};

const requireSecretaryWrite: RequestHandler = (req, res, next) => {
  if (req.user?.roleName === 'SECRETARY') {
    return next();
  }
  res.status(403).json({
    success: false,
    message: 'Only the Secretary can record or modify visitor logbook entries.',
  });
};

router.get('/', requireVisitorRead, VisitorsController.list);
router.post('/', requireSecretaryWrite, VisitorsController.create);
router.patch('/:id', requireSecretaryWrite, VisitorsController.update);
router.post('/:id/checkout', requireSecretaryWrite, VisitorsController.checkout);
router.delete('/:id', requireSecretaryWrite, VisitorsController.remove);

export default router;

import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { VisitorsController } from './visitors.controller.js';

const router = Router();

router.use(authenticate);
router.use((req, res, next) => {
  if (req.user?.roleName !== 'SECRETARY') {
    res.status(403).json({
      success: false,
      message: 'Only the Secretary can access the visitor logbook.',
    });
    return;
  }
  next();
});

router.get('/', VisitorsController.list);
router.post('/', VisitorsController.create);
router.patch('/:id', VisitorsController.update);
router.post('/:id/checkout', VisitorsController.checkout);
router.delete('/:id', VisitorsController.remove);

export default router;

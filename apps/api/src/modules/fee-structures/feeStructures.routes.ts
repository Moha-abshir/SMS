import { Router, type Request, type Response, type NextFunction } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { FeeStructuresController } from './feeStructures.controller.js';

const router = Router();

router.use(authenticate);

router.get('/', authorizePermission('finance:view'), FeeStructuresController.getFeeStructures);
// Role checks prevent old edit permissions or wildcard claims from widening access.
const headOnly = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.roleName !== 'HEAD_TEACHER')
    return res.status(403).json({
      success: false,
      message: 'Only the Head Teacher can change or approve fee structures.',
    });
  next();
};

router.post('/terms/:termId/approve', headOnly, FeeStructuresController.approveTerm);
router.put('/batch', headOnly, FeeStructuresController.batchUpdateFeeStructures);
router.put('/:id', headOnly, FeeStructuresController.updateFeeStructure);

export default router;

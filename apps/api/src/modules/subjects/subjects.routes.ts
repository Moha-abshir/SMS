import { Router, type Request, type Response, type NextFunction } from 'express';
import { SubjectsController } from './subjects.controller.js';
import { authenticate, authorizePermission } from '../../middleware/auth.js';

const router = Router();
const canManageSubjects = authorizePermission(['staff:manage', 'allocations:manage']);

function authorizeSubjectManage(req: Request, res: Response, next: NextFunction) {
  if (req.user?.roleName === 'SECRETARY') return next();
  return canManageSubjects(req, res, next);
}

router.use(authenticate);

router.get('/', SubjectsController.getAllSubjects);
router.post('/', authorizeSubjectManage, SubjectsController.createSubject);
router.put('/:id', authorizeSubjectManage, SubjectsController.updateSubject);
router.delete('/:id', authorizeSubjectManage, SubjectsController.deleteSubject);

export default router;

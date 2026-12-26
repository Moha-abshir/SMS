import { Router } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { requireExamAccess } from '../../middleware/examAccess.js';
import { AcademicAllocationsController } from './academicAllocations.controller.js';

const router = Router();

router.use(authenticate, requireExamAccess);

// Invigilator routes
router.get('/invigilators', AcademicAllocationsController.getInvigilators);
router.get('/invigilators/available', authorizePermission('exams:manage'), AcademicAllocationsController.getAvailableInvigilators);
router.post('/invigilators', authorizePermission('exams:manage'), AcademicAllocationsController.assignInvigilator);
router.delete('/invigilators/:id', authorizePermission('exams:manage'), AcademicAllocationsController.removeInvigilator);

// Marking routes
router.get('/marking', AcademicAllocationsController.getMarkingAllocations);
router.get('/marking/self-contained-roster', authorizePermission('exams:manage'), AcademicAllocationsController.getSelfContainedRoster);
router.get('/marking/eligible-teachers', authorizePermission('exams:manage'), AcademicAllocationsController.getEligibleMarkingTeachers);
router.post('/marking', authorizePermission('exams:manage'), AcademicAllocationsController.assignMarking);
router.post('/marking/auto-assign', authorizePermission('exams:manage'), AcademicAllocationsController.autoAssignMarking);
router.delete('/marking/:id', authorizePermission('exams:manage'), AcademicAllocationsController.removeMarking);

export default router;


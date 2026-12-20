import { requireExamAccess } from '../../middleware/examAccess.js';
import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { ClassWorkspaceController } from './class-workspace.controller.js';

const router = Router();

router.use(authenticate, requireExamAccess);

// 1. GET /api/examinations/class-workspace/:classId/summative-reports
router.get('/:classId/summative-reports', ClassWorkspaceController.getSummativeReports);

// 2. GET /api/examinations/class-workspace/:classId
router.get('/:classId', ClassWorkspaceController.getClassWorkspace);

// 2. GET /api/examinations/class-workspace/:classId/learners/:studentId
router.get('/:classId/learners/:studentId', ClassWorkspaceController.getLearnerDiagnostic);

router.post('/:classId/target-mean', ClassWorkspaceController.setTargetMean);

export default router;

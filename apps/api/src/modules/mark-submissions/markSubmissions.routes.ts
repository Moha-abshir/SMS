import { requireExamAccess } from '../../middleware/examAccess.js';
import { Router } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { MarkSubmissionsController } from './markSubmissions.controller.js';

const router = Router();

router.use(authenticate, requireExamAccess);

// Teacher Mark Entry & Draft/Submission Endpoints
router.get('/entry-sheet', MarkSubmissionsController.getMarksheetEntry);
router.post('/save-draft', MarkSubmissionsController.saveMarksheetDraft);
router.post('/submit', MarkSubmissionsController.submitMarksheet);
router.post('/request-correction-by-teacher', MarkSubmissionsController.requestCorrectionByTeacher);

// Deputy Review & Approval Endpoints
router.get('/', authorizePermission('marks:review'), MarkSubmissionsController.getSubmissions);
router.get('/classes-overview', MarkSubmissionsController.getClassesReviewOverview);
router.put('/classes/:classId/submit-to-deputy', MarkSubmissionsController.submitClassToDeputy);
router.put('/classes/:classId/lock', authorizePermission('marks:approve'), MarkSubmissionsController.lockClassSubmissions);
router.put('/classes/:classId/approve', authorizePermission('marks:approve'), MarkSubmissionsController.approveClassSubmissions);
router.get('/:id/scores', MarkSubmissionsController.getSubmissionScores);
router.put('/:id/approve', authorizePermission('marks:approve'), MarkSubmissionsController.approveSubmission);
router.put('/:id/request-correction', authorizePermission('marks:approve'), MarkSubmissionsController.requestCorrection);
router.put('/:id/lock', MarkSubmissionsController.lockSubmission);
router.put('/:id/unlock', MarkSubmissionsController.unlockSubmission);

export default router;

import { requireDeputyHead, requireExamAccess, requireSchoolwideResultsAccess } from '../../middleware/examAccess.js';
import { Router } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { ExamsController } from './exams.controller.js';
import { SchoolwideOverviewController } from './schoolwide-overview.controller.js';

const router = Router();

router.use(authenticate, requireExamAccess);

router.get('/schoolwide-overview', requireSchoolwideResultsAccess, SchoolwideOverviewController.getSchoolwideOverview);
router.get('/schoolwide-overview/classes/:classId', requireSchoolwideResultsAccess, SchoolwideOverviewController.getGradeOverview);

router.get('/', ExamsController.getExams);
router.get('/my-invigilation', ExamsController.getMyInvigilation);
router.post('/terminate-period', requireDeputyHead, ExamsController.terminateExamPeriod);
router.post('/:id/deploy-results', requireDeputyHead, ExamsController.deployExamResults);
router.post('/', authorizePermission('exams:manage'), ExamsController.createExam);
router.put('/:id', authorizePermission('exams:manage'), ExamsController.updateExam);
router.delete('/:id', authorizePermission('exams:manage'), ExamsController.deleteExam);
router.put('/:id/status', authorizePermission('exams:manage'), ExamsController.updateExamStatus);
router.get('/:id/termination-readiness', authorizePermission(['marks:review', 'exams:manage']), ExamsController.getTerminationReadiness);
router.get('/:id/deploy-readiness', authorizePermission(['marks:review', 'exams:manage']), ExamsController.getTerminationReadiness);
router.get('/:id/progress', authorizePermission(['exams:manage', 'marks:review']), ExamsController.getExamProgress);
router.post('/generate-timetable', authorizePermission('exams:manage'), ExamsController.generateExamTimetable);
router.get('/:id/sessions', ExamsController.getExamSessions);
router.post('/sessions', authorizePermission('exams:manage'), ExamsController.createExamSession);
router.post('/sessions/swap', authorizePermission('exams:manage'), ExamsController.swapExamSessions);
router.put('/sessions/:id', authorizePermission('exams:manage'), ExamsController.updateExamSession);
router.delete('/sessions/:id', authorizePermission('exams:manage'), ExamsController.deleteExamSession);

export default router;

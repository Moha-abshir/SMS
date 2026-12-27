import { requireExamAccess, requireSchoolwideResultsAccess } from '../../middleware/examAccess.js';
import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { DosController } from './dos.controller.js';

const router = Router();

router.use(authenticate, requireExamAccess);

router.get('/subject-analytics', DosController.getSubjectAnalytics);
router.get('/exam-analysis', DosController.getExamAnalysis);
router.get('/insights', DosController.getAcademicInsights);
router.get('/subject-performance', DosController.getSubjectPerformance);
router.get('/schoolwide-subject-results', requireSchoolwideResultsAccess, DosController.getSchoolwideSubjectResults);
router.post('/subject-performance/:classId/:subjectId/target-mean', DosController.setSubjectTargetMean);

export default router;

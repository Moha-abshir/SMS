import { requireExamAccess, requireSchoolwideResultsAccess } from '../../middleware/examAccess.js';
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { SchoolwideOverviewController } from './schoolwide-overview.controller.js';
import { ExamResultSmsError, getExamResultSmsProgress, queueExamResultSms } from './examResultSms.service.js';

const router = Router();

router.use(authenticate, requireExamAccess);

router.get('/', requireSchoolwideResultsAccess, SchoolwideOverviewController.getSchoolwideOverview);
router.get('/classes/:classId', requireSchoolwideResultsAccess, SchoolwideOverviewController.getGradeOverview);
router.route('/exams/:examId/result-sms').all((req, res, next) => {
  if (req.user?.roleName !== 'HEAD_TEACHER') {
    res.status(403).json({ success: false, message: 'Only the Headteacher can dispatch exam results.' });
    return;
  }
  if (!z.uuid().safeParse(req.params.examId).success) {
    res.status(400).json({ success: false, message: 'Select a valid examination.' });
    return;
  }
  next();
}).get(async (req, res) => {
  try {
    res.json({ success: true, data: await getExamResultSmsProgress(req.params.examId) });
  } catch (error) {
    res.status(500).json({ success: false, message: publicErrorMessage(error, 'Could not load exam SMS progress.') });
  }
}).post(async (req, res) => {
  try {
    await queueExamResultSms(req.params.examId, req.user!.id);
    res.status(202).json({ success: true, data: await getExamResultSmsProgress(req.params.examId) });
  } catch (error) {
    res.status(error instanceof ExamResultSmsError ? error.status : 500)
      .json({ success: false, message: publicErrorMessage(error, 'Could not start exam SMS dispatch.') });
  }
});

export default router;

import { Router } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { AcademicTermsController } from './academicTerms.controller.js';
import { z } from 'zod';
import { previewYearEndPromotion, runYearEndPromotion } from './yearEndPromotion.js';
import { TermTransitionError } from './termTransition.js';

const router = Router();

router.use(authenticate);

router.get('/', AcademicTermsController.getAllTerms);
router.get('/year-end-promotion', authorizePermission('settings:manage'), async (req, res) => {
  if (req.user?.roleName !== 'HEAD_TEACHER') return res.sendStatus(403);
  try {
    return res.json({ success: true, data: await previewYearEndPromotion() });
  } catch (error) {
    const status = error instanceof TermTransitionError ? error.status : 500;
    return res.status(status).json({ success: false, message: error instanceof TermTransitionError ? error.message : 'Could not load the promotion preview.' });
  }
});
router.post('/year-end-promotion', authorizePermission('settings:manage'), async (req, res) => {
  if (req.user?.roleName !== 'HEAD_TEACHER') return res.sendStatus(403);
  const parsed = z.object({
    fromYear: z.number().int(),
    token: z.string().regex(/^[0-9a-f]{64}$/),
    completionStatus: z.enum(['GRADUATED', 'TRANSFERRED']).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Review the promotion before confirming.' });
  try {
    return res.json({ success: true, data: await runYearEndPromotion(parsed.data, req.user.id) });
  } catch (error) {
    const status = error instanceof TermTransitionError ? error.status : 500;
    return res.status(status).json({ success: false, message: error instanceof TermTransitionError ? error.message : 'Could not complete the promotion.' });
  }
});
router.get('/:id/transition-review', authorizePermission('settings:manage'), AcademicTermsController.getTransitionReview);
router.put('/:id', authorizePermission('settings:manage'), AcademicTermsController.updateTerm);

export default router;

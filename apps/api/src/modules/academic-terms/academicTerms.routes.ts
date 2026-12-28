import { Router } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { AcademicTermsController } from './academicTerms.controller.js';
import { z } from 'zod';
import {
  completePendingGraduation,
  listPendingGraduations,
  previewYearEndPromotion,
  runYearEndPromotion,
} from './yearEndPromotion.js';
import { TermTransitionError } from './termTransition.js';
import { FinanceValidationError } from '../finance/financeRules.js';
import { logServerError, publicErrorMessage } from '../../utils/publicError.js';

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
    completionStatus: z.enum(['GRADUATED', 'TRANSFERRED', 'PENDING_GRADUATION']).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Review the promotion before confirming.' });
  try {
    return res.json({ success: true, data: await runYearEndPromotion(parsed.data, req.user.id) });
  } catch (error) {
    const status = error instanceof TermTransitionError ? error.status : 500;
    return res.status(status).json({ success: false, message: error instanceof TermTransitionError ? error.message : 'Could not complete the promotion.' });
  }
});
router.get('/pending-graduations', authorizePermission('settings:manage'), async (req, res) => {
  if (req.user?.roleName !== 'HEAD_TEACHER') return res.sendStatus(403);
  try {
    return res.json({ success: true, data: await listPendingGraduations() });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Could not load learners pending graduation.' });
  }
});
router.post('/pending-graduations/:studentId/graduate', authorizePermission('settings:manage'), async (req, res) => {
  if (req.user?.roleName !== 'HEAD_TEACHER') return res.sendStatus(403);
  const idParsed = z.uuid().safeParse(req.params.studentId);
  if (!idParsed.success) return res.status(400).json({ success: false, message: 'Invalid learner identifier.' });
  const body = req.body?.settlement?.settleBalance
    ? {
        settleBalance: true as const,
        amountPaid: req.body.settlement.amountPaid,
        paymentMethod: req.body.settlement.paymentMethod as 'CASH' | 'MANUAL_MPESA',
        mpesaRefCode: req.body.settlement.mpesaRefCode as string | undefined,
        notes: req.body.settlement.notes as string | undefined,
        requestKey: req.body.settlement.requestKey as string | undefined,
      }
    : undefined;
  try {
    const result = await completePendingGraduation(idParsed.data, req.user.id, body);
    return res.json({
      success: true,
      data: result,
      message: result.paymentId
        ? `Fee balance settled (Receipt ${result.receiptNumber}) and learner graduated.`
        : 'Learner graduated successfully.',
    });
  } catch (error: any) {
    if (error instanceof TermTransitionError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error instanceof FinanceValidationError || error instanceof z.ZodError) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Could not graduate learner.') });
    }
    logServerError('Pending graduation failed', error);
    return res.status(500).json({ success: false, message: 'Could not graduate learner.' });
  }
});
router.get('/:id/transition-review', authorizePermission('settings:manage'), AcademicTermsController.getTransitionReview);
router.put('/:id', authorizePermission('settings:manage'), AcademicTermsController.updateTerm);

export default router;

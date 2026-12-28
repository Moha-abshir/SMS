import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { intakePaymentMethods } from '@school/shared/types';
import { authenticate } from '../../middleware/auth.js';
import { publicErrorMessage, logServerError } from '../../utils/publicError.js';
import { FinanceValidationError, isBursarUnavailableOnLeave } from '../finance/financeRules.js';
import { FeeIntakeError, FeePaymentIntakeService } from './feePaymentIntake.service.js';

const router = Router();
router.use(authenticate);
const only = (...roles: ('SECRETARY' | 'BURSAR' | 'HEAD_TEACHER')[]): import('express').RequestHandler => (req, res, next) => {
  if (roles.some((role) => role === req.user?.roleName)) return next();
  res.status(403).json({ success: false, message: 'You do not have access to this fee intake action.' });
};
const bursarOrHeadOnLeave: (allowHeadWhenBursarActive?: boolean) => import('express').RequestHandler =
  (allowHeadWhenBursarActive = false) => async (req, res, next) => {
    const role = req.user?.roleName;
    if (role === 'BURSAR' || (allowHeadWhenBursarActive && role === 'SECRETARY')) return next();
    if (role === 'HEAD_TEACHER') {
      try {
        if (await isBursarUnavailableOnLeave()) return next();
      } catch {
        return res.status(503).json({ success: false, message: 'Could not verify Bursar availability. Please retry.' });
      }
    }
    return res.status(403).json({ success: false, message: 'You do not have access to this fee intake action.' });
  };

function respond(action: (req: Request) => Promise<unknown>, fallback: string, status = 200) {
  return async (req: Request, res: Response) => {
    try {
      res.status(status).json({ success: true, data: await action(req) });
    } catch (error) {
      const validation = error instanceof z.ZodError || error instanceof FinanceValidationError || error instanceof FeeIntakeError;
      if (!validation) logServerError('Fee intake request failed', error);
      res.status(error instanceof FeeIntakeError ? error.status : validation ? 400 : 500).json({
        success: false, message: error instanceof z.ZodError ? 'Check the payment details and try again.' : publicErrorMessage(error, fallback),
      });
    }
  };
}

const submission = z.object({
  requestId: z.uuid(), studentId: z.uuid(), termId: z.uuid(), amount: z.string().trim().min(1).max(20),
  paymentDate: z.iso.date(), paymentMethod: z.enum(intakePaymentMethods),
  reference: z.string().trim().max(50).optional(), proofDetails: z.string().trim().max(1000).optional(),
});
const review = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('POST'), verified: z.literal(true) }),
  z.object({ decision: z.literal('DECLINE'), reason: z.string().trim().min(1).max(500) }),
]);
const listQuery = z.object({
  status: z.enum(['PENDING', 'POSTED', 'DECLINED']).optional(),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

router.get('/learners', only('SECRETARY'), respond((req) =>
  FeePaymentIntakeService.search(z.string().trim().min(2).max(100).parse(req.query.q)), 'Could not find learners.'));
router.get('/learners/:id/balance', bursarOrHeadOnLeave(true), respond((req) =>
  FeePaymentIntakeService.balance(z.uuid().parse(req.params.id)), 'Could not load the learner’s balance.'));
router.get('/learners/:id/payments', only('SECRETARY'), respond((req) => {
  const { offset } = listQuery.parse(req.query);
  return FeePaymentIntakeService.paymentHistory(z.uuid().parse(req.params.id), offset);
}, 'Could not load the learner’s payment history.'));
router.post('/submissions', only('SECRETARY'), respond((req) =>
  FeePaymentIntakeService.submit(submission.parse(req.body), req.user!.id), 'Could not confirm submission. Check your submission history or retry.', 201));
router.get('/submissions/mine', only('SECRETARY'), respond((req) => {
  const { status, offset } = listQuery.parse(req.query);
  return FeePaymentIntakeService.list(req.user!.id, status, offset);
}, 'Could not load your submissions.'));
router.delete('/submissions/:id', only('SECRETARY'), respond((req) =>
  FeePaymentIntakeService.cancel(z.uuid().parse(req.params.id), req.user!.id), 'Could not cancel this submission.'));
router.get('/review', only('BURSAR', 'HEAD_TEACHER'), respond((req) => {
  const { status, offset } = listQuery.parse(req.query);
  return FeePaymentIntakeService.list(undefined, status, offset);
}, 'Could not load the intake queue.'));
router.put('/review/:id', bursarOrHeadOnLeave(false), respond((req) => {
  const input = review.parse(req.body);
  return FeePaymentIntakeService.decide(z.uuid().parse(req.params.id), req.user!.id, input.decision,
    input.decision === 'DECLINE' ? input.reason : undefined);
}, 'Could not confirm the review outcome. Check the queue before retrying.'));

export default router;

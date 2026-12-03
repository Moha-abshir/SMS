import { z } from 'zod';
import {
  ParentPaymentsService,
  parentPaymentInput,
} from './parentPayments.service.js';
import { FeeDeferralsService } from './feeDeferrals.service.js';
import { currentFinanceTerm, FinanceValidationError } from './financeRules.js';
import { publicErrorMessage, logServerError } from '../../utils/publicError.js';
import { Router } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { FinanceController } from './finance.controller.js';

const router = Router();

router.use(authenticate);

const respond =
  (handler: any, mutation = false) =>
  async (req: any, res: any) => {
    try {
      return res.json({ success: true, data: await handler(req) });
    } catch (error: any) {
      const domain =
        error instanceof z.ZodError ||
        error instanceof FinanceValidationError ||
        error.status === 403;
      if (!domain)
        logServerError(
          mutation
            ? 'Parent finance outcome unconfirmed'
            : 'Finance read failed',
          error,
        );
      return res
        .status(
          error.status === 403 ? 403 : domain ? 400 : mutation ? 503 : 500,
        )
        .json({
          success: false,
          message: domain
            ? publicErrorMessage(error, 'Invalid finance request.')
            : mutation
              ? 'Payment outcome could not be confirmed. Retry the same request or check history.'
              : 'Could not load finance records.',
        });
    }
  };
router.get(
  '/current-period',
  authorizePermission('finance:view'),
  respond(() => currentFinanceTerm()),
);
router.get(
  '/parents',
  authorizePermission('finance:view'),
  respond((req: any) =>
    ParentPaymentsService.search(
      z.string().trim().min(2).max(100).parse(req.query.search),
    ),
  ),
);
router.get(
  '/parents/:id/payment-context',
  authorizePermission('finance:view'),
  respond((req: any) =>
    ParentPaymentsService.context(z.uuid().parse(req.params.id)),
  ),
);
router.post(
  '/parent-payments',
  authorizePermission('finance:record_payment'),
  respond(
    (req: any) =>
      ParentPaymentsService.record(
        parentPaymentInput.parse(req.body),
        req.user.id,
      ),
    true,
  ),
);
router.get(
  '/parent-payments/:id/carry-forward',
  authorizePermission('finance:record_payment'),
  respond((req: any) => {
    if (req.user.roleName !== 'BURSAR')
      throw Object.assign(
        new Error('Only the bursar can request carry-forward here.'),
        { status: 403 },
      );
    return FeeDeferralsService.paymentOptions(
      z.uuid().parse(req.params.id),
      req.user.id,
    );
  }),
);
router.post(
  '/parent-payments/:id/carry-forward',
  authorizePermission('finance:record_payment'),
  respond((req: any) => {
    if (req.user.roleName !== 'BURSAR')
      throw Object.assign(
        new Error('Only the bursar can request carry-forward here.'),
        { status: 403 },
      );
    const body = z
      .object({
        selections: z
          .array(
            z.object({
              studentId: z.uuid(),
              termId: z.uuid(),
              expectedAmount: z.string().max(20),
            }),
          )
          .min(1)
          .max(500),
        reason: z.string().trim().max(2000).optional(),
      })
      .parse(req.body);
    return FeeDeferralsService.requestAfterPayment(
      z.uuid().parse(req.params.id),
      req.user.id,
      body.selections,
      body.reason,
    );
  }, true),
);
router.get(
  '/carry-forward',
  authorizePermission('finance:view'),
  respond((req: any) =>
    FeeDeferralsService.list(
      z.coerce
        .number()
        .int()
        .min(0)
        .max(100000)
        .default(0)
        .parse(req.query.offset),
    ),
  ),
);
router.get(
  '/students/:studentId/carry-options',
  authorizePermission('finance:view'),
  respond((req: any) =>
    FeeDeferralsService.options(z.uuid().parse(req.params.studentId)),
  ),
);
router.post(
  '/carry-forward',
  authorizePermission('finance:record_payment'),
  respond((req: any) => {
    const body = z
      .object({
        studentId: z.uuid(),
        termId: z.uuid(),
        reason: z.string().trim().max(2000).optional(),
        currentTermId: z.uuid().optional(),
        expectedAmount: z.string().optional(),
      })
      .parse(req.body);
    return FeeDeferralsService.request(
      body.studentId,
      body.termId,
      body.reason,
      req.user.id,
      req.user.roleName,
      body.currentTermId,
      body.expectedAmount,
    );
  }, true),
);
router.put(
  '/carry-forward/:id/decision',
  authorizePermission('finance:view'),
  respond((req: any) => {
    if (req.user.roleName !== 'HEAD_TEACHER')
      throw Object.assign(
        new Error('Only the Head Teacher can approve carry-forward.'),
        { status: 403 },
      );
    const body = z
      .object({
        approve: z.boolean(),
        expectedAmount: z.string(),
        currentTermId: z.uuid(),
        reason: z.string().trim().max(2000).optional(),
      })
      .parse(req.body);
    return FeeDeferralsService.decide(
      z.uuid().parse(req.params.id),
      body.approve,
      body.expectedAmount,
      body.reason,
      req.user.id,
      req.user.roleName,
      body.currentTermId,
    );
  }, true),
);

// Financial summary
router.get('/summary', authorizePermission('finance:view'), FinanceController.getFinancialSummary);

router.get('/billing-preview', authorizePermission('finance:view'), FinanceController.previewBilling);
router.post('/billing', authorizePermission('finance:bill'), FinanceController.generateBills);

router.get('/learners', authorizePermission('finance:view'), respond((req: any) =>
  ParentPaymentsService.searchLearners(z.string().trim().min(2).max(100).parse(req.query.search)),
));

router.get('/receipts/:paymentId' , authorizePermission('finance:view'), async (req,res) => {
  try {
    const { z } = await import('zod');
    const { FinanceService } = await import('./finance.service.js');
    const data = await FinanceService.getReceipt(z.uuid().parse(req.params.paymentId));
    res.json({success:true,data});
  } catch { res.status(400).json({success:false,message:'Could not load this receipt.'}); }
});

// Fee payments
router.get('/payments', authorizePermission('finance:view'), FinanceController.getPayments);
router.post('/payments', authorizePermission('finance:record_payment'), FinanceController.recordPayment);

router.get('/reconciliation', authorizePermission('finance:view'), FinanceController.reconciliation);
router.get('/reversals/history', authorizePermission('finance:view'), FinanceController.reversalHistory);

// Payment reversals queue
router.get('/reversals/pending', authorizePermission('finance:view'), FinanceController.getPendingReversals);
router.post('/reversals', authorizePermission('finance:record_payment'), FinanceController.requestReversal);
router.put('/reversals/:id/approve', authorizePermission('finance:reversal_approve'), FinanceController.approveReversal);
router.put('/reversals/:id/reject', authorizePermission('finance:reversal_approve'), FinanceController.rejectReversal);

// Student statement
router.get('/students/:studentId/statement', authorizePermission('finance:view'), FinanceController.getStudentStatement);

export default router;

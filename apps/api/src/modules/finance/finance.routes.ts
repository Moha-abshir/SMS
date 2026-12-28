import { z } from 'zod';
import {
  ParentPaymentsService,
  parentPaymentInput,
} from './parentPayments.service.js';
import { FeeDeferralsService } from './feeDeferrals.service.js';
import { FeeWaiversService, WAIVER_CATEGORIES } from './feeWaivers.service.js';
import { FeeSmsService } from './feeSms.service.js';
import { currentFinanceTerm, FinanceValidationError } from './financeRules.js';
import { publicErrorMessage, logServerError } from '../../utils/publicError.js';
import { Router } from 'express';
import { authenticate, authorizePermission, hasDelegatedPermission } from '../../middleware/auth.js';
import { FinanceController } from './finance.controller.js';

const router = Router();

router.use(authenticate);

const rejectSecretary = (req: any, res: any, next: any) => {
  if (req.user?.roleName === 'SECRETARY') {
    return res.status(403).json({
      success: false,
      message: 'Direct fee payment recording is not allowed for the Secretary. Use the Fee Intake Queue.',
    });
  }
  return next();
};
const requireFeeReminderAccess = (req: any, res: any, next: any) => {
  if (
    ['BURSAR', 'HEAD_TEACHER'].includes(req.user?.roleName) ||
    hasDelegatedPermission(req, 'parent_sms:send')
  ) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: 'Fee reminder SMS access is restricted to the Bursar and Head Teacher.',
  });
};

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
  authorizePermission(['finance:view', 'finance:record_payment']),
  respond(() => currentFinanceTerm()),
);
router.get(
  '/parents',
  authorizePermission(['finance:view', 'finance:record_payment']),
  respond((req: any) =>
    ParentPaymentsService.search(
      z.string().trim().min(2).max(100).parse(req.query.search),
    ),
  ),
);
router.get(
  '/parents/:id/payment-context',
  authorizePermission(['finance:view', 'finance:record_payment']),
  respond((req: any) =>
    ParentPaymentsService.context(z.uuid().parse(req.params.id)),
  ),
);
router.post(
  '/parent-payments',
  authorizePermission('finance:record_payment'),
  rejectSecretary,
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
  rejectSecretary,
  respond((req: any) => {
    return FeeDeferralsService.paymentOptions(
      z.uuid().parse(req.params.id),
      req.user.id,
    );
  }),
);
router.post(
  '/parent-payments/:id/carry-forward',
  authorizePermission('finance:record_payment'),
  rejectSecretary,
  respond((req: any) => {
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
  rejectSecretary,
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

// Fee waivers (F2: Bursar-requested -> Head-Teacher-approved)
router.get(
  '/waivers',
  authorizePermission('finance:view'),
  respond((req: any) => {
    const query = z
      .object({
        offset: z.coerce.number().int().min(0).max(100000).default(0),
        status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
      })
      .parse(req.query);
    return FeeWaiversService.list(query.offset, query.status);
  }),
);
router.get(
  '/students/:studentId/waiver-options',
  authorizePermission('finance:view'),
  respond((req: any) =>
    FeeWaiversService.options(z.uuid().parse(req.params.studentId)),
  ),
);
router.post(
  '/waivers',
  authorizePermission('finance:record_payment'),
  rejectSecretary,
  respond((req: any) => {
    const body = z
      .object({
        studentId: z.uuid(),
        termId: z.uuid(),
        category: z.enum(WAIVER_CATEGORIES),
        amount: z.union([z.string().min(1).max(20), z.number().positive()]),
        reason: z.string().trim().min(5).max(1000),
      })
      .parse(req.body);
    return FeeWaiversService.request(body, req.user.id);
  }, true),
);
router.put(
  '/waivers/:id/decision',
  authorizePermission('finance:view'),
  respond((req: any) => {
    if (req.user.roleName !== 'HEAD_TEACHER') {
      throw Object.assign(
        new Error('Only the Head Teacher can approve or decline fee waivers.'),
        { status: 403 },
      );
    }
    const body = z
      .object({
        approve: z.boolean(),
        approvedAmount: z.union([z.string().min(1).max(20), z.number().positive()]).optional(),
        reason: z.string().trim().max(1000).optional(),
      })
      .parse(req.body);
    return FeeWaiversService.decide(
      z.uuid().parse(req.params.id),
      body,
      req.user.id,
      req.user.roleName,
    );
  }, true),
);

// Bulk fee reminder SMS campaigns (F7)
const reminderFilterSchema = z.object({
  classId: z.uuid().optional(),
  minBalance: z.string().trim().max(20).optional(),
  excludeCarryApproved: z.union([z.boolean(), z.enum(['true', 'false'])]).optional().transform((v) => v === true || v === 'true'),
  customNote: z.string().trim().max(160).optional(),
});
router.get(
  '/fee-reminders/preview',
  requireFeeReminderAccess,
  respond((req: any) => FeeSmsService.previewReminders(reminderFilterSchema.parse(req.query))),
);
router.post(
  '/fee-reminders/send',
  requireFeeReminderAccess,
  respond((req: any) => {
    const body = reminderFilterSchema
      .extend({ requestId: z.uuid() })
      .parse(req.body);
    return FeeSmsService.sendReminders(body, req.user.id);
  }, true),
);

// Financial summary
router.get('/summary', authorizePermission('finance:view'), FinanceController.getFinancialSummary);

router.get('/billing-preview', authorizePermission('finance:view'), FinanceController.previewBilling);
router.post('/billing', authorizePermission('finance:bill'), FinanceController.generateBills);

router.get('/learners', authorizePermission(['finance:view', 'finance:record_payment']), respond((req: any) =>
  ParentPaymentsService.searchLearners(z.string().trim().min(2).max(100).parse(req.query.search)),
));

router.get('/receipts/:paymentId', authorizePermission(['finance:view', 'finance:record_payment']), async (req,res) => {
  try {
    const { z } = await import('zod');
    const { FinanceService } = await import('./finance.service.js');
    const data = await FinanceService.getReceipt(z.uuid().parse(req.params.paymentId));
    res.json({success:true,data});
  } catch { res.status(400).json({success:false,message:'Could not load this receipt.'}); }
});

// Fee payments
router.get('/payments', authorizePermission('finance:view'), FinanceController.getPayments);
router.post('/payments', authorizePermission('finance:record_payment'), rejectSecretary, FinanceController.recordPayment);

router.get('/reconciliation', authorizePermission('finance:view'), FinanceController.reconciliation);

// Student statement
router.get('/students/:studentId/statement', authorizePermission('finance:view'), FinanceController.getStudentStatement);

export default router;

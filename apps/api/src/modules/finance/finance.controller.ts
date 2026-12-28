import { financeDate } from '../bursar/bursar.rules.js';
import { FinanceValidationError } from './financeRules.js';
import { z } from 'zod';
import { publicErrorMessage, logServerError } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { FinanceService } from './finance.service.js';

const recordPaymentSchema = z.object({
  studentId: z.uuid(),
  requestKey: z.uuid(),
  amountPaid: z.union([z.string(), z.number()]),
  paymentMethod: z.enum(['CASH', 'MANUAL_MPESA', 'MPESA_STK_PUSH', 'BANK_DEPOSIT', 'CHEQUE', 'OTHER']),
  mpesaRefCode: z.string().trim().max(50).optional(),
  bankRefNumber: z.string().trim().max(100).optional(),
  paidBy: z.string().trim().max(200).optional(),
  academicYear: z.coerce.number().int().min(2000).max(2200),
  termNumber: z.coerce.number().int().min(1).max(3),
  notes: z.string().trim().max(2000).optional(),
  paymentDate: z.union([z.string().min(1), z.date()]),
  billId: z.uuid().optional(),
});
const periodQuerySchema = z.object({
  academicYear: z.coerce.number().int().min(2000).max(2200),
  termNumber: z.coerce.number().int().min(1).max(3).optional(),
});
const requiredPeriodSchema = z.object({
  academicYear: z.coerce.number().int().min(2000).max(2200),
  termNumber: z.coerce.number().int().min(1).max(3),
});

export class FinanceController {
  static async recordPayment(req: Request, res: Response) {
    try {
      const parsed = recordPaymentSchema.parse(req.body);
      const payment = await FinanceService.recordPayment(
        {
          ...parsed,
          paidBy: parsed.paidBy ?? '',
        },
        req.user!.id,
      );
      return res.status(payment.alreadyRecorded ? 200 : 201).json({
        success: true,
        data: payment,
        message: `${payment.alreadyRecorded ? 'Payment already recorded. Original receipt' : 'Payment recorded successfully. Receipt'} #${payment.receiptNumber}`,
      });
    } catch (error: any) {
      const validation =
        error instanceof FinanceValidationError || error instanceof z.ZodError;
      if (!validation) logServerError('Payment outcome unconfirmed', error);
      return res
        .status(validation ? 400 : 503)
        .json({
          success: false,
          message: validation
            ? error instanceof z.ZodError
              ? 'Invalid payment details. Reload the payment form and try again.'
              : publicErrorMessage(error, 'Invalid payment details.')
            : 'Payment could not be confirmed. Check the ledger or retry the same payment request; do not create a new attempt.',
        });
    }
  }

  static async getPayments(req: Request, res: Response) {
    try {
      const filters = z
        .object({
          studentId: z.uuid().optional(),
          academicYear: z.coerce.number().int().min(2000).max(2200),
          termNumber: z.coerce.number().int().min(1).max(3).optional(),
          limit: z.coerce.number().int().min(1).max(100).optional(),
          offset: z.coerce.number().int().min(0).max(1000000).optional(),
          search: z.string().max(100).optional(),
          from: financeDate.optional(),
          to: financeDate.optional(),
        })
        .parse(req.query);
      const payments = await FinanceService.paymentPage(filters);
      return res.status(200).json({ success: true, data: payments });
    } catch (error: any) {
      return res.status(error instanceof z.ZodError ? 400 : 500).json({
        success: false,
        message:
          error instanceof z.ZodError
            ? 'Invalid payment filters.'
            : publicErrorMessage(error, 'Failed to fetch payments'),
      });
    }
  }

  static async getFinancialSummary(req: Request, res: Response) {
    try {
      const { academicYear, termNumber } = periodQuerySchema.parse(req.query);

      const summary = await FinanceService.getFinancialSummary(
        academicYear,
        termNumber,
      );
      return res.status(200).json({ success: true, data: summary });
    } catch (error: any) {
      if (error instanceof z.ZodError || error instanceof FinanceValidationError) {
        return res.status(400).json({
          success: false,
          message: error instanceof z.ZodError ? 'Invalid academic year or term.' : publicErrorMessage(error, 'Invalid academic year or term.'),
        });
      }
      return res.status(500).json({
        success: false,
        message: publicErrorMessage(error, 'Failed to fetch financial summary'),
      });
    }
  }

  static async reconciliation(req: Request, res: Response) {
    try {
      const { academicYear, termNumber } = periodQuerySchema.parse(req.query);
      return res.json({
        success: true,
        data: await FinanceService.reconciliation(academicYear, termNumber),
      });
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error instanceof z.ZodError
          ? 'Invalid academic year or term.'
          : publicErrorMessage(
              error,
              'Could not reconcile financial records.',
            ),
      });
    }
  }
  static async previewBilling(req: Request, res: Response) {
    try {
      const { academicYear, termNumber } = requiredPeriodSchema.parse(req.query);
      return res.json({
        success: true,
        data: await FinanceService.previewBilling(academicYear, termNumber),
      });
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error instanceof z.ZodError
          ? 'Invalid academic year or term.'
          : publicErrorMessage(error, 'Could not preview term bills.'),
      });
    }
  }
  static async generateBills(req: Request, res: Response) {
    try {
      const { academicYear, termNumber } = requiredPeriodSchema.parse(req.body);
      return res.json({
        success: true,
        data: await FinanceService.generateBills(
          academicYear,
          termNumber,
          req.user!.id,
        ),
      });
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error instanceof z.ZodError
          ? 'Invalid academic year or term.'
          : publicErrorMessage(error, 'Could not generate term bills.'),
      });
    }
  }

  static async getStudentStatement(req: Request, res: Response) {
    try {
      const studentId = z.uuid().parse(req.params.studentId);
      const { academicYear, termNumber } = periodQuerySchema.parse(req.query);
      const statement = await FinanceService.getStudentStatement(studentId, {
        academicYear,
        termNumber,
      });
      return res.status(200).json({ success: true, data: statement });
    } catch (error: any) {
      const status = error instanceof z.ZodError
        ? 400
        : error instanceof FinanceValidationError
          ? error.status
          : 500;
      return res.status(status).json({
        success: false,
        message: error instanceof z.ZodError
          ? 'Invalid learner identifier or period.'
          : publicErrorMessage(error, 'Failed to fetch student statement'),
      });
    }
  }
}

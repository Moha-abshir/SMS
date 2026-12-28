import { z } from 'zod';
import { logServerError, publicErrorMessage } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { hasEffectivePermission } from '../../middleware/auth.js';
import {
  AdmissionsService,
  SecretaryAdmissionAccessError,
  createTransferRequestInput,
  rejectTransferRequestInput,
} from './admissions.service.js';
import { parseExcelWorkbook } from './admissionsExcel.js';
import { getLearnerDetails, learnerDetailsInput, LearnerDetailsError, updateLearnerDetails } from './learnerDetails.js';

function handleLearnerDetailsError(res: Response, error: unknown) {
  if (error instanceof LearnerDetailsError)
    return res.status(error.status).json({ success: false, message: error.message });
  if (error instanceof z.ZodError)
    return res.status(400).json({ success: false, message: 'Check the learner and guardian details and try again.' });
  logServerError('Learner details request failed', error);
  return res.status(500).json({ success: false, message: 'Could not complete the learner details request.' });
}

export class AdmissionsController {
  static async searchGuardians(req: Request, res: Response) {
    try {
      const q = req.query.q as string;
      const results = await AdmissionsService.searchGuardians(q || '');
      return res.status(200).json({ success: true, data: results });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to search guardians') });
    }
  }

  static async getClasses(req: Request, res: Response) {
    try {
      const classList = req.user?.roleName === 'SECRETARY'
        ? await AdmissionsService.getClasses()
        : await AdmissionsService.seedClassesIfEmpty();
      return res.status(200).json({ success: true, data: classList });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch classes') });
    }
  }

  static async admitStudent(req: Request, res: Response) {
    try {
      const { student, guardian } = req.body;
      const userRole = req.user?.roleName || 'HEAD_TEACHER';
      const mode = userRole === 'SECRETARY' ? 'secretary' : userRole === 'HEAD_TEACHER';

      const created = await AdmissionsService.admitStudent(student, guardian, req.user!.id, mode);
      return res.status(201).json({
        success: true,
        data: created,
        message: created.status === 'ACTIVE' ? 'Student admitted successfully' : 'Student admission submitted for Head Teacher approval',
      });
    } catch (error: any) {
      if (error instanceof SecretaryAdmissionAccessError) return res.status(403).json({ success: false, message: error.message });
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to admit student') });
    }
  }

  static async getImportTemplateCsv(req: Request, res: Response) {
    try {
      const csv = AdmissionsService.getImportTemplateCsv();
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="student_admission_template.csv"');
      return res.status(200).send(csv);
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to generate template') });
    }
  }

  static async getImportTemplateXlsx(_req: Request, res: Response) {
    try {
      const buffer = await AdmissionsService.getImportTemplateXlsx();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="student_admission_template.xlsx"');
      return res.status(200).send(buffer);
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to generate Excel template') });
    }
  }

  static async parseBulkImportExcel(req: Request, res: Response) {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ success: false, message: 'Upload an Excel (.xlsx) file to preview.' });
      }
      if (!file.originalname.toLowerCase().endsWith('.xlsx')) {
        return res.status(400).json({ success: false, message: 'Only Excel (.xlsx) files are supported.' });
      }
      const data = await AdmissionsService.previewExcelImport(file.buffer);
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Could not read the Excel file.') });
    }
  }

  static async bulkImportStudents(req: Request, res: Response) {
    try {
      let input = req.body;
      if (req.file) {
        if (!req.file.originalname.toLowerCase().endsWith('.xlsx')) {
          return res.status(400).json({ success: false, message: 'Only Excel (.xlsx) files are supported.' });
        }
        const parsed = await parseExcelWorkbook(req.file.buffer);
        input = parsed.rows;
      }
      // Both Head Teacher and Secretary bulk imports activate learners immediately
      const result = await AdmissionsService.bulkImportStudents(
        input,
        req.user!.id,
        true,
      );
      return res.status(200).json({
        success: true,
        data: result,
        message: `Imported ${result.insertedCount} student(s)${result.errors.length ? ` with ${result.errors.length} skipped row(s)` : ''}`,
      });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Bulk import failed') });
    }
  }

  static async getPendingAdmissions(req: Request, res: Response) {
    try {
      const pending = await AdmissionsService.getPendingAdmissions();
      return res.status(200).json({ success: true, data: pending });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch pending admissions') });
    }
  }

  static async getMySubmissions(req: Request, res: Response) {
    try {
      const data = await AdmissionsService.getSecretarySubmissions(req.user!.id);
      return res.json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to load your admissions submissions') });
    }
  }

  static async approveAdmission(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const updated = await AdmissionsService.approveAdmission(id, req.user!.id);
      return res.status(200).json({ success: true, data: updated, message: 'Student admission approved' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to approve admission') });
    }
  }

  static async rejectAdmission(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const updated = await AdmissionsService.rejectAdmission(id, reason || 'Admission rejected by administrator', req.user!.id);
      return res.status(200).json({ success: true, data: updated, message: 'Student admission rejected' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to reject admission') });
    }
  }

  static async getLearnerExitBalance(req: Request, res: Response) {
    try {
      const data = await AdmissionsService.getLearnerExitBalance(z.uuid().parse(req.params.id));
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Could not load learner fee balance.') });
    }
  }

  static async getArchivedStudents(_req: Request, res: Response) {
    try {
      const data = await AdmissionsService.getArchivedStudents();
      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch archived learners') });
    }
  }

  static async expelStudent(req: Request, res: Response) {
    try {
      const id = z.uuid().parse(req.params.id);
      const { reason, allowWithBalance, settlement } = req.body || {};
      if (settlement?.settleBalance && (req.user?.roleName === 'SECRETARY' || !hasEffectivePermission(req, 'finance:record_payment'))) {
        return res.status(403).json({
          success: false,
          message: "Settling a learner's fee balance requires 'finance:record_payment' permission.",
        });
      }
      if (!reason || !String(reason).trim()) {
        return res.status(400).json({ success: false, message: 'Expulsion reason is required' });
      }
      const result = await AdmissionsService.expelStudent(id, String(reason).trim(), req.user!.id, {
        allowWithBalance: Boolean(allowWithBalance),
        settlement: settlement?.settleBalance
          ? {
              settleBalance: true,
              amountPaid: settlement.amountPaid,
              paymentMethod: settlement.paymentMethod,
              mpesaRefCode: settlement.mpesaRefCode,
              notes: settlement.notes,
              requestKey: settlement.requestKey,
            }
          : undefined,
      });
      return res.status(200).json({
        success: true,
        data: result,
        message: result.paymentId
          ? `Fee balance settled (Receipt ${result.receiptNumber}) and student expelled.`
          : 'Student expelled successfully',
      });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to expel student') });
    }
  }

  static async transferStudent(req: Request, res: Response) {
    try {
      const id = z.uuid().parse(req.params.id);
      const { reason, allowWithBalance, settlement } = req.body || {};
      if (settlement?.settleBalance && (req.user?.roleName === 'SECRETARY' || !hasEffectivePermission(req, 'finance:record_payment'))) {
        return res.status(403).json({
          success: false,
          message: "Settling a learner's fee balance requires 'finance:record_payment' permission.",
        });
      }
      const result = await AdmissionsService.transferStudent(
        id,
        String(reason || 'Transferred to another institution').trim(),
        req.user!.id,
        {
          allowWithBalance: Boolean(allowWithBalance),
          settlement: settlement?.settleBalance
            ? {
                settleBalance: true,
                amountPaid: settlement.amountPaid,
                paymentMethod: settlement.paymentMethod,
                mpesaRefCode: settlement.mpesaRefCode,
                notes: settlement.notes,
                requestKey: settlement.requestKey,
              }
            : undefined,
        },
      );
      return res.status(200).json({
        success: true,
        data: result,
        message: result.paymentId
          ? `Fee balance settled (Receipt ${result.receiptNumber}) and student transferred.`
          : 'Student transfer approved and finalized',
      });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to process student transfer') });
    }
  }

  static async getLearnerDetails(req: Request, res: Response) {
    try {
      const data = await getLearnerDetails(
        z.uuid().parse(req.params.id),
        req.user!.roleName === 'SECRETARY',
        req.user!.roleName === 'HEAD_TEACHER',
      );
      return res.json({ success: true, data });
    } catch (error) {
      return handleLearnerDetailsError(res, error);
    }
  }

  static async updateLearnerDetails(req: Request, res: Response) {
    try {
      await updateLearnerDetails(z.uuid().parse(req.params.id), req.user!, learnerDetailsInput.parse(req.body));
      return res.json({ success: true, message: 'Learner details updated.' });
    } catch (error) {
      return handleLearnerDetailsError(res, error);
    }
  }

  static async requestTransfer(req: Request, res: Response) {
    try {
      const input = createTransferRequestInput.parse(req.body);
      const data = await AdmissionsService.requestStudentTransfer(input, req.user!.id);
      return res.status(201).json({
        success: true,
        data,
        message: 'Transfer request submitted for Head Teacher approval.',
      });
    } catch (error: any) {
      if (error instanceof SecretaryAdmissionAccessError) {
        return res.status(403).json({ success: false, message: error.message });
      }
      if (error instanceof z.ZodError) {
        return res.status(400).json({ success: false, message: error.issues[0]?.message || 'Check transfer details.' });
      }
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Could not submit transfer request.') });
    }
  }

  static async getPendingTransferRequests(_req: Request, res: Response) {
    try {
      const data = await AdmissionsService.getPendingTransferRequests();
      return res.json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Could not load pending transfer requests.') });
    }
  }

  static async getMyTransferRequests(req: Request, res: Response) {
    try {
      const data = await AdmissionsService.getSecretaryTransferRequests(req.user!.id);
      return res.json({ success: true, data });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Could not load your transfer requests.') });
    }
  }

  static async approveTransferRequest(req: Request, res: Response) {
    try {
      const id = z.uuid().parse(req.params.id);
      const { allowWithBalance, settlement } = req.body || {};
      if (settlement?.settleBalance && (req.user?.roleName === 'SECRETARY' || !hasEffectivePermission(req, 'finance:record_payment'))) {
        return res.status(403).json({
          success: false,
          message: "Settling a learner's fee balance requires 'finance:record_payment' permission.",
        });
      }
      const result = await AdmissionsService.approveTransferRequest(id, req.user!.id, {
        allowWithBalance: Boolean(allowWithBalance),
        settlement: settlement?.settleBalance
          ? {
              settleBalance: true,
              amountPaid: settlement.amountPaid,
              paymentMethod: settlement.paymentMethod,
              mpesaRefCode: settlement.mpesaRefCode,
              notes: settlement.notes,
              requestKey: settlement.requestKey,
            }
          : undefined,
      });
      return res.json({
        success: true,
        data: result,
        message: result.paymentId
          ? `Fee balance settled (Receipt ${result.receiptNumber}) and transfer approved.`
          : 'Transfer request approved and finalized.',
      });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Could not approve transfer request.') });
    }
  }

  static async rejectTransferRequest(req: Request, res: Response) {
    try {
      const id = z.uuid().parse(req.params.id);
      const { reason } = rejectTransferRequestInput.parse(req.body);
      const data = await AdmissionsService.rejectTransferRequest(id, reason, req.user!.id);
      return res.json({ success: true, data, message: 'Transfer request declined.' });
    } catch (error: any) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ success: false, message: error.issues[0]?.message || 'Enter a decline reason.' });
      }
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Could not decline transfer request.') });
    }
  }

  static async getStudents(req: Request, res: Response) {
    try {
      const studentsList = await AdmissionsService.getStudents(req.user?.roleName === 'SECRETARY');
      return res.status(200).json({ success: true, data: studentsList });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch students') });
    }
  }
}

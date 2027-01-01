import { z } from 'zod';
import { publicErrorMessage } from '../../utils/publicError.js';
import { Request, Response } from 'express';
import { SettingsService } from './settings.service.js';
import { R2Service } from '../../services/r2.service.js';

const updateSettingsSchema = z.object({
  schoolName: z.string().trim().min(1).max(200).optional(),
  schoolMotto: z.string().trim().max(300).optional(),
  contactPhone: z.string().trim().max(50).optional(),
  contactEmail: z.string().trim().max(150).optional(),
  address: z.string().trim().max(300).optional(),
  poBox: z.string().trim().max(100).optional(),
  county: z.string().trim().max(100).optional(),
  logoUrl: z.string().trim().max(500).optional(),
  lowerLogoUrl: z.string().trim().max(500).optional(),
  absenceSmsThreshold: z.coerce.number().int().min(1).max(30).optional(),
  expenseApprovalThreshold: z.union([z.null(), z.coerce.number().min(0).max(99999999.99)]).optional(),
  autoFeeReceiptSms: z.boolean().optional(),
  currentAcademicYear: z.coerce.number().int().min(2000).max(2100).optional(),
});

export class SettingsController {
  static async getSettings(req: Request, res: Response) {
    try {
      const settings = await SettingsService.getSettings();
      return res.status(200).json({ success: true, data: settings });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch settings') });
    }
  }

  static async getPublicSettings(req: Request, res: Response) {
    try {
      const settings = await SettingsService.getSettings();
      return res.status(200).json({
        success: true,
        data: {
          schoolName: settings.schoolName,
          schoolMotto: settings.schoolMotto,
          logoUrl: settings.logoUrl,
          lowerLogoUrl: settings.lowerLogoUrl ?? null,
          contactPhone: settings.contactPhone,
          contactEmail: settings.contactEmail,
          address: settings.address,
          poBox: settings.poBox,
          county: settings.county,
          currentAcademicYear: settings.currentAcademicYear,
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to fetch public settings') });
    }
  }

  static async updateSettings(req: Request, res: Response) {
    try {
      const parsed = updateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          message: parsed.error.issues[0]?.message || 'Invalid school settings payload.',
        });
      }
      if (parsed.data.currentAcademicYear !== undefined && req.user?.roleName !== "HEAD_TEACHER") {
        return res.status(403).json({
          success: false,
          message: "Only the Head Teacher can change the school academic year.",
        });
      }
      const updated = await SettingsService.updateSettings(parsed.data, req.user?.id);
      return res.status(200).json({ success: true, data: updated, message: 'School settings updated successfully' });
    } catch (error: any) {
      return res.status(400).json({ success: false, message: publicErrorMessage(error, 'Failed to update settings') });
    }
  }

  static async uploadLogo(req: Request, res: Response) {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, message: 'No logo image file provided' });
      }

      // Upload image to Cloudflare R2 bucket (or fallback to base64 Data URL)
      const logoUrl = await R2Service.uploadImage(req.file.buffer, req.file.originalname, 'logos');

      // Update systemSettings table with new logoUrl
      const updated = await SettingsService.updateSettings({ logoUrl });

      return res.status(200).json({
        success: true,
        data: updated,
        logoUrl,
        message: 'School logo uploaded, compressed, and saved successfully',
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to upload school logo') });
    }
  }

  static async uploadLowerLogo(req: Request, res: Response) {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, message: 'No logo image file provided' });
      }

      const lowerLogoUrl = await R2Service.uploadImage(req.file.buffer, req.file.originalname, 'logos');
      const updated = await SettingsService.updateSettings({ lowerLogoUrl });

      return res.status(200).json({
        success: true,
        data: updated,
        lowerLogoUrl,
        message: 'Pre-Primary & Lower Primary logo uploaded, compressed, and saved successfully',
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: publicErrorMessage(error, 'Failed to upload Pre-Primary & Lower Primary logo') });
    }
  }
}

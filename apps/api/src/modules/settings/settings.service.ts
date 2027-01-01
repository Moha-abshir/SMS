import { CurrentFeesService } from '../finance/currentFees.service.js';
import { db } from '../../config/db.js';
import { auditLogs, systemSettings, eq } from '@school/shared';

const DEFAULT_SYSTEM_SETTINGS = {
  id: 'default-settings',
  schoolName: 'Eldoret Muslim Academy',
  schoolMotto: 'Excellence in Knowledge & Virtue',
  contactPhone: '+254 714731331',
  contactEmail: 'eldoretmuslimacademy@gmail.com',
  address: 'Eldoret-Kitale Road near Tawakkal Mosque',
  poBox: 'P.O. Box 7768 – 30100, Eldoret',
  county: 'Eldoret, Uasin Gishu',
  currentAcademicYear: 2026,
  absenceSmsThreshold: 3,
  expenseApprovalThreshold: null as string | null,
  autoFeeReceiptSms: false,
  logoUrl: null,
  lowerLogoUrl: null,
};

// In-memory cache for system settings (5-minute TTL)
let cachedSettings: any = null;
let cachedSettingsTime = 0;
const CACHE_TTL_MS = 5 * 60 * 1000;

export class SettingsService {
  static invalidateCache() {
    cachedSettings = null;
    cachedSettingsTime = 0;
  }

  static async getSettings() {
    const now = Date.now();
    if (cachedSettings && now - cachedSettingsTime < CACHE_TTL_MS) {
      return cachedSettings;
    }

    try {
      const [settings] = await db.select().from(systemSettings).limit(1);
      if (!settings) {
        // Create initial default settings if none exist
        const [newSettings] = await db.insert(systemSettings).values({
          schoolName: DEFAULT_SYSTEM_SETTINGS.schoolName,
          schoolMotto: DEFAULT_SYSTEM_SETTINGS.schoolMotto,
          contactPhone: DEFAULT_SYSTEM_SETTINGS.contactPhone,
          contactEmail: DEFAULT_SYSTEM_SETTINGS.contactEmail,
          address: DEFAULT_SYSTEM_SETTINGS.address,
          poBox: DEFAULT_SYSTEM_SETTINGS.poBox,
          county: DEFAULT_SYSTEM_SETTINGS.county,
          currentAcademicYear: DEFAULT_SYSTEM_SETTINGS.currentAcademicYear,
          absenceSmsThreshold: DEFAULT_SYSTEM_SETTINGS.absenceSmsThreshold,
        }).returning();
        cachedSettings = newSettings;
        cachedSettingsTime = now;
        return newSettings;
      }
      cachedSettings = settings;
      cachedSettingsTime = now;
      return settings;
    } catch (error) {
      console.warn('[SettingsService] Database query failed (using cached/fallback settings):', error);
      if (cachedSettings) {
        return cachedSettings;
      }
      return DEFAULT_SYSTEM_SETTINGS;
    }
  }

  static async updateSettings(
    data: {
      schoolName?: string;
      schoolMotto?: string;
      contactPhone?: string;
      contactEmail?: string;
      address?: string;
      poBox?: string;
      county?: string;
      logoUrl?: string;
      lowerLogoUrl?: string;
      absenceSmsThreshold?: number;
      expenseApprovalThreshold?: number | null;
      autoFeeReceiptSms?: boolean;
      currentAcademicYear?: number;
    },
    actorId?: string,
  ) {
    const current = await this.getSettings();
    const updated = await db.transaction(async (tx) => {
      await CurrentFeesService.lock(tx);
      const [before] = await tx
        .select({
          currentAcademicYear: systemSettings.currentAcademicYear,
          expenseApprovalThreshold: systemSettings.expenseApprovalThreshold,
          autoFeeReceiptSms: systemSettings.autoFeeReceiptSms,
        })
        .from(systemSettings)
        .where(eq(systemSettings.id, current.id))
        .for('update');
      if (data.currentAcademicYear !== undefined)
        await CurrentFeesService.apply(tx, actorId);
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (data.schoolName !== undefined) patch.schoolName = data.schoolName;
      if (data.schoolMotto !== undefined) patch.schoolMotto = data.schoolMotto;
      if (data.contactPhone !== undefined) patch.contactPhone = data.contactPhone;
      if (data.contactEmail !== undefined) patch.contactEmail = data.contactEmail;
      if (data.address !== undefined) patch.address = data.address;
      if (data.poBox !== undefined) patch.poBox = data.poBox;
      if (data.county !== undefined) patch.county = data.county;
      if (data.logoUrl !== undefined) patch.logoUrl = data.logoUrl;
      if (data.lowerLogoUrl !== undefined) patch.lowerLogoUrl = data.lowerLogoUrl;
      if (data.absenceSmsThreshold !== undefined) patch.absenceSmsThreshold = data.absenceSmsThreshold;
      if (data.expenseApprovalThreshold !== undefined) {
        patch.expenseApprovalThreshold =
          data.expenseApprovalThreshold === null || data.expenseApprovalThreshold <= 0
            ? null
            : data.expenseApprovalThreshold.toFixed(2);
      }
      if (data.autoFeeReceiptSms !== undefined) patch.autoFeeReceiptSms = data.autoFeeReceiptSms;
      if (data.currentAcademicYear !== undefined) patch.currentAcademicYear = data.currentAcademicYear;
      const [saved] = await tx
        .update(systemSettings)
        .set(patch)
        .where(eq(systemSettings.id, current.id))
        .returning();
      if (data.currentAcademicYear !== undefined)
        await CurrentFeesService.apply(tx, actorId);
      if (before && saved && before.currentAcademicYear !== saved.currentAcademicYear) {
        await tx.insert(auditLogs).values({
          actorId: actorId || null,
          userIdentifier: actorId || 'SYSTEM_FINANCE_YEAR',
          action: 'FINANCE_YEAR_CHANGED',
          entityName: 'system_settings',
          entityId: saved.id,
          oldValues: { currentAcademicYear: before.currentAcademicYear },
          newValues: { currentAcademicYear: saved.currentAcademicYear },
        });
      }
      if (
        before &&
        saved &&
        (data.expenseApprovalThreshold !== undefined && before.expenseApprovalThreshold !== saved.expenseApprovalThreshold ||
          data.autoFeeReceiptSms !== undefined && before.autoFeeReceiptSms !== saved.autoFeeReceiptSms)
      ) {
        await tx.insert(auditLogs).values({
          actorId: actorId || null,
          userIdentifier: actorId || 'SYSTEM_SETTINGS',
          action: 'FINANCE_SETTINGS_CHANGED',
          entityName: 'system_settings',
          entityId: saved.id,
          oldValues: {
            expenseApprovalThreshold: before.expenseApprovalThreshold,
            autoFeeReceiptSms: before.autoFeeReceiptSms,
          },
          newValues: {
            expenseApprovalThreshold: saved.expenseApprovalThreshold,
            autoFeeReceiptSms: saved.autoFeeReceiptSms,
          },
        });
      }
      return saved;
    });

    if (updated) {
      cachedSettings = updated;
      cachedSettingsTime = Date.now();
    }

    return updated || { ...current, ...data };
  }
}

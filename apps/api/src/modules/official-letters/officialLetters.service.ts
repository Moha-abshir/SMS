import { db } from '../../config/db.js';
import { officialLetters, and, eq, isNull, desc } from '@school/shared';
import { SettingsService } from '../settings/settings.service.js';
import { hasLetterBodyText, sanitizeLetterBody } from './sanitizeLetterHtml.js';

export class OfficialLettersService {
  static async getLetters() {
    return await db
      .select()
      .from(officialLetters)
      .where(isNull(officialLetters.deletedAt))
      .orderBy(desc(officialLetters.createdAt));
  }

  static async createLetter(data: {
    title: string;
    recipientName?: string;
    recipientAddress?: string;
    body: string;
  }, createdById: string) {
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    if (!title) throw new Error('Letter title is required');

    const body = sanitizeLetterBody(data.body || '');
    if (!hasLetterBodyText(body)) throw new Error('Letter body is required');

    const [created] = await db
      .insert(officialLetters)
      .values({
        title,
        recipientName: data.recipientName?.trim() || null,
        recipientAddress: data.recipientAddress?.trim() || null,
        body,
        createdById,
        status: 'FINALIZED',
      })
      .returning();

    return created;
  }

  static async updateLetter(
    id: string,
    data: {
      title?: string;
      recipientName?: string;
      recipientAddress?: string;
      body?: string;
    },
  ) {
    const updates: Partial<typeof officialLetters.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (data.title !== undefined) {
      const trimmed = data.title.trim();
      if (!trimmed) throw new Error('Letter title is required');
      updates.title = trimmed;
    }
    if (data.body !== undefined) {
      const sanitized = sanitizeLetterBody(data.body);
      if (!hasLetterBodyText(sanitized)) throw new Error('Letter body is required');
      updates.body = sanitized;
    }
    if (data.recipientName !== undefined) {
      updates.recipientName = data.recipientName.trim() || null;
    }
    if (data.recipientAddress !== undefined) {
      updates.recipientAddress = data.recipientAddress.trim() || null;
    }

    const [updated] = await db
      .update(officialLetters)
      .set(updates)
      .where(and(eq(officialLetters.id, id), isNull(officialLetters.deletedAt)))
      .returning();

    if (!updated) throw new Error('Letter not found');
    return updated;
  }

  static async getLetterPrintData(id: string) {
    const [letter] = await db.select().from(officialLetters).where(and(
      eq(officialLetters.id, id), isNull(officialLetters.deletedAt),
    ));
    const settings = await SettingsService.getSettings();

    if (!letter) throw new Error('Letter not found');

    return {
      letter,
      settings: settings || {
        schoolName: 'Eldoret Muslim Academy',
        schoolMotto: 'Excellence in Knowledge & Virtue',
        contactPhone: '+254 714731331',
        contactEmail: 'eldoretmuslimacademy@gmail.com',
        address: 'Eldoret-Kitale Road near Tawakkal Mosque',
        poBox: 'P.O. Box 7768 – 30100, Eldoret',
        county: 'Eldoret, Uasin Gishu',
      },
    };
  }

  static async deleteLetter(id: string) {
    const [deleted] = await db
      .update(officialLetters)
      .set({ deletedAt: new Date() })
      .where(eq(officialLetters.id, id))
      .returning();

    return deleted;
  }
}

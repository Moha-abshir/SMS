import { db } from '../../config/db.js';
import { officialLetters, systemSettings, and, eq, isNull, desc } from '@school/shared';

export class OfficialLettersService {
  static async getLetters(finalizedOnly = false) {
    return await db
      .select()
      .from(officialLetters)
      .where(and(isNull(officialLetters.deletedAt), finalizedOnly ? eq(officialLetters.status, 'FINALIZED') : undefined))
      .orderBy(desc(officialLetters.createdAt));
  }

  static async createLetter(data: {
    title: string;
    recipientName?: string;
    recipientAddress?: string;
    body: string;
  }, createdById: string) {
    const [created] = await db
      .insert(officialLetters)
      .values({
        title: data.title,
        recipientName: data.recipientName,
        recipientAddress: data.recipientAddress,
        body: data.body,
        createdById,
        status: 'FINALIZED',
      })
      .returning();

    return created;
  }

  static async getLetterPrintData(id: string, finalizedOnly = false) {
    const [letter] = await db.select().from(officialLetters).where(and(
      eq(officialLetters.id, id), isNull(officialLetters.deletedAt),
      finalizedOnly ? eq(officialLetters.status, 'FINALIZED') : undefined,
    ));
    const [settings] = await db.select().from(systemSettings).limit(1);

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

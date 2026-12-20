import { z } from 'zod';
import { visitorLogs, users, and, desc, eq, gte, ilike, isNull, lte, or, sql } from '@school/shared';
import { db } from '../../config/db.js';

export function nairobiTodayDate(now = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(now);
}

export function nairobiCurrentTime(now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
}

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((val) => (val && val.length > 0 ? val : null));

const timeString = z
  .string()
  .trim()
  .optional()
  .nullable()
  .refine((val) => !val || /^([01]\d|2[0-3]):[0-5]\d$/.test(val), 'Use 24-hour HH:mm format.')
  .transform((val) => (val && val.length > 0 ? val : null));

export const createVisitorInput = z.object({
  fullName: z.string().trim().min(2, 'Visitor full name is required.').max(150),
  phoneNumber: z.string().trim().min(7, 'Enter a valid phone number.').max(30),
  purpose: z.string().trim().min(2, 'Purpose of visit is required.').max(1000),
  visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
  idNumber: optionalText(50),
  organization: optionalText(150),
  personVisited: optionalText(150),
  timeIn: timeString,
  timeOut: timeString,
  notes: optionalText(1500),
});

export const updateVisitorInput = createVisitorInput.partial().refine(
  (data) => Object.keys(data).length > 0,
  'Provide at least one field to update.',
);

export const listVisitorsQuery = z.object({
  search: z.string().trim().max(100).optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

export function formatVisitorNotificationMessage(visitor: {
  fullName: string;
  phoneNumber: string;
  purpose: string;
}): string {
  const fullName = visitor.fullName.trim();
  const phoneNumber = visitor.phoneNumber.trim();
  const purpose = visitor.purpose.trim();
  const message = `${fullName} (${phoneNumber}) — ${purpose}`;
  return message.length > 440 ? `${message.slice(0, 437)}...` : message;
}

async function notifyHeadTeacherOfVisitor(visitor: {
  id: string;
  fullName: string;
  phoneNumber: string;
  purpose: string;
}) {
  try {
    await db.execute(sql`
      SELECT notify_staff(
        notification_role_users('HEAD_TEACHER'),
        ${`visitor_logged:${visitor.id}`},
        'administration',
        'New School Visitor Logged',
        ${formatVisitorNotificationMessage(visitor)},
        '/visitors',
        'View Visitor Log'
      )
    `);
  } catch (error) {
    console.error('[Visitors] Failed to notify Head Teacher:', error);
  }
}

export class VisitorsService {
  static async list(query: z.infer<typeof listVisitorsQuery>) {
    const today = nairobiTodayDate();
    const conditions = [isNull(visitorLogs.deletedAt)];

    if (query.fromDate) conditions.push(gte(visitorLogs.visitDate, query.fromDate));
    if (query.toDate) conditions.push(lte(visitorLogs.visitDate, query.toDate));
    if (query.search) {
      const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push(
        or(
          ilike(visitorLogs.fullName, pattern),
          ilike(visitorLogs.phoneNumber, pattern),
          ilike(visitorLogs.purpose, pattern),
          ilike(visitorLogs.organization, pattern),
          ilike(visitorLogs.personVisited, pattern),
          ilike(visitorLogs.idNumber, pattern),
        )!,
      );
    }

    const [items, [counts], [summary]] = await Promise.all([
      db
        .select({
          id: visitorLogs.id,
          fullName: visitorLogs.fullName,
          phoneNumber: visitorLogs.phoneNumber,
          purpose: visitorLogs.purpose,
          visitDate: visitorLogs.visitDate,
          idNumber: visitorLogs.idNumber,
          organization: visitorLogs.organization,
          personVisited: visitorLogs.personVisited,
          timeIn: visitorLogs.timeIn,
          timeOut: visitorLogs.timeOut,
          notes: visitorLogs.notes,
          createdAt: visitorLogs.createdAt,
          updatedAt: visitorLogs.updatedAt,
          recordedByName: sql<string>`nullif(btrim(concat_ws(' ', ${users.firstName}, ${users.lastName})), '')`,
        })
        .from(visitorLogs)
        .leftJoin(users, eq(visitorLogs.recordedById, users.id))
        .where(and(...conditions))
        .orderBy(desc(visitorLogs.visitDate), desc(visitorLogs.createdAt))
        .limit(query.limit)
        .offset(query.offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(visitorLogs)
        .where(and(...conditions)),
      db
        .select({
          todayCount: sql<number>`count(*) FILTER (WHERE ${visitorLogs.visitDate} = ${today}::date)::int`,
          signedInCount: sql<number>`count(*) FILTER (WHERE ${visitorLogs.visitDate} = ${today}::date AND ${visitorLogs.timeOut} IS NULL)::int`,
        })
        .from(visitorLogs)
        .where(isNull(visitorLogs.deletedAt)),
    ]);

    return {
      items,
      total: counts?.total ?? 0,
      today: today,
      summary: {
        todayCount: summary?.todayCount ?? 0,
        signedInCount: summary?.signedInCount ?? 0,
      },
    };
  }

  static async create(input: z.infer<typeof createVisitorInput>, recordedById: string) {
    const [created] = await db
      .insert(visitorLogs)
      .values({
        fullName: input.fullName,
        phoneNumber: input.phoneNumber,
        purpose: input.purpose,
        visitDate: input.visitDate,
        idNumber: input.idNumber ?? null,
        organization: input.organization ?? null,
        personVisited: input.personVisited ?? null,
        timeIn: input.timeIn ?? nairobiCurrentTime(),
        timeOut: input.timeOut ?? null,
        notes: input.notes ?? null,
        recordedById,
      })
      .returning();
    if (created) {
      await notifyHeadTeacherOfVisitor(created);
    }
    return created;
  }

  static async update(id: string, input: z.infer<typeof updateVisitorInput>) {
    const [updated] = await db
      .update(visitorLogs)
      .set({ ...input, updatedAt: new Date() })
      .where(and(eq(visitorLogs.id, id), isNull(visitorLogs.deletedAt)))
      .returning();
    if (!updated) throw Object.assign(new Error('Visitor log entry not found.'), { status: 404 });
    return updated;
  }

  static async checkout(id: string) {
    const [existing] = await db
      .select()
      .from(visitorLogs)
      .where(and(eq(visitorLogs.id, id), isNull(visitorLogs.deletedAt)));
    if (!existing) throw Object.assign(new Error('Visitor log entry not found.'), { status: 404 });
    if (existing.timeOut) return existing;
    const [updated] = await db
      .update(visitorLogs)
      .set({ timeOut: nairobiCurrentTime(), updatedAt: new Date() })
      .where(eq(visitorLogs.id, id))
      .returning();
    return updated;
  }

  static async remove(id: string) {
    const [deleted] = await db
      .update(visitorLogs)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(visitorLogs.id, id), isNull(visitorLogs.deletedAt)))
      .returning();
    if (!deleted) throw Object.assign(new Error('Visitor log entry not found.'), { status: 404 });
    return deleted;
  }
}

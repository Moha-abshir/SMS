import { z } from 'zod';
import { db } from '../../config/db.js';
import { wakeNotificationDeadlines } from '../notifications/deadlines.worker.js';
import { inventoryItems, inventoryCheckouts, users, eq, isNull, desc, and, or, ilike, count } from '@school/shared';

export class InventoryService {
  static async getItems(options?: { search?: string; limit?: number; offset?: number; all?: boolean }) {
    const { search, limit, offset = 0, all = false } = options || {};

    const trimmedSearch = search?.trim();
    const searchFilter = trimmedSearch
      ? or(
          ilike(inventoryItems.name, `%${trimmedSearch}%`),
          ilike(inventoryItems.category, `%${trimmedSearch}%`),
          ilike(inventoryItems.description, `%${trimmedSearch}%`)
        )
      : undefined;

    const whereClause = searchFilter
      ? and(isNull(inventoryItems.deletedAt), searchFilter)
      : isNull(inventoryItems.deletedAt);

    // 1. Get total count
    const [countResult] = await db
      .select({ count: count() })
      .from(inventoryItems)
      .where(whereClause);

    const total = Number(countResult?.count || 0);

    // 2. Query items
    let query = db
      .select()
      .from(inventoryItems)
      .where(whereClause)
      .orderBy(inventoryItems.name);

    if (!all && limit !== undefined && limit > 0) {
      query = (query as any).limit(limit).offset(offset);
    }

    const items = await query;

    return {
      items,
      pagination: {
        total,
        limit: all ? total : (limit ?? total),
        offset,
        hasMore: offset + items.length < total,
      },
    };
  }

  static async createItem(data: {
    name: string;
    category: string;
    description?: string;
    totalQuantity: number;
  }) {
    const [created] = await db
      .insert(inventoryItems)
      .values({
        name: data.name,
        category: data.category,
        description: data.description,
        totalQuantity: data.totalQuantity,
        availableQuantity: data.totalQuantity,
      })
      .returning();

    return created;
  }

  static async updateItem(id: string, data: {
    name?: string;
    category?: string;
    description?: string;
    totalQuantity?: number;
  }) {
    const [item] = await db
      .select()
      .from(inventoryItems)
      .where(and(eq(inventoryItems.id, id), isNull(inventoryItems.deletedAt)));

    if (!item) {
      throw new Error('Inventory item not found');
    }

    const currentCheckedOut = Math.max(0, item.totalQuantity - item.availableQuantity);
    let newTotalQuantity = item.totalQuantity;
    let newAvailableQuantity = item.availableQuantity;

    if (data.totalQuantity !== undefined) {
      if (data.totalQuantity < currentCheckedOut) {
        throw new Error(
          `Cannot reduce total quantity to ${data.totalQuantity}. There are currently ${currentCheckedOut} units checked out.`
        );
      }
      newTotalQuantity = data.totalQuantity;
      newAvailableQuantity = newTotalQuantity - currentCheckedOut;
    }

    const [updated] = await db
      .update(inventoryItems)
      .set({
        name: data.name ?? item.name,
        category: data.category ?? item.category,
        description: data.description !== undefined ? data.description : item.description,
        totalQuantity: newTotalQuantity,
        availableQuantity: newAvailableQuantity,
        updatedAt: new Date(),
      })
      .where(eq(inventoryItems.id, id))
      .returning();

    return updated;
  }

  static async getCheckouts() {
    const list = await db
      .select({
        checkout: inventoryCheckouts,
        item: inventoryItems,
        checkedOutBy: {
          firstName: users.firstName,
          lastName: users.lastName,
        },
      })
      .from(inventoryCheckouts)
      .innerJoin(inventoryItems, eq(inventoryCheckouts.itemId, inventoryItems.id))
      .innerJoin(users, eq(inventoryCheckouts.checkedOutById, users.id))
      .where(isNull(inventoryCheckouts.deletedAt))
      .orderBy(desc(inventoryCheckouts.createdAt));

    const todayStr = new Date().toISOString().split('T')[0];

    // Check overdue status
    return list.map((r) => {
      const isOverdue =
        r.checkout.status === 'CHECKED_OUT' &&
        r.checkout.expectedReturnDate &&
        r.checkout.expectedReturnDate < todayStr;

      return {
        ...r,
        checkout: {
          ...r.checkout,
          status: isOverdue ? 'OVERDUE' : r.checkout.status,
        },
      };
    });
  }

  static async checkoutItem(raw: unknown, checkedOutById: string) {
    const data = z.object({
      itemId: z.uuid(),
      recipientId: z.uuid().optional(),
      checkedOutTo: z.string().trim().min(1).max(150).optional(),
      quantity: z.number().int().positive(),
      checkoutDate: z.iso.date().optional(),
      expectedReturnDate: z.union([z.iso.date(), z.literal('')]).optional(),
      notes: z.string().optional(),
    }).parse(raw);

    const checkout = await db.transaction(async (tx) => {
      const [item] = await tx.select().from(inventoryItems)
        .where(and(eq(inventoryItems.id, data.itemId), isNull(inventoryItems.deletedAt))).for('update');
      if (!item) throw new Error('Inventory item not found');
      if (item.availableQuantity < data.quantity) {
        throw new Error(`Insufficient available quantity. Only ${item.availableQuantity} items available.`);
      }
      let checkedOutTo = data.checkedOutTo;
      if (data.recipientId) {
        const [staff] = await tx.select({ firstName: users.firstName, lastName: users.lastName }).from(users)
          .where(and(eq(users.id, data.recipientId), eq(users.isActive, true), isNull(users.deletedAt)));
        if (!staff) throw new Error('Select an active staff member.');
        checkedOutTo = `${staff.firstName} ${staff.lastName}`;
      }
      if (!checkedOutTo) throw new Error('Select a checkout recipient.');

      const checkoutDate = data.checkoutDate || new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date());
      if (data.expectedReturnDate && data.expectedReturnDate < checkoutDate) {
        throw new Error('The return date cannot be before the checkout date.');
      }
      const [checkout] = await tx.insert(inventoryCheckouts).values({
        itemId: data.itemId, checkedOutTo, recipientId: data.recipientId, quantity: data.quantity,
        checkoutDate, expectedReturnDate: data.expectedReturnDate || null,
        status: 'CHECKED_OUT', notes: data.notes, checkedOutById,
      }).returning();

      await tx.update(inventoryItems).set({
        availableQuantity: item.availableQuantity - data.quantity, updatedAt: new Date(),
      }).where(eq(inventoryItems.id, data.itemId));
      return checkout;
    });
    if (checkout.expectedReturnDate) wakeNotificationDeadlines();
    return checkout;
  }

  static async returnItem(checkoutId: string) {
    return db.transaction(async (tx) => {
      const [checkout] = await tx.select().from(inventoryCheckouts)
        .where(and(eq(inventoryCheckouts.id, checkoutId), isNull(inventoryCheckouts.deletedAt))).for('update');
      if (!checkout) throw new Error('Checkout record not found');
      if (checkout.status === 'RETURNED') throw new Error('Item is already returned');
      const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, checkout.itemId)).for('update');
      const [updated] = await tx.update(inventoryCheckouts).set({
        status: 'RETURNED',
        actualReturnDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date()),
        updatedAt: new Date(),
      }).where(eq(inventoryCheckouts.id, checkoutId)).returning();
      if (item) {
        await tx.update(inventoryItems).set({
          availableQuantity: Math.min(item.availableQuantity + checkout.quantity, item.totalQuantity), updatedAt: new Date(),
        }).where(eq(inventoryItems.id, item.id));
      }
      return updated;
    });
  }
}

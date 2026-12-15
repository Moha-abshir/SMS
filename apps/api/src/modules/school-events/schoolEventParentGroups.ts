import { eq, schoolEventParentGroupMembers as members, schoolEventParentGroups as groups, sql } from '@school/shared';
import type { SchoolEventContact, SchoolEventParentGroup, SchoolEventParentGroupSelection } from '@school/shared/types';
import { db } from '../../config/db.js';
import { eventContacts } from './schoolEventContacts.js';
import { SchoolEventError } from './schoolEvents.service.js';

export class EventParentGroups {
  static list(): Promise<SchoolEventParentGroup[]> {
    return db.select({ id: groups.id, name: groups.name, memberCount: sql<number>`count(${members.guardianId})::int` })
      .from(groups).leftJoin(members, eq(members.groupId, groups.id))
      .groupBy(groups.id).orderBy(sql`lower(${groups.name})`, groups.id);
  }

  static async create(name: string, guardianIds: string[], actorId: string): Promise<SchoolEventParentGroup> {
    const ids = [...new Set(guardianIds.map((id) => id.toLowerCase()))];
    const contacts = await eventContacts('PARENT', { ids });
    if (contacts.length !== ids.length || contacts.some((contact) => !contact.phone)) {
      throw new SchoolEventError('A selected parent is no longer available. Review your selection and try again.', 409);
    }

    return db.transaction(async (tx) => {
      const [group] = await tx.insert(groups).values({ name, createdBy: actorId })
        .onConflictDoNothing().returning({ id: groups.id, name: groups.name });
      if (!group) throw new SchoolEventError('A parent group already uses this name.', 409);
      for (let offset = 0; offset < ids.length; offset += 500) {
        await tx.insert(members).values(ids.slice(offset, offset + 500).map((guardianId) => ({ guardianId, groupId: group.id })));
      }
      return { ...group, memberCount: ids.length };
    });
  }

  static async recipients(groupId: string): Promise<SchoolEventParentGroupSelection> {
    const rows = await db.select({ guardianId: members.guardianId }).from(groups)
      .leftJoin(members, eq(members.groupId, groups.id)).where(eq(groups.id, groupId));
    if (!rows.length) throw new SchoolEventError('This parent group is unavailable.', 404);
    const ids = rows.flatMap(({ guardianId }) => guardianId ? [guardianId] : []);
    const recipients = new Map<string, SchoolEventContact>();
    let sharedMobileCount = 0;
    let unavailableCount = ids.length;
    for (const contact of await eventContacts('PARENT', { ids })) {
      if (!contact.phone) continue;
      unavailableCount--;
      if (recipients.has(contact.phone)) sharedMobileCount++;
      else recipients.set(contact.phone, contact);
    }
    return { contacts: [...recipients.values()], unavailableCount, sharedMobileCount };
  }
}

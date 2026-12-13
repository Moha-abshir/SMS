import { and, eq, guardians, ilike, inArray, isNull, ne, or, roles, schoolEventExternalContacts, sql, students, users } from '@school/shared';
import type { SchoolEventContact, SchoolEventRecipientKind } from '@school/shared/types';
import { db } from '../../config/db.js';
import { formatKenyanSmsNumber } from '../../services/hostpinnacle.service.js';

const staffName = sql<string>`concat_ws(' ', ${users.firstName}, nullif(${users.middleName}, ''), ${users.lastName})`;
const learnerName = sql<string>`concat_ws(' ', ${students.firstName}, nullif(${students.middleName}, ''), ${students.lastName})`;
const activeLearners = sql`EXISTS (
  SELECT 1 FROM ${students}
  WHERE ${students.primaryGuardianId} = ${guardians.id} AND ${students.status} = 'ACTIVE' AND ${students.deletedAt} IS NULL
)`;

export async function eventContacts(kind: SchoolEventRecipientKind, filter: { q: string } | { ids: string[] }): Promise<SchoolEventContact[]> {
  const pattern = 'q' in filter ? `%${filter.q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const ids = 'ids' in filter ? filter.ids : null;
  if (ids?.length === 0) return [];
  const limit = ids?.length ?? 20;
  let rows: Omit<SchoolEventContact, 'kind'>[];
  if (kind === 'STAFF') {
    rows = await db.select({ id: users.id, name: staffName, phone: users.phoneNumber, context: roles.name })
      .from(users).innerJoin(roles, eq(roles.id, users.roleId))
      .where(and(eq(users.isActive, true), isNull(users.deletedAt), isNull(roles.deletedAt),
        ne(roles.name, 'PARENT'), ne(roles.name, 'GUARDIAN'), ne(roles.name, 'STUDENT'),
        ids ? inArray(users.id, ids) : ilike(staffName, pattern!)))
      .orderBy(staffName, users.id).limit(limit);
  } else if (kind === 'PARENT') {
    rows = await db.select({ id: guardians.id, name: guardians.fullName, phone: guardians.phoneNumber }).from(guardians)
      .where(and(isNull(guardians.deletedAt), activeLearners, ids ? inArray(guardians.id, ids) : or(
        ilike(guardians.fullName, pattern!),
        sql`EXISTS (SELECT 1 FROM ${students}
          WHERE ${students.primaryGuardianId} = ${guardians.id} AND ${students.status} = 'ACTIVE'
            AND ${students.deletedAt} IS NULL AND ${learnerName} ILIKE ${pattern})`,
      ))).orderBy(guardians.fullName, guardians.id).limit(limit);
  } else {
    const contacts = schoolEventExternalContacts;
    rows = await db.select({ id: contacts.id, name: contacts.name, phone: contacts.phone }).from(contacts)
      .where(ids ? inArray(contacts.id, ids) : ilike(contacts.name, pattern!))
      .orderBy(contacts.name, contacts.id).limit(limit);
  }
  return rows.map((row) => ({ ...row, kind, phone: formatKenyanSmsNumber(row.phone) }));
}

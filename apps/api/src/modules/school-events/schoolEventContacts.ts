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

export async function eventContacts(kind: SchoolEventRecipientKind, filter: { q: string } | { ids: string[] } | { all: true }): Promise<SchoolEventContact[]> {
  const pattern = 'q' in filter ? `%${filter.q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const ids = 'ids' in filter ? filter.ids : null;
  if (ids?.length === 0) return [];
  const searching = 'q' in filter;
  let rows: Omit<SchoolEventContact, 'kind'>[];
  if (kind === 'STAFF') {
    const query = db.select({ id: users.id, name: staffName, phone: users.phoneNumber, context: roles.name })
      .from(users).innerJoin(roles, eq(roles.id, users.roleId))
      .where(and(eq(users.isActive, true), isNull(users.deletedAt), isNull(roles.deletedAt),
        ne(roles.name, 'PARENT'), ne(roles.name, 'GUARDIAN'), ne(roles.name, 'STUDENT'),
        ids ? inArray(users.id, ids) : pattern ? ilike(staffName, pattern) : undefined))
      .orderBy(staffName, users.id);
    rows = await (searching ? query.limit(20) : query);
  } else if (kind === 'PARENT') {
    const query = db.select({ id: guardians.id, name: guardians.fullName, phone: guardians.phoneNumber }).from(guardians)
      .where(and(isNull(guardians.deletedAt), activeLearners, ids ? inArray(guardians.id, ids) : pattern ? or(
        ilike(guardians.fullName, pattern),
        sql`EXISTS (SELECT 1 FROM ${students}
          WHERE ${students.primaryGuardianId} = ${guardians.id} AND ${students.status} = 'ACTIVE'
            AND ${students.deletedAt} IS NULL AND ${learnerName} ILIKE ${pattern})`,
      ) : undefined)).orderBy(guardians.fullName, guardians.id);
    rows = await (searching ? query.limit(20) : query);
  } else {
    const contacts = schoolEventExternalContacts;
    const query = db.select({ id: contacts.id, name: contacts.name, phone: contacts.phone }).from(contacts)
      .where(ids ? inArray(contacts.id, ids) : pattern ? ilike(contacts.name, pattern) : undefined)
      .orderBy(contacts.name, contacts.id);
    rows = await (searching ? query.limit(20) : query);
  }
  return rows.map((row) => ({ ...row, kind, phone: formatKenyanSmsNumber(row.phone) }));
}

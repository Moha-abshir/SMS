import { integer, jsonb, pgTable, uuid } from 'drizzle-orm/pg-core';
import type { SecretaryActivityGrants } from '../../types/secretary.js';
import { users } from './users.js';

export const secretaryActivitySettings = pgTable('secretary_activity_settings', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  grants: jsonb('grants').$type<SecretaryActivityGrants>().notNull(),
});

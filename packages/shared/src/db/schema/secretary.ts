import { integer, jsonb, pgTable, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.js';

// Retained for existing installations. Office access no longer reads these settings.
export const secretaryActivitySettings = pgTable('secretary_activity_settings', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  grants: jsonb('grants').$type<Record<string, unknown>>().notNull(),
});

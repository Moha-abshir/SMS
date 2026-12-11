import { sql } from '@school/shared';
import { db } from './db.js';

export async function initializeSecretarySchema() {
  await db.execute(sql`
    INSERT INTO roles (name, description) VALUES ('SECRETARY', 'School office administration')
    ON CONFLICT (name) DO NOTHING
  `);
}

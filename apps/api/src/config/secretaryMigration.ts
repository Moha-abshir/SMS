import { sql } from '@school/shared';
import { db } from './db.js';

export async function initializeSecretarySchema() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS secretary_activity_settings (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        version integer NOT NULL,
        grants jsonb NOT NULL
      )
    `);
    await tx.execute(sql`
      INSERT INTO roles (name, description) VALUES ('SECRETARY', 'School office and delegated administration')
      ON CONFLICT (name) DO NOTHING
    `);
  });
}

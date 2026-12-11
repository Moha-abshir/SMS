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
    // Older policies omitted the roster grant both before setup and after revocation.
    // Record deliberate revocations from the current policy's history before applying the default.
    await tx.execute(sql`
      UPDATE secretary_activity_settings AS settings
      SET grants = jsonb_set(settings.grants, '{admissionsRosterRevoked}', 'true'::jsonb)
      WHERE NOT (settings.grants ? 'admissions.view')
        AND NOT (settings.grants ? 'admissionsRosterRevoked')
        AND EXISTS (
          SELECT 1
          FROM audit_logs AS change
          WHERE change.entity_name = 'secretary_activity_settings'
            AND change.entity_id = settings.user_id
            AND change.action = 'SECRETARY_ACTIVITIES_UPDATED'
            AND change.old_values->'selections'->>'admissions.view' = 'direct'
            AND change.new_values->'selections'->>'admissions.view' IS NULL
            AND change.created_at >= COALESCE((
              SELECT max(created_at)
              FROM audit_logs AS initial
              WHERE initial.entity_name = change.entity_name
                AND initial.entity_id = change.entity_id
                AND initial.action = change.action
                AND initial.old_values->>'version' = '0'
                AND initial.new_values->>'version' = '1'
            ), '-infinity'::timestamptz)
        )
    `);
  });
}

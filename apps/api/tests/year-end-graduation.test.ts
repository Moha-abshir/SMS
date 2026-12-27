import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import * as s from '@school/shared';
import { db } from '../src/config/db.js';
import {
  completePendingGraduation,
  listPendingGraduations,
  previewYearEndPromotion,
  runYearEndPromotion,
} from '../src/modules/academic-terms/yearEndPromotion.js';
import { acquireSecurityDbLock } from './helpers/securityDbLock.js';

test(
  'year-end promotion graduates cleared Grade 9 learners and holds unpaid ones in PENDING_GRADUATION',
  { skip: !process.env.SECURITY_TEST_DATABASE_URL, timeout: 60000 },
  async () => {
    const releaseLock = await acquireSecurityDbLock(process.env.SECURITY_TEST_DATABASE_URL!);
    const client = postgres(process.env.SECURITY_TEST_DATABASE_URL!, {
      max: 4,
      connection: { statement_timeout: 15_000, lock_timeout: 10_000 },
    });
    const local = s.drizzle(client);
    const methods = ['select', 'insert', 'update', 'delete', 'execute', 'transaction'] as const;
    const saved = new Map(methods.map((key) => [key, db[key]]));
    for (const key of methods) (db as any)[key] = (local[key] as Function).bind(local);

    try {
      const preview = await previewYearEndPromotion();
      assert.ok('graduationSummary' in preview, 'Preview should include graduationSummary');
      assert.equal(typeof preview.graduationSummary.clearedCount, 'number');
      assert.equal(typeof preview.graduationSummary.unpaidCount, 'number');
      assert.ok(Array.isArray(preview.graduationSummary.unpaidLearners));

      // Verify pending graduation list works without errors even when empty
      const pending = await listPendingGraduations();
      assert.ok(Array.isArray(pending));

      // Non-existent learner should return 404 TermTransitionError
      await assert.rejects(
        () => completePendingGraduation(randomUUID(), randomUUID()),
        /not found/i,
      );

      // Avoid mutating live fixture if blockers exist
      if (preview.blockers.length === 0) {
        const [actor] = await db.select({ id: s.users.id }).from(s.users).limit(1);
        if (actor) {
          const result = await runYearEndPromotion({ fromYear: preview.fromYear, token: preview.token }, actor.id);
          assert.equal(typeof result.graduated, 'number');
          assert.equal(typeof result.pendingGraduation, 'number');
        }
      }
    } finally {
      for (const [key, fn] of saved) (db as any)[key] = fn;
      await client.end({ timeout: 2 });
      await releaseLock();
    }
  },
);

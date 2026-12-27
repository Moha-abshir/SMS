import type { Server } from 'node:http';
import postgres from 'postgres';

const SECURITY_DB_LOCK_KEY = 982341;

export async function acquireSecurityDbLock(dbUrl: string): Promise<() => Promise<void>> {
  const lockClient = postgres(dbUrl, {
    max: 1,
    connection: {
      statement_timeout: 15_000,
    },
  });
  await lockClient`SELECT pg_advisory_lock(${SECURITY_DB_LOCK_KEY})`;
  return async () => {
    await lockClient.end({ timeout: 1 }).catch(() => {});
  };
}

export async function closeHttpServer(server: Server | undefined): Promise<void> {
  if (!server) return;
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

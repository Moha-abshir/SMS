import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const CHUNK_RELOAD_KEY = 'sms_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /loading chunk [\d]+ failed/i,
  /chunkloaderror/i,
  /unable to preload css/i,
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name = typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name ?? '') : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : typeof error === 'object' && 'message' in error
          ? String((error as { message?: unknown }).message ?? '')
          : '';
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(name) || pattern.test(message));
}

/**
 * Triggers a single guarded page reload when a stale lazy chunk fails to load online.
 * Returns true if a reload was initiated so callers can avoid flashing an error UI.
 */
export function tryRecoverChunkError(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return false;

  try {
    const lastAttempt = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    const now = Date.now();
    if (lastAttempt > 0 && now - lastAttempt < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // If sessionStorage is unavailable, avoid risking an infinite reload loop.
    return false;
  }

  window.location.reload();
  return true;
}

/**
 * Wraps React.lazy with one silent retry for transient chunk failures and a
 * guarded single reload if a deployed bundle invalidated old chunk URLs.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      const canRetry =
        isChunkLoadError(firstError) &&
        typeof navigator !== 'undefined' &&
        navigator.onLine !== false;

      if (!canRetry) {
        throw firstError;
      }

      await new Promise((resolve) => setTimeout(resolve, 300));

      try {
        return await importer();
      } catch (retryError) {
        if (isChunkLoadError(retryError) && tryRecoverChunkError()) {
          return await new Promise<{ default: T }>(() => {});
        }
        throw retryError;
      }
    }
  });
}

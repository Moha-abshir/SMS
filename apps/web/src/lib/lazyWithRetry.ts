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
  /mime type of "text\/html"/i,
];

const STALE_RUNTIME_CACHES = ['workspace-scripts', 'app-shell-pages'];

/**
 * Clears stale runtime caches, asks the Service Worker to update/activate any waiting worker,
 * and reloads the page to pick up the latest deployed shell and chunk manifest.
 */
export async function forceFreshReload(): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    if ('caches' in window) {
      await Promise.allSettled(STALE_RUNTIME_CACHES.map((name) => caches.delete(name)));
    }
  } catch {
    // Ignore cache cleanup errors and continue reloading.
  }

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.allSettled(
        registrations.map(async (registration) => {
          await registration.update();
          registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
        })
      );
    }
  } catch {
    // Ignore service worker update errors and continue reloading.
  }

  window.location.reload();
}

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

  void forceFreshReload();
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

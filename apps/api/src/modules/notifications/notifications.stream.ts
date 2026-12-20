import { isStaffChatChange } from '@school/shared/types';
import type { Response } from 'express';
import postgres from 'postgres';
import { env } from '../../config/env.js';
import { logServerError } from '../../utils/publicError.js';

const streams = new Map<string, Set<Response>>();
const channel = 'staff_notification_events';
const invigilationChanged = 'event: exam-invigilation\ndata: null\n\n';
const DEFAULT_IDLE_DISCONNECT_MS = 30_000;

export type NotificationListenerState = 'idle' | 'connecting' | 'connected';

export function notificationListenerUrl() {
  const url = new URL(process.env.NOTIFICATIONS_DATABASE_URL || env.DATABASE_URL);
  if (!process.env.NOTIFICATIONS_DATABASE_URL && url.hostname.endsWith('.neon.tech')) {
    url.hostname = url.hostname.replace(/-pooler\./, '.');
  }
  return url.toString();
}

let listenerState: NotificationListenerState = 'idle';
let activeController: {
  ensureConnected: () => void;
  scheduleIdleDisconnect: () => void;
  cancelIdleDisconnect: () => void;
} | null = null;

export function hasActiveNotificationStreams() {
  return streams.size > 0;
}

export function getNotificationListenerState(): NotificationListenerState {
  return listenerState;
}

export function isNotificationListenerConnected() {
  return listenerState === 'connected';
}

export function startNotificationListener(
  onWork: (kind: string) => void,
  options: { eager?: boolean; idleDisconnectMs?: number } = {},
) {
  // Demand-driven LISTEN: keeps zero persistent PostgreSQL connections open when
  // no SSE clients are connected so serverless databases like Neon can auto-suspend.
  const eager = Boolean(options.eager);
  const idleDisconnectMs = options.idleDisconnectMs ?? DEFAULT_IDLE_DISCONNECT_MS;
  const url = notificationListenerUrl();
  let stopped = false;
  let retry: NodeJS.Timeout | undefined;
  let idleTimer: NodeJS.Timeout | undefined;
  let delay = 1000;
  let listener: ReturnType<typeof postgres> | undefined;

  function received(eventChannel: string, payload: string) {
    if (eventChannel !== channel) return;
    try {
      const update = JSON.parse(payload) as { recipientId?: string; kind?: string; resourceId?: string; change?: unknown };
      if (update.kind === 'exam-invigilation') {
        const recipients = update.recipientId ? [streams.get(update.recipientId) ?? []] : streams.values();
        for (const subscriptions of recipients) {
          for (const response of subscriptions) {
            if (!response.write(invigilationChanged)) response.end();
          }
        }
        return;
      }
      if (update.kind && !update.recipientId) {
        onWork(update.kind);
        return;
      }
      if (!update.recipientId) return;
      for (const response of streams.get(update.recipientId) ?? []) {
        const message = (update.kind === 'sms-progress' || update.kind === 'staff-chat') && update.resourceId
          ? 'event: ' + update.kind + '\ndata: ' + JSON.stringify(update.kind === 'staff-chat' && isStaffChatChange(update.change) ? update.change : update.resourceId) + '\n\n'
          : 'event: inbox\ndata: {}\n\n';
        if (!response.write(message)) response.end();
      }
    } catch (error) {
      logServerError('Could not handle a staff notification event', error);
    }
  }

  function closeIdleListener() {
    if (streams.size > 0 || eager) return;
    if (retry) {
      clearTimeout(retry);
      retry = undefined;
    }
    const client = listener;
    listener = undefined;
    listenerState = 'idle';
    if (client) {
      void client.end({ timeout: 1 }).catch((error) => logServerError('Could not close idle notification listener', error));
    }
  }

  function scheduleIdleDisconnect() {
    if (eager || streams.size > 0) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      closeIdleListener();
    }, idleDisconnectMs);
    idleTimer.unref();
  }

  function cancelIdleDisconnect() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  }

  function disconnected(client: ReturnType<typeof postgres>) {
    if (listener !== client) return;
    listener = undefined;
    listenerState = 'idle';
    void client.end({ timeout: 1 }).catch((error) => logServerError('Could not close staff notification listener', error));
    if (stopped || (!eager && streams.size === 0)) return;
    retry = setTimeout(() => {
      retry = undefined;
      void connect();
    }, delay);
    retry.unref();
    delay = Math.min(delay * 2, 30_000);
  }

  async function connect() {
    if (stopped || listener) return;
    if (!eager && streams.size === 0) return;
    listenerState = 'connecting';
    const options = {
      max: 1, idle_timeout: 0, max_lifetime: null, prepare: false, fetch_types: false,
      keep_alive: 10, connect_timeout: 10,
      connection: { application_name: 'school-notification-listener' },
      onnotify: received,
      onclose: () => disconnected(client),
    };
    const client: ReturnType<typeof postgres> = postgres(url, options);
    listener = client;
    try {
      await client.unsafe('LISTEN staff_notification_events');
      if (listener !== client || stopped) return;
      listenerState = 'connected';
      delay = 1000;
      onWork('initialize');
      for (const subscriptions of streams.values()) {
        for (const response of subscriptions) {
          if (!response.write('event: inbox\ndata: {}\n\nevent: sms-progress\ndata: null\n\nevent: staff-chat\ndata: null\n\n' + invigilationChanged)) response.end();
        }
      }
    } catch (error) {
      if (!stopped) logServerError('Staff notification listener unavailable', error);
      disconnected(client);
    }
  }

  function ensureConnected() {
    cancelIdleDisconnect();
    if (!stopped && !listener && !retry) {
      void connect();
    }
  }

  activeController = {
    ensureConnected,
    scheduleIdleDisconnect,
    cancelIdleDisconnect,
  };

  if (eager) {
    void connect();
  }

  return async () => {
    stopped = true;
    listenerState = 'idle';
    if (activeController?.ensureConnected === ensureConnected) {
      activeController = null;
    }
    cancelIdleDisconnect();
    if (retry) {
      clearTimeout(retry);
      retry = undefined;
    }
    const client = listener;
    listener = undefined;
    await client?.end({ timeout: 1 });
  };
}

export function streamNotifications(userId: string, response: Response) {
  const subscriptions = streams.get(userId) ?? new Set<Response>();
  if (subscriptions.size >= 6) {
    response.status(429).end();
    return;
  }
  streams.set(userId, subscriptions);
  subscriptions.add(response);
  activeController?.ensureConnected();
  response.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  response.write('event: ready\ndata: {}\n\n');
  const heartbeat = setInterval(() => {
    if (!response.write(': keep-alive\n\n')) response.end();
  }, 25_000);
  heartbeat.unref();
  response.once('close', () => {
    clearInterval(heartbeat);
    subscriptions.delete(response);
    if (!subscriptions.size) streams.delete(userId);
    if (streams.size === 0) activeController?.scheduleIdleDisconnect();
  });
}

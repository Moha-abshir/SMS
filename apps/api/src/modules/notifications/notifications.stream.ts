import { isStaffChatChange } from '@school/shared/types';
import type { Response } from 'express';
import postgres from 'postgres';
import { env } from '../../config/env.js';
import { logServerError } from '../../utils/publicError.js';

const streams = new Map<string, Set<Response>>();
const channel = 'staff_notification_events';
const invigilationChanged = 'event: exam-invigilation\ndata: null\n\n';

export function notificationListenerUrl() {
  const url = new URL(process.env.NOTIFICATIONS_DATABASE_URL || env.DATABASE_URL);
  if (!process.env.NOTIFICATIONS_DATABASE_URL && url.hostname.endsWith('.neon.tech')) {
    url.hostname = url.hostname.replace(/-pooler\./, '.');
  }
  return url.toString();
}

let listenerConnected = false;

export function isNotificationListenerConnected() {
  return listenerConnected;
}

export function startNotificationListener(onWork: (kind: string) => void) {
  // A dedicated session preserves LISTEN across pooled application queries.
  const url = notificationListenerUrl();
  let stopped = false;
  let retry: NodeJS.Timeout | undefined;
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

  function disconnected(client: ReturnType<typeof postgres>) {
    if (listener !== client) return;
    listenerConnected = false;
    listener = undefined;
    void client.end({ timeout: 1 }).catch((error) => logServerError('Could not close staff notification listener', error));
    if (stopped) return;
    retry = setTimeout(() => void connect(), delay);
    retry.unref();
    delay = Math.min(delay * 2, 30_000);
  }

  async function connect() {
    if (stopped) return;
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
      listenerConnected = true;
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

  void connect();
  return async () => {
    stopped = true;
    listenerConnected = false;
    if (retry) clearTimeout(retry);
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
  });
}

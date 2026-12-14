import type { Response } from 'express';
import postgres from 'postgres';
import { env } from '../../config/env.js';
import { logServerError } from '../../utils/publicError.js';

const streams = new Map<string, Set<Response>>();
const channel = 'staff_notification_events';

export function notificationListenerUrl() {
  const url = new URL(process.env.NOTIFICATIONS_DATABASE_URL || env.DATABASE_URL);
  if (!process.env.NOTIFICATIONS_DATABASE_URL && url.hostname.endsWith('.neon.tech')) {
    url.hostname = url.hostname.replace(/-pooler\./, '.');
  }
  return url.toString();
}

export function startNotificationListener(onWork: (kind: string) => void) {
  // LISTEN must use a dedicated session rather than a transaction pool.
  const listener = postgres(notificationListenerUrl(), { max: 1, idle_timeout: 0, max_lifetime: null, prepare: false });
  void listener.listen(channel, (payload) => {
    const update = JSON.parse(payload) as { recipientId?: string; kind?: string; resourceId?: string };
    if (update.kind && !update.recipientId) {
      onWork(update.kind);
      return;
    }
    if (!update.recipientId) return;
    for (const response of streams.get(update.recipientId) ?? []) {
      const message = (update.kind === 'sms-progress' || update.kind === 'staff-chat') && update.resourceId
        ? 'event: ' + update.kind + '\ndata: ' + JSON.stringify(update.resourceId) + '\n\n'
        : 'event: inbox\ndata: {}\n\n';
      if (!response.write(message)) response.end();
    }
  }, () => {
    onWork('initialize');
    for (const subscriptions of streams.values()) {
      for (const response of subscriptions) response.write('event: inbox\ndata: {}\n\nevent: sms-progress\ndata: null\n\nevent: staff-chat\ndata: null\n\n');
    }
  }).catch((error) => logServerError('Staff notification listener unavailable', error));
  return () => listener.end({ timeout: 1 });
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

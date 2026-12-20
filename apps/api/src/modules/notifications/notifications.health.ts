import { sql } from '@school/shared';
import type { Request, Response } from 'express';
import { db } from '../../config/db.js';
import { logServerError } from '../../utils/publicError.js';
import {
  getNotificationListenerState,
  hasActiveNotificationStreams,
  isNotificationListenerConnected,
} from './notifications.stream.js';

export async function notificationReadiness(_req: Request, res: Response) {
  res.set('Cache-Control', 'no-store');
  const state = getNotificationListenerState();
  // When no staff SSE streams are connected and the listener is intentionally idle,
  // avoid querying PostgreSQL so health checks never wake serverless compute (Neon).
  if (state === 'idle' && !hasActiveNotificationStreams()) {
    res.status(200).json({ status: 'ready', listener: 'idle' });
    return;
  }
  if (!isNotificationListenerConnected()) {
    res.status(503).json({ status: 'degraded', listener: state });
    return;
  }
  try {
    const [backlog] = await db.execute<{ deadlines: boolean; examSms: boolean; eventSms: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM staff_notification_deadlines
        WHERE processed_at IS NULL AND due_at < now() - interval '5 minutes'
      ) AS deadlines, EXISTS (
        SELECT 1 FROM exam_result_sms_jobs
        WHERE state IN ('QUEUED', 'RUNNING')
          AND (lease_until < now() - interval '2 minutes'
            OR (lease_until IS NULL AND created_at < now() - interval '30 minutes'))
      ) AS "examSms", EXISTS (
        SELECT 1 FROM school_event_messages message
        JOIN school_event_notices notice ON notice.id = message.notice_id
        WHERE (message.state = 'SENDING' AND message.lease_until < now() - interval '2 minutes')
           OR (message.state = 'PENDING' AND notice.created_at < now() - interval '30 minutes')
      ) AS "eventSms"
    `);
    const connected = isNotificationListenerConnected();
    const healthy = connected && !Object.values(backlog).some(Boolean);
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ready' : 'degraded',
      listener: connected ? 'connected' : 'disconnected',
      backlog,
    });
  } catch (error) {
    logServerError('Could not check notification readiness', error);
    res.status(503).json({ status: 'degraded', database: 'unavailable' });
  }
}

process.env.TZ = 'Africa/Nairobi';

import app from './app.js';
import { startNotificationListener } from './modules/notifications/notifications.stream.js';
import { env } from './config/env.js';
import { logServerError } from './utils/publicError.js';
import { initializeDatabaseTables } from './config/initDb.js';
import { startSchoolEventSmsWorker } from './modules/school-events/schoolEventSms.worker.js';
import { startExamResultSmsWorker } from './modules/exams/examResultSms.service.js';

process.on('unhandledRejection', (reason: any) => {
  console.error('⚠️ [Process Unhandled Rejection]:', reason?.message || reason);
});

process.on('uncaughtException', (err: any) => {
  console.error('⚠️ [Process Uncaught Exception]:', err?.message || err);
}) ;

const PORT = parseInt(env.PORT, 10);

async function start() {
  await initializeDatabaseTables();
  startNotificationListener();
  startExamResultSmsWorker();
  startSchoolEventSmsWorker();
  app.listen(PORT, () => console.log(`School Management System API running on port ${PORT}`));
}
start().catch(error => {
  logServerError('API initialization failed', error);
  process.exit(1);
});

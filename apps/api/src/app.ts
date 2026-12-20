import staffChatRoutes from './modules/staff-chat/staffChat.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import bursarRoutes from './modules/bursar/bursar.routes.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import { pinoHttp } from 'pino-http';
import authRoutes from './modules/auth/auth.routes.js';
import staffRoutes from './modules/staff/staff.routes.js';
import subjectsRoutes from './modules/subjects/subjects.routes.js';
import settingsRoutes from './modules/settings/settings.routes.js';
import academicTermsRoutes from './modules/academic-terms/academicTerms.routes.js';
import feeStructuresRoutes from './modules/fee-structures/feeStructures.routes.js';
import admissionsRoutes from './modules/admissions/admissions.routes.js';
import officialLettersRoutes from './modules/official-letters/officialLetters.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import allocationsRoutes from './modules/allocations/allocations.routes.js';
import leaveRequestsRoutes from './modules/leave-requests/leaveRequests.routes.js';
import inventoryRoutes from './modules/inventory/inventory.routes.js';
import attendanceRoutes from './modules/attendance/attendance.routes.js';
import markSubmissionsRoutes from './modules/mark-submissions/markSubmissions.routes.js';
import examsRoutes from './modules/exams/exams.routes.js';
import schoolwideOverviewRoutes from './modules/exams/schoolwide-overview.routes.js';
import classWorkspaceRoutes from './modules/exams/class-workspace.routes.js';
import academicAllocationsRoutes from './modules/academic-allocations/academicAllocations.routes.js';
import dosRoutes from './modules/dos/dos.routes.js';
import feePaymentIntakeRoutes from './modules/fee-payment-intake/feePaymentIntake.routes.js';
import financeRoutes from './modules/finance/finance.routes.js';
import teacherRoutes from './modules/teacher/teacher.routes.js';
import schoolEventsRoutes from './modules/school-events/schoolEvents.routes.js';
import parentCommunicationRoutes from './modules/parent-communication/parentCommunication.routes.js';
import timetableRoutes from './modules/timetable/timetable.routes.js';
import { notificationReadiness } from './modules/notifications/notifications.health.js';
import catsRoutes from './modules/cats/cats.routes.js';
import visitorsRoutes from './modules/visitors/visitors.routes.js';
import permissionsRoutes from './modules/permissions/permissions.routes.js';

const app = express();
// Railway terminates TLS at its edge. Never trust arbitrary forwarded headers globally.
const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.RAILWAY_ENVIRONMENT_ID ? 1 : 0));
if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 5) throw new Error('Invalid TRUST_PROXY_HOPS');
app.set('trust proxy', proxyHops);

// Disable ETags completely for dynamic REST API to avoid 304 Not Modified empty body issues in SPAs
app.set('etag', false);

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
  'https://sms-eldoret.pages.dev', 
  process.env.FRONTEND_URL?.replace(/\/$/, '') || '',
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests (e.g. mobile apps, curl, server-to-server, health checks)
    if (!origin) return callback(null, true);
    
    const normalizedOrigin = origin.replace(/\/$/, '');
    if (allowedOrigins.includes(origin) || allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }
    
    return callback(new Error(`Blocked by CORS policy: Origin ${origin} is not allowed.`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Cache-Control', 'Pragma', 'Expires', 'X-Skip-Auth-Redirect'],
  maxAge: 86400, // Cache preflight OPTIONS request for 24 hours
}));

// Set strict anti-caching headers for API responses to ensure fresh JSON bodies
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  next();
});

app.use(helmet());
app.use(compression());
app.use(express.json());
app.use(pinoHttp({
  redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
  transport: process.env.NODE_ENV === 'production' ? undefined : {
    target: 'pino-pretty',
    options: { colorize: true, ignore: 'pid,hostname' }
  }
}));

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'healthy', timestamp: new Date().toISOString() });
});

app.get('/api/health/notifications', notificationReadiness);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/subjects', subjectsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/academic-terms', academicTermsRoutes);
app.use('/api/fee-structures', feeStructuresRoutes);
app.use('/api/admissions', admissionsRoutes);
app.use('/api/official-letters', officialLettersRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/allocations', allocationsRoutes);
app.use('/api/leave-requests', leaveRequestsRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/mark-submissions', markSubmissionsRoutes);
app.use('/api/exams', examsRoutes);
app.use('/api/examinations/schoolwide-overview', schoolwideOverviewRoutes);
app.use('/api/examinations/class-workspace', classWorkspaceRoutes);
app.use('/api/exams/class-workspace', classWorkspaceRoutes);
app.use('/api/academic-allocations', academicAllocationsRoutes);
app.use('/api/dos', dosRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/fee-intake', feePaymentIntakeRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/staff-chat', staffChatRoutes);
app.use('/api/bursar', bursarRoutes);
app.use('/api/teacher', teacherRoutes);
app.use('/api/parent-communication', parentCommunicationRoutes);
app.use('/api/school-events', schoolEventsRoutes);
app.use('/api/timetable', timetableRoutes);
app.use('/api/cats', catsRoutes);
app.use('/api/visitors', visitorsRoutes);
app.use('/api/permissions', permissionsRoutes);

export default app;



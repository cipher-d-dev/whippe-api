import express, { Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import passport from './lib/passport';

import { env } from './config/env';
import { errorHandler } from './middleware/error-handler';
import { notFound } from './middleware/not-found';

const app = express();

// Trust reverse proxy (Render, Cloudflare, AWS, etc.) so express-rate-limit and IP detection work
app.set('trust proxy', 1);

// ─── Security ────────────────────────────────────────────────────────────────
app.use(helmet());

app.use(
  cors({
    origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  }),
);

// Global rate-limit per IP. Generous on purpose: everyone on DAAR's office
// Wi-Fi shares one public IP, and an open staff portal polls ~7 times a minute,
// so the old 200 / 15 min ran out and pages showed empty lists.
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again later.' },
});
app.use(globalLimiter);

// ─── Body parsing ────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// ─── Passport (OAuth strategies — no session, JWT only) ──────────────────────
app.use(passport.initialize());

// ─── Health check ────────────────────────────────────────────────────────────
app.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: 'Whippe API is running',
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});

// ─── API routes ───────────────────────────────────────────────────────────────
import authRouter from './modules/auth/auth.routes';
import usersRouter from './modules/users/users.routes';
import internsRouter from './modules/interns/interns.routes';
import departmentsRouter from './modules/departments/departments.routes';
import supervisorsRouter from './modules/supervisors/supervisors.routes';
import attendanceRouter from './modules/attendance/attendance.routes';
import tasksRouter from './modules/tasks/tasks.routes';
import submissionsRouter from './modules/submissions/submissions.routes';
import reportsRouter from './modules/reports/reports.routes';
import evaluationsRouter from './modules/evaluations/evaluations.routes';
import documentsRouter from './modules/documents/documents.routes';
import notificationsRouter from './modules/notifications/notifications.routes';
import timelineRouter from './modules/timeline/timeline.routes';
import exitRouter from './modules/interns/exit.routes';
import dashboardRouter from './modules/dashboard/dashboard.routes';
import settingsRouter from './modules/settings/settings.routes';
import stipendsRouter from './modules/stipends/stipend.routes';
import faceRouter from './modules/face/face.routes';
import chatRouter from './modules/chat/chat.routes';
import { timeOffRouter, queriesRouter } from './modules/timeoff/timeoff.routes';

app.use('/api/v1/auth', authRouter);
app.use('/api/v1/users', usersRouter);
app.use('/api/v1/interns', internsRouter);
app.use('/api/v1/interns', exitRouter);
app.use('/api/v1/departments', departmentsRouter);
app.use('/api/v1/supervisors', supervisorsRouter);
app.use('/api/v1/attendance', attendanceRouter);
app.use('/api/v1/tasks', tasksRouter);
app.use('/api/v1/submissions', submissionsRouter);
app.use('/api/v1/reports', reportsRouter);
app.use('/api/v1/evaluations', evaluationsRouter);
app.use('/api/v1/documents', documentsRouter);
app.use('/api/v1/notifications', notificationsRouter);
app.use('/api/v1/admin/dashboard', dashboardRouter);
app.use('/api/v1/settings', settingsRouter);
app.use('/api/v1/admin/stipends', stipendsRouter);
app.use('/api/v1/face', faceRouter);
app.use('/api/v1/chat', chatRouter);
app.use('/api/v1/time-off', timeOffRouter);
app.use('/api/v1/queries', queriesRouter);
app.use('/api/v1', timelineRouter);

// ─── 404 ─────────────────────────────────────────────────────────────────────
app.use(notFound);

// ─── Global error handler (must be last) ─────────────────────────────────────
app.use(errorHandler);

export default app;

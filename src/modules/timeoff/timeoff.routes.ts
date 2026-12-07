import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authenticate, getAuthUser } from '../../middleware/auth';
import { authorize } from '../../middleware/authorize';
import { Role } from '../auth/auth.types';
import { createError } from '../../middleware/error-handler';
import { QueryOutcome, QueryStatus, TimeOffStatus, TimeOffType } from './timeoff.model';
import * as svc from './timeoff.service';

type H = (req: Request, res: Response) => Promise<void>;
const wrap = (fn: H) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const me = (req: Request): svc.Actor => { const u = getAuthUser(req); return { id: u.id, role: u.role }; };

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid ID');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates look like 2026-12-08');
const page = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50) };

const createTimeOffSchema = z.object({
  internId: objectId.optional(),
  type: z.nativeEnum(TimeOffType),
  startDate: day,
  endDate: day,
  reason: z.string().trim().min(3, 'Say briefly why').max(1000),
  uploadId: objectId.optional(),
}).strict();
const listTimeOffSchema = z.object({ status: z.nativeEnum(TimeOffStatus).optional(), intern: objectId.optional(), ...page });
const decideSchema = z.object({ action: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(500).optional() }).strict();
const absencesSchema = z.object({ from: day.optional(), to: day.optional(), intern: objectId.optional() });
const createQuerySchema = z.object({
  internId: objectId,
  subject: z.string().trim().min(3).max(150),
  body: z.string().trim().min(10, 'Write the query in full').max(4000),
  dates: z.array(day).max(60).optional(),
  dueAt: z.string().min(1),
}).strict();
const listQuerySchema = z.object({ status: z.nativeEnum(QueryStatus).optional(), intern: objectId.optional(), ...page });
const respondSchema = z.object({ text: z.string().trim().min(10, 'Write your explanation in full').max(4000) }).strict();
const closeSchema = z.object({
  outcome: z.nativeEnum(QueryOutcome),
  note: z.string().trim().max(1000).optional(),
  cutAmount: z.number().int().min(0).max(10_000_000).optional(),
}).strict();
const idParam = z.object({ id: objectId });

// ─── /api/v1/time-off ─────────────────────────────────────────────────────────
export const timeOffRouter = Router();
timeOffRouter.use(authenticate);

timeOffRouter.get('/', authorize(Role.HR, Role.SUPERVISOR, Role.INTERN), wrap(async (req, res) => {
  const q = listTimeOffSchema.parse(req.query);
  res.json({ success: true, data: await svc.listTimeOff(me(req), q) });
}));

timeOffRouter.post('/', authorize(Role.HR, Role.INTERN), wrap(async (req, res) => {
  const body = createTimeOffSchema.parse(req.body);
  if (me(req).role === Role.HR && !body.internId) throw createError('Choose an intern.', 400);
  res.status(201).json({ success: true, data: { timeOff: await svc.createTimeOff(me(req), body) } });
}));

// Unexplained absences with recommended allowance cuts (HR)
timeOffRouter.get('/absences', authorize(Role.HR), wrap(async (req, res) => {
  res.json({ success: true, data: await svc.getAbsences(absencesSchema.parse(req.query)) });
}));

timeOffRouter.patch('/:id/decide', authorize(Role.HR), wrap(async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ success: true, data: await svc.decideTimeOff(me(req), id, decideSchema.parse(req.body)) });
}));

timeOffRouter.post('/:id/cancel', authorize(Role.HR, Role.INTERN), wrap(async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ success: true, data: { timeOff: await svc.cancelTimeOff(me(req), id) } });
}));

timeOffRouter.get('/:id/attachment', authorize(Role.HR, Role.SUPERVISOR, Role.INTERN), wrap(async (req, res) => {
  const { id } = idParam.parse(req.params);
  const file = await svc.getTimeOffAttachment(me(req), id);
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(file.name)}"`);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(file.buffer);
}));

// ─── /api/v1/queries ──────────────────────────────────────────────────────────
export const queriesRouter = Router();
queriesRouter.use(authenticate);

queriesRouter.get('/', authorize(Role.HR, Role.INTERN), wrap(async (req, res) => {
  res.json({ success: true, data: await svc.listQueries(me(req), listQuerySchema.parse(req.query)) });
}));

queriesRouter.post('/', authorize(Role.HR), wrap(async (req, res) => {
  res.status(201).json({ success: true, data: { query: await svc.createQuery(me(req), createQuerySchema.parse(req.body)) } });
}));

queriesRouter.post('/:id/respond', authorize(Role.INTERN), wrap(async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ success: true, data: { query: await svc.respondToQuery(me(req), id, respondSchema.parse(req.body).text) } });
}));

queriesRouter.post('/:id/close', authorize(Role.HR), wrap(async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ success: true, data: { query: await svc.closeQuery(me(req), id, closeSchema.parse(req.body)) } });
}));

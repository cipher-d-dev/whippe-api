import { Router, Request, Response, NextFunction } from 'express';
import { getAuthUser } from '../../middleware/auth';
import * as onboarding from './onboarding';
import { authenticate } from '../../middleware/auth';
import { authorize } from '../../middleware/authorize';
import { Role } from '../auth/auth.types';
import {
  createInternHandler,
  listInternsHandler,
  getMyInternRecordHandler,
  updateMyInternRecordHandler,
  getInternByIdHandler,
  updateInternHandler,
  assignDepartmentHandler,
  removeDepartmentHandler,
  assignSupervisorHandler,
  removeSupervisorHandler,
} from './intern.controller';

const router = Router();
const wrap = (h: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => h(req, res).catch(next);

router.use(authenticate);

// ─── HR & Supervisors ────────────────────────────────────────────────────────
router.get('/', authorize(Role.HR, Role.SUPERVISOR), listInternsHandler);

// ─── HR only ──────────────────────────────────────────────────────────────────
router.post('/', authorize(Role.HR), createInternHandler);

// ─── Intern: own record (must be before /:id) ─────────────────────────────────
router.get('/me', authorize(Role.INTERN), getMyInternRecordHandler);
router.patch('/me', authorize(Role.INTERN), updateMyInternRecordHandler);

// ─── Onboarding form (the intern fills in their own record) ───────────────────
router.get('/me/onboarding', authorize(Role.INTERN), wrap(async (req, res) => {
  res.json({ success: true, data: await onboarding.getMyOnboarding(getAuthUser(req).id) });
}));
router.put('/me/onboarding', authorize(Role.INTERN), wrap(async (req, res) => {
  const { body } = onboarding.onboardingSchema.parse({ body: req.body });
  res.json({ success: true, message: 'Sent to HR.', data: await onboarding.submitOnboarding(getAuthUser(req).id, body) });
}));
router.post('/me/change-request', authorize(Role.INTERN), wrap(async (req, res) => {
  const { body } = onboarding.changeRequestSchema.parse({ body: req.body });
  await onboarding.requestDetailsChange(getAuthUser(req).id, body.message);
  res.json({ success: true, message: 'Sent to HR.' });
}));
router.post('/:id/onboarding/review', authorize(Role.HR), wrap(async (req, res) => {
  const { params, body } = onboarding.reviewOnboardingSchema.parse({ params: req.params, body: req.body });
  res.json({ success: true, data: { intern: await onboarding.reviewOnboarding(getAuthUser(req).id, params.id, body) } });
}));
router.get('/:id/history', authorize(Role.HR), wrap(async (req, res) => {
  res.json({ success: true, data: { history: await onboarding.changeHistory(String(req.params.id)) } });
}));

// ─── HR, Supervisor, or Intern (permission enforced in controller) ────────────
router.get('/:id', authorize(Role.HR, Role.SUPERVISOR, Role.INTERN), getInternByIdHandler);
router.patch('/:id', authorize(Role.HR, Role.INTERN), updateInternHandler);

// ─── Assignment endpoints — HR only ───────────────────────────────────────────

// PUT /api/v1/interns/:id/department  — assign
// DELETE /api/v1/interns/:id/department — remove
router.put('/:id/department', authorize(Role.HR), assignDepartmentHandler);
router.delete('/:id/department', authorize(Role.HR), removeDepartmentHandler);

// PUT /api/v1/interns/:id/supervisor  — assign
// DELETE /api/v1/interns/:id/supervisor — remove
router.put('/:id/supervisor', authorize(Role.HR), assignSupervisorHandler);
router.delete('/:id/supervisor', authorize(Role.HR), removeSupervisorHandler);

export default router;

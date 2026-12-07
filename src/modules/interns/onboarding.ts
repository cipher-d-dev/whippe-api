/**
 * Interns fill in their own onboarding form (HR used to type every record).
 *
 * - A new intern (account approved, no record yet) submits the form, which
 *   creates their record as SUBMITTED. They can't use the app until HR approves.
 * - An existing intern missing required details is held at the same form,
 *   pre-filled, until it's complete. Their update goes to HR for review, but
 *   they keep using the app (they were approved before).
 * - Once approved, the intern can't change their sensitive details; they can
 *   still update their phone and address, and ask HR for other changes.
 * - Date of birth, state of origin, next of kin and address are only shown to
 *   HR and the intern themselves (removed from what supervisors receive).
 */
import mongoose from 'mongoose';
import { z } from 'zod';
import { Intern, IInternDocument } from './intern.model';
import { InternshipStatus, InternshipType } from './intern.types';
import { User } from '../users/user.model';
import { Role } from '../auth/auth.types';
import { createError } from '../../middleware/error-handler';
import { createNotification, notifyAllHR } from '../notifications/notification.service';
import { NotificationType } from '../notifications/notification.types';

// ─── Fields ──────────────────────────────────────────────────────────────────

/** Never sent to supervisors. */
export const SENSITIVE_FIELDS = ['dateOfBirth', 'stateOfOrigin', 'nextOfKin', 'guarantor', 'address', 'changeLog'] as const;

/** An approved intern may still change these themselves. */
export const ALWAYS_EDITABLE = ['phone', 'address', 'middleName'] as const;

type Plain = Record<string, any>;
const filled = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== '';

/** Required details still missing from a record (dot paths for next of kin). */
export function missingFields(i: Plain | null | undefined): string[] {
  if (!i) return ['record'];
  const need = ['firstName', 'lastName', 'gender', 'dateOfBirth', 'stateOfOrigin', 'phone', 'address', 'internshipType', 'startDate', 'endDate', 'preferredStation'];
  const out = need.filter((k) => !filled(i[k]));
  for (const k of ['name', 'relationship', 'phone']) if (!filled(i.nextOfKin?.[k])) out.push(`nextOfKin.${k}`);
  if (i.internshipType === InternshipType.INTERNSHIP) for (const k of ['institution', 'course']) if (!filled(i[k])) out.push(k);
  if (i.internshipType === InternshipType.NYSC_IT && !filled(i.stateCode)) out.push('stateCode');
  return out;
}

/** Records from before the form existed count as approved. */
export const everApproved = (i: Plain) => !i.onboarding || !!i.onboarding.approvedAt;

/**
 * What the intern app should do:
 * - FORM: show the form (no record, details missing, or HR asked for changes)
 * - WAITING: a new intern waiting for HR's first approval
 * - NONE: carry on
 */
export function gateFor(i: Plain | null): 'FORM' | 'WAITING' | 'NONE' {
  if (!i) return 'FORM';
  if (i.status === InternshipStatus.COMPLETED) return 'NONE';
  if (i.onboarding?.status === 'CHANGES_REQUESTED' || missingFields(i).length) return 'FORM';
  if (!everApproved(i)) return 'WAITING';
  return 'NONE';
}

/** Copy of a record without the sensitive fields, for supervisors. */
export function forViewer<T extends object>(intern: T, role: Role | string): T {
  if (role === Role.HR || role === Role.INTERN) return intern;
  const plain = typeof (intern as { toJSON?: () => Plain }).toJSON === 'function' ? (intern as { toJSON: () => Plain }).toJSON() : { ...(intern as Plain) };
  for (const k of SENSITIVE_FIELDS) delete plain[k];
  return plain as T;
}

/** Adds a change-log entry (capped at the last 100). */
export function logChange(i: IInternDocument, by: string, role: string, fields: string[]) {
  if (!fields.length) return;
  const log = [...(i.changeLog ?? []), { at: new Date(), by: new mongoose.Types.ObjectId(by), role, fields }];
  i.changeLog = log.slice(-100);
  i.markModified('changeLog');
}

// ─── The form ────────────────────────────────────────────────────────────────

const text = (max: number) => z.string().trim().min(1, 'Required').max(max);
const phone = z.string().trim().regex(/^\+?[\d\s-]{10,16}$/, 'Enter a phone number like 0803 123 4567');

export const onboardingSchema = z.object({
  body: z
    .object({
      firstName: text(100),
      middleName: z.string().trim().max(100).optional(),
      lastName: text(100),
      gender: z.enum(['MALE', 'FEMALE'], { required_error: 'Choose male or female' }),
      dateOfBirth: z.coerce.date().refine((d) => {
        const age = (Date.now() - d.getTime()) / (365.25 * 86_400_000);
        return age >= 14 && age <= 60;
      }, 'Check your date of birth'),
      stateOfOrigin: text(60),
      phone,
      address: text(300),
      internshipType: z.nativeEnum(InternshipType),
      institution: z.string().trim().max(200).optional(),
      institutionLocation: z.string().trim().max(200).optional(),
      course: z.string().trim().max(200).optional(),
      level: z.string().trim().max(50).optional(),
      stateCode: z.string().trim().max(50).optional(),
      callUpNumber: z.string().trim().max(50).optional(),
      startDate: z.coerce.date(),
      endDate: z.coerce.date(),
      preferredStation: text(60),
      nextOfKin: z.object({ name: text(120), relationship: text(60), phone }).strict(),
      // Optional: not everyone has one yet
      guarantor: z.object({
        name: z.string().trim().max(120).optional(),
        phone: phone.optional().or(z.literal('')),
        nin: z.string().trim().regex(/^\d{11}$/, 'A NIN is 11 digits').optional().or(z.literal('')),
        address: z.string().trim().max(300).optional(),
      }).strict().optional(),
      confirm: z.literal(true, { errorMap: () => ({ message: 'Confirm your details are correct' }) }),
    })
    .strict()
    .refine((b) => b.endDate > b.startDate, { message: 'The end date must be after the start date', path: ['endDate'] })
    .refine((b) => b.internshipType !== InternshipType.INTERNSHIP || !!b.institution?.trim(), { message: 'Required for students on industrial training', path: ['institution'] })
    .refine((b) => b.internshipType !== InternshipType.INTERNSHIP || !!b.course?.trim(), { message: 'Required for students on industrial training', path: ['course'] })
    .refine((b) => b.internshipType !== InternshipType.NYSC_IT || !!b.stateCode?.trim(), { message: 'Required for corps members', path: ['stateCode'] }),
});
export type OnboardingInput = z.infer<typeof onboardingSchema>['body'];

export const reviewOnboardingSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: z.discriminatedUnion('action', [
    z.object({ action: z.literal('APPROVE') }),
    z.object({ action: z.literal('REQUEST_CHANGES'), note: z.string().trim().min(3, 'Say what needs changing').max(500) }),
  ]),
});

export const changeRequestSchema = z.object({
  body: z.object({ message: z.string().trim().min(5, 'Say what should change').max(500) }).strict(),
});

const FORM_FIELDS = [
  'firstName', 'middleName', 'lastName', 'gender', 'dateOfBirth', 'stateOfOrigin', 'phone', 'address',
  'internshipType', 'institution', 'institutionLocation', 'course', 'level', 'stateCode', 'callUpNumber',
  'startDate', 'endDate', 'preferredStation', 'nextOfKin', 'guarantor',
] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a instanceof Date ? a.toISOString().slice(0, 10) : a ?? null)
  === JSON.stringify(b instanceof Date ? b.toISOString().slice(0, 10) : b ?? null);
/** Compare sub-objects by their filled fields only (Mongoose adds empty keys). */
const normalise = (v: unknown) => (v && typeof v === 'object' && !(v instanceof Date)
  ? Object.fromEntries(Object.entries(v as Plain).filter(([k, x]) => k !== '_id' && filled(x)).sort())
  : v);

/** Fields an intern can't change on their own record right now (filled, approved and sensitive). */
export function lockedFields(i: Plain | null): string[] {
  if (!i || !everApproved(i)) return [];
  const missing = new Set(missingFields(i).map((f) => f.split('.')[0]));
  return FORM_FIELDS.filter((f) => !(ALWAYS_EDITABLE as readonly string[]).includes(f) && !missing.has(f)
    && filled(f === 'nextOfKin' ? i.nextOfKin?.name : f === 'guarantor' ? i.guarantor?.nin : i[f]));
}

// ─── Intern side ─────────────────────────────────────────────────────────────

export async function getMyOnboarding(userId: string) {
  const [intern, user] = await Promise.all([
    Intern.findOne({ user: userId }),
    User.findById(userId).select('firstName lastName'),
  ]);
  const plain = intern ? (intern.toJSON() as Plain) : null;
  return {
    gate: gateFor(plain),
    status: plain ? plain.onboarding?.status ?? 'APPROVED' : 'NOT_STARTED',
    note: plain?.onboarding?.status === 'CHANGES_REQUESTED' ? plain.onboarding.note ?? null : null,
    missing: missingFields(plain),
    locked: lockedFields(plain),
    // Pre-fill: what's on the record, or the name from their account
    values: plain ?? { firstName: user?.firstName ?? '', lastName: user?.lastName ?? '' },
  };
}

export async function submitOnboarding(userId: string, input: OnboardingInput) {
  const { confirm: _confirm, ...values } = input;
  let intern = await Intern.findOne({ user: userId });
  const now = new Date();
  let changed: string[];
  let isNew = false;

  if (!intern) {
    const user = await User.findById(userId).select('role');
    if (user?.role !== Role.INTERN) throw createError('Only intern accounts can fill this form.', 403);
    intern = new Intern({
      ...values,
      user: new mongoose.Types.ObjectId(userId),
      status: InternshipStatus.ONBOARDING,
      createdBy: new mongoose.Types.ObjectId(userId),
      onboarding: { status: 'SUBMITTED', submittedAt: now },
    });
    changed = Object.keys(values);
    isNew = true;
  } else {
    if (intern.status === InternshipStatus.COMPLETED) throw createError('Your internship is complete, so your details can no longer be changed here.', 409);
    const plain = intern.toJSON() as Plain;
    const locked = lockedFields(plain);
    const tried = locked.filter((f) => f in values && !same(normalise((values as Plain)[f]), normalise(plain[f])));
    if (tried.length) {
      throw createError(`These details were checked by HR and can't be changed here: ${tried.join(', ')}. Use "Ask HR to change something".`, 403);
    }
    changed = FORM_FIELDS.filter((f) => f in values && !same(normalise((values as Plain)[f]), normalise(plain[f])));
    for (const f of changed) (intern as unknown as Plain)[f] = (values as Plain)[f];
    // Records from before the form existed count as approved when they were made.
    const approvedAt = plain.onboarding?.approvedAt ?? (plain.onboarding ? undefined : plain.createdAt);
    intern.onboarding = { status: 'SUBMITTED', submittedAt: now, approvedAt };
  }
  logChange(intern, userId, Role.INTERN, changed);
  await intern.save();

  notifyAllHR(
    NotificationType.ONBOARDING_SUBMITTED,
    isNew ? 'New intern details to review' : 'Intern details updated',
    `${intern.firstName} ${intern.lastName} ${isNew ? 'filled in their onboarding form' : 'updated their details'}. Review them under Verification → Onboarding.`,
    { kind: 'Intern', id: String(intern._id) },
  ).catch(() => undefined);

  return getMyOnboarding(userId);
}

export async function requestDetailsChange(userId: string, message: string) {
  const intern = await Intern.findOne({ user: userId }).select('firstName lastName');
  if (!intern) throw createError('No intern record found for this account.', 404);
  await notifyAllHR(
    NotificationType.DETAILS_CHANGE_REQUEST,
    'An intern asked to change their details',
    `${intern.firstName} ${intern.lastName}: "${message}"`,
    { kind: 'Intern', id: String(intern._id) },
  );
}

// ─── HR side ─────────────────────────────────────────────────────────────────

export async function reviewOnboarding(hrUserId: string, internId: string, review: { action: 'APPROVE' } | { action: 'REQUEST_CHANGES'; note: string }) {
  if (!mongoose.isValidObjectId(internId)) throw createError('Invalid intern ID.', 400);
  const intern = await Intern.findById(internId);
  if (!intern) throw createError('Intern not found.', 404);
  const now = new Date();
  const prev = intern.onboarding;

  if (review.action === 'APPROVE') {
    intern.onboarding = { status: 'APPROVED', submittedAt: prev?.submittedAt, reviewedAt: now, reviewedBy: new mongoose.Types.ObjectId(hrUserId), approvedAt: prev?.approvedAt ?? now };
    if (intern.status === InternshipStatus.ONBOARDING || intern.status === InternshipStatus.SCREENED) intern.status = InternshipStatus.ACTIVE;
  } else {
    intern.onboarding = { status: 'CHANGES_REQUESTED', submittedAt: prev?.submittedAt, reviewedAt: now, reviewedBy: new mongoose.Types.ObjectId(hrUserId), approvedAt: prev?.approvedAt, note: review.note };
  }
  intern.markModified('onboarding');
  await intern.save();

  createNotification(
    String(intern.user),
    NotificationType.ONBOARDING_REVIEWED,
    review.action === 'APPROVE' ? 'Your details were approved' : 'HR asked you to update your details',
    review.action === 'APPROVE' ? 'HR checked your onboarding details. Welcome to DAAR!' : review.note,
    { kind: 'Intern', id: String(intern._id) },
  ).catch(() => undefined);
  return intern;
}

/** The change log for HR, newest first, with names. */
export async function changeHistory(internId: string) {
  if (!mongoose.isValidObjectId(internId)) throw createError('Invalid intern ID.', 400);
  const intern = await Intern.findById(internId).select('+changeLog').lean();
  if (!intern) throw createError('Intern not found.', 404);
  const log = [...(intern.changeLog ?? [])].reverse();
  const users = await User.find({ _id: { $in: log.map((l) => l.by) } }).select('firstName lastName').lean();
  const name = new Map(users.map((u) => [String(u._id), `${u.firstName} ${u.lastName}`]));
  return log.map((l) => ({ at: l.at, by: name.get(String(l.by)) ?? 'Someone', role: l.role, fields: l.fields }));
}

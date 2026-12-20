import mongoose from 'mongoose';
import { FaceDiagnostic, FaceProfile, FacePhotoStatus, IFaceProfileDocument } from './face.model';
import { DiagnosticInput, EnrolFaceInput, ReviewFaceInput, decodePhoto } from './face.schema';
import { matchScore, selfConsistency } from './face.match';
import { Intern } from '../interns/intern.model';
import { InternshipStatus } from '../interns/intern.types';
import { Attendance } from '../attendance/attendance.model';
import { createNotification, notifyAllHR } from '../notifications/notification.service';
import { NotificationType } from '../notifications/notification.types';
import { getSettings } from '../settings/settings.service';
import { createError } from '../../middleware/error-handler';
import { uploadPrivateFile, downloadFile, deleteFile } from '../../lib/appwrite';

/** Enrolment frames that disagree this much are probably blurry or not one person. */
const MIN_ENROLMENT_CONSISTENCY = 0.3;
/** Liveness scores (0–1) from the phone below this count as a failed liveness check. */
const MIN_LIVENESS = 0.5;
/** Completed interns' face data is deleted this long after completion. */
export const FACE_DATA_RETENTION_DAYS = 30;

async function internForUser(userId: string) {
  const intern = await Intern.findOne({ user: userId });
  if (!intern) throw createError('No intern record found for this account.', 404);
  return intern;
}

function publicView(p: IFaceProfileDocument | null) {
  if (!p) return { status: 'NONE' as const };
  return {
    status: p.status,
    submittedAt: p.submittedAt,
    reviewedAt: p.reviewedAt ?? null,
    rejectionReason: p.status === FacePhotoStatus.REJECTED ? p.rejectionReason ?? null : null,
  };
}

// ─── Intern ───────────────────────────────────────────────────────────────────

export async function getMyFace(userId: string) {
  const intern = await internForUser(userId);
  const [profile, settings] = await Promise.all([FaceProfile.findOne({ intern: intern._id }), getSettings()]);
  return { ...publicView(profile), required: settings.faceCheck.enabled };
}

export async function enrolFace(userId: string, raw: Omit<EnrolFaceInput, 'capture'> & { capture?: 'LIVE' | 'PHOTO' }) {
  const input = { ...raw, capture: raw.capture ?? 'LIVE' as const };
  const intern = await internForUser(userId);

  // A blurry live capture (frames that disagree) is retaken; a normal photo has one frame or none.
  if (input.capture === 'LIVE' && input.descriptors.length > 1 && selfConsistency(input.descriptors) < MIN_ENROLMENT_CONSISTENCY) {
    throw createError('We couldn\'t get a clear photo. Find good light, hold the phone steady and try again.', 422);
  }
  // Liveness no longer blocks (it failed too often on everyday phones). HR checks these by eye.
  const livenessPassed = input.liveness.blink && input.liveness.real >= MIN_LIVENESS && input.liveness.live >= MIN_LIVENESS;
  const needsVisualCheck = input.capture === 'PHOTO' || !livenessPassed || input.descriptors.length === 0;

  const existing = await FaceProfile.findOne({ intern: intern._id }).select('+photoKey');
  if (existing?.status === FacePhotoStatus.APPROVED) {
    throw createError('Your face photo is already approved. Ask HR if you need to change it.', 409);
  }

  // Kept in the database, not Appwrite: a paused Appwrite project stopped interns sending photos.
  const { buffer } = decodePhoto(input.photo);
  const oldKey = existing?.photoKey;

  const now = new Date();
  const profile = await FaceProfile.findOneAndUpdate(
    { intern: intern._id },
    {
      $set: {
        status: FacePhotoStatus.PENDING,
        photoData: buffer,
        descriptors: input.descriptors,
        liveness: input.liveness,
        capture: input.capture,
        needsVisualCheck,
        consentAt: now,
        submittedAt: now,
      },
      $unset: { reviewedBy: 1, reviewedAt: 1, rejectionReason: 1, photoKey: 1 },
    },
    { upsert: true, new: true },
  );

  if (oldKey) deleteFile(oldKey).catch(() => undefined);

  notifyAllHR(
    NotificationType.FACE_PHOTO_SUBMITTED,
    'Face photo to approve',
    `${intern.firstName} ${intern.lastName} sent their face photo for check-in.`,
    { kind: 'Intern', id: String(intern._id) },
  ).catch(() => undefined);

  return publicView(profile);
}

// ─── HR ───────────────────────────────────────────────────────────────────────

export async function listFacePhotos(status?: string) {
  const filter = status ? { status } : {};
  const rows = await FaceProfile.find(filter)
    .sort({ status: 1, submittedAt: 1 })
    .populate('intern', 'firstName lastName internshipType department')
    .lean();
  return rows.map((r) => ({
    internId: String((r.intern as unknown as { _id: unknown })?._id ?? r.intern),
    intern: r.intern,
    status: r.status,
    submittedAt: r.submittedAt,
    reviewedAt: r.reviewedAt ?? null,
    rejectionReason: r.rejectionReason ?? null,
    liveness: r.liveness ?? null,
    capture: r.capture ?? 'LIVE',
    needsVisualCheck: !!r.needsVisualCheck,
  }));
}

/** Active and onboarding interns who haven't sent a face photo yet (it's mandatory). */
export async function listMissingFacePhotos() {
  const withPhoto = await FaceProfile.distinct('intern');
  return Intern.find({
    status: { $in: [InternshipStatus.ACTIVE, InternshipStatus.ONBOARDING] },
    _id: { $nin: withPhoto },
  })
    .select('firstName lastName internshipType department')
    .populate('department', 'name')
    .sort({ lastName: 1, firstName: 1 })
    .lean();
}

export async function getInternFace(internId: string) {
  if (!mongoose.isValidObjectId(internId)) throw createError('Invalid intern ID.', 400);
  const p = await FaceProfile.findOne({ intern: internId });
  return publicView(p);
}

export async function reviewFace(internId: string, input: ReviewFaceInput, hrUserId: string) {
  if (!mongoose.isValidObjectId(internId)) throw createError('Invalid intern ID.', 400);
  const profile = await FaceProfile.findOne({ intern: internId });
  if (!profile) throw createError('This intern hasn\'t sent a face photo yet.', 404);

  profile.status = input.action === 'APPROVE' ? FacePhotoStatus.APPROVED : FacePhotoStatus.REJECTED;
  profile.reviewedBy = new mongoose.Types.ObjectId(hrUserId);
  profile.reviewedAt = new Date();
  profile.rejectionReason = input.action === 'REJECT' ? input.reason : undefined;
  await profile.save();

  const intern = await Intern.findById(internId).select('user');
  if (intern?.user) {
    createNotification(
      String(intern.user),
      NotificationType.FACE_PHOTO_REVIEWED,
      input.action === 'APPROVE' ? 'Face photo approved' : 'Please take a new face photo',
      input.action === 'APPROVE'
        ? 'HR approved your face photo. Your check-ins will now be matched to it.'
        : `HR asked for a new face photo: ${input.reason}`,
      { kind: 'Intern', id: internId },
    ).catch(() => undefined);
  }
  return publicView(profile);
}

export async function getFacePhoto(internId: string): Promise<Buffer> {
  if (!mongoose.isValidObjectId(internId)) throw createError('Invalid intern ID.', 400);
  const p = await FaceProfile.findOne({ intern: internId }).select('+photoKey +photoData');
  if (p?.photoData?.length) return p.photoData;
  if (!p?.photoKey) throw createError('No face photo for this intern.', 404);
  return fromStorage(p.photoKey);
}

export async function getCheckInSelfie(attendanceId: string): Promise<Buffer> {
  if (!mongoose.isValidObjectId(attendanceId)) throw createError('Invalid attendance ID.', 400);
  const a = await Attendance.findById(attendanceId).select('+selfieData');
  if (a?.selfieData?.length) return a.selfieData;
  if (!a?.selfieKey) throw createError('No selfie was saved with this check-in.', 404);
  return fromStorage(a.selfieKey);
}

// ─── Check-in ─────────────────────────────────────────────────────────────────

/** Reads an older photo from Appwrite, with a clear message when the storage is unavailable. */
async function fromStorage(key: string): Promise<Buffer> {
  try {
    return await downloadFile(key);
  } catch (err) {
    console.warn('[face] Appwrite download failed:', err);
    throw createError("This photo is in file storage, which isn't responding right now (the Appwrite project may be paused). Try again later.", 503);
  }
}

export interface CheckInFaceResult {
  selfieKey?: string;
  /** Set when Appwrite couldn't take the selfie; saved in the database instead. */
  selfieData?: Buffer;
  faceScore?: number;
  livenessPassed?: boolean;
  flagReasons: string[];
}

/**
 * Face part of a check-in. Throws if the intern must enrol first; otherwise
 * returns what to store and any reasons to flag. Never rejects a check-in.
 */
export async function evaluateCheckInFace(
  internId: mongoose.Types.ObjectId,
  face: { photo: string; descriptors: number[][]; liveness: { blink: boolean; real: number; live: number }; capture?: 'LIVE' | 'PHOTO' } | undefined,
): Promise<CheckInFaceResult> {
  const settings = await getSettings();
  if (!settings.faceCheck.enabled) return { flagReasons: [] };

  const profile = await FaceProfile.findOne({ intern: internId }).select('+descriptors');
  if (!profile) {
    throw createError('Take your face photo first. Open Me → Face photo, then check in.', 412);
  }
  if (profile.status === FacePhotoStatus.REJECTED) {
    throw createError('HR asked for a new face photo. Take it under Me → Face photo, then check in.', 412);
  }

  if (!face) return { flagReasons: ['NO_SELFIE'] };

  const result: CheckInFaceResult = { flagReasons: [] };
  try {
    const { buffer, ext } = decodePhoto(face.photo);
    try {
      result.selfieKey = await uploadPrivateFile(buffer, `checkin-${internId}-${Date.now()}.${ext}`);
    } catch (err) {
      console.warn('[face] Appwrite refused the check-in selfie; keeping it in the database:', err);
      result.selfieData = buffer;
    }
  } catch (err) {
    console.warn('[face] Could not read the check-in selfie:', err);
  }

  result.livenessPassed = face.liveness.blink && face.liveness.real >= MIN_LIVENESS && face.liveness.live >= MIN_LIVENESS;
  if (!result.livenessPassed) result.flagReasons.push('LIVENESS_FAILED');

  // No fingerprints on one side (the phone couldn't run the face model): HR compares the photos by eye.
  if (!face.descriptors.length || !profile.descriptors?.length) {
    result.flagReasons.push('FACE_NOT_CHECKED');
    return result;
  }
  // Score is always recorded; it only flags once HR has approved the reference.
  result.faceScore = matchScore(face.descriptors, profile.descriptors);
  if (profile.status === FacePhotoStatus.APPROVED && result.faceScore < settings.faceCheck.threshold) {
    result.flagReasons.push('FACE_MISMATCH');
  }
  return result;
}

// ─── Retention ────────────────────────────────────────────────────────────────

/** Deletes face photos and check-in selfies of interns who completed more than 30 days ago. */
export async function deleteExpiredFaceData(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - FACE_DATA_RETENTION_DAYS * 86_400_000);
  const done = await Intern.find({ status: InternshipStatus.COMPLETED, completedAt: { $lte: cutoff } }).select('_id').lean();
  if (!done.length) return 0;
  const ids = done.map((d) => d._id);

  let removed = 0;
  const profiles = await FaceProfile.find({ intern: { $in: ids } }).select('+photoKey');
  for (const p of profiles) {
    if (p.photoKey) await deleteFile(p.photoKey).catch(() => undefined);
    await p.deleteOne();
    removed++;
  }
  const selfies = await Attendance.find({ intern: { $in: ids }, $or: [{ selfieKey: { $exists: true } }, { selfieInDb: true }] });
  for (const a of selfies) {
    if (a.selfieKey) await deleteFile(a.selfieKey).catch(() => undefined);
    a.selfieKey = undefined;
    a.selfieData = undefined;
    a.selfieInDb = undefined;
    await a.save();
    removed++;
  }
  return removed;
}

// ─── Capture problems ────────────────────────────────────────────────────────

export async function recordDiagnostic(userId: string, input: DiagnosticInput, userAgent: string | undefined) {
  const intern = await Intern.findOne({ user: userId }).select('_id').lean();
  await FaceDiagnostic.create({ user: userId, intern: intern?._id, ...input, userAgent: userAgent?.slice(0, 300) });
}

/** Recent capture problems for HR: per intern, latest first. */
export async function listDiagnostics(days = 7) {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await FaceDiagnostic.find({ createdAt: { $gte: since }, outcome: { $in: ['FAILED', 'FALLBACK'] } })
    .sort({ createdAt: -1 })
    .limit(300)
    .populate('intern', 'firstName lastName')
    .lean();
  return rows.map((r) => ({
    at: r.createdAt,
    intern: r.intern,
    context: r.context,
    outcome: r.outcome,
    step: r.step,
    reason: r.reason ?? null,
    loadMs: r.loadMs ?? null,
    device: r.device ?? null,
    phone: summariseUserAgent(r.userAgent),
  }));
}

/** "Android 11 · Chrome 120" style label from a user agent. */
export function summariseUserAgent(ua?: string): string {
  if (!ua) return 'Unknown phone';
  const os = /Android ([\d.]+)/.exec(ua)?.[0] ?? (/iPhone OS ([\d_]+)/.exec(ua) ? `iOS ${/iPhone OS ([\d_]+)/.exec(ua)![1].replace(/_/g, '.')}` : /Windows|Mac OS X|Linux/.exec(ua)?.[0] ?? '');
  const model = /;\s*([^;)]+?)\s+Build\//.exec(ua)?.[1];
  const browser = /(EdgA?|SamsungBrowser|OPR|Firefox|CriOS|Chrome|Version)\/([\d]+)/.exec(ua);
  const name = browser ? ({ Version: 'Safari', CriOS: 'Chrome', EdgA: 'Edge', Edg: 'Edge', OPR: 'Opera' } as Record<string, string>)[browser[1]] ?? browser[1] : '';
  const inApp = /; wv\)|FBAN|FBAV|Instagram|GSA\//.test(ua) ? ' (in-app browser)' : '';
  return [model, os, name && `${name} ${browser![2]}`].filter(Boolean).join(' · ') + inApp;
}

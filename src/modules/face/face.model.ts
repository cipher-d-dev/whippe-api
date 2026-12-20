import mongoose, { Document, Schema } from 'mongoose';

export enum FacePhotoStatus {
  PENDING = 'PENDING',     // sent, waiting for HR
  APPROVED = 'APPROVED',   // check-ins are compared with it
  REJECTED = 'REJECTED',   // HR asked for a new photo
}

/** An intern's reference face photo and its fingerprints. One per intern. */
export interface IFaceProfile {
  intern: mongoose.Types.ObjectId;
  status: FacePhotoStatus;
  /** The photo itself, kept in the database (about 50 KB) so a paused Appwrite project can't lose it. */
  photoData?: Buffer;
  /** Older photos: private file in Appwrite storage (copied into photoData by a one-time update). */
  photoKey?: string;
  descriptors: number[][];       // 1–3 fingerprints from the enrolment frames
  liveness?: { blink: boolean; real: number; live: number };
  /** LIVE camera check or a normal PHOTO (the phone couldn't do the live check) */
  capture?: 'LIVE' | 'PHOTO';
  /** The live checks (blink, real face) didn't pass, or it was a normal photo: HR checks it by eye */
  needsVisualCheck?: boolean;
  consentAt: Date;
  submittedAt: Date;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface IFaceProfileDocument extends IFaceProfile, Document {}

const faceProfileSchema = new Schema<IFaceProfileDocument>(
  {
    intern: { type: Schema.Types.ObjectId, ref: 'Intern', required: true, unique: true },
    status: { type: String, enum: Object.values(FacePhotoStatus), required: true, default: FacePhotoStatus.PENDING },
    photoData: { type: Buffer, select: false },
    photoKey: { type: String, select: false },
    descriptors: { type: [[Number]], required: true, select: false },
    liveness: { blink: Boolean, real: Number, live: Number },
    capture: { type: String, enum: ['LIVE', 'PHOTO'] },
    needsVisualCheck: Boolean,
    consentAt: { type: Date, required: true },
    submittedAt: { type: Date, required: true },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    rejectionReason: String,
  },
  { timestamps: true },
);

faceProfileSchema.index({ status: 1, submittedAt: 1 });

export const FaceProfile = mongoose.model<IFaceProfileDocument>('FaceProfile', faceProfileSchema);

// ─── Capture problems on phones ──────────────────────────────────────────────
export interface IFaceDiagnostic {
  user: mongoose.Types.ObjectId;
  intern?: mongoose.Types.ObjectId;
  context: 'ENROL' | 'CHECK_IN';
  outcome: 'FAILED' | 'CANCELLED' | 'FALLBACK' | 'SUCCESS';
  step: string;
  reason?: string;
  loadMs?: number;
  durationMs?: number;
  attempt?: number;
  device?: { memoryGb?: number; cores?: number; backend?: string; inAppBrowser?: boolean };
  userAgent?: string;
  createdAt: Date;
}
const faceDiagnosticSchema = new Schema<IFaceDiagnostic & Document>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    intern: { type: Schema.Types.ObjectId, ref: 'Intern' },
    context: { type: String, required: true },
    outcome: { type: String, required: true },
    step: { type: String, required: true },
    reason: String,
    loadMs: Number,
    durationMs: Number,
    attempt: Number,
    device: { memoryGb: Number, cores: Number, backend: String, inAppBrowser: Boolean },
    userAgent: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
// Kept for 30 days
faceDiagnosticSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86_400 });
export const FaceDiagnostic = mongoose.model<IFaceDiagnostic & Document>('FaceDiagnostic', faceDiagnosticSchema);

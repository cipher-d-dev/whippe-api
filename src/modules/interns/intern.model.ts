import mongoose, { Document, Model, Schema } from 'mongoose';
import { InternshipType, InternshipStatus } from './intern.types';

// ─── Interface ────────────────────────────────────────────────────────────────

export interface IIntern {
  // ── Link to User account ──────────────────────────────────────────────────
  user: mongoose.Types.ObjectId;

  // ── Personal information ──────────────────────────────────────────────────
  firstName: string;
  middleName?: string;
  lastName: string;
  gender?: 'MALE' | 'FEMALE';
  phone?: string;
  address?: string;
  // Sensitive: only HR and the intern see these (removed for supervisors).
  dateOfBirth?: Date;
  stateOfOrigin?: string;
  nextOfKin?: { name?: string; relationship?: string; phone?: string };
  /** Guarantor, with their NIN (National Identification Number, 11 digits). HR only. */
  guarantor?: { name?: string; phone?: string; nin?: string; address?: string };

  // ── School / programme information ────────────────────────────────────────
  institution?: string;           // University, polytechnic, etc. (optional for NYSC)
  institutionLocation?: string;   // e.g. "OJO, LAGOS STATE" or "TOLL GATE IBADAN, OYO STATE"
  course?: string;               // Course of study / discipline (optional for corps members)
  level?: string;                // e.g. 100L, HND 2, NYSC batch
  stateCode?: string;            // e.g. "LA/25A/14362" (NYSC)
  callUpNumber?: string;         // e.g. "NYSC/CUO/2025/182518" (NYSC)

  // ── Internship / placement information ───────────────────────────────────
  internshipType: InternshipType;
  status: InternshipStatus;
  /**
   * On payroll (paid the monthly allowance)? Unset = the default for their type
   * from settings (corps members yes; SIWES/IT students no). HR can override per person.
   */
  receivesAllowance?: boolean;
  startDate?: Date;
  endDate?: Date;
  /** Where they'd like to work (AIT, Raypower, Faaji, DAAR Corporate); HR decides. */
  preferredStation?: string;

  /**
   * The intern's own onboarding form. Records made before it existed have no
   * `onboarding` and count as already approved.
   *  - SUBMITTED: waiting for HR (a new intern can't use the app yet)
   *  - CHANGES_REQUESTED: HR sent it back with a note
   *  - APPROVED: checked by HR; sensitive details are locked for the intern
   */
  onboarding?: {
    status: 'SUBMITTED' | 'CHANGES_REQUESTED' | 'APPROVED';
    submittedAt?: Date;
    reviewedAt?: Date;
    reviewedBy?: mongoose.Types.ObjectId;
    note?: string;
    /** First time HR approved it. Once set, the intern can use the app while later updates wait for review. */
    approvedAt?: Date;
  };
  /** Who changed what, and when (newest last, capped). */
  changeLog?: { at: Date; by: mongoose.Types.ObjectId; role: string; fields: string[] }[];

  // ── Completion (Phase 11) ─────────────────────────────────────────────────
  completedAt?: Date;       // Timestamp HR closed the internship
  completionNote?: string;  // Optional HR note at exit

  // ── Organisational relationships (populated in Phase 4) ───────────────────
  department?: mongoose.Types.ObjectId;
  supervisor?: mongoose.Types.ObjectId;

  // ── Audit ─────────────────────────────────────────────────────────────────
  createdBy: mongoose.Types.ObjectId;   // HR user who created the record
  createdAt: Date;
  updatedAt: Date;
}

// ─── Document ─────────────────────────────────────────────────────────────────

export interface IInternDocument extends IIntern, Document {}

// ─── Model ────────────────────────────────────────────────────────────────────

export interface IInternModel extends Model<IInternDocument> {}

// ─── Schema ───────────────────────────────────────────────────────────────────

const internSchema = new Schema<IInternDocument, IInternModel>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,   // one intern record per user account
    },

    // ── Personal ─────────────────────────────────────────────────────────────
    firstName: {
      type: String,
      required: true,
      trim: true,
    },

    middleName: {
      type: String,
      trim: true,
    },

    lastName: {
      type: String,
      required: true,
      trim: true,
    },

    gender: {
      type: String,
      enum: ['MALE', 'FEMALE'],
    },

    phone: {
      type: String,
      trim: true,
    },

    address: {
      type: String,
      trim: true,
    },

    // ── School ────────────────────────────────────────────────────────────────
    institution: {
      type: String,
      trim: true,
    },

    institutionLocation: {
      type: String,
      trim: true,
    },

    // Required for SIWES/IT interns (enforced in intern.schema.ts), optional for corps members.
    course: {
      type: String,
      trim: true,
    },

    level: {
      type: String,
      trim: true,
    },

    stateCode: {
      type: String,
      trim: true,
    },

    callUpNumber: {
      type: String,
      trim: true,
    },

    // ── Placement ─────────────────────────────────────────────────────────────
    internshipType: {
      type: String,
      enum: Object.values(InternshipType),
      required: true,
    },

    receivesAllowance: { type: Boolean },

    dateOfBirth: Date,
    stateOfOrigin: { type: String, trim: true },
    nextOfKin: {
      name: { type: String, trim: true },
      relationship: { type: String, trim: true },
      phone: { type: String, trim: true },
    },
    guarantor: {
      name: { type: String, trim: true },
      phone: { type: String, trim: true },
      nin: { type: String, trim: true },
      address: { type: String, trim: true },
    },
    preferredStation: { type: String, trim: true },
    onboarding: {
      status: { type: String, enum: ['SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED'] },
      submittedAt: Date,
      reviewedAt: Date,
      reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      note: String,
      approvedAt: Date,
    },
    changeLog: {
      type: [{ _id: false, at: Date, by: { type: Schema.Types.ObjectId, ref: 'User' }, role: String, fields: [String] }],
      select: false,
    },

    status: {
      type: String,
      enum: Object.values(InternshipStatus),
      default: InternshipStatus.SCREENED,
    },

    startDate: Date,
    endDate: Date,

    // ── Completion ────────────────────────────────────────────────────────────
    completedAt: Date,
    completionNote: {
      type: String,
      trim: true,
    },

    // ── Relationships ─────────────────────────────────────────────────────────
    department: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
    },

    supervisor: {
      type: Schema.Types.ObjectId,
      ref: 'Supervisor',
    },

    // ── Audit ─────────────────────────────────────────────────────────────────
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret['__v'] = undefined;
        // The apps use `id` as well as `_id` (the intern app's profile save broke without it).
        if (ret['_id'] !== undefined) ret['id'] = String(ret['_id']);
        return ret;
      },
    },
  },
);

// ─── Indexes ──────────────────────────────────────────────────────────────────
// user is already indexed via unique: true
internSchema.index({ status: 1 });
internSchema.index({ internshipType: 1 });
internSchema.index({ department: 1 });
internSchema.index({ supervisor: 1 });
internSchema.index({ endDate: 1 });         // upcoming completion queries
internSchema.index({ completedAt: -1 });    // listing completed internships by date
internSchema.index({ supervisor: 1, status: 1 }); // filter assigned interns by status

// ─── Export ───────────────────────────────────────────────────────────────────

export const Intern = mongoose.model<IInternDocument, IInternModel>(
  'Intern',
  internSchema,
);

import mongoose, { Document, Model, Schema } from 'mongoose';
import { AttendanceStatus, CheckType } from './attendance.types';

export interface IAttendance {
  intern: mongoose.Types.ObjectId;
  date: Date;                        // Date only (no time) — used for daily uniqueness
  checkType: CheckType;
  status: AttendanceStatus;

  // Client-submitted signals
  submittedAt: Date;                 // Client timestamp at submission
  latitude?: number;
  longitude?: number;
  locationAccuracy?: number;         // metres — lower is better

  // Server-side evaluation
  distanceFromOffice?: number;       // metres computed by server
  withinGeofence?: boolean;

  // Risk signals
  ipAddress?: string;
  userAgent?: string;
  flagReasons?: string[];            // e.g. ['OUTSIDE_GEOFENCE', 'POOR_ACCURACY']
  /** Check-in after the late time in settings. A label only: doesn't change status or stipend. */
  isLate?: boolean;

  // Face check (see modules/face)
  selfieKey?: string;                // private file in Appwrite; served to HR via the API only
  /** The selfie, kept in the database when Appwrite couldn't take it (e.g. the project was paused). */
  selfieData?: Buffer;
  selfieInDb?: boolean;
  faceScore?: number;                // 0–1 similarity to the intern's reference photo
  livenessPassed?: boolean;
  deviceId?: string;                 // random ID the app keeps on the phone

  // HR correction
  correctedBy?: mongoose.Types.ObjectId;
  correctedAt?: Date;
  correctionNote?: string;

  createdAt: Date;
  updatedAt: Date;
}

export interface IAttendanceDocument extends IAttendance, Document {}
export interface IAttendanceModel extends Model<IAttendanceDocument> {}

const attendanceSchema = new Schema<IAttendanceDocument, IAttendanceModel>(
  {
    intern: { type: Schema.Types.ObjectId, ref: 'Intern', required: true },
    date: { type: Date, required: true },
    checkType: { type: String, enum: Object.values(CheckType), required: true },
    status: {
      type: String,
      enum: Object.values(AttendanceStatus),
      required: true,
    },

    submittedAt: { type: Date, required: true },
    latitude: Number,
    longitude: Number,
    locationAccuracy: Number,

    distanceFromOffice: Number,
    withinGeofence: Boolean,

    ipAddress: { type: String, select: false },
    userAgent: { type: String, select: false },
    flagReasons: [{ type: String }],
    isLate: { type: Boolean },

    selfieKey: { type: String },
    selfieData: { type: Buffer, select: false },
    selfieInDb: Boolean,
    faceScore: Number,
    livenessPassed: Boolean,
    deviceId: { type: String, select: false },

    correctedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    correctedAt: Date,
    correctionNote: String,
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret['__v'] = undefined;
        // Never send the storage key; HR fetches the selfie via /face/checkins/:id/selfie
        ret['hasSelfie'] = Boolean(ret['selfieKey'] || ret['selfieInDb']);
        ret['selfieInDb'] = undefined;
        ret['selfieData'] = undefined;
        ret['selfieKey'] = undefined;
        return ret;
      },
    },
  },
);

// One check-in and one check-out per intern per day
attendanceSchema.index(
  { intern: 1, date: 1, checkType: 1 },
  { unique: true },
);
attendanceSchema.index({ intern: 1, date: -1 });
attendanceSchema.index({ status: 1 });
attendanceSchema.index({ date: -1 });
attendanceSchema.index({ date: 1, deviceId: 1 });

export const Attendance = mongoose.model<IAttendanceDocument, IAttendanceModel>(
  'Attendance',
  attendanceSchema,
);

import mongoose, { Document, Schema } from 'mongoose';

export enum TimeOffType {
  SICK = 'SICK',
  MATERNITY = 'MATERNITY',
  EXAM = 'EXAM',
  MARRIAGE = 'MARRIAGE',
  COMPASSIONATE = 'COMPASSIONATE',
  BEREAVEMENT = 'BEREAVEMENT',
  OTHER = 'OTHER',
}

export const TIME_OFF_LABELS: Record<TimeOffType, string> = {
  SICK: 'Sick / medical',
  MATERNITY: 'Maternity',
  EXAM: 'Exam',
  MARRIAGE: 'Marriage',
  COMPASSIONATE: 'Compassionate',
  BEREAVEMENT: 'Bereavement',
  OTHER: 'Other',
};

export enum TimeOffStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
}

export interface ITimeOffAttachment { key: string; name: string; mime: string; size: number }

export interface ITimeOff {
  intern: mongoose.Types.ObjectId;
  type: TimeOffType;
  /** First and last day off, as UTC midnight of the Lagos day. */
  startDate: Date;
  endDate: Date;
  reason: string;
  attachment?: ITimeOffAttachment;
  status: TimeOffStatus;
  requestedBy: mongoose.Types.ObjectId;   // the intern, or HR recording it for them
  decidedBy?: mongoose.Types.ObjectId;
  decidedAt?: Date;
  decisionNote?: string;
  createdAt: Date;
  updatedAt: Date;
}
export interface ITimeOffDocument extends ITimeOff, Document {}

const timeOffSchema = new Schema<ITimeOffDocument>(
  {
    intern: { type: Schema.Types.ObjectId, ref: 'Intern', required: true },
    type: { type: String, enum: Object.values(TimeOffType), required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    reason: { type: String, required: true, trim: true },
    attachment: { key: String, name: String, mime: String, size: Number },
    status: { type: String, enum: Object.values(TimeOffStatus), default: TimeOffStatus.PENDING },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt: Date,
    decisionNote: { type: String, trim: true },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret['__v'] = undefined;
        const a = ret['attachment'] as ITimeOffAttachment | undefined;
        ret['attachment'] = a?.key ? { name: a.name, mime: a.mime, size: a.size } : undefined;
        return ret;
      },
    },
  },
);
timeOffSchema.index({ intern: 1, startDate: -1 });
timeOffSchema.index({ status: 1, startDate: -1 });

export const TimeOff = mongoose.model<ITimeOffDocument>('TimeOff', timeOffSchema);

// ─── Queries (formal written queries) ─────────────────────────────────────────

export enum QueryStatus {
  OPEN = 'OPEN',         // waiting for the intern's written reply
  ANSWERED = 'ANSWERED', // the intern replied; HR to decide
  CLOSED = 'CLOSED',
}

export enum QueryOutcome {
  EXPLANATION_ACCEPTED = 'EXPLANATION_ACCEPTED',
  WARNING = 'WARNING',
  ALLOWANCE_CUT = 'ALLOWANCE_CUT',
  WITHDRAWN = 'WITHDRAWN',
}

export interface IQuery {
  intern: mongoose.Types.ObjectId;
  subject: string;
  body: string;
  /** Days the query is about (YYYY-MM-DD), e.g. unexplained absences. */
  dates: string[];
  dueAt: Date;
  status: QueryStatus;
  issuedBy: mongoose.Types.ObjectId;
  response?: string;
  respondedAt?: Date;
  outcome?: QueryOutcome;
  outcomeNote?: string;
  cutAmount?: number;
  closedBy?: mongoose.Types.ObjectId;
  closedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
export interface IQueryDocument extends IQuery, Document {}

const querySchema = new Schema<IQueryDocument>(
  {
    intern: { type: Schema.Types.ObjectId, ref: 'Intern', required: true },
    subject: { type: String, required: true, trim: true },
    body: { type: String, required: true, trim: true },
    dates: [{ type: String }],
    dueAt: { type: Date, required: true },
    status: { type: String, enum: Object.values(QueryStatus), default: QueryStatus.OPEN },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    response: { type: String, trim: true },
    respondedAt: Date,
    outcome: { type: String, enum: Object.values(QueryOutcome) },
    outcomeNote: { type: String, trim: true },
    cutAmount: Number,
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closedAt: Date,
  },
  { timestamps: true, toJSON: { transform(_d, ret: Record<string, unknown>) { ret['__v'] = undefined; return ret; } } },
);
querySchema.index({ intern: 1, createdAt: -1 });
querySchema.index({ status: 1, createdAt: -1 });

export const InternQuery = mongoose.model<IQueryDocument>('InternQuery', querySchema);

// ─── Absence alerts already sent to HR (so each new absence is reported once) ─

const absenceAlertSchema = new Schema({
  intern: { type: Schema.Types.ObjectId, ref: 'Intern', required: true },
  month: { type: String, required: true }, // YYYY-MM
  notifiedDays: { type: Number, default: 0 },
});
absenceAlertSchema.index({ intern: 1, month: 1 }, { unique: true });
export const AbsenceAlert = mongoose.model('AbsenceAlert', absenceAlertSchema);

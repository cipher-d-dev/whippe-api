import mongoose from 'mongoose';
import { Intern } from '../interns/intern.model';
import { InternshipStatus, InternshipType } from '../interns/intern.types';
import { Supervisor } from '../supervisors/supervisor.model';
import { supervisedInternsFilter } from '../supervisors/supervisor.service';
import { Attendance } from '../attendance/attendance.model';
import { CheckType } from '../attendance/attendance.types';
import { ChatUpload } from '../chat/chat.model';
import { openConversation, sendMessage } from '../chat/chat.service';
import { downloadFile } from '../../lib/appwrite';
import { createNotification, notifyAllHR } from '../notifications/notification.service';
import { NotificationType } from '../notifications/notification.types';
import { getSettings } from '../settings/settings.service';
import { onAllowance, countWeekdays, parseDay, currentMonth, expectedDays } from '../stipends/stipend.service';
import { createError } from '../../middleware/error-handler';
import { Role } from '../auth/auth.types';
import {
  AbsenceAlert, InternQuery, QueryOutcome, QueryStatus, TIME_OFF_LABELS, TimeOff, TimeOffStatus, TimeOffType,
} from './timeoff.model';
import { activeWindow, dayKey, freeDaysPerWeek, isoDay, lagosDay, unexplainedDays } from './absence';

export interface Actor { id: string; role: Role }

const DAY_MS = 86_400_000;
const oid = (v: unknown) => new mongoose.Types.ObjectId(String(v));
const fullName = (i: { firstName?: string; lastName?: string }) => `${i.firstName ?? ''} ${i.lastName ?? ''}`.trim();
const pretty = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

async function internOf(actor: Actor) {
  const intern = await Intern.findOne({ user: oid(actor.id) });
  if (!intern) throw createError('No intern record found for this account.', 404);
  return intern;
}

/** Interns this actor may see: all for HR, their department(s)/assigned for supervisors, themselves for interns. */
async function scope(actor: Actor): Promise<Record<string, unknown>> {
  if (actor.role === Role.HR) return {};
  if (actor.role === Role.SUPERVISOR) {
    const sup = await Supervisor.findOne({ user: oid(actor.id) });
    if (!sup) return { intern: { $in: [] } };
    const ids = await Intern.find(supervisedInternsFilter(sup)).distinct('_id');
    return { intern: { $in: ids } };
  }
  const me = await internOf(actor);
  return { intern: me._id };
}

/** Named supervisor plus the HOD(s) of the intern's department. */
export async function supervisorUsersOf(intern: { supervisor?: unknown; department?: unknown }): Promise<string[]> {
  const or: Record<string, unknown>[] = [];
  if (intern.supervisor) or.push({ _id: oid((intern.supervisor as { _id?: unknown })?._id ?? intern.supervisor) });
  if (intern.department) {
    const d = oid((intern.department as { _id?: unknown })?._id ?? intern.department);
    or.push({ departments: d }, { department: d });
  }
  if (!or.length) return [];
  const sups = await Supervisor.find({ isActive: true, $or: or }).select('user').lean();
  return [...new Set(sups.map((s) => String(s.user)).filter((u) => u && u !== 'undefined'))];
}

// ─── Time off ─────────────────────────────────────────────────────────────────

export interface CreateTimeOffInput {
  internId?: string;
  type: TimeOffType;
  startDate: string;
  endDate: string;
  reason: string;
  uploadId?: string;
}

export async function createTimeOff(actor: Actor, input: CreateTimeOffInput, now = new Date()) {
  const byHR = actor.role === Role.HR;
  const intern = byHR
    ? await Intern.findById(input.internId)
    : await internOf(actor);
  if (!intern) throw createError(byHR ? 'Choose an intern.' : 'Intern not found.', byHR ? 400 : 404);

  const start = parseDay(input.startDate);
  const end = parseDay(input.endDate);
  if (end < start) throw createError('The last day is before the first day.', 400);
  if (end.getTime() - start.getTime() > 200 * DAY_MS) throw createError('Time off can be up to 200 days. Split longer periods.', 400);
  if (!byHR && start.getTime() < lagosDay(now).getTime() - 60 * DAY_MS) {
    throw createError("You can only ask for time off up to 60 days back. Speak to HR about older days.", 400);
  }
  if (countWeekdays(start, end) === 0) throw createError('Those days are all weekend days.', 400);

  const clash = await TimeOff.findOne({
    intern: intern._id,
    status: { $in: [TimeOffStatus.PENDING, TimeOffStatus.APPROVED] },
    startDate: { $lte: end },
    endDate: { $gte: start },
  });
  if (clash) throw createError(`There's already ${clash.status === TimeOffStatus.PENDING ? 'a request' : 'approved time off'} covering some of these days.`, 409);

  let attachment;
  if (input.uploadId) {
    const up = await ChatUpload.findOne({ _id: oid(input.uploadId), owner: oid(actor.id), usedAt: { $exists: false } });
    if (!up) throw createError('The document upload has expired. Attach it again.', 400);
    attachment = { key: up.key, name: up.name, mime: up.mime, size: up.size };
    up.usedAt = new Date();
    await up.save();
  }

  const doc = await TimeOff.create({
    intern: intern._id,
    type: input.type,
    startDate: start,
    endDate: end,
    reason: input.reason,
    attachment,
    status: byHR ? TimeOffStatus.APPROVED : TimeOffStatus.PENDING,
    requestedBy: oid(actor.id),
    ...(byHR ? { decidedBy: oid(actor.id), decidedAt: new Date(), decisionNote: 'Recorded by HR' } : {}),
  });

  const what = `${TIME_OFF_LABELS[doc.type]} time off, ${pretty(start)}${end > start ? ` – ${pretty(end)}` : ''}`;
  if (byHR) {
    await afterApproval(doc, intern, actor.id);
    if (intern.user) {
      await createNotification(String(intern.user), NotificationType.TIME_OFF_DECIDED, 'Time off recorded', `HR recorded ${what} for you.`, { kind: 'TimeOff', id: String(doc._id) }).catch(() => {});
    }
  } else {
    await notifyAllHR(NotificationType.TIME_OFF_REQUESTED, 'Time off request', `${fullName(intern)} asked for ${what}.`, { kind: 'TimeOff', id: String(doc._id) }).catch(() => {});
  }
  return doc.populate('intern', 'firstName lastName internshipType department supervisor');
}

/** Tells the intern's supervisor(s) by message from the HR person who approved it. */
async function afterApproval(doc: InstanceType<typeof TimeOff>, intern: { _id: unknown; firstName?: string; lastName?: string; supervisor?: unknown; department?: unknown }, hrUserId: string) {
  const days = countWeekdays(doc.startDate, doc.endDate);
  const range = `${pretty(doc.startDate)}${doc.endDate > doc.startDate ? ` to ${pretty(doc.endDate)}` : ''}`;
  const text =
    `Time off approved: *${fullName(intern)}* will be away on ${TIME_OFF_LABELS[doc.type].toLowerCase()} time off from ${range} ` +
    `(${days} working day${days === 1 ? '' : 's'}).` +
    (doc.reason ? `\nReason: ${doc.reason}` : '') +
    `\nPlease plan their tasks around this.`;
  const users = await supervisorUsersOf(intern);
  for (const u of users) {
    try {
      const conv = await openConversation({ id: hrUserId, role: Role.HR }, { userId: u });
      await sendMessage({ id: hrUserId, role: Role.HR }, String(conv.id), { text, uploads: [] } as never);
    } catch (err) {
      console.warn('[time-off] message to supervisor failed:', err);
    }
    await createNotification(u, NotificationType.TIME_OFF_DECIDED, 'Intern time off', `${fullName(intern)}: ${TIME_OFF_LABELS[doc.type]} time off, ${range}.`, { kind: 'TimeOff', id: String(doc._id) }).catch(() => {});
  }
  return users.length;
}

export async function listTimeOff(actor: Actor, q: { status?: TimeOffStatus; intern?: string; page: number; limit: number }) {
  const filter: Record<string, unknown> = { ...(await scope(actor)) };
  if (q.status) filter['status'] = q.status;
  if (q.intern && actor.role !== Role.INTERN) {
    if (!mongoose.isValidObjectId(q.intern)) throw createError('Invalid intern ID.', 400);
    filter['$and'] = [{ intern: oid(q.intern) }];
  }
  const [data, total] = await Promise.all([
    TimeOff.find(filter)
      .sort({ status: -1, startDate: -1 }) // PENDING sorts after APPROVED alphabetically; reversed puts PENDING/REJECTED first
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .populate({ path: 'intern', select: 'firstName lastName internshipType department', populate: { path: 'department', select: 'name' } })
      .populate('decidedBy', 'email'),
    TimeOff.countDocuments(filter),
  ]);
  return { data, total, page: q.page, limit: q.limit, totalPages: Math.ceil(total / q.limit) };
}

export async function decideTimeOff(actor: Actor, id: string, input: { action: 'APPROVE' | 'REJECT'; note?: string }) {
  const doc = await TimeOff.findById(id);
  if (!doc) throw createError('Time off request not found.', 404);
  if (doc.status !== TimeOffStatus.PENDING) throw createError('This request has already been decided.', 409);
  if (input.action === 'REJECT' && !input.note?.trim()) throw createError('Say why, so the intern knows.', 400);
  const intern = await Intern.findById(doc.intern);
  if (!intern) throw createError('Intern not found.', 404);

  doc.status = input.action === 'APPROVE' ? TimeOffStatus.APPROVED : TimeOffStatus.REJECTED;
  doc.decidedBy = oid(actor.id);
  doc.decidedAt = new Date();
  doc.decisionNote = input.note?.trim() || undefined;
  await doc.save();

  let supervisorsTold = 0;
  if (doc.status === TimeOffStatus.APPROVED) supervisorsTold = await afterApproval(doc, intern, actor.id);
  if (intern.user) {
    const approved = doc.status === TimeOffStatus.APPROVED;
    await createNotification(
      String(intern.user),
      NotificationType.TIME_OFF_DECIDED,
      approved ? 'Time off approved' : 'Time off not approved',
      approved
        ? `Your ${TIME_OFF_LABELS[doc.type].toLowerCase()} time off from ${pretty(doc.startDate)} was approved.${doc.decisionNote ? ` ${doc.decisionNote}` : ''}`
        : `Your ${TIME_OFF_LABELS[doc.type].toLowerCase()} time off request wasn't approved: ${doc.decisionNote}`,
      { kind: 'TimeOff', id: String(doc._id) },
    ).catch(() => {});
  }
  const out = await doc.populate({ path: 'intern', select: 'firstName lastName internshipType department', populate: { path: 'department', select: 'name' } });
  return { timeOff: out, supervisorsTold };
}

export async function cancelTimeOff(actor: Actor, id: string) {
  const doc = await TimeOff.findOne({ _id: oid(id), ...(await scope(actor)) });
  if (!doc) throw createError('Time off request not found.', 404);
  if (actor.role === Role.SUPERVISOR) throw createError('Only HR or the intern can cancel time off.', 403);
  const allowed = actor.role === Role.HR ? [TimeOffStatus.PENDING, TimeOffStatus.APPROVED] : [TimeOffStatus.PENDING];
  if (!allowed.includes(doc.status)) throw createError(actor.role === Role.HR ? 'This time off is already closed.' : 'Only requests still waiting for HR can be cancelled. Ask HR to change approved time off.', 409);
  doc.status = TimeOffStatus.CANCELLED;
  await doc.save();
  return doc;
}

export async function getTimeOffAttachment(actor: Actor, id: string) {
  if (!mongoose.isValidObjectId(id)) throw createError('Not found.', 404);
  const doc = await TimeOff.findOne({ _id: oid(id), ...(await scope(actor)) });
  if (!doc?.attachment?.key) throw createError('No document attached.', 404);
  return { buffer: await downloadFile(doc.attachment.key), mime: doc.attachment.mime, name: doc.attachment.name };
}

// ─── Unexplained absences ─────────────────────────────────────────────────────

export interface AbsenceRow {
  internId: string;
  firstName: string;
  lastName: string;
  internshipType: InternshipType;
  department: string | null;
  days: string[];
  /** Days already covered by a query (open or closed). */
  queriedDays: string[];
  onAllowance: boolean;
  /** Pay for one expected day; the recommended cut is this × unexplained days. */
  dailyRate: number;
  recommendedCut: number;
}

export async function getAbsences(query: { from?: string; to?: string; intern?: string }, now = new Date()) {
  const month = currentMonth(now);
  const from = query.from ? parseDay(query.from) : month.from;
  const to = query.to ? parseDay(query.to) : month.to;
  if (to < from) throw createError('The end date is before the start date.', 400);
  if (to.getTime() - from.getTime() > 92 * DAY_MS) throw createError('Choose a period of three months or less.', 400);

  const settings = await getSettings();
  const holidays = new Set(settings.holidays.map((h) => h.date));
  const internFilter: Record<string, unknown> = { status: InternshipStatus.ACTIVE };
  if (query.intern && mongoose.isValidObjectId(query.intern)) internFilter['_id'] = oid(query.intern);
  const interns = await Intern.find(internFilter).populate('department', 'name').lean();
  const ids = interns.map((i) => i._id);

  const [checkIns, offs, queries] = await Promise.all([
    Attendance.find({ intern: { $in: ids }, checkType: CheckType.CHECK_IN, date: { $gte: from, $lte: new Date(to.getTime() + DAY_MS - 1) } }).select('intern date').lean(),
    TimeOff.find({ intern: { $in: ids }, status: { $in: [TimeOffStatus.APPROVED, TimeOffStatus.PENDING] }, startDate: { $lte: to }, endDate: { $gte: from } }).select('intern startDate endDate').lean(),
    InternQuery.find({ intern: { $in: ids }, dates: { $elemMatch: { $gte: isoDay(from), $lte: isoDay(to) } }, outcome: { $ne: QueryOutcome.WITHDRAWN } }).select('intern dates').lean(),
  ]);
  const group = <T extends { intern: unknown }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(String(r.intern), [...(m.get(String(r.intern)) ?? []), r]);
    return m;
  };
  const ciBy = group(checkIns), offBy = group(offs), qBy = group(queries);

  const rows: AbsenceRow[] = [];
  for (const i of interns) {
    const win = activeWindow(i as never, from, to, now);
    if (!win) continue;
    const rule = settings.stipend[i.internshipType as InternshipType] ?? settings.stipend.INTERNSHIP;
    const days = unexplainedDays({
      ...win,
      checkedIn: new Set((ciBy.get(String(i._id)) ?? []).map((a) => isoDay(dayKey(new Date(a.date))))),
      covered: (offBy.get(String(i._id)) ?? []).map((t) => ({ from: t.startDate, to: t.endDate })),
      freePerWeek: freeDaysPerWeek(rule.days),
      holidays,
    });
    if (!days.length) continue;
    const paid = onAllowance(i as never, settings.allowance);
    const expected = expectedDays(rule, { from: month.from, to: month.to }, { from: month.from, to: month.to });
    const dailyRate = paid && expected > 0 ? Math.round(rule.amount / expected) : 0;
    const queried = new Set((qBy.get(String(i._id)) ?? []).flatMap((q) => q.dates));
    rows.push({
      internId: String(i._id),
      firstName: i.firstName,
      lastName: i.lastName,
      internshipType: i.internshipType as InternshipType,
      department: (i.department as unknown as { name?: string } | null)?.name ?? null,
      days,
      queriedDays: days.filter((d) => queried.has(d)),
      onAllowance: paid,
      dailyRate,
      recommendedCut: dailyRate * days.length,
    });
  }
  rows.sort((a, b) => b.days.length - a.days.length || a.lastName.localeCompare(b.lastName));
  return { period: { from: isoDay(from), to: isoDay(to) }, rows };
}

/**
 * Tells HR about new unexplained absences this month, once per new day missed.
 * Runs from the background job; one summary notification per run.
 */
export async function runAbsenceAlerts(now = new Date()): Promise<number> {
  const { rows } = await getAbsences({}, now);
  const month = isoDay(lagosDay(now)).slice(0, 7);
  const fresh: typeof rows = [];
  for (const r of rows) {
    const pending = r.days.length - r.queriedDays.length;
    if (pending <= 0) continue;
    const prev = await AbsenceAlert.findOne({ intern: oid(r.internId), month });
    if ((prev?.notifiedDays ?? 0) >= r.days.length) continue;
    await AbsenceAlert.updateOne({ intern: oid(r.internId), month }, { $set: { notifiedDays: r.days.length } }, { upsert: true });
    fresh.push(r);
  }
  if (!fresh.length) return 0;
  const names = fresh.slice(0, 3).map((r) => `${r.firstName} ${r.lastName} (${r.days.length} day${r.days.length === 1 ? '' : 's'})`).join(', ');
  const cut = fresh.filter((r) => r.recommendedCut > 0);
  await notifyAllHR(
    NotificationType.ABSENCE_ALERT,
    fresh.length === 1 ? 'Unexplained absence' : `${fresh.length} interns missed work`,
    `${names}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ''} missed work without approved time off.` +
      (cut.length ? ' An allowance cut is recommended.' : '') +
      ' Open Time off to send a query.',
  ).catch(() => {});
  return fresh.length;
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export interface CreateQueryInput { internId: string; subject: string; body: string; dates?: string[]; dueAt: string }

export async function createQuery(actor: Actor, input: CreateQueryInput, now = new Date()) {
  const intern = await Intern.findById(input.internId);
  if (!intern) throw createError('Intern not found.', 404);
  const due = new Date(input.dueAt);
  if (Number.isNaN(due.getTime()) || due <= now) throw createError('The reply deadline must be in the future.', 400);
  const q = await InternQuery.create({
    intern: intern._id,
    subject: input.subject,
    body: input.body,
    dates: [...new Set(input.dates ?? [])].sort(),
    dueAt: due,
    issuedBy: oid(actor.id),
  });
  if (intern.user) {
    await createNotification(String(intern.user), NotificationType.QUERY_ISSUED, 'You have a query from HR', `${input.subject}. Reply in writing by ${due.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' })}.`, { kind: 'Query', id: String(q._id) }).catch(() => {});
  }
  return q.populate('intern', 'firstName lastName');
}

export async function listQueries(actor: Actor, q: { status?: QueryStatus; intern?: string; page: number; limit: number }) {
  if (actor.role === Role.SUPERVISOR) throw createError('Queries are between HR and the intern.', 403);
  const filter: Record<string, unknown> = { ...(await scope(actor)) };
  if (q.status) filter['status'] = q.status;
  if (q.intern && actor.role === Role.HR && mongoose.isValidObjectId(q.intern)) filter['intern'] = oid(q.intern);
  const [data, total] = await Promise.all([
    InternQuery.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit)
      .populate({ path: 'intern', select: 'firstName lastName internshipType department', populate: { path: 'department', select: 'name' } }),
    InternQuery.countDocuments(filter),
  ]);
  return { data, total, page: q.page, limit: q.limit, totalPages: Math.ceil(total / q.limit) };
}

export async function respondToQuery(actor: Actor, id: string, text: string, now = new Date()) {
  const me = await internOf(actor);
  const q = await InternQuery.findOne({ _id: oid(id), intern: me._id });
  if (!q) throw createError('Query not found.', 404);
  if (q.status === QueryStatus.CLOSED) throw createError('This query has been closed.', 409);
  if (q.status === QueryStatus.ANSWERED) throw createError("You've already replied. HR will get back to you.", 409);
  q.response = text;
  q.respondedAt = now;
  q.status = QueryStatus.ANSWERED;
  await q.save();
  await notifyAllHR(NotificationType.QUERY_ANSWERED, 'Query answered', `${fullName(me)} replied to "${q.subject}".`, { kind: 'Query', id: String(q._id) }).catch(() => {});
  return q;
}

const OUTCOME_TEXT: Record<QueryOutcome, string> = {
  EXPLANATION_ACCEPTED: 'HR accepted your explanation.',
  WARNING: 'HR has given you a warning.',
  ALLOWANCE_CUT: 'HR has decided to cut part of your allowance.',
  WITHDRAWN: 'HR withdrew the query.',
};

export async function closeQuery(actor: Actor, id: string, input: { outcome: QueryOutcome; note?: string; cutAmount?: number }) {
  const q = await InternQuery.findById(id);
  if (!q) throw createError('Query not found.', 404);
  if (q.status === QueryStatus.CLOSED) throw createError('This query is already closed.', 409);
  q.status = QueryStatus.CLOSED;
  q.outcome = input.outcome;
  q.outcomeNote = input.note?.trim() || undefined;
  q.cutAmount = input.outcome === QueryOutcome.ALLOWANCE_CUT ? input.cutAmount : undefined;
  q.closedBy = oid(actor.id);
  q.closedAt = new Date();
  await q.save();
  const intern = await Intern.findById(q.intern).select('user');
  if (intern?.user) {
    await createNotification(String(intern.user), NotificationType.QUERY_ISSUED, 'Query closed', `${q.subject}: ${OUTCOME_TEXT[input.outcome]}${q.outcomeNote ? ` ${q.outcomeNote}` : ''}`, { kind: 'Query', id: String(q._id) }).catch(() => {});
  }
  return q.populate('intern', 'firstName lastName');
}

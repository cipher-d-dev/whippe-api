import mongoose from 'mongoose';
import { Settings } from './settings.model';
import { UpdateSettingsInput } from './settings.schema';

export interface StipendRule { days: number; amount: number }

export interface AppSettings {
  labels: { INTERNSHIP: string; NYSC_IT: string };
  stations: string[];
  /** Expected working days per month and the full monthly stipend (naira). */
  stipend: { INTERNSHIP: StipendRule; NYSC_IT: StipendRule };
  /**
   * Face check at check-in. Off until switched on in Configuration, so the
   * intern app (with the photo screens) can be deployed first. Threshold is the
   * minimum similarity (0–1) a check-in selfie needs; below it the check-in is
   * flagged for HR. 0.5 is lenient: tune it once real check-ins come in.
   */
  faceCheck: { enabled: boolean; threshold: number };
  /** On payroll by default, per type. HR said SIWES/IT students are not on payroll. */
  allowance: { INTERNSHIP: boolean; NYSC_IT: boolean };
  /**
   * Lagos time ("HH:MM") after which a check-in is marked Late. Late is only a
   * label for HR: the day still counts for the stipend.
   */
  lateAfter: string;
  /**
   * Public holidays and other office closures (Lagos dates). Nobody is marked
   * absent on these days. HR edits the list in Configuration.
   */
  holidays: Holiday[];
  updatedAt: string | null;
}

export interface Holiday { date: string; name: string }

/**
 * Nigeria's fixed-date public holidays and Easter, from Dec 2026 to the end of
 * 2027. A holiday on a weekend moves to the next working day (Public Holidays
 * Act). Eid and Mawlid dates depend on the moon and are announced by the Federal
 * Government, so HR adds them when they're declared.
 */
export const DEFAULT_HOLIDAYS: Holiday[] = [
  { date: '2026-12-25', name: 'Christmas Day' },
  { date: '2026-12-28', name: 'Boxing Day (moved from Saturday)' },
  { date: '2027-01-01', name: "New Year's Day" },
  { date: '2027-03-26', name: 'Good Friday' },
  { date: '2027-03-29', name: 'Easter Monday' },
  { date: '2027-05-03', name: "Workers' Day (moved from Saturday)" },
  { date: '2027-06-14', name: 'Democracy Day (moved from Saturday)' },
  { date: '2027-10-01', name: 'Independence Day' },
  { date: '2027-12-27', name: 'Christmas Day (moved from Saturday)' },
  { date: '2027-12-28', name: 'Boxing Day (moved from Sunday)' },
];

/** What the apps show until HR changes it. */
export const DEFAULT_SETTINGS: AppSettings = {
  labels: { INTERNSHIP: 'Intern', NYSC_IT: 'Corps member' },
  stations: ['AIT', 'Raypower', 'Faaji', 'DAAR Corporate'],
  // From HR: corps members work 16 days a month (4 a week) for ₦50,000;
  // students on industrial training work 20 days for ₦40,000.
  stipend: {
    INTERNSHIP: { days: 20, amount: 40_000 },
    NYSC_IT: { days: 16, amount: 50_000 },
  },
  // Face check is mandatory for every intern (DAAR HR's decision), so it can't be switched off.
  faceCheck: { enabled: true, threshold: 0.35 },
  allowance: { INTERNSHIP: false, NYSC_IT: true },
  lateAfter: '10:00', // HR: 10:01am onwards is late
  holidays: DEFAULT_HOLIDAYS,
  updatedAt: null,
};

export async function getSettings(): Promise<AppSettings> {
  const doc = await Settings.findOne({ key: 'app' }).lean();
  return {
    labels: {
      INTERNSHIP: doc?.labels?.INTERNSHIP || DEFAULT_SETTINGS.labels.INTERNSHIP,
      NYSC_IT: doc?.labels?.NYSC_IT || DEFAULT_SETTINGS.labels.NYSC_IT,
    },
    stations: doc?.stations?.length ? doc.stations : DEFAULT_SETTINGS.stations,
    stipend: {
      INTERNSHIP: {
        days: doc?.stipend?.INTERNSHIP?.days ?? DEFAULT_SETTINGS.stipend.INTERNSHIP.days,
        amount: doc?.stipend?.INTERNSHIP?.amount ?? DEFAULT_SETTINGS.stipend.INTERNSHIP.amount,
      },
      NYSC_IT: {
        days: doc?.stipend?.NYSC_IT?.days ?? DEFAULT_SETTINGS.stipend.NYSC_IT.days,
        amount: doc?.stipend?.NYSC_IT?.amount ?? DEFAULT_SETTINGS.stipend.NYSC_IT.amount,
      },
    },
    allowance: {
      INTERNSHIP: doc?.allowance?.INTERNSHIP ?? DEFAULT_SETTINGS.allowance.INTERNSHIP,
      NYSC_IT: doc?.allowance?.NYSC_IT ?? DEFAULT_SETTINGS.allowance.NYSC_IT,
    },
    faceCheck: {
      enabled: true, // mandatory; any old stored 'off' is ignored
      threshold: doc?.faceCheck?.threshold ?? DEFAULT_SETTINGS.faceCheck.threshold,
    },
    lateAfter: doc?.lateAfter || DEFAULT_SETTINGS.lateAfter,
    // Until HR saves their own list (even an empty one), the defaults apply.
    holidays: (doc?.holidays ?? DEFAULT_HOLIDAYS).map((h) => ({ date: h.date, name: h.name })).sort((a, b) => a.date.localeCompare(b.date)),
    updatedAt: doc?.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
  };
}

export async function updateSettings(input: UpdateSettingsInput, actorId: string): Promise<AppSettings> {
  const set: Record<string, unknown> = { updatedBy: new mongoose.Types.ObjectId(actorId) };
  if (input.labels?.INTERNSHIP) set['labels.INTERNSHIP'] = input.labels.INTERNSHIP;
  if (input.labels?.NYSC_IT) set['labels.NYSC_IT'] = input.labels.NYSC_IT;
  if (input.stations) set['stations'] = input.stations;
  if (input.allowance?.INTERNSHIP !== undefined) set['allowance.INTERNSHIP'] = input.allowance.INTERNSHIP;
  if (input.allowance?.NYSC_IT !== undefined) set['allowance.NYSC_IT'] = input.allowance.NYSC_IT;
  if (input.lateAfter) set['lateAfter'] = input.lateAfter;
  if (input.holidays) set['holidays'] = [...input.holidays].sort((a, b) => a.date.localeCompare(b.date));
  if (input.faceCheck?.threshold !== undefined) set['faceCheck.threshold'] = input.faceCheck.threshold;
  for (const type of ['INTERNSHIP', 'NYSC_IT'] as const) {
    const rule = input.stipend?.[type];
    if (rule?.days !== undefined) set[`stipend.${type}.days`] = rule.days;
    if (rule?.amount !== undefined) set[`stipend.${type}.amount`] = rule.amount;
  }
  await Settings.findOneAndUpdate({ key: 'app' }, { $set: set, $setOnInsert: { key: 'app' } }, { upsert: true });
  return getSettings();
}

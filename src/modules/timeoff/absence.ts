/**
 * Unexplained absences: weekdays an intern was on the programme, didn't check
 * in at all, and had no approved (or pending) time off.
 *
 * - Corps members work 4 days a week (their monthly figure is 16, not 20), so
 *   one missed weekday a week is their CDS day and isn't counted. In general,
 *   5 − (monthly days ÷ 4) missed days a week are allowed.
 * - A day with any check-in, even one that failed verification, is not an
 *   absence: that's a check-in problem for HR to correct, not a missed day.
 * - Public holidays (Configuration) are skipped.
 * - Today isn't counted until it's over.
 */

const DAY_MS = 86_400_000;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const dayKey = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** The Lagos day (UTC+1) as UTC midnight. */
export function lagosDay(now = new Date()): Date {
  return dayKey(new Date(now.getTime() + 60 * 60_000));
}

export function freeDaysPerWeek(monthlyDays: number): number {
  return Math.max(0, Math.round(5 - (monthlyDays * 5) / 20));
}

/** Monday of the week the day is in (UTC day keys). */
function weekOf(d: Date): string {
  const wd = (d.getUTCDay() + 6) % 7; // Mon = 0
  return isoDay(new Date(d.getTime() - wd * DAY_MS));
}

export function unexplainedDays(opts: {
  from: Date;
  to: Date;
  checkedIn: Set<string>;
  covered: { from: Date; to: Date }[];
  freePerWeek: number;
  /** YYYY-MM-DD days the office is closed. */
  holidays?: Set<string>;
}): string[] {
  const { from, to, checkedIn, covered, freePerWeek, holidays } = opts;
  const byWeek = new Map<string, { missed: string[]; covered: number }>();
  for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) {
    const day = new Date(t);
    const wd = day.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const key = isoDay(day);
    if (checkedIn.has(key) || holidays?.has(key)) continue;
    const w = byWeek.get(weekOf(day)) ?? { missed: [], covered: 0 };
    if (covered.some((c) => t >= c.from.getTime() && t <= c.to.getTime())) w.covered++;
    else w.missed.push(key);
    byWeek.set(weekOf(day), w);
  }
  const out: string[] = [];
  for (const w of byWeek.values()) {
    // Approved time off uses up the weekly free day first, then the rest are unexplained.
    const free = Math.max(0, freePerWeek - w.covered);
    out.push(...w.missed.slice(free));
  }
  return out.sort();
}

/** The part of [from, to] the intern was expected at work, up to yesterday. */
export function activeWindow(
  intern: { startDate?: Date | null; endDate?: Date | null; completedAt?: Date | null; createdAt?: Date | null; onboarding?: { approvedAt?: Date | null } | null },
  from: Date,
  to: Date,
  now = new Date(),
): { from: Date; to: Date } | null {
  const starts = [from, intern.startDate, intern.createdAt, intern.onboarding?.approvedAt]
    .filter((d): d is Date => !!d)
    .map((d) => (d === from ? from : dayKey(new Date(d.getTime() + 60 * 60_000))));
  const yesterday = new Date(lagosDay(now).getTime() - DAY_MS);
  const ends = [to, yesterday, intern.endDate, intern.completedAt]
    .filter((d): d is Date => !!d)
    .map((d) => (d === to || d === yesterday ? d : dayKey(new Date(d.getTime() + 60 * 60_000))));
  const a = new Date(Math.max(...starts.map((d) => d.getTime())));
  const b = new Date(Math.min(...ends.map((d) => d.getTime())));
  return a <= b ? { from: a, to: b } : null;
}

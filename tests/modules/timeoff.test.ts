import { activeWindow, freeDaysPerWeek, unexplainedDays } from '../../src/modules/timeoff/absence';
import { parseDay as d } from '../../src/modules/stipends/stipend.service';

jest.mock('../../src/modules/chat/chat.service', () => ({
  openConversation: jest.fn(async () => ({ id: 'conv1' })),
  sendMessage: jest.fn(async () => ({})),
}));
jest.mock('../../src/modules/notifications/notification.service', () => ({
  createNotification: jest.fn(async () => ({})),
  notifyAllHR: jest.fn(async () => undefined),
}));

import mongoose from 'mongoose';
import { openConversation, sendMessage } from '../../src/modules/chat/chat.service';
import { createNotification } from '../../src/modules/notifications/notification.service';
import { Intern } from '../../src/modules/interns/intern.model';
import { Supervisor } from '../../src/modules/supervisors/supervisor.model';
import { TimeOff, TimeOffStatus, TimeOffType } from '../../src/modules/timeoff/timeoff.model';
import { decideTimeOff } from '../../src/modules/timeoff/timeoff.service';
import { Role } from '../../src/modules/auth/auth.types';

const set = (...days: string[]) => new Set(days);

describe('unexplained absences', () => {
  // Mon 30 Nov – Fri 11 Dec 2026
  const from = d('2026-11-30'), to = d('2026-12-11');

  it('counts weekdays with no check-in and no time off', () => {
    const out = unexplainedDays({ from, to, checkedIn: set('2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'), covered: [], freePerWeek: 0 });
    expect(out).toEqual(['2026-12-04']);
  });

  it('skips approved time off', () => {
    const out = unexplainedDays({ from, to, checkedIn: set(), covered: [{ from: d('2026-11-30'), to: d('2026-12-08') }], freePerWeek: 0 });
    expect(out).toEqual(['2026-12-09', '2026-12-10', '2026-12-11']);
  });

  it('gives corps members one free weekday a week (CDS)', () => {
    expect(freeDaysPerWeek(16)).toBe(1);
    expect(freeDaysPerWeek(20)).toBe(0);
    // Week 1: missed Thu only (CDS) → fine. Week 2: missed Wed and Thu → one counts.
    const checkedIn = set('2026-11-30', '2026-12-01', '2026-12-02', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-11');
    expect(unexplainedDays({ from, to, checkedIn, covered: [], freePerWeek: 1 })).toEqual(['2026-12-10']);
  });

  it('time off in a week uses up the free day first', () => {
    const checkedIn = set('2026-11-30', '2026-12-01');
    const covered = [{ from: d('2026-12-02'), to: d('2026-12-02') }];
    // Missed Thu and Fri; the free day is used by Wednesday's time off
    expect(unexplainedDays({ from, to: d('2026-12-04'), checkedIn, covered, freePerWeek: 1 })).toEqual(['2026-12-03', '2026-12-04']);
  });

  it('skips public holidays', () => {
    const out = unexplainedDays({ from: d('2026-12-21'), to: d('2027-01-01'), checkedIn: set(), covered: [], freePerWeek: 0, holidays: set('2026-12-25', '2026-12-28', '2027-01-01') });
    expect(out).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-29', '2026-12-30', '2026-12-31']);
  });

  it('ships the Nigerian holidays on working days', () => {
    const { DEFAULT_HOLIDAYS } = jest.requireActual('../../src/modules/settings/settings.service');
    for (const h of DEFAULT_HOLIDAYS as { date: string }[]) expect([0, 6]).not.toContain(d(h.date).getUTCDay());
    expect((DEFAULT_HOLIDAYS as { date: string }[]).map((h) => h.date)).toContain('2026-12-25');
  });

  it('only looks at days the intern was expected, up to yesterday', () => {
    const now = new Date('2026-12-09T10:00:00Z'); // Wed in Lagos
    const w = activeWindow({ startDate: d('2026-12-02'), createdAt: new Date('2026-11-01T09:00:00Z') }, from, to, now)!;
    expect([w.from.toISOString().slice(0, 10), w.to.toISOString().slice(0, 10)]).toEqual(['2026-12-02', '2026-12-08']);
    // Approved in the app later than their start date: count from approval
    const late = activeWindow({ startDate: d('2026-11-01'), onboarding: { approvedAt: new Date('2026-12-04T15:00:00Z') } }, from, to, now)!;
    expect(late.from.toISOString().slice(0, 10)).toBe('2026-12-04');
    expect(activeWindow({ endDate: d('2026-11-20') }, from, to, now)).toBeNull();
  });
});

describe('approving time off', () => {
  const hr = { id: new mongoose.Types.ObjectId().toString(), role: Role.HR };
  const internId = new mongoose.Types.ObjectId();
  const dept = new mongoose.Types.ObjectId();
  const hodUser = new mongoose.Types.ObjectId();

  function mockRequest(status = TimeOffStatus.PENDING) {
    const doc = new TimeOff({
      intern: internId, type: TimeOffType.SICK, startDate: d('2026-12-08'), endDate: d('2026-12-10'),
      reason: 'Malaria, doctor said rest', status, requestedBy: new mongoose.Types.ObjectId(),
    });
    jest.spyOn(doc, 'save').mockResolvedValue(doc as never);
    jest.spyOn(doc, 'populate').mockResolvedValue(doc as never);
    jest.spyOn(TimeOff, 'findById').mockResolvedValue(doc as never);
    jest.spyOn(Intern, 'findById').mockResolvedValue({ _id: internId, firstName: 'Ada', lastName: 'Obi', user: new mongoose.Types.ObjectId(), department: dept } as never);
    jest.spyOn(Supervisor, 'find').mockReturnValue({ select: () => ({ lean: async () => [{ user: hodUser }] }) } as never);
    return doc;
  }

  it('messages the HOD from HR and tells the intern', async () => {
    const doc = mockRequest();
    const out = await decideTimeOff(hr, String(doc._id), { action: 'APPROVE' });
    expect(doc.status).toBe(TimeOffStatus.APPROVED);
    expect(out.supervisorsTold).toBe(1);
    expect(openConversation).toHaveBeenCalledWith({ id: hr.id, role: Role.HR }, { userId: String(hodUser) });
    const text = (sendMessage as jest.Mock).mock.calls[0][2].text as string;
    expect(text).toContain('*Ada Obi*');
    expect(text).toContain('3 working days');
    expect(createNotification).toHaveBeenCalledTimes(2); // HOD + intern
  });

  it('needs a reason to refuse, and tells no supervisor', async () => {
    const doc = mockRequest();
    await expect(decideTimeOff(hr, String(doc._id), { action: 'REJECT' })).rejects.toThrow('Say why');
    await decideTimeOff(hr, String(doc._id), { action: 'REJECT', note: 'No NYSC approval letter' });
    expect(doc.status).toBe(TimeOffStatus.REJECTED);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("can't decide twice", async () => {
    const doc = mockRequest(TimeOffStatus.APPROVED);
    await expect(decideTimeOff(hr, String(doc._id), { action: 'APPROVE' })).rejects.toThrow('already been decided');
  });
});

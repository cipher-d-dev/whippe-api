import mongoose from 'mongoose';
import { supervises, supervisedInternsFilter } from '../../src/modules/supervisors/supervisor.service';

const id = () => new mongoose.Types.ObjectId();

describe('who an HOD supervises', () => {
  const news = id(); const finance = id(); const ict = id();
  const hod = { _id: id(), departments: [news, finance] };

  it('interns named on them, or in a department they head', () => {
    expect(supervises(hod, { supervisor: hod._id })).toBe(true);
    expect(supervises(hod, { department: news })).toBe(true);           // self-onboarded, no supervisor yet
    expect(supervises(hod, { department: { _id: finance } })).toBe(true); // populated department
    expect(supervises(hod, { department: ict })).toBe(false);
    expect(supervises(hod, { supervisor: id(), department: ict })).toBe(false);
  });

  it('works for older records with a single department', () => {
    expect(supervises({ _id: id(), department: ict }, { department: ict })).toBe(true);
  });

  it('builds the matching database filter', () => {
    const f = supervisedInternsFilter(hod) as { $or: Record<string, unknown>[] };
    expect(f.$or[0]).toEqual({ supervisor: hod._id });
    expect(f.$or[1]).toEqual({ department: { $in: [news, finance] } });
    expect(supervisedInternsFilter({ _id: hod._id })).toEqual({ supervisor: hod._id });
  });
});

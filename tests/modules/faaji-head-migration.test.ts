const users: Record<string, any>[] = [{ _id: 'hr1', email: 'hr@daar.com', role: 'HR' }];
jest.mock('../../src/modules/users/user.model', () => ({
  User: {
    findOne: jest.fn((q: any) => {
      const found = q.email ? users.find((u) => u.email === q.email) ?? null : users.find((u) => u.role === q.role) ?? null;
      return Object.assign(Promise.resolve(found), { sort: async () => found });
    }),
  },
}));
jest.mock('../../src/modules/departments/department.model', () => ({
  Department: { findOne: jest.fn(async () => ({ _id: 'dept-faaji', name: 'FAAJI FM' })) },
}));
jest.mock('../../src/modules/supervisors/supervisor.service', () => ({ createSupervisor: jest.fn(async () => ({})) }));

import { up } from '../../src/migrations/2026-12-faaji-head';
import { createSupervisor } from '../../src/modules/supervisors/supervisor.service';

describe('2026-12 FAAJI head', () => {
  it('creates the supervisor in FAAJI FM, once', async () => {
    const log = jest.fn();
    await up(log);
    expect(createSupervisor).toHaveBeenCalledWith(
      { email: 'dareawonugba@yahoo.com', firstName: 'Dare', lastName: 'Awonugba', departments: ['dept-faaji'] },
      'hr1',
    );
    users.push({ _id: 'u2', email: 'dareawonugba@yahoo.com', role: 'SUPERVISOR' });
    (createSupervisor as jest.Mock).mockClear();
    await up(log);
    expect(createSupervisor).not.toHaveBeenCalled();
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('already has a SUPERVISOR login'));
  });
});

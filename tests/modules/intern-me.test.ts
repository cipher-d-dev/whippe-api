/** The intern app saves its own details through PATCH /interns/me, and reads `id` from records. */
import mongoose from 'mongoose';
import express from 'express';
import type { Server } from 'http';

jest.mock('../../src/middleware/auth', () => ({
  authenticate: (req: any, _res: any, next: any) => { req.user = { id: 'u1', role: 'INTERN' }; next(); },
  getAuthUser: (req: any) => req.user,
}));
jest.mock('../../src/modules/interns/intern.service', () => ({
  getInternByUserId: jest.fn(async () => ({ _id: 'i1' })),
  updateIntern: jest.fn(async (id: string, body: any) => ({ _id: id, ...body })),
}));

import { Intern } from '../../src/modules/interns/intern.model';
import internsRouter from '../../src/modules/interns/interns.routes';
import { updateIntern } from '../../src/modules/interns/intern.service';

it('intern records carry id as well as _id', () => {
  const doc = new Intern({ firstName: 'A', lastName: 'B', user: new mongoose.Types.ObjectId(), internshipType: 'NYSC_IT' });
  const json = JSON.parse(JSON.stringify(doc));
  expect(json.id).toBe(String(doc._id));
});

describe('PATCH /interns/me', () => {
  const app = express();
  app.use(express.json());
  app.use('/interns', internsRouter);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err.statusCode ?? 400).json({ message: err.message }));
  let server: Server; let base = '';
  beforeAll((done) => { server = app.listen(0, () => { base = `http://127.0.0.1:${(server.address() as any).port}`; done(); }); });
  afterAll((done) => { server.close(() => done()); });

  it('updates the signed-in intern\'s own record', async () => {
    const res = await fetch(`${base}/interns/me`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ course: 'Mass communication', gender: 'MALE' }) });
    expect(res.status).toBe(200);
    expect((updateIntern as jest.Mock).mock.calls[0]).toEqual(['i1', { course: 'Mass communication', gender: 'MALE' }, 'INTERN', 'u1']);
  });
});

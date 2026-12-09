/**
 * One-time update (9 Dec 2026): HR sent the email of Dare Awonugba, Head of
 * FAAJI FM. Creates their supervisor login in FAAJI FM and emails the
 * invitation (temporary password + sign-in link).
 *
 * Skipped, and logged, if the email already has a login or FAAJI FM is missing.
 */
import { Department } from '../modules/departments/department.model';
import { User } from '../modules/users/user.model';
import { Role } from '../modules/auth/auth.types';
import { createSupervisor } from '../modules/supervisors/supervisor.service';

export const name = '2026-12-faaji-head';

export const FAAJI_HEAD = {
  firstName: 'Dare',
  lastName: 'Awonugba',
  email: 'dareawonugba@yahoo.com',
  department: 'FAAJI FM',
};

export async function up(log: (line: string) => void): Promise<void> {
  const existing = await User.findOne({ email: FAAJI_HEAD.email });
  if (existing) {
    log(`${FAAJI_HEAD.email} already has a ${existing.role} login; left as is`);
    return;
  }
  const hr = await User.findOne({ role: Role.HR }).sort({ createdAt: 1 });
  if (!hr) throw new Error('No HR account found to record as the author of this change.');
  const dept = await Department.findOne({ name: { $regex: '^FAAJI FM$', $options: 'i' } });
  if (!dept) {
    log('Skipped: no FAAJI FM department. Add the supervisor from the portal instead.');
    return;
  }
  await createSupervisor(
    { email: FAAJI_HEAD.email, firstName: FAAJI_HEAD.firstName, lastName: FAAJI_HEAD.lastName, departments: [String(dept._id)] },
    String(hr._id),
  );
  log(`Created supervisor login for ${FAAJI_HEAD.firstName} ${FAAJI_HEAD.lastName} (${FAAJI_HEAD.email}, FAAJI FM) and emailed the invitation`);
}

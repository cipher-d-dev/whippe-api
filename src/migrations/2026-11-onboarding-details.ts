/**
 * One-time (28 Nov 2026): tell current interns who are missing onboarding
 * details (now required) to complete them. The app holds them at the form the
 * next time they open it; this is the heads-up, by notification and email.
 */
import { Intern } from '../modules/interns/intern.model';
import { InternshipStatus } from '../modules/interns/intern.types';
import { missingFields } from '../modules/interns/onboarding';
import { User } from '../modules/users/user.model';
import { Role } from '../modules/auth/auth.types';
import { createNotification } from '../modules/notifications/notification.service';
import { NotificationType } from '../modules/notifications/notification.types';
import { sendEmail } from '../lib/email';
import { renderDetailsNeededEmail } from '../lib/email-templates';
import { appUrlFor } from '../lib/urls';

export const name = '2026-11-onboarding-details';

/** Pause between emails so the mail provider doesn't throttle us. */
export let SEND_GAP_MS = 1500;
export function setSendGap(ms: number) { SEND_GAP_MS = ms; }

export async function up(log: (line: string) => void): Promise<void> {
  const interns = await Intern.find({
    status: { $in: [InternshipStatus.ACTIVE, InternshipStatus.ONBOARDING] },
    user: { $exists: true, $ne: null },
  }).lean();
  const link = `${appUrlFor(Role.INTERN)}/onboarding`;
  let told = 0;
  for (const i of interns) {
    const missing = missingFields(i);
    if (!missing.length) continue;
    const user = await User.findById(i.user).select('email firstName').lean();
    await createNotification(
      String(i.user),
      NotificationType.ONBOARDING_REVIEWED,
      'Please complete your details',
      'HR needs a few more details (date of birth, next of kin, programme dates and more). You\'ll be asked next time you open the app.',
      { kind: 'Intern', id: String(i._id) },
    ).catch(() => undefined);
    if (user?.email) {
      const email = renderDetailsNeededEmail({ firstName: i.firstName, link });
      await sendEmail({ to: user.email, subject: email.subject, html: email.html, text: email.text });
      if (SEND_GAP_MS) await new Promise((r) => setTimeout(r, SEND_GAP_MS));
    }
    told++;
    log(`Asked ${i.firstName} ${i.lastName} for: ${missing.join(', ')}`);
  }
  log(`Done: ${told} of ${interns.length} current interns need to complete their details`);
}

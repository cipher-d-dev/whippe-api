import { missingFields, gateFor, lockedFields, forViewer, onboardingSchema } from '../../src/modules/interns/onboarding';

const complete = {
  firstName: 'Damilare', lastName: 'Ojo', gender: 'MALE', dateOfBirth: new Date('2001-03-04'), stateOfOrigin: 'Ogun',
  phone: '08031234567', address: '12 Allen Avenue, Ikeja', internshipType: 'NYSC_IT', stateCode: 'LA/25A/1234',
  startDate: new Date('2026-08-01'), endDate: new Date('2027-07-31'), preferredStation: 'AIT',
  nextOfKin: { name: 'Mrs Ojo', relationship: 'Mother', phone: '08035550000' },
};

describe('onboarding rules', () => {
  it('lists what is missing, including type-specific details', () => {
    expect(missingFields(complete)).toEqual([]);
    expect(missingFields({ ...complete, nextOfKin: { name: 'X' } })).toEqual(['nextOfKin.relationship', 'nextOfKin.phone']);
    expect(missingFields({ ...complete, internshipType: 'INTERNSHIP' })).toEqual(['institution', 'course']);
    expect(missingFields(null)).toEqual(['record']);
  });

  it('decides what the app shows', () => {
    expect(gateFor(null)).toBe('FORM');                                   // new intern, no record
    expect(gateFor({ ...complete, gender: undefined })).toBe('FORM');     // existing, missing details
    expect(gateFor({ ...complete, onboarding: { status: 'SUBMITTED' } })).toBe('WAITING'); // new, waiting for HR
    expect(gateFor({ ...complete, onboarding: { status: 'SUBMITTED', approvedAt: new Date() } })).toBe('NONE'); // existing update
    expect(gateFor({ ...complete, onboarding: { status: 'CHANGES_REQUESTED', approvedAt: new Date() } })).toBe('FORM');
    expect(gateFor(complete)).toBe('NONE');                                // made by HR before the form existed
    expect(gateFor({ status: 'COMPLETED' })).toBe('NONE');
  });

  it('locks checked details but leaves empty ones and contact details open', () => {
    const locked = lockedFields({ ...complete, stateOfOrigin: '' });
    expect(locked).toContain('dateOfBirth');
    expect(locked).toContain('nextOfKin');
    expect(locked).not.toContain('stateOfOrigin');
    expect(locked).not.toContain('phone');
    expect(locked).not.toContain('address');
    expect(lockedFields({ ...complete, onboarding: { status: 'SUBMITTED' } })).toEqual([]); // not approved yet
  });

  it('removes sensitive details for supervisors only', () => {
    const forSup = forViewer({ ...complete, guarantor: { nin: '12345678901' }, changeLog: [] }, 'SUPERVISOR') as Record<string, unknown>;
    for (const k of ['dateOfBirth', 'stateOfOrigin', 'nextOfKin', 'guarantor', 'address', 'changeLog']) expect(forSup[k]).toBeUndefined();
    expect(forSup['phone']).toBe('08031234567');
    expect((forViewer(complete, 'HR') as Record<string, unknown>)['nextOfKin']).toBeDefined();
  });

  it('validates the form', () => {
    const ok = onboardingSchema.safeParse({ body: { ...complete, confirm: true } });
    expect(ok.success).toBe(true);
    const bad = onboardingSchema.safeParse({ body: { ...complete, internshipType: 'INTERNSHIP', endDate: new Date('2026-01-01'), confirm: true } });
    expect(bad.success).toBe(false);
    const paths = (bad as { error: { issues: { path: (string | number)[] }[] } }).error.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['body.endDate', 'body.institution', 'body.course']));
    expect(onboardingSchema.safeParse({ body: { ...complete, confirm: false } }).success).toBe(false);
    expect(onboardingSchema.safeParse({ body: { ...complete, phone: '123', confirm: true } }).success).toBe(false);
    // Guarantor is optional, but a NIN must be 11 digits
    expect(onboardingSchema.safeParse({ body: { ...complete, guarantor: { name: 'Mr Ade', nin: '12345678901' }, confirm: true } }).success).toBe(true);
    expect(onboardingSchema.safeParse({ body: { ...complete, guarantor: { nin: '1234' }, confirm: true } }).success).toBe(false);
  });
});

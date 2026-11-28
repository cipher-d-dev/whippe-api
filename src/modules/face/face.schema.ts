import { z } from 'zod';
import { DESCRIPTOR_LENGTH } from './face.match';

// A JPEG from the phone's camera, as a data URL. ~40–150 KB in practice.
const MAX_PHOTO_CHARS = 700_000; // ≈ 500 KB of image after base64

export const photoField = z
  .string()
  .max(MAX_PHOTO_CHARS, 'Photo is too large')
  .regex(/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/, 'Photo must be a JPEG, WebP or PNG data URL');

// Empty when the phone couldn't run the face model at all (a normal photo, checked by HR by eye).
export const descriptorsField = z
  .array(z.array(z.number().finite()).length(DESCRIPTOR_LENGTH))
  .max(5);

/** LIVE: the live camera check. PHOTO: a normal photo, after the live check failed on this phone. */
export const captureField = z.enum(['LIVE', 'PHOTO']).default('LIVE');

export const livenessField = z.object({
  blink: z.boolean(),
  real: z.number().min(0).max(1),
  live: z.number().min(0).max(1),
});

export const enrolFaceSchema = z.object({
  body: z.object({
    photo: photoField,
    descriptors: descriptorsField,
    liveness: livenessField,
    capture: captureField,
    consent: z.literal(true, { errorMap: () => ({ message: 'Consent is required' }) }),
  }),
});
export type EnrolFaceInput = z.infer<typeof enrolFaceSchema>['body'];

export const reviewFaceSchema = z.object({
  params: z.object({ internId: z.string().min(1) }),
  body: z.discriminatedUnion('action', [
    z.object({ action: z.literal('APPROVE') }),
    z.object({ action: z.literal('REJECT'), reason: z.string().trim().min(1, 'Tell them why').max(300) }),
  ]),
});
export type ReviewFaceInput = z.infer<typeof reviewFaceSchema>['body'];

export const listFaceSchema = z.object({
  query: z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional() }),
});

/** Optional face payload sent with a check-in. */
export const checkInFaceField = z
  .object({
    photo: photoField,
    descriptors: descriptorsField,
    liveness: livenessField,
    capture: captureField,
  })
  .optional();

/** Why a face capture failed on a phone, so problems can be seen and fixed. */
export const diagnosticSchema = z.object({
  body: z.object({
    context: z.enum(['ENROL', 'CHECK_IN']),
    outcome: z.enum(['FAILED', 'CANCELLED', 'FALLBACK', 'SUCCESS']),
    step: z.string().trim().max(40),
    reason: z.string().trim().max(300).optional(),
    loadMs: z.number().int().min(0).max(600_000).optional(),
    durationMs: z.number().int().min(0).max(600_000).optional(),
    attempt: z.number().int().min(1).max(50).optional(),
    device: z.object({
      memoryGb: z.number().min(0).max(64).optional(),
      cores: z.number().int().min(0).max(128).optional(),
      backend: z.string().max(30).optional(),
      inAppBrowser: z.boolean().optional(),
    }).strict().optional(),
  }).strict(),
});
export type DiagnosticInput = z.infer<typeof diagnosticSchema>['body'];

export function decodePhoto(dataUrl: string): { buffer: Buffer; ext: string } {
  const [head, b64] = dataUrl.split(',', 2);
  const ext = head.includes('png') ? 'png' : head.includes('webp') ? 'webp' : 'jpg';
  return { buffer: Buffer.from(b64, 'base64'), ext };
}

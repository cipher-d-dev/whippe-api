/**
 * One-time update (20 Dec 2026): copies interns' face photos from Appwrite into
 * the database. Appwrite's free plan pauses the project when it's quiet, and
 * while paused nobody could see or send face photos. New photos are already
 * saved in the database; this moves the older ones.
 *
 * If Appwrite is paused when this runs, it stops and tries again on the next
 * start. Photos already copied stay copied. The Appwrite files are left alone.
 */
import { FaceProfile } from '../modules/face/face.model';
import { downloadFile } from '../lib/appwrite';

export const name = '2026-12-face-photos-to-db';

export async function up(log: (line: string) => void): Promise<void> {
  const todo = await FaceProfile.find({ photoKey: { $exists: true, $ne: null }, photoData: { $exists: false } }).select('+photoKey +photoData');
  let copied = 0;
  const failed: string[] = [];
  for (const p of todo) {
    try {
      p.photoData = await downloadFile(p.photoKey!);
      await p.save();
      copied++;
    } catch (err) {
      failed.push(String(p.intern));
      console.warn(`[face-photos-to-db] intern ${p.intern}:`, (err as Error).message);
    }
  }
  log(`Copied ${copied} of ${todo.length} face photo(s) into the database`);
  if (failed.length) throw new Error(`${failed.length} photo(s) couldn't be read from Appwrite (is the project paused?). Will retry on the next start.`);
}

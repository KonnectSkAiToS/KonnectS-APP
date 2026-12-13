import { doc, setDoc } from 'firebase/firestore';
import { db } from './firebase';

/**
 * /login_index holds one document per claimed username, key `u_<normalised username>`,
 * value `{ uid, username }`. It exists only so usernames stay unique.
 *
 * It must never hold an email address or a phone number: the document can be read by
 * anyone who guesses the key, so an email stored there is an email leak. Sign-in is by
 * email, Google, email link or phone code; usernames and mobile numbers are not resolved
 * to an email before sign-in. firestore.rules enforces this.
 */
/** Single source of truth for username normalisation (see also usernameRegistry.ts).
 * Trims, strips a leading '@', lowercases. */
export const normalizeUsername = (v: string) => v.trim().replace(/^@/, '').toLowerCase();
export const usernameKey = (v: string) => 'u_' + encodeURIComponent(normalizeUsername(v));

/** Best-effort: register this signed-in user's username (no email, no phone). */
export async function ensureLoginIndex(profile: { uid: string; username?: string }) {
  if (!profile?.uid || profile.uid === 'guest-user') return;
  if (!profile.username || !profile.username.trim()) return;
  try {
    await setDoc(doc(db, 'login_index', usernameKey(profile.username)), {
      uid: profile.uid,
      username: normalizeUsername(profile.username),
    });
  } catch {
    // Key already owned by someone else, or offline. Not fatal.
  }
}

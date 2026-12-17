import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { parsePublicProfile, type PublicProfile } from '../profile/publicProfile';

/** firestore.rules allows listing public_profiles only with a limit of 100 or less. */
export const DIRECTORY_LIMIT = 100;

/**
 * Workers listed in public_profiles. `isWorker` there must equal the owner's
 * real users doc (rules section 1.2), so only real worker accounts appear.
 * Needs only the automatic single-field index; sorting happens on the client.
 */
export async function fetchWorkerDirectory(excludeUid: string | null): Promise<PublicProfile[]> {
  const snap = await getDocs(query(collection(db, 'public_profiles'), where('isWorker', '==', true), limit(DIRECTORY_LIMIT)));
  return snap.docs
    .filter((d) => d.id !== excludeUid)
    .map((d) => parsePublicProfile(d.id, d.data()))
    .filter((p): p is PublicProfile => p !== null && p.isWorker);
}

import { useEffect, useRef } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { ensureUsernameClaim } from './usernameRegistry';
import { publicProfileFields, syncPublicProfile } from './publicProfile';

/**
 * Quiet clean-ups for the signed-in user:
 *  1. After someone confirms a new email (verification link), the sign-in email changes first;
 *     copy it onto the profile so the two never disagree.
 *  2. Register the current username so it is protected from being taken by someone else
 *     (accounts created before the registry existed have not claimed it yet).
 *  3. Keep public_profiles/{uid} in step with the profile, so a new name,
 *     username, photo, trade, rate or mode shows in chat, Services and
 *     Showcase straight away (before, it only refreshed when the person next
 *     sent a chat message, a quote or a Showcase post).
 */
export function useProfileSelfHealing() {
  const { user, profile, loading } = useAuth();
  const lastRun = useRef('');
  const lastPublished = useRef('');

  useEffect(() => {
    if (loading || !user || !profile || profile.uid !== user.uid) return;
    const stamp = `${user.uid}|${user.email}|${profile.email}|${profile.username}`;
    if (lastRun.current === stamp) return;
    lastRun.current = stamp;

    (async () => {
      try {
        const authEmail = auth.currentUser?.email;
        if (authEmail && profile.email && authEmail.toLowerCase() !== profile.email.toLowerCase()) {
          await auth.currentUser!.getIdToken(true); // the security rules compare against the token's email
          await setDoc(doc(db, 'users', user.uid), { email: authEmail }, { merge: true });
        }
        await ensureUsernameClaim({ uid: user.uid, email: authEmail, username: profile.username });
      } catch (err) {
        console.warn('[profile] background clean-up skipped:', err);
      }
    })();
  }, [loading, user, profile]);

  const publicStamp =
    !loading && user && !user.isAnonymous && profile?.uid === user.uid && profile.username
      ? JSON.stringify(publicProfileFields(user.uid, profile))
      : '';

  useEffect(() => {
    if (!publicStamp || !user || !profile || lastPublished.current === publicStamp) return;
    // Wait for edits to settle: the rules compare the mirror with the saved users doc,
    // which an optimistic in-app update can be a moment ahead of.
    const timer = setTimeout(() => {
      lastPublished.current = publicStamp;
      syncPublicProfile(user.uid, profile).catch((err) => {
        lastPublished.current = ''; // try again on the next profile change
        console.warn('[profile] public profile not refreshed:', err);
      });
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- publicStamp captures the profile fields that matter
  }, [publicStamp]);
}

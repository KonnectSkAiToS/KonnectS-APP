import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, doc, collection, writeBatch, serverTimestamp, onSnapshot, Query, WriteBatch } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { useEffect, useState } from 'react';
import fallbackConfig from '../../firebase-applet-config.json';

// Env vars take precedence when set (e.g. Vercel / CI secrets); otherwise use
// the web-app config already in the repo so the portal can start without them.
// Local emulators (dev builds only): `VITE_USE_FIREBASE_EMULATORS=true npm run dev`, same ports as the app.
const useEmulators = import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';
const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || fallbackConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || fallbackConfig.authDomain,
  projectId: useEmulators ? 'demo-konnects' : import.meta.env.VITE_FIREBASE_PROJECT_ID || fallbackConfig.projectId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || fallbackConfig.appId,
});
export const auth = getAuth(app), fns = getFunctions(app, 'europe-west2');
export const db = useEmulators ? getFirestore(app)
  : getFirestore(app, import.meta.env.VITE_FIRESTORE_DATABASE_ID || (fallbackConfig as any).firestoreDatabaseId);
if (useEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8085);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
}
export type Agent = { uid: string; email: string; role: 'agent' | 'admin' };

/** Atomic audit: the log entry and the target writes share ONE batch. Firestore rules (getAfter)
 *  reject any support write whose batch does not also contain the log entry. */
export async function audited(
  agent: Agent, a: { targetUserId: string; actionTaken: string; reason: string },
  writes: (b: WriteBatch, auditId: string) => void,
) {
  if (!a.reason.trim()) throw new Error('A reason is required.');
  const b = writeBatch(db), log = doc(collection(db, 'support_audit_logs'));
  b.set(log, { agentId: agent.uid, targetUserId: a.targetUserId, actionTaken: a.actionTaken, reason: a.reason.trim(), timestamp: serverTimestamp() });
  writes(b, log.id);
  await b.commit();
}

/** Realtime query hook. `key` must change whenever the query changes. */
export function useLive(key: string, mk: () => Query | null) {
  const [rows, set] = useState<any[]>([]);
  useEffect(() => {
    const q = mk();
    if (!q) {
      // Clearing asynchronously: setting state directly inside an effect forces an extra
      // render pass before paint. Also stops rows from a previous `key` leaking through.
      const t = setTimeout(() => set([]), 0);
      return () => clearTimeout(t);
    }
    return onSnapshot(q, s => set(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => console.error(key, e));
    // `mk` is deliberately excluded: `key` is the contract, and callers pass an inline factory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return rows;
}

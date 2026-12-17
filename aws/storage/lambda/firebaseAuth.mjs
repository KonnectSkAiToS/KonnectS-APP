// Verify a Firebase Auth ID token without the Admin SDK.
// https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
import crypto from 'node:crypto';

const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_S = 300;

let certCache = { certs: null, expires: 0 };

/** Google's current signing certificates, cached for as long as Google's Cache-Control allows. */
export async function fetchGoogleCerts(now = Date.now()) {
  if (certCache.certs && now < certCache.expires) return certCache.certs;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new Error(`Could not load Firebase signing certificates (${res.status})`);
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') || '')?.[1] || 3600);
  certCache = { certs: await res.json(), expires: now + maxAge * 1000 };
  return certCache.certs;
}

const b64urlJson = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/**
 * Returns the token's claims ({ uid, admin, email, ... }) or throws.
 * @param {string} token
 * @param {string} projectId  Firebase project id
 * @param {{ getCerts?: () => Promise<Record<string,string>>, now?: number }} [opts]
 */
export async function verifyFirebaseIdToken(token, projectId, opts = {}) {
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID is not set');
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3) throw new Error('Malformed token');

  let header, payload;
  try {
    header = b64urlJson(parts[0]);
    payload = b64urlJson(parts[1]);
  } catch {
    throw new Error('Malformed token');
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Unexpected token algorithm');

  const certs = await (opts.getCerts || fetchGoogleCerts)();
  const cert = certs[header.kid];
  if (!cert) throw new Error('Unknown signing key');

  const ok = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    cert,
    Buffer.from(parts[2], 'base64url'),
  );
  if (!ok) throw new Error('Bad signature');

  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (payload.aud !== projectId) throw new Error('Wrong audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Wrong issuer');
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) throw new Error('Missing subject');
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw new Error('Token expired');
  if (typeof payload.iat !== 'number' || payload.iat > now + CLOCK_SKEW_S) throw new Error('Token issued in the future');
  if (typeof payload.auth_time === 'number' && payload.auth_time > now + CLOCK_SKEW_S) throw new Error('Bad auth_time');

  return { ...payload, uid: payload.sub };
}

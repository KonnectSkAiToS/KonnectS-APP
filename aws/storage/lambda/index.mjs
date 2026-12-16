// KonnectS file storage signer (AWS Lambda, Node.js 22, function URL).
//
// The app never holds AWS keys. It sends its Firebase sign-in token here and gets back a short-lived
// presigned S3 URL for exactly one file. The browser then uploads straight to S3.
//
//   POST /upload    { kind: "photo" | "video" | "document", contentType, size }
//                   -> { key, uploadUrl, method: "PUT", headers, url? }
//   POST /download  { key }  -> { url }     (documents are private: owner or admin only)
//   POST /delete    { key }  -> { deleted } (owner or admin)
//
// Photos and videos go under public/{uid}/... and are served by CloudFront (PUBLIC_BASE_URL).
// Documents go under private/{uid}/... and can only be read through /download.
import crypto from 'node:crypto';
import { presign } from './sigv4.mjs';
import { verifyFirebaseIdToken } from './firebaseAuth.mjs';

const MB = 1024 * 1024;

export const KINDS = {
  photo: {
    prefix: 'public',
    folder: 'photos',
    maxBytes: 10 * MB,
    types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic' },
  },
  video: {
    prefix: 'public',
    folder: 'videos',
    maxBytes: 100 * MB,
    types: { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' },
  },
  document: {
    prefix: 'private',
    folder: 'documents',
    maxBytes: 20 * MB,
    types: { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' },
  },
};

const UPLOAD_URL_TTL_S = 300;
const DOWNLOAD_URL_TTL_S = 300;
const KEY_RE = /^(public|private)\/([A-Za-z0-9_-]{1,128})\/(photos|videos|documents)\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function config(env = process.env) {
  const bucket = env.BUCKET_NAME;
  const region = env.AWS_REGION;
  if (!bucket || !region) throw new HttpError(500, 'Storage is not configured');
  return {
    bucket,
    region,
    host: `${bucket}.s3.${region}.amazonaws.com`,
    projectId: env.FIREBASE_PROJECT_ID,
    publicBaseUrl: (env.PUBLIC_BASE_URL || '').replace(/\/+$/, ''),
    credentials: {
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      sessionToken: env.AWS_SESSION_TOKEN,
    },
  };
}

/** Build the presigned upload for one file. Exported for tests. */
export function planUpload(body, user, cfg) {
  const kind = KINDS[body?.kind];
  if (!kind) throw new HttpError(400, 'kind must be photo, video or document');
  const contentType = String(body.contentType || '').toLowerCase();
  const ext = kind.types[contentType];
  if (!ext) throw new HttpError(415, `This file type is not allowed for a ${body.kind}`);
  const size = Number(body.size);
  if (!Number.isInteger(size) || size <= 0) throw new HttpError(400, 'size must be the file size in bytes');
  if (size > kind.maxBytes) throw new HttpError(413, `A ${body.kind} can be at most ${kind.maxBytes / MB} MB`);

  const key = `${kind.prefix}/${user.uid}/${kind.folder}/${crypto.randomUUID()}.${ext}`;
  // content-type and content-length are signed, so S3 refuses a different type or size.
  const headers = { 'content-type': contentType, 'content-length': String(size) };
  const uploadUrl = presign({
    method: 'PUT',
    host: cfg.host,
    key,
    region: cfg.region,
    credentials: cfg.credentials,
    expiresIn: UPLOAD_URL_TTL_S,
    headers: { ...headers, 'cache-control': 'public, max-age=31536000, immutable' },
  });
  const result = {
    key,
    uploadUrl,
    method: 'PUT',
    // The browser sets content-length itself; it must still match `size`.
    headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=31536000, immutable' },
  };
  if (kind.prefix === 'public' && cfg.publicBaseUrl) result.url = `${cfg.publicBaseUrl}/${key}`;
  return result;
}

/** Owner of the file, or an admin (custom claim `admin: true`). Exported for tests. */
export function assertCanAccess(key, user) {
  const m = KEY_RE.exec(String(key || ''));
  if (!m) throw new HttpError(400, 'Not a valid file key');
  if (m[2] !== user.uid && user.admin !== true) throw new HttpError(403, 'Not your file');
  return { prefix: m[1] };
}

const json = (status, body) => ({
  statusCode: status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

export async function handler(event, _context, deps = {}) {
  try {
    const method = event.requestContext?.http?.method;
    // CORS preflight is answered by the function URL's own CORS settings.
    if (method !== 'POST') throw new HttpError(405, 'Use POST');

    const cfg = deps.config || config();
    const auth = event.headers?.authorization || event.headers?.Authorization || '';
    const token = /^Bearer (.+)$/.exec(auth)?.[1];
    if (!token) throw new HttpError(401, 'Sign in first');
    let user;
    try {
      user = await (deps.verify || verifyFirebaseIdToken)(token, cfg.projectId);
    } catch {
      throw new HttpError(401, 'Your sign-in has expired. Please sign in again.');
    }

    let body;
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
      body = JSON.parse(raw || '{}');
    } catch {
      throw new HttpError(400, 'Body must be JSON');
    }

    const path = event.rawPath || '/';
    if (path === '/upload') return json(200, planUpload(body, user, cfg));

    if (path === '/download') {
      const { prefix } = assertCanAccess(body.key, user);
      if (prefix === 'public' && cfg.publicBaseUrl) return json(200, { url: `${cfg.publicBaseUrl}/${body.key}` });
      const url = presign({ method: 'GET', host: cfg.host, key: body.key, region: cfg.region, credentials: cfg.credentials, expiresIn: DOWNLOAD_URL_TTL_S });
      return json(200, { url });
    }

    if (path === '/delete') {
      assertCanAccess(body.key, user);
      const url = presign({ method: 'DELETE', host: cfg.host, key: body.key, region: cfg.region, credentials: cfg.credentials, expiresIn: 60 });
      const res = await (deps.fetch || fetch)(url, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new HttpError(502, 'Could not delete the file');
      return json(200, { deleted: true });
    }

    throw new HttpError(404, 'Not found');
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    return json(status, { error: status === 500 ? 'Something went wrong' : err.message });
  }
}

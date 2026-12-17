// Run: node --test aws/storage/lambda
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { presign } from './sigv4.mjs';
import { verifyFirebaseIdToken } from './firebaseAuth.mjs';
import { handler, planUpload, assertCanAccess } from './index.mjs';

const creds = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };

test('presign matches the AWS documentation example', () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
  const url = presign({
    method: 'GET', host: 'examplebucket.s3.amazonaws.com', key: 'test.txt', region: 'us-east-1',
    credentials: creds, expiresIn: 86400, date: new Date('2013-05-24T00:00:00Z'),
  });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

// --- Firebase token verification with a locally made key ---
const PROJECT = 'demo-konnects';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const getCerts = async () => ({ k1: pub });
function makeToken(overrides = {}, header = { alg: 'RS256', kid: 'k1' }) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, sub: 'user1', iat: now - 10, exp: now + 3600, auth_time: now - 10, ...overrides };
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const data = `${enc(header)}.${enc(payload)}`;
  return `${data}.${crypto.sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url')}`;
}

test('accepts a valid Firebase token', async () => {
  const u = await verifyFirebaseIdToken(makeToken(), PROJECT, { getCerts });
  assert.equal(u.uid, 'user1');
});

test('rejects wrong project, expired, unknown key and tampered tokens', async () => {
  await assert.rejects(verifyFirebaseIdToken(makeToken({ aud: 'other' }), PROJECT, { getCerts }));
  await assert.rejects(verifyFirebaseIdToken(makeToken({ exp: 1 }), PROJECT, { getCerts }));
  await assert.rejects(verifyFirebaseIdToken(makeToken({}, { alg: 'RS256', kid: 'nope' }), PROJECT, { getCerts }));
  await assert.rejects(verifyFirebaseIdToken(makeToken({}, { alg: 'none', kid: 'k1' }), PROJECT, { getCerts }));
  const [h, , s] = makeToken().split('.');
  const forged = Buffer.from(JSON.stringify({ aud: PROJECT, sub: 'admin' })).toString('base64url');
  await assert.rejects(verifyFirebaseIdToken(`${h}.${forged}.${s}`, PROJECT, { getCerts }));
});

// --- Upload rules ---
const cfg = { bucket: 'b', region: 'eu-west-2', host: 'b.s3.eu-west-2.amazonaws.com', projectId: PROJECT, publicBaseUrl: 'https://cdn.example', credentials: creds };

test('photo upload goes to the user\'s public folder with a CDN url', () => {
  const r = planUpload({ kind: 'photo', contentType: 'image/png', size: 1000 }, { uid: 'user1' }, cfg);
  assert.match(r.key, /^public\/user1\/photos\/[0-9a-f-]{36}\.png$/);
  assert.equal(r.url, `https://cdn.example/${r.key}`);
  assert.match(r.uploadUrl, /X-Amz-SignedHeaders=cache-control%3Bcontent-length%3Bcontent-type%3Bhost/);
});

test('documents are private and get no public url', () => {
  const r = planUpload({ kind: 'document', contentType: 'application/pdf', size: 1000 }, { uid: 'user1' }, cfg);
  assert.match(r.key, /^private\/user1\/documents\//);
  assert.equal(r.url, undefined);
});

test('refuses wrong types and oversize files', () => {
  assert.throws(() => planUpload({ kind: 'photo', contentType: 'text/html', size: 10 }, { uid: 'u' }, cfg), /not allowed/);
  assert.throws(() => planUpload({ kind: 'video', contentType: 'video/mp4', size: 500 * 1024 * 1024 }, { uid: 'u' }, cfg), /at most/);
  assert.throws(() => planUpload({ kind: 'exe', contentType: 'video/mp4', size: 1 }, { uid: 'u' }, cfg), /kind/);
});

test('only the owner or an admin can read or delete a file', () => {
  const key = 'private/user1/documents/123e4567-e89b-12d3-a456-426614174000.pdf';
  assert.doesNotThrow(() => assertCanAccess(key, { uid: 'user1' }));
  assert.doesNotThrow(() => assertCanAccess(key, { uid: 'boss', admin: true }));
  assert.throws(() => assertCanAccess(key, { uid: 'user2' }), /Not your file/);
  assert.throws(() => assertCanAccess('private/user1/../user2/documents/x.pdf', { uid: 'user1' }), /valid/);
});

test('handler: needs a token, then signs an upload', async () => {
  const ev = (path, body, auth) => ({ rawPath: path, requestContext: { http: { method: 'POST' } }, headers: auth ? { authorization: `Bearer ${auth}` } : {}, body: JSON.stringify(body) });
  const verify = (t) => verifyFirebaseIdToken(t, PROJECT, { getCerts });
  const deps = { config: cfg, verify };
  assert.equal((await handler(ev('/upload', {}), null, deps)).statusCode, 401);
  assert.equal((await handler(ev('/upload', {}, 'garbage'), null, deps)).statusCode, 401);
  const ok = await handler(ev('/upload', { kind: 'photo', contentType: 'image/jpeg', size: 5 }, makeToken()), null, deps);
  assert.equal(ok.statusCode, 200);
  assert.match(JSON.parse(ok.body).key, /^public\/user1\/photos\//);
  const other = await handler(ev('/download', { key: 'private/user2/documents/123e4567-e89b-12d3-a456-426614174000.pdf' }, makeToken()), null, deps);
  assert.equal(other.statusCode, 403);
});

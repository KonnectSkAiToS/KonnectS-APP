// `cd functions && npm i firebase-functions firebase-admin`, then `firebase deploy --only functions`
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin'); admin.initializeApp();
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { onDocumentCreated, onDocumentUpdated, onDocumentDeleted } = require('firebase-functions/v2/firestore');
const logger = require('firebase-functions/logger');
const { isJobReview, ratingSummary, shouldPurgeMedia, mediaPrefix, verificationFilePath } = require('./lib');
// admin.firestore() takes an app, not a database ID. getFirestore() is how you reach a named database.
const DATABASE_ID = 'ai-studio-konnects-87071890-8411-47d0-a7f8-ca5231d684c3';
const db = getFirestore(DATABASE_ID), opts = { region: 'europe-west2' };
const onDoc = (document) => ({ ...opts, database: DATABASE_ID, document });

async function isSuperAdmin(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const [a, s] = await Promise.all([db.doc(`admins/${req.auth.uid}`).get(), db.doc(`support_agents/${req.auth.uid}`).get()]);
  if (!a.exists && !s.exists && !req.auth.token.admin) throw new HttpsError('permission-denied', 'Not support staff.');
  return a.exists || req.auth.token.admin === true;
}
// Agents + admins. Queues a fresh link via the Firebase "Trigger Email" extension (`mail` collection).
exports.resendVerification = onCall(opts, async req => {
  await isSuperAdmin(req);
  const u = await admin.auth().getUser(req.data.uid);
  if (!u.email) throw new HttpsError('failed-precondition', 'User has no email.');
  const link = await admin.auth().generateEmailVerificationLink(u.email);
  await db.collection('mail').add({ to: u.email, message: { subject: 'Verify your KonnectS email', html: `<p><a href="${link}">Verify your email</a></p>` } });
  return { ok: true };
});
// Super Admin only: disable/enable the Auth account (blocks sign-in, not just new listings/bookings).
exports.setDisabled = onCall(opts, async req => {
  if (!(await isSuperAdmin(req))) throw new HttpsError('permission-denied', 'Super Admin only.');
  await admin.auth().updateUser(req.data.uid, { disabled: !!req.data.disabled });
  if (req.data.disabled) await admin.auth().revokeRefreshTokens(req.data.uid);
  return { ok: true };
});

// ---------- ID & vehicle verification ----------

// Support staff open a user's verification document. Documents are private (storage.rules lets only
// the owner and the admin claim read them), so staff get a 5-minute signed link to exactly the file
// the user's record names. Every open is logged with the agent's UID.
// Files on AWS S3 are opened in the portal through the storage signer instead (admin claim only).
// Deploy note: the functions service account needs "Service Account Token Creator" to sign URLs.
exports.getVerificationFileUrl = onCall(opts, async req => {
  await isSuperAdmin(req); // throws unless admin or support agent
  const { uid, docType } = req.data || {};
  if (typeof uid !== 'string' || typeof docType !== 'string') throw new HttpsError('invalid-argument', 'uid and docType are required.');
  const snap = await db.doc(`users/${uid}/verification_documents/${docType}`).get();
  const path = verificationFilePath(uid, docType, snap.exists ? snap.data() : null);
  if (!path) throw new HttpsError('not-found', 'No Firebase Storage file for that document.');
  const [url] = await getStorage().bucket().file(path).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + 5 * 60 * 1000 });
  logger.info('verification document opened', { agent: req.auth.uid, uid, docType });
  return { url };
});

// ---------- Showcase (docs/SHOWCASE_SPEC.md, phase 3) ----------

// A customer reviewed a completed job: recalculate the worker's rating and reviewCount from all
// their job reviews, on users/{uid} and its public_profiles mirror (the rules make the mirror
// equal the users doc, and clients can never write either value). In a transaction, so two
// reviews landing together cannot overwrite each other's result.
exports.onJobReviewCreated = onDocumentCreated(onDoc('reviews/{reviewId}'), async (event) => {
  const review = event.data && event.data.data();
  if (!isJobReview(event.params.reviewId, review)) return;
  const workerId = review.providerId;
  const userRef = db.doc(`users/${workerId}`), publicRef = db.doc(`public_profiles/${workerId}`);
  const summary = await db.runTransaction(async (tx) => {
    const [reviews, user, mirror] = await Promise.all([
      tx.get(db.collection('reviews').where('providerId', '==', workerId).select('providerId', 'bookingId', 'rating')),
      tx.get(userRef),
      tx.get(publicRef),
    ]);
    const result = ratingSummary(reviews.docs.map((d) => ({ id: d.id, ...d.data() })));
    if (!user.exists) return null;
    tx.update(userRef, result);
    if (mirror.exists) tx.update(publicRef, result);
    return result;
  });
  if (summary) logger.info('rating updated', { workerId, ...summary });
  else logger.warn('review for a worker with no users doc', { workerId, reviewId: event.params.reviewId });
});

async function deleteItemMedia(workerId, itemId) {
  const prefix = mediaPrefix(workerId, itemId);
  if (!prefix) { logger.error('refusing to delete media for odd IDs', { workerId, itemId }); return false; }
  await getStorage().bucket().deleteFiles({ prefix });
  return true;
}

// The customer declined or removed photos of their job: delete the files (they belong to the
// worker, so no client can) and strip the links from the item. The item stays as a short note
// for the worker, readable only by them and the customer.
exports.onPortfolioItemUpdated = onDocumentUpdated(onDoc('portfolio_items/{itemId}'), async (event) => {
  const before = event.data.before.data(), after = event.data.after.data();
  if (!shouldPurgeMedia(before, after)) return;
  if (!(await deleteItemMedia(after.workerId, event.params.itemId))) return;
  await event.data.after.ref.update({
    photos: [], before: FieldValue.delete(), after: FieldValue.delete(), mediaDeletedAt: FieldValue.serverTimestamp(),
  });
  logger.info('portfolio media deleted', { itemId: event.params.itemId, status: after.status });
});

// An item was deleted (by its worker or an admin): make sure no photos are left behind.
exports.onPortfolioItemDeleted = onDocumentDeleted(onDoc('portfolio_items/{itemId}'), async (event) => {
  const item = event.data && event.data.data();
  if (item && item.workerId) await deleteItemMedia(item.workerId, event.params.itemId);
});

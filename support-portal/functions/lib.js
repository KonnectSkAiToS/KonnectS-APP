// Pure helpers for the Showcase triggers in index.js (docs/SHOWCASE_SPEC.md, phase 3).
// No Firebase imports here, so `node --test` runs without installing anything.

/** Firestore document IDs and Firebase UIDs as the app creates them. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * A worker review that counts towards their rating: it names its booking, and
 * its document ID is that booking's ID (which the rules require of every new one).
 * Older reviews without a booking stay visible in the app but are not counted.
 */
function isJobReview(id, data) {
  return Boolean(data) &&
    typeof data.providerId === 'string' && ID_PATTERN.test(data.providerId) &&
    typeof data.bookingId === 'string' && data.bookingId === id &&
    Number.isInteger(data.rating) && data.rating >= 1 && data.rating <= 5;
}

/** The worker's rating (average, to 2 decimal places) and count from their job reviews. */
function ratingSummary(reviews) {
  const counted = reviews.filter((r) => isJobReview(r.id, r));
  if (counted.length === 0) return { rating: 0, reviewCount: 0 };
  const total = counted.reduce((sum, r) => sum + r.rating, 0);
  return { rating: Math.round((total / counted.length) * 100) / 100, reviewCount: counted.length };
}

/** The customer's choice that means the photos must go. 'hidden' (moderation) is reversible, so it keeps them. */
const PURGE_STATUSES = ['declined_by_customer', 'removed_by_customer'];

function shouldPurgeMedia(before, after) {
  return Boolean(before && after) && before.status !== after.status && PURGE_STATUSES.includes(after.status);
}

/**
 * The Storage folder holding one item's photos, or null if either ID could
 * widen the prefix (an empty or odd ID must never turn into "portfolio/").
 */
function mediaPrefix(workerId, itemId) {
  if (typeof workerId !== 'string' || typeof itemId !== 'string') return null;
  if (!ID_PATTERN.test(workerId) || !ID_PATTERN.test(itemId)) return null;
  return `portfolio/${workerId}/${itemId}/`;
}

const VERIFICATION_DOC_TYPES = ['identity', 'drivingLicence', 'dbsCertificate', 'phvDriverLicence', 'vehicleLogbook', 'motorInsurance', 'motCertificate', 'phvVehicleLicence'];

/**
 * The Firebase Storage path of a user's verification document, or null if the record does not
 * point inside that user's own verifications/{uid}/{docType}/ folder (or is stored on AWS).
 * Used by getVerificationFileUrl so staff can only ever open the file the record names.
 */
function verificationFilePath(uid, docType, rec) {
  if (typeof uid !== 'string' || !ID_PATTERN.test(uid) || !VERIFICATION_DOC_TYPES.includes(docType)) return null;
  if (!rec || rec.storage !== 'firebase' || typeof rec.path !== 'string') return null;
  const prefix = `verifications/${uid}/${docType}/`;
  if (!rec.path.startsWith(prefix)) return null;
  return /^[A-Za-z0-9_-]{1,64}[.](jpg|png|webp|heic|pdf)$/.test(rec.path.slice(prefix.length)) ? rec.path : null;
}

module.exports = { isJobReview, ratingSummary, shouldPurgeMedia, mediaPrefix, verificationFilePath, PURGE_STATUSES };

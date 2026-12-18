// Seller withdrawal gate. Buyers never go through this: a seller can list and sell at once, and their
// earnings wait in their KonnectS balance. Money leaves only once all four checks below pass, and this
// runs on the server (requestSellerWithdrawal), so calling the API directly can't skip it.
//
// Record: users/{uid}/compliance/verification (konnects/src/features/sellerCompliance/, firestore.rules).
//   status            'unverified' | 'pending_review' | 'approved' | 'rejected'   (only admins approve/reject)
//   idProof           { documentType, storagePath, uploadedAt, verified }        (verified set by the admin)
//   rightToWork       { route?, shareCode, dateOfBirth, verified }  route 'british_irish': no code, passport ID
//   stripeAccountLinked  mirrored from Stripe's account.updated by stripeWebhook (payouts AND charges enabled)
const { HttpsError } = require('firebase-functions/v2/https');

/** The checklist items a seller must finish, in the order the app shows them. */
const WITHDRAWAL_CHECKS = [
  { id: 'stripe', label: 'Link your bank account with Stripe (Set up payouts)' },
  { id: 'idProof', label: 'Upload a valid ID (passport or UK driving licence) and have it verified' },
  { id: 'rightToWork', label: 'Submit your UK right to work share code (or confirm you are a British or Irish citizen with a passport) and have it verified' },
  { id: 'approval', label: 'Pass the KonnectS compliance review' },
];

/**
 * Which checks are still missing. Pure, so it can be tested without Firebase.
 * `payout` (payout_accounts/{uid}, server-written) is checked too, so a stale stripeAccountLinked alone
 * can't open withdrawals once Stripe has turned payouts off.
 */
function missingWithdrawalChecks(compliance, payout) {
  const c = compliance || {};
  const missing = [];
  const stripeOk = c.stripeAccountLinked === true &&
    (!payout || (payout.payoutsEnabled === true && payout.chargesEnabled === true));
  if (!stripeOk) missing.push('stripe');
  const id = c.idProof || {};
  if (!(typeof id.storagePath === 'string' && id.storagePath.length > 0 && id.verified === true)) missing.push('idProof');
  // A share code, or a British/Irish citizen whose verified ID is a passport (no share code exists for them).
  const rtw = c.rightToWork || {};
  const rtwEvidence = rtw.route === 'british_irish'
    ? id.documentType === 'passport'
    : typeof rtw.shareCode === 'string' && /^[A-Z0-9]{9}$/.test(rtw.shareCode);
  if (!(rtwEvidence && rtw.verified === true)) missing.push('rightToWork');
  if (c.status !== 'approved') missing.push('approval');
  return missing;
}

/** The error the app shows, with the exact missing items in `details.missing`. */
function withdrawalBlockedError(missing) {
  const items = WITHDRAWAL_CHECKS.filter(ch => missing.includes(ch.id));
  return new HttpsError(
    'failed-precondition',
    `Withdrawals open once your verification is complete. Still needed: ${items.map(i => i.label).join('; ')}.`,
    { missing: items.map(i => i.id), checklist: items.map(i => i.label) },
  );
}

/** Throws unless the seller passed every check. Call before creating any Stripe transfer. */
async function assertWithdrawalAllowed(db, uid) {
  if (typeof uid !== 'string' || !uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const [compliance, payout] = await Promise.all([
    db.doc(`users/${uid}/compliance/verification`).get(),
    db.doc(`payout_accounts/${uid}`).get(),
  ]);
  const missing = missingWithdrawalChecks(compliance.exists ? compliance.data() : null, payout.exists ? payout.data() : null);
  if (missing.length) throw withdrawalBlockedError(missing);
}

/** What stripeWebhook mirrors onto the compliance record from a payout_accounts status. */
const stripeAccountLinked = status => status?.payoutsEnabled === true && status?.chargesEnabled === true;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/** The seller's own ID file named by their record, or null (so admins can only ever open that file). */
function sellerIdProofPath(uid, compliance) {
  if (typeof uid !== 'string' || !ID_PATTERN.test(uid)) return null;
  const p = compliance?.idProof?.storagePath;
  if (typeof p !== 'string') return null;
  const prefix = `seller_verifications/${uid}/`;
  return p.startsWith(prefix) && /^[A-Za-z0-9_-]{1,64}[.](jpg|png|webp|heic|pdf)$/.test(p.slice(prefix.length)) ? p : null;
}

module.exports = {
  WITHDRAWAL_CHECKS, missingWithdrawalChecks, withdrawalBlockedError, assertWithdrawalAllowed, stripeAccountLinked, sellerIdProofPath,
};

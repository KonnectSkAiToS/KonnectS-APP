// Pure helpers for the payment server, kept apart from index.js so they can be tested without Stripe or Firebase.

// Live keys move real money. Until KonnectS is ready to go live, only test keys are accepted.
// Set the ALLOW_LIVE_PAYMENTS parameter to "true" on the day you switch to live keys.
function configError(message) {
  const err = new Error(message);
  err.konnectsConfig = true;
  return err;
}

// Keys pasted on Windows often carry a trailing newline, spaces, a byte-order mark, or end up twice in a
// file. Keep only the key itself: anything else in an HTTP header makes Stripe refuse the request.
function cleanKey(key) {
  return typeof key === 'string' ? key.replace(/^\uFEFF/, '').trim() : '';
}

function extractOne(raw, pattern, what, command) {
  const found = [...new Set(cleanKey(raw).match(pattern) || [])];
  if (found.length === 0) return cleanKey(raw); // let assertKeyAllowed / Stripe explain what is wrong
  if (found.length > 1) {
    throw configError(`The saved ${what} contains ${found.length} different keys. Save only one with: ${command}`);
  }
  return found[0];
}

function extractSecretKey(raw) {
  return extractOne(raw, /(?:sk|rk)_(?:test|live)_(?:(?!(?:sk|rk)_(?:test|live)_)[A-Za-z0-9])+/g, 'STRIPE_SECRET_KEY',
    'firebase functions:secrets:set STRIPE_SECRET_KEY --data-file key.txt');
}

function extractWebhookSecret(raw) {
  return extractOne(raw, /whsec_(?:(?!whsec_)[A-Za-z0-9+/=])+/g, 'STRIPE_WEBHOOK_SECRET',
    'firebase functions:secrets:set STRIPE_WEBHOOK_SECRET --data-file whsec.txt');
}

function assertKeyAllowed(key, allowLive) {
  if (!key || typeof key !== 'string') throw configError('STRIPE_SECRET_KEY is not set. Run: firebase functions:secrets:set STRIPE_SECRET_KEY');
  const isTest = /^(sk|rk)_test_/.test(key);
  const isLive = /^(sk|rk)_live_/.test(key);
  if (!isTest && !isLive) throw configError('STRIPE_SECRET_KEY is not a Stripe secret key (it should start with sk_test_). Save it again with: firebase functions:secrets:set STRIPE_SECRET_KEY');
  if (isLive && allowLive !== true) {
    throw configError('A live Stripe key is set but ALLOW_LIVE_PAYMENTS is not "true". Refusing to touch real money.');
  }
  return isLive ? 'live' : 'test';
}

// What the app is allowed to know about a worker's Stripe account. Never bank details.
// Works for both v1 Express accounts and v2 recipient accounts: Stripe returns a v2 account from
// /v1/accounts in the v1 shape. A v2 recipient account never has charges_enabled (KonnectS, not the
// worker, takes the card payment), so "can be paid" means the transfers capability is active.
function payoutStatusFromAccount(account) {
  const req = account.requirements || {};
  const chargesEnabled = account.charges_enabled === true;
  const payoutsEnabled = account.payouts_enabled === true;
  const transfersEnabled = account.capabilities?.transfers === 'active';
  const detailsSubmitted = account.details_submitted === true;
  const canReceive = chargesEnabled || transfersEnabled;
  let status = 'onboarding';
  if (canReceive && payoutsEnabled) status = 'active';
  else if (req.disabled_reason) status = 'restricted';
  else if (detailsSubmitted) status = 'pending_verification';
  return {
    stripeAccountId: account.id,
    status,
    chargesEnabled,
    transfersEnabled,
    payoutsEnabled,
    detailsSubmitted,
    // Count only: the list itself names documents Stripe wants, and the worker sees it on Stripe's own page.
    requirementsDue: Array.isArray(req.currently_due) ? req.currently_due.length : 0,
  };
}

// Whether checkout may send a buyer's money to this seller (destination charge).
function sellerCanBePaid(payout) {
  return !!payout?.stripeAccountId && (payout.transfersEnabled === true || payout.chargesEnabled === true);
}

// Stripe Accounts v2 request for a worker: a recipient that receives transfers from KonnectS's
// destination charges, with the Express dashboard. KonnectS carries fees and losses, as Stripe
// recommends for destination charges (same as the old v1 Express setup).
function v2AccountParams({ uid, email, name }) {
  return {
    contact_email: email || undefined,
    display_name: name || undefined,
    dashboard: 'express',
    identity: { country: 'gb', entity_type: 'individual' },
    defaults: {
      currency: 'gbp',
      responsibilities: { fees_collector: 'application', losses_collector: 'application' },
    },
    configuration: {
      recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
    },
    metadata: { firebaseUid: uid },
  };
}

// Only send workers back to our own sites after Stripe onboarding (stops open redirects).
function safeReturnUrl(candidate, allowedOrigins, fallback) {
  try {
    const u = new URL(candidate);
    if (allowedOrigins.includes(u.origin)) return u.origin + u.pathname;
  } catch { /* not a URL */ }
  return fallback;
}

// KonnectS commission: 5% of the sale price (Kamalesh, 2026-12-15).
const COMMISSION_RATE = 0.05;
function commissionPence(amountPence) {
  if (!Number.isInteger(amountPence) || amountPence <= 0) throw new Error('Amount must be positive pence.');
  return Math.round(amountPence * COMMISSION_RATE);
}
function priceToPence(price) {
  const p = Math.round(Number(price) * 100);
  if (!Number.isFinite(p) || p < 30) throw new Error('Price below Stripe minimum.');
  return p;
}

// Turns an error the app would otherwise only see as "internal" into a code and a message it can show.
// Stripe's messages describe account setup problems and never contain keys or card details.
function explainError(err) {
  if (!err) return null;
  if (err.konnectsConfig) return { code: 'failed-precondition', message: err.message };
  switch (err.type) {
    case 'StripeAuthenticationError':
      return { code: 'failed-precondition', message: 'Stripe rejected the secret key. Copy the sk_test_ key from your Stripe sandbox and save it again with: firebase functions:secrets:set STRIPE_SECRET_KEY' };
    case 'StripePermissionError':
    case 'StripeInvalidRequestError':
      return { code: 'failed-precondition', message: `Stripe: ${err.message}` };
    case 'StripeConnectionError':
      if (/Invalid character in header/i.test(err.message || '') || err.code === 'ERR_INVALID_CHAR') {
        return { code: 'failed-precondition', message: 'The saved Stripe key contains extra characters. Save only the sk_test_ key, alone in its file, with: firebase functions:secrets:set STRIPE_SECRET_KEY --data-file key.txt' };
      }
      return { code: 'unavailable', message: 'Stripe is not responding right now. Please try again in a minute.' };
    case 'StripeRateLimitError':
    case 'StripeAPIError':
      return { code: 'unavailable', message: 'Stripe is not responding right now. Please try again in a minute.' };
    default:
      return null;
  }
}

module.exports = { sellerCanBePaid, v2AccountParams, cleanKey, extractSecretKey, extractWebhookSecret, explainError, assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl, COMMISSION_RATE, commissionPence, priceToPence };

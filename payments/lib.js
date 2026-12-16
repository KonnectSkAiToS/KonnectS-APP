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

// Stripe gives each webhook destination its own signing secret, and KonnectS needs two destinations
// (connected-account events and its own checkout events). So the saved value may hold several
// whsec_ secrets, one per line; an event is accepted if it matches any of them.
function extractWebhookSecrets(raw) {
  const found = [...new Set(cleanKey(raw).match(/whsec_(?:(?!whsec_)[A-Za-z0-9+/=])+/g) || [])];
  return found.length ? found : [cleanKey(raw)];
}

// Delivery is priced by the server, never taken from the app. Group delivery is the price with no
// confirmed neighbours yet, because the app cannot prove who joined.
const DELIVERY_PENCE = { individual: 499, group: 350 };
const MAX_BAG_ITEMS = 20;

// Builds the Stripe Checkout lines for a bag. All items must come from one seller, because one
// destination charge pays one connected account. Commission is on the items, not on delivery.
function bagCheckout({ items, buyerId, shipping }) {
  if (!Array.isArray(items) || items.length === 0) throw bagError('invalid-argument', 'Your bag is empty.');
  if (items.length > MAX_BAG_ITEMS) throw bagError('invalid-argument', `Pay for up to ${MAX_BAG_ITEMS} items at a time.`);
  const sellers = [...new Set(items.map(i => i.sellerId))];
  if (sellers.length > 1) {
    throw bagError('failed-precondition', 'Your bag has items from different sellers. Pay for one seller at a time: remove the other items, pay, then add them back.');
  }
  for (const i of items) {
    if (i.status !== 'available') throw bagError('failed-precondition', `"${i.title || 'An item'}" is no longer available.`);
    if (i.sellerId === buyerId) throw bagError('failed-precondition', 'You cannot buy your own item.');
  }
  const lines = items.map(i => {
    let pence;
    try { pence = priceToPence(i.price); } catch {
      throw bagError('failed-precondition', `"${i.title || 'An item'}" is free or under 30p, so it can't be paid by card. Arrange it with the seller in chat.`);
    }
    return { quantity: 1, price_data: { currency: 'gbp', unit_amount: pence, product_data: { name: String(i.title || 'KonnectS item').slice(0, 200) } } };
  });
  const itemsPence = lines.reduce((sum, l) => sum + l.price_data.unit_amount, 0);
  const method = shipping === 'group' ? 'group' : 'individual';
  const deliveryPence = DELIVERY_PENCE[method];
  lines.push({ quantity: 1, price_data: { currency: 'gbp', unit_amount: deliveryPence, product_data: { name: method === 'group' ? 'Group delivery' : 'Standard delivery' } } });
  return {
    sellerId: sellers[0], lines, itemsPence, deliveryPence, method,
    totalPence: itemsPence + deliveryPence,
    commissionPence: commissionPence(itemsPence),
  };
}

function bagError(code, message) {
  const err = new Error(message);
  err.bagCode = code;
  return err;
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

module.exports = { extractWebhookSecrets, bagCheckout, DELIVERY_PENCE, MAX_BAG_ITEMS, sellerCanBePaid, v2AccountParams, cleanKey, extractSecretKey, explainError, assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl, COMMISSION_RATE, commissionPence, priceToPence };

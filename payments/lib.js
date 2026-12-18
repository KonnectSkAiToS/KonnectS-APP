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

// Builds the Stripe Checkout lines for a bag. All items must come from one seller, because each order
// credits one seller's wallet. Commission is on the items, not on delivery.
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

// Whether Stripe can send money to this seller's connected account (transfers or charges on).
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

// ---------------------------------------------------------------------------
// Seller wallet (separate charges and transfers)
// ---------------------------------------------------------------------------
// Buyers pay KonnectS. The seller's share goes into their in-app wallet (wallets/{uid}), and they
// withdraw it to their bank once Stripe payouts are on. All amounts are whole pence, GBP.

// How long a sale stays "pending" before it can be withdrawn, as a stand-in for delivery confirmation
// (the app has no "item received" step yet). Gives the buyer time to report a problem first.
const SALE_HOLD_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// How one paid bag splits. The seller keeps the items and the delivery fee (they deliver), minus the
// 5% commission on the items: the same split the old destination charge paid out.
function saleSplit({ amountTotal, itemsPence, deliveryPence, commissionPence: fee }) {
  const gross = Number(amountTotal);
  if (!Number.isInteger(gross) || gross <= 0) throw new Error('Sale total must be positive pence.');
  const delivery = Number.isInteger(Number(deliveryPence)) && Number(deliveryPence) >= 0 ? Number(deliveryPence) : 0;
  const items = Number.isInteger(Number(itemsPence)) && Number(itemsPence) > 0 ? Number(itemsPence) : gross - delivery;
  const platformFee = Number.isInteger(Number(fee)) && Number(fee) >= 0 ? Number(fee) : commissionPence(items);
  const sellerNetAmount = gross - platformFee;
  if (sellerNetAmount <= 0) throw new Error('Seller share must be positive pence.');
  return { grossAmount: gross, itemsAmount: items, deliveryFee: delivery, platformFee, sellerNetAmount };
}

function saleAvailableAtMs(paidAtMs, holdDays = SALE_HOLD_DAYS) {
  const days = Number.isFinite(Number(holdDays)) && Number(holdDays) >= 0 ? Number(holdDays) : SALE_HOLD_DAYS;
  return paidAtMs + days * DAY_MS;
}

// Whether Stripe can send this seller money now (they finished onboarding and payouts are on).
function sellerCanWithdraw(payout) {
  return sellerCanBePaid(payout) && payout.payoutsEnabled === true;
}

// The wallet's balances for the current Stripe mode. Test-mode money never counts in live mode (and
// the other way round), so a wallet from the other mode reads as empty and is replaced on next write.
function walletBalances(data, livemode) {
  const same = !!data && (data.livemode === true) === (livemode === true);
  const n = v => (same && Number.isInteger(v) && v > 0 ? v : 0);
  return {
    sameMode: same,
    pendingBalance: n(data?.pendingBalance),
    availableBalance: n(data?.availableBalance),
    totalEarned: n(data?.totalEarned),
    totalWithdrawn: n(data?.totalWithdrawn),
    // HMRC tax reserve: held back from each sale, kept apart from availableBalance. The seller can
    // move it to available at any time (releaseTaxReserve).
    taxReserveBalance: n(data?.taxReserveBalance),
    // Running totals for the current UK tax year, used to estimate the tax each new sale adds.
    taxYear: same && typeof data?.taxYear === 'string' ? data.taxYear : null,
    taxYearGross: n(data?.taxYearGross),
    taxYearFees: n(data?.taxYearFees),
    withdrawalInProgress: same && typeof data?.withdrawalInProgress === 'string' ? data.withdrawalInProgress : null,
  };
}

// Which held sale credits are old enough to withdraw. credits: [{ id, amount, availableAtMs, livemode }].
function releasableCredits(credits, nowMs, livemode) {
  const ready = credits.filter(c => (c.livemode === true) === (livemode === true)
    && Number.isInteger(c.amount) && c.amount > 0 && Number.isFinite(c.availableAtMs) && c.availableAtMs <= nowMs);
  return { ids: ready.map(c => c.id), amount: ready.reduce((sum, c) => sum + c.amount, 0) };
}

// Stripe errors that prove no transfer was made, so the balance can safely go back to the seller.
// Anything else (network, Stripe outage) might have moved the money: keep the withdrawal open and
// check Stripe again on the next request instead of rolling back and risking a double payment.
function transferDefinitelyFailed(err) {
  return ['StripeInvalidRequestError', 'StripePermissionError', 'StripeCardError', 'StripeAuthenticationError'].includes(err?.type)
    || err?.konnectsConfig === true;
}

// What to tell a seller when a withdrawal could not be made.
function withdrawalErrorMessage(err) {
  if (err?.code === 'balance_insufficient' || /insufficient/i.test(err?.message || '')) {
    return 'Money from your recent sales is still clearing with the card company. Please try again in a few days.';
  }
  if (/payouts|transfers|capabilit/i.test(err?.message || '')) {
    return 'Stripe cannot send money to your account yet. Open payout setup and finish any missing details.';
  }
  return 'We could not send your money to your bank. Nothing was taken from your balance. Please try again later.';
}


// ---------------------------------------------------------------------------
// Shop & Drop errands. The customer pays the whole breakdown to KonnectS; the driver's share
// (everything but the platform fee) goes to their wallet like a sale. The fee formula is repeated
// in konnects/src/features/errands/model.ts and firestore.rules: change all three together.
// ---------------------------------------------------------------------------
const { restrictedItemMatch } = require('./restrictedItems');
const ERRAND_FEE_PERCENT = 5;
const ERRAND_LIMITS = { items: 50000, travel: 5000, block: 5000, blocks: 8, commission: 5000 };

function errandPlatformFee(servicePence) {
  return Math.floor((servicePence * ERRAND_FEE_PERCENT + 50) / 100);
}

const wholeIn = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

/** Stripe line items and the split for an errand order the buyer is about to pay. Throws with .bagCode. */
function errandCheckout({ order, buyerId }) {
  if (!order || order.buyerId !== buyerId) throw bagError('permission-denied', 'This is not your order.');
  if (order.payment?.status === 'paid' || order.status === 'paid' || order.status === 'delivered') {
    throw bagError('failed-precondition', 'This order is already paid.');
  }
  if (order.status !== 'awaiting_payment') throw bagError('failed-precondition', 'Your driver has not uploaded the receipt yet.');
  // Age-restricted and banned goods: a driver can't run a Challenge 25 check (restrictedItems.js).
  const items = Array.isArray(order.items) ? order.items : [];
  const banned = restrictedItemMatch(...items.flatMap(i => [i?.name, i?.note]), order.notes);
  if (banned) throw bagError('failed-precondition', `${banned.label} can't be bought through Shop & Drop ("${banned.term}"). Contact support to cancel this order.`);
  if (typeof order.driverId !== 'string' || !order.driverId || order.driverId === buyerId) throw bagError('failed-precondition', 'This order has no driver.');
  const q = order.quote || {};
  const itemsTotal = order.itemsTotalPence;
  if (!wholeIn(itemsTotal, 0, ERRAND_LIMITS.items) ||
      !wholeIn(q.travelAllowancePence, 0, ERRAND_LIMITS.travel) ||
      !wholeIn(q.timeBlockPence, 0, ERRAND_LIMITS.block) ||
      !wholeIn(q.timeBlocks, 1, ERRAND_LIMITS.blocks) ||
      !wholeIn(q.driverCommissionPence, 0, ERRAND_LIMITS.commission)) {
    throw bagError('failed-precondition', 'This order has prices we cannot charge. Ask your driver to check the receipt total.');
  }
  const timeBlockFee = q.timeBlockPence * q.timeBlocks;
  const service = q.travelAllowancePence + timeBlockFee + q.driverCommissionPence;
  // Recomputed here, never taken from the order.
  const platformFee = errandPlatformFee(service);
  const total = itemsTotal + service + platformFee;
  if (total < 30) throw bagError('failed-precondition', 'Card payments must be at least 30p. Settle this one with your driver.');
  const line = (name, pence) => ({ quantity: 1, price_data: { currency: 'gbp', unit_amount: pence, product_data: { name } } });
  const lines = [];
  if (itemsTotal > 0) lines.push(line(`Shopping at ${String(order.store?.name || 'the store').slice(0, 120)} (receipt total)`, itemsTotal));
  if (q.travelAllowancePence > 0) lines.push(line('Travel allowance', q.travelAllowancePence));
  if (timeBlockFee > 0) lines.push(line(`Driver time (${q.timeBlocks} × 30 min)`, timeBlockFee));
  if (q.driverCommissionPence > 0) lines.push(line('Driver commission', q.driverCommissionPence));
  if (platformFee > 0) lines.push(line('KonnectS service fee', platformFee));
  return {
    lines, driverId: order.driverId,
    breakdown: { itemsTotal, travelAllowance: q.travelAllowancePence, timeBlockFee, driverCommission: q.driverCommissionPence, platformFee, totalCharge: total },
    totalPence: total, platformFeePence: platformFee, driverNetPence: total - platformFee,
  };
}


// ---------------------------------------------------------------------------
// Checkout and refund safety
// ---------------------------------------------------------------------------

// Stripe Checkout sessions last 24 hours by default, which leaves a long window for two buyers to
// pay for the same one-off item. Bag sessions expire 30 to 45 minutes after they are made instead
// (Stripe's minimum is 30). The 15-minute bucket goes into the idempotency key, so a retry inside the
// bucket gets the same session and a later attempt gets a fresh one.
const CHECKOUT_BUCKET_MS = 15 * 60 * 1000;
function checkoutExpiry(nowMs) {
  const bucket = Math.floor(nowMs / CHECKOUT_BUCKET_MS);
  return { bucket, expiresAt: Math.floor(((bucket + 3) * CHECKOUT_BUCKET_MS) / 1000) };
}

// Item ids a paid session can no longer have: another order already sold them, or the seller took
// them down or marked them sold. Such a payment is refunded, never credited to the seller.
const GONE_STATUSES = ['sold', 'delivered', 'deleted', 'hidden'];
function saleConflicts(items, sessionId) {
  return items
    .filter(i => !i || (i.soldOrderId ? i.soldOrderId !== sessionId : GONE_STATUSES.includes(i.status)))
    .map(i => (i && i.id) || null);
}

// What a full refund of a sale does to the seller's wallet. A credit still on hold is taken back
// from pending (and its tax hold from the reserve, as far as the reserve still holds it). A credit
// the seller could already withdraw is not touched here: it needs a person to review it.
function refundReversal({ credit, holdPence, wallet, sellerNetAmount }) {
  if (!credit) return { action: 'none' };
  if (credit.reversed) return { action: 'already' };
  if (credit.released) return { action: 'review', reason: 'credit_already_available' };
  const amount = Number.isInteger(credit.amount) && credit.amount > 0 ? credit.amount : 0;
  const hold = Number.isInteger(holdPence) && holdPence > 0 ? holdPence : 0;
  return {
    action: 'reverse',
    wallet: {
      ...wallet,
      pendingBalance: Math.max(0, wallet.pendingBalance - amount),
      taxReserveBalance: Math.max(0, wallet.taxReserveBalance - hold),
      totalEarned: Math.max(0, wallet.totalEarned - (Number.isInteger(sellerNetAmount) ? sellerNetAmount : amount + hold)),
    },
  };
}

module.exports = { errandCheckout, errandPlatformFee, ERRAND_FEE_PERCENT, checkoutExpiry, saleConflicts, refundReversal, GONE_STATUSES, saleSplit, saleAvailableAtMs, SALE_HOLD_DAYS, sellerCanWithdraw, walletBalances, releasableCredits, transferDefinitelyFailed, withdrawalErrorMessage, extractWebhookSecrets, bagCheckout, DELIVERY_PENCE, MAX_BAG_ITEMS, sellerCanBePaid, v2AccountParams, cleanKey, extractSecretKey, explainError, assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl, COMMISSION_RATE, commissionPence, priceToPence };

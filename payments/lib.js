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
function bagCheckout({ items, buyerId, shipping, nowMs, launchStart }) {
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
  const fee = commissionPence(itemsPence, nowMs, launchStart);
  return {
    sellerId: sellers[0], lines, itemsPence, deliveryPence, method,
    totalPence: itemsPence + deliveryPence,
    commissionPence: fee,
    commissionRate: commissionRateAt(nowMs, launchStart),
    launchWindowEnd: launchWindow(launchStart).endDate,
    sellerNetPence: itemsPence + deliveryPence - fee,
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

// KonnectS commission. Advertised launch offer: 0% commission for the first
// two months. Standard rate after that window: 5% of the sale/fare price
// (Kamalesh, 2026-12-15), on marketplace items (not delivery) and on rides.
//
// The window is dated config, not a forever 0%: LAUNCH_START_DATE
// (payments/index.js parameter; VITE_LAUNCH_START_DATE in the app) is the
// launch start date, YYYY-MM-DD, and 0% runs until that date + 2 calendar
// months (exclusive, UTC). Safe default below is the advertised launch date,
// 2026-12-17, so 0% runs through 2027-02-16 and 5% applies from
// 2027-02-17. Kamal must confirm the exact start date before merge/deploy:
// if launch slips, set both config values to the real start date first.
// An unset/invalid value falls back to the default date (never to charging
// 5% inside the advertised window, and never to 0% forever). Sales before
// the start date are also 0%: nobody is charged commission before the
// advertised window has even ended.
const DEFAULT_LAUNCH_START_DATE = '2026-12-17';
const COMMISSION_RATE = 0.05; // standard rate after the launch window
const LAUNCH_COMMISSION_RATE = 0;

function parseLaunchStartDate(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const ms = Date.UTC(y, mo - 1, d);
    const back = new Date(ms);
    if (back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d) {
      return { date: text, startMs: ms };
    }
  }
  const [y, mo, d] = DEFAULT_LAUNCH_START_DATE.split('-').map(Number);
  return { date: DEFAULT_LAUNCH_START_DATE, startMs: Date.UTC(y, mo - 1, d) };
}

function addCalendarMonthsUtc(startMs, months) {
  const start = new Date(startMs);
  const day = start.getUTCDate();
  const target = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day, lastDay));
}

function launchWindow(launchStart) {
  const { date, startMs } = parseLaunchStartDate(launchStart);
  const endMs = addCalendarMonthsUtc(startMs, 2);
  return { startDate: date, startMs, endMs, endDate: new Date(endMs).toISOString().slice(0, 10) };
}

function commissionRateAt(nowMs, launchStart) {
  const now = Number.isFinite(Number(nowMs)) && nowMs != null ? Number(nowMs) : Date.now();
  return now < launchWindow(launchStart).endMs ? LAUNCH_COMMISSION_RATE : COMMISSION_RATE;
}

function commissionPence(amountPence, nowMs, launchStart) {
  if (!Number.isInteger(amountPence) || amountPence <= 0) throw new Error('Amount must be positive pence.');
  return Math.round(amountPence * commissionRateAt(nowMs, launchStart));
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

// How one paid bag splits. The seller keeps the items and the delivery fee (they deliver), minus
// commission on the items (0% in the launch window, 5% after). The fee recorded
// in the Checkout metadata at payment time wins, so a sale paid inside the
// window is never re-charged because the webhook landed after it ended.
function saleSplit({ amountTotal, itemsPence, deliveryPence, commissionPence: fee, nowMs, launchStart }) {
  const gross = Number(amountTotal);
  if (!Number.isInteger(gross) || gross <= 0) throw new Error('Sale total must be positive pence.');
  const delivery = Number.isInteger(Number(deliveryPence)) && Number(deliveryPence) >= 0 ? Number(deliveryPence) : 0;
  const items = Number.isInteger(Number(itemsPence)) && Number(itemsPence) > 0 ? Number(itemsPence) : gross - delivery;
  const platformFee = Number.isInteger(Number(fee)) && Number(fee) >= 0 ? Number(fee) : commissionPence(items, nowMs, launchStart);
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

// ---------------------------------------------------------------------------
// Ride payments. The rider pays the minimum fare shown in the app as soon as
// a driver accepts, so payment is linked before the trip. After arrival the
// driver may request extra for a diversion (capped at the fare and at £50):
// the rider accepts and pays it in full, or rejects and pays half (50/50,
// driver absorbs the rest). Rejecting never refunds the base fare.
// Ride commission follows the same dated launch window as the marketplace:
// 0% for the first two months (driver keeps the whole fare, KonnectS carries
// the Stripe fee), then the standard 5%.
const RIDE_EXTRA_CAP_PENCE = 5000;
function rideError(code, message) { const e = new Error(message); e.rideCode = code; return e; }
function rideCheckout({ ride, rideId, riderId, kind, nowMs, launchStart }) {
  if (!ride) throw rideError('not-found', 'That ride no longer exists.');
  if (ride.riderId !== riderId) throw rideError('permission-denied', 'Only the rider can pay for this ride.');
  if (!ride.driverId || ride.driverId === riderId) throw rideError('failed-precondition', 'A driver must accept first.');
  // Seam for driver-set per-mile pricing (vehicle onboarding): minimum at
  // accept is per-mile x distance when both are on the ride, else estimate.
  const fare = (Number.isInteger(ride.driverPerMilePence) && ride.driverPerMilePence > 0
    && typeof ride.tripDistanceMiles === 'number' && ride.tripDistanceMiles > 0)
    ? Math.round(ride.driverPerMilePence * ride.tripDistanceMiles)
    : ride.fareEstimatePence;
  if (!Number.isInteger(fare) || fare < 30 || fare > 100000) throw rideError('failed-precondition', 'This fare cannot be paid by card.');
  if (kind === 'base') {
    if (ride.paymentStatus === 'paid') throw rideError('failed-precondition', 'This ride is already paid.');
    if (!['accepted', 'driver_arriving', 'in_progress', 'completed'].includes(ride.status)) {
      throw rideError('failed-precondition', 'This ride cannot be paid now.');
    }
    const fee = commissionPence(fare, nowMs, launchStart);
    return { amountPence: fare, commissionPence: fee, driverNetPence: fare - fee, label: 'KonnectS ride fare' };
  }
  if (kind === 'extra_full' || kind === 'extra_half') {
    if (ride.status !== 'completed') throw rideError('failed-precondition', 'Extra can only be paid after arrival.');
    if (ride.paymentStatus !== 'paid') throw rideError('failed-precondition', 'Pay the ride fare first.');
    if (ride.extraStatus !== 'requested') throw rideError('failed-precondition', 'No extra payment is waiting on this ride.');
    const extra = ride.extraAmountPence;
    if (!Number.isInteger(extra) || extra <= 0 || extra > Math.min(fare, RIDE_EXTRA_CAP_PENCE)) {
      throw rideError('failed-precondition', 'That extra amount is not valid.');
    }
    const amountPence = kind === 'extra_full' ? extra : Math.ceil(extra / 2);
    if (amountPence < 30) throw rideError('failed-precondition', 'That amount is below the card minimum.');
    const fee = commissionPence(amountPence, nowMs, launchStart);
    return { amountPence, commissionPence: fee, driverNetPence: amountPence - fee, label: kind === 'extra_full' ? 'KonnectS ride extra (diversion)' : 'KonnectS ride extra — 50/50 share' };
  }
  throw rideError('invalid-argument', 'Unknown ride payment.');
}

module.exports = { rideCheckout, RIDE_EXTRA_CAP_PENCE, checkoutExpiry, saleConflicts, refundReversal, GONE_STATUSES, saleSplit, saleAvailableAtMs, SALE_HOLD_DAYS, sellerCanWithdraw, walletBalances, releasableCredits, transferDefinitelyFailed, withdrawalErrorMessage, extractWebhookSecrets, bagCheckout, DELIVERY_PENCE, MAX_BAG_ITEMS, sellerCanBePaid, v2AccountParams, cleanKey, extractSecretKey, explainError, assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl, COMMISSION_RATE, LAUNCH_COMMISSION_RATE, DEFAULT_LAUNCH_START_DATE, parseLaunchStartDate, launchWindow, commissionRateAt, commissionPence, priceToPence };

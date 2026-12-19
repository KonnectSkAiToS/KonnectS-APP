// KonnectS payment server: Stripe Connect onboarding for workers (step 1 and 2 of the payments plan).
// Deploy: see payments/README.md. Secrets live in Google Secret Manager, never in this repo.
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret, defineString, defineBoolean } = require('firebase-functions/params');
const { logger } = require('firebase-functions');
const admin = require('firebase-admin');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const Stripe = require('stripe');
const { getStorage } = require('firebase-admin/storage');
const crypto = require('node:crypto');
const tax = require('./taxCalculator');
const taxArchive = require('./taxArchive');
const { checkoutExpiry, saleConflicts, refundReversal, saleSplit, saleAvailableAtMs, sellerCanWithdraw, walletBalances, releasableCredits, transferDefinitelyFailed, withdrawalErrorMessage, v2AccountParams, extractSecretKey, extractWebhookSecrets, bagCheckout, canCancelOrder, errandCheckout, rideCheckout, cashRideSettlement, applyCommissionDebit, offsetCommissionDue, rideReceiptSplit, checkoutPaymentConfig, explainError, assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl } = require('./lib');

// Seller verification gate (ID, right to work, admin approval, bank), owned by payments/compliance.js.
// If that file is missing, withdrawals are refused (fail closed), never let through.
let compliance = null;
try { compliance = require('./compliance'); } catch (err) { if (err?.code !== 'MODULE_NOT_FOUND') throw err; }

admin.initializeApp();
// Same named database the app uses (see firebase.json).
const db = getFirestore('ai-studio-konnects-87071890-8411-47d0-a7f8-ca5231d684c3');

const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_WEBHOOK_SECRET = defineSecret('STRIPE_WEBHOOK_SECRET');
const ALLOW_LIVE_PAYMENTS = defineBoolean('ALLOW_LIVE_PAYMENTS', { default: false });
// Days a sale stays pending before the seller can withdraw it (see lib.js SALE_HOLD_DAYS). 0 = straight away.
const SALE_HOLD_DAYS = defineString('SALE_HOLD_DAYS', { default: '7' });
// Advertised 0% commission for the first two months: launch start date
// (YYYY-MM-DD); 0% until start + 2 calendar months, then standard 5%.
// Default is the advertised launch date. Kamal must confirm the exact start
// date before deploy and set this (and the app's VITE_LAUNCH_START_DATE) to
// the real date if launch slips. See commission config in lib.js.
const LAUNCH_START_DATE = defineString('LAUNCH_START_DATE', { default: '2026-12-17' });
const APP_ORIGINS = defineString('APP_ORIGINS', { default: 'https://konnects.uk,https://konnects1.web.app,https://konnects1.firebaseapp.com' });

const opts = { region: 'europe-west2', secrets: [STRIPE_SECRET_KEY], maxInstances: 5 };

// Wraps every app-facing function: logs the real error, and sends the app a reason it can show
// instead of a bare "internal".
function callable(name, handler) {
  return onCall(opts, async req => {
    try {
      return await handler(req);
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      logger.error(`${name} failed`, { uid: req.auth?.uid, type: err?.type, code: err?.code, message: err?.message });
      const known = explainError(err);
      if (known) throw new HttpsError(known.code, known.message);
      throw new HttpsError('internal', `Payment server error in ${name}. Check the function logs.`);
    }
  });
}

let stripeClient = null;
function stripe() {
  if (!stripeClient) {
    const key = extractSecretKey(STRIPE_SECRET_KEY.value());
    const mode = assertKeyAllowed(key, ALLOW_LIVE_PAYMENTS.value());
    stripeClient = new Stripe(key, { maxNetworkRetries: 2, appInfo: { name: 'KonnectS' } });
    stripeClient.__mode = mode;
  }
  return stripeClient;
}

// A payout record made with test keys is useless once live keys are in (and the other way round):
// the Stripe account it points at does not exist in the other mode. Treat it as "not set up".
function sameMode(data) {
  return !!data?.stripeAccountId && (data.livemode === true) === (stripe().__mode === 'live');
}

function allowedOrigins() {
  const list = APP_ORIGINS.value().split(',').map(s => s.trim()).filter(Boolean);
  // Local development is only allowed while on test keys.
  if (stripe().__mode === 'test') list.push('http://localhost:3000');
  return list;
}

// Server-only record of each worker's Stripe account. Firestore rules let the worker read their own
// doc and let nobody write it, so the app can never fake "payouts enabled".
const payoutDoc = uid => db.doc(`payout_accounts/${uid}`);

async function requireWorker(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'Create an account to get paid.');
  }
  const user = await db.doc(`users/${req.auth.uid}`).get();
  if (!user.exists) throw new HttpsError('failed-precondition', 'Finish setting up your profile first.');
  const u = user.data();
  if (u.moderationStatus === 'temp_blocked' || u.moderationStatus === 'perm_blocked') {
    throw new HttpsError('permission-denied', 'This account is blocked.');
  }
  if (u.isWorker !== true && u.isWorkerMode !== true) {
    throw new HttpsError('failed-precondition', 'Switch to worker mode to set up payouts.');
  }
  return u;
}

async function saveStatus(uid, account) {
  const status = payoutStatusFromAccount(account);
  const batch = db.batch();
  batch.set(payoutDoc(uid), {
    ...status,
    livemode: account.livemode === true,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  // Withdrawal gate (compliance.js): mirror "bank linked" onto the seller's compliance record.
  if (typeof compliance?.stripeAccountLinked === 'function') {
    batch.set(db.doc(`users/${uid}/compliance/verification`), {
      stripeAccountLinked: compliance.stripeAccountLinked(status),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
  await batch.commit();
}

// Creates (once) a Stripe Express account for the signed-in worker and returns a one-time link to
// Stripe's hosted onboarding, where the worker gives ID and bank details to Stripe, not to KonnectS.
exports.createPayoutOnboardingLink = callable('createPayoutOnboardingLink', async req => {
  const profile = await requireWorker(req);
  const uid = req.auth.uid;
  const s = stripe();

  // A transaction so a double tap cannot create two Stripe accounts for one worker.
  const account = await db.runTransaction(async tx => {
    const snap = await tx.get(payoutDoc(uid));
    if (snap.exists && sameMode(snap.data())) {
      return { id: snap.data().stripeAccountId, api: snap.data().accountsApi || 'v1' };
    }
    // Stripe Accounts v2 (POST /v2/core/accounts): Stripe no longer lets new platforms create v1 accounts.
    const account = await s.v2.core.accounts.create(
      v2AccountParams({ uid, email: req.auth.token.email, name: profile.fullName || profile.username }),
      { idempotencyKey: `konnects-connect-account-v2-${s.__mode}-${uid}` },
    );
    tx.set(payoutDoc(uid), {
      stripeAccountId: account.id,
      accountsApi: 'v2',
      status: 'onboarding',
      chargesEnabled: false,
      transfersEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      requirementsDue: 0,
      livemode: account.livemode === true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { id: account.id, api: 'v2' };
  });

  const origins = allowedOrigins();
  const back = safeReturnUrl(req.data?.returnUrl, origins, origins[0] + '/');
  const refresh_url = `${back}?payouts=refresh`;
  const return_url = `${back}?payouts=done`;
  // Accounts made before the move to v2 keep using v1 links.
  const link = account.api === 'v2'
    ? await s.v2.core.accountLinks.create({
      account: account.id,
      use_case: { type: 'account_onboarding', account_onboarding: { refresh_url, return_url } },
    })
    : await s.accountLinks.create({ account: account.id, type: 'account_onboarding', refresh_url, return_url });
  return { url: link.url };
});

// Called when the worker comes back from Stripe, so the app shows the new status straight away
// (the webhook below also keeps it in sync, but may arrive a few seconds later).
exports.refreshPayoutStatus = callable('refreshPayoutStatus', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const snap = await payoutDoc(req.auth.uid).get();
  if (!snap.exists || !snap.data().stripeAccountId) return { status: 'none' };
  if (!sameMode(snap.data())) {
    // Left over from the other mode (e.g. test data after going live): clear it so the worker sets up again.
    await payoutDoc(req.auth.uid).delete();
    return { status: 'none' };
  }
  const account = await stripe().accounts.retrieve(snap.data().stripeAccountId);
  await saveStatus(req.auth.uid, account);
  return payoutStatusFromAccount(account);
});

// A short-lived link to the worker's Stripe Express dashboard (payout history, bank details).
exports.createPayoutDashboardLink = callable('createPayoutDashboardLink', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const snap = await payoutDoc(req.auth.uid).get();
  if (!snap.exists || !sameMode(snap.data()) || !snap.data().detailsSubmitted) {
    throw new HttpsError('failed-precondition', 'Finish payout setup first.');
  }
  const link = await stripe().accounts.createLoginLink(snap.data().stripeAccountId);
  return { url: link.url };
});


// Buyer pays for a marketplace bag (or one item). Separate charges and transfers: the card payment is
// made to KonnectS's own Stripe account, whether or not the seller has linked a bank yet. The webhook
// then credits the seller's in-app wallet with their share (items + delivery, minus commission on
// the items: 0% in the launch window, 5% after), and the seller withdraws it with requestSellerWithdrawal.
// Prices and delivery come from Firestore and the server, never from the app.
exports.createCheckoutSession = callable('createCheckoutSession', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'Create an account to buy.');
  }
  const raw = Array.isArray(req.data?.itemIds) ? req.data.itemIds : (req.data?.itemId ? [req.data.itemId] : []);
  const itemIds = [...new Set(raw.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)))].sort();
  if (itemIds.length === 0 || itemIds.length !== raw.length) throw new HttpsError('invalid-argument', 'Missing or invalid items.');
  const snaps = await db.getAll(...itemIds.map(id => db.doc(`items/${id}`)));
  const missing = snaps.find(snap => !snap.exists);
  if (missing) throw new HttpsError('not-found', 'An item in your bag no longer exists.');
  const items = snaps.map(snap => ({ id: snap.id, ...snap.data() }));

  let bag;
  try { bag = bagCheckout({ items, buyerId: req.auth.uid, shipping: req.data?.shipping, launchStart: LAUNCH_START_DATE.value() }); }
  catch (err) { if (err.bagCode) throw new HttpsError(err.bagCode, err.message); throw err; }

  const origins = allowedOrigins();
  const back = safeReturnUrl(req.data?.returnUrl, origins, origins[0] + '/');
  const meta = {
    itemIds: itemIds.join(','), buyerId: req.auth.uid, sellerId: bag.sellerId,
    itemsPence: String(bag.itemsPence), deliveryPence: String(bag.deliveryPence),
    commissionPence: String(bag.commissionPence), commissionRate: String(bag.commissionRate), delivery: bag.method,
    fulfilment: bag.method === 'collect' ? 'collection' : 'delivery',
  };
  // One transfer group per bag, so the seller's later withdrawal can be traced back to the sale.
  const transferGroup = `bag_${req.auth.uid}_${itemIds.join('.')}`.slice(0, 200);
  const expiry = checkoutExpiry(Date.now());
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    ...checkoutPaymentConfig(),
    expires_at: expiry.expiresAt,
    line_items: bag.lines,
    payment_intent_data: { transfer_group: transferGroup, metadata: meta },
    metadata: meta,
    success_url: `${back}?checkout=done`,
    cancel_url: `${back}?checkout=cancelled`,
  }, { idempotencyKey: `konnects-bag-${expiry.bucket}-${req.auth.uid}-${itemIds.join('.')}-${bag.method}-${bag.totalPence}`.slice(0, 255) });
  return { url: session.url };
});

// Shop & Drop: the customer pays the errand's whole breakdown (receipt total, travel allowance, time,
// driver commission, KonnectS fee) to KonnectS's own Stripe account, the same platform-held model as
// bags. The webhook (recordErrandPayment) marks the order paid and credits the driver's wallet.
// Every price comes from Firestore and is recomputed here (payments/lib.js errandCheckout).
exports.createErrandCheckoutSession = callable('createErrandCheckoutSession', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'Create an account to pay.');
  }
  const orderId = req.data?.orderId;
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(orderId)) throw new HttpsError('invalid-argument', 'Missing or invalid order.');
  const snap = await db.doc(`errand_orders/${orderId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'This order no longer exists.');
  let c;
  try { c = errandCheckout({ order: snap.data(), buyerId: req.auth.uid }); }
  catch (err) { if (err.bagCode) throw new HttpsError(err.bagCode, err.message); throw err; }

  const origins = allowedOrigins();
  const back = safeReturnUrl(req.data?.returnUrl, origins, origins[0] + '/');
  const meta = {
    kind: 'errand', orderId, buyerId: req.auth.uid, driverId: c.driverId,
    totalPence: String(c.totalPence), platformFeePence: String(c.platformFeePence), driverNetPence: String(c.driverNetPence),
  };
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: c.lines,
    payment_intent_data: { transfer_group: `errand_${orderId}`, metadata: meta },
    metadata: meta,
    success_url: `${back}?checkout=done`,
    cancel_url: `${back}?checkout=cancelled`,
  // The key changes with the amount, so a corrected receipt total gets a fresh session.
  }, { idempotencyKey: `konnects-errand-${orderId}-${c.totalPence}` });
  return { url: session.url };
});

// Records a paid errand once: order marked paid, the driver's share credited to their wallet as a
// held credit (released and withdrawn exactly like a sale). Keyed on the Checkout Session id.
async function recordErrandPayment(s) {
  const m = s.metadata || {};
  if (s.payment_status !== 'paid' || !m.orderId || !m.driverId || !m.buyerId) return;
  const livemode = s.livemode === true;
  const gross = Number(s.amount_total);
  const platformFee = Number(m.platformFeePence);
  if (!Number.isInteger(gross) || gross <= 0 || !Number.isInteger(platformFee) || platformFee < 0 || platformFee >= gross) {
    logger.error('Errand payment with an unexpected amount', { session: s.id, gross, platformFee });
    return;
  }
  const driverNet = gross - platformFee;
  const orderRef = db.doc(`errand_orders/${m.orderId}`);
  const walletRef = walletDoc(m.driverId);
  const creditRef = walletRef.collection('transactions').doc(`errand_${s.id}`);
  const nowMs = Date.now();
  await db.runTransaction(async tx => {
    const [credit, wallet, payout, order] = await Promise.all([tx.get(creditRef), tx.get(walletRef), tx.get(payoutDoc(m.driverId)), tx.get(orderRef)]);
    if (credit.exists) return; // already recorded
    if (!order.exists || order.data().driverId !== m.driverId || order.data().buyerId !== m.buyerId) {
      logger.error('Errand payment does not match its order', { session: s.id, orderId: m.orderId });
      return;
    }
    const p = payout.exists && (payout.data().livemode === true) === livemode ? payout.data() : null;
    const hasBank = sellerCanWithdraw(p);
    const w = walletBalances(wallet.data(), livemode);
    const o = order.data();
    tx.update(orderRef, {
      payment: {
        status: 'paid', totalPence: gross, platformFeePence: platformFee, driverNetPence: driverNet,
        sessionId: s.id, paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || null,
        livemode, paidAt: FieldValue.serverTimestamp(),
      },
      // A driver who already marked it delivered keeps "delivered".
      ...(o.status === 'awaiting_payment' ? { status: 'paid' } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.create(creditRef, {
      type: 'sale_credit', orderKind: 'errand', orderId: m.orderId, sessionId: s.id, amount: driverNet, currency: 'gbp',
      status: hasBank ? 'held' : 'held_no_bank', released: false,
      availableAt: Timestamp.fromMillis(saleAvailableAtMs(nowMs, Number(SALE_HOLD_DAYS.value()))),
      livemode, createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(walletRef, walletFields({
      ...w,
      pendingBalance: w.pendingBalance + driverNet,
      totalEarned: w.totalEarned + driverNet,
    }, livemode), { merge: true });
  });
}

// Records a paid bag once: the order, the items as sold, and the seller's share as a held credit in
// their wallet. A transaction keyed on the Checkout Session id, so a webhook Stripe sends twice (or
// both completed and async_payment_succeeded) is only counted once.
async function recordSale(s) {
  const m = s.metadata || {};
  // Bags carry itemIds; sessions made before bags carry a single itemId.
  const itemIds = (m.itemIds || m.itemId || '').split(',').filter(Boolean);
  if (s.payment_status !== 'paid' || !itemIds.length || !m.buyerId || !m.sellerId) return;
  const livemode = s.livemode === true;
  const split = saleSplit({
    amountTotal: s.amount_total, itemsPence: Number(m.itemsPence), deliveryPence: Number(m.deliveryPence), commissionPence: Number(m.commissionPence),
  });
  const orderRef = db.doc(`orders/${s.id}`);
  const walletRef = walletDoc(m.sellerId);
  const creditRef = walletRef.collection('transactions').doc(`sale_${s.id}`);
  const nowMs = Date.now();
  const outcome = await db.runTransaction(async tx => {
    const itemRefs = itemIds.map(id => db.doc(`items/${id}`));
    const [credit, wallet, payout, order, ...itemSnaps] = await Promise.all([
      tx.get(creditRef), tx.get(walletRef), tx.get(payoutDoc(m.sellerId)), tx.get(orderRef), ...itemRefs.map(r => tx.get(r)),
    ]);
    if (credit.exists) return { refundDue: order.exists && order.data().status === 'refund_due' }; // already recorded
    // Two buyers can pay for the same one-off item before either payment lands. The later payment
    // (or one for an item the seller took down) is refunded in full and never reaches the wallet.
    const conflicts = saleConflicts(itemSnaps.map(snap => (snap.exists ? { id: snap.id, ...snap.data() } : null)), s.id);
    if (conflicts.length) {
      tx.set(orderRef, {
        itemIds, itemId: itemIds[0], buyerId: m.buyerId, sellerId: m.sellerId, amountPence: s.amount_total, grossAmount: s.amount_total,
        currency: 'gbp', paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || null,
        status: 'refund_due', refundReason: 'item_no_longer_available', conflictItemIds: conflicts.filter(Boolean), livemode,
        createdAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      // Marks the session as handled, so a repeated webhook does not run this again. Not a sale_credit,
      // so it never moves money between balances.
      tx.create(creditRef, { type: 'sale_refunded_unavailable', orderId: s.id, amount: 0, released: true, livemode, createdAt: FieldValue.serverTimestamp() });
      return { refundDue: true };
    }
    const p = payout.exists && (payout.data().livemode === true) === livemode ? payout.data() : null;
    const hasBank = sellerCanWithdraw(p);
    const w = walletBalances(wallet.data(), livemode);
    // HMRC reserve: hold back the extra tax this sale adds to the seller's tax year so far.
    const taxYear = tax.taxYearFor(new Date(nowMs));
    const sameYear = w.taxYear === taxYear;
    const ytdGross = sameYear ? w.taxYearGross : 0;
    const ytdFees = sameYear ? w.taxYearFees : 0;
    const hold = tax.TAX_YEARS[taxYear]
      ? tax.splitSale({ grossPence: split.grossAmount, platformFeePence: split.platformFee, ytdGrossPence: ytdGross, ytdFeesPence: ytdFees, taxYear }).estimatedTaxHold
      : 0;
    const netWithdrawableAmount = split.sellerNetAmount - hold;
    const month = new Date(nowMs).toISOString().slice(0, 7);
    tx.set(orderRef, {
      itemIds, itemId: itemIds[0], buyerId: m.buyerId, sellerId: m.sellerId,
      // Older field names, kept for anything that already reads them.
      amountPence: split.grossAmount, itemsPence: split.itemsAmount, deliveryPence: split.deliveryFee, commissionPence: split.platformFee,
      grossAmount: split.grossAmount, deliveryFee: split.deliveryFee, platformFee: split.platformFee, sellerNetAmount: split.sellerNetAmount,
      estimatedTaxHold: hold, netWithdrawableAmount, taxYear,
      currency: 'gbp', delivery: m.delivery || null,
      fulfilmentMethod: m.fulfilment === 'collection' ? 'collection' : 'delivery', fulfilmentStatus: 'paid',
      chargeModel: 'separate_charges_and_transfers',
      paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || null,
      payoutStatus: hasBank ? 'held' : 'held_pending_onboarding',
      status: 'paid', livemode,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    for (const id of itemIds) {
      tx.set(db.doc(`items/${id}`), { status: 'sold', soldOrderId: s.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    // QR handover codes: private docs, pickup readable only by seller,
    // delivery/collection only by buyer (firestore.rules order_codes).
    for (const [side, ownerUid] of [['pickup', m.sellerId], ['delivery', m.buyerId]]) {
      tx.set(db.doc(`order_codes/${s.id}_${side}`), {
        orderId: s.id, side, ownerUid, code: crypto.randomBytes(24).toString('hex'),
        createdAt: FieldValue.serverTimestamp(),
      }, { merge: false });
    }
    if (hold > 0) {
      tx.create(walletRef.collection('transactions').doc(`taxhold_${s.id}`), {
        type: 'tax_reserve_hold', orderId: s.id, amount: hold, currency: 'gbp', taxYear, livemode, createdAt: FieldValue.serverTimestamp(),
      });
    }
    // KonnectS's own income (the platform fee), by month, for the Corporation Tax and VAT summary.
    if (livemode) {
      tx.set(db.doc(`company_tax_ledger/${month}`), {
        orders: FieldValue.increment(1), grossSalesPence: FieldValue.increment(split.grossAmount),
        platformFeePence: FieldValue.increment(split.platformFee), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    tx.create(creditRef, {
      type: 'sale_credit', orderId: s.id, amount: netWithdrawableAmount, currency: 'gbp',
      status: hasBank ? 'held' : 'held_no_bank', released: false,
      availableAt: Timestamp.fromMillis(saleAvailableAtMs(nowMs, Number(SALE_HOLD_DAYS.value()))),
      livemode, createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(walletRef, walletFields({
      ...w,
      pendingBalance: w.pendingBalance + netWithdrawableAmount,
      taxReserveBalance: w.taxReserveBalance + hold,
      totalEarned: w.totalEarned + split.sellerNetAmount,
      taxYear, taxYearGross: ytdGross + split.grossAmount, taxYearFees: ytdFees + split.platformFee,
    }, livemode), { merge: true });
    return { refundDue: false };
  });
  if (outcome?.refundDue) await refundUnavailableSale(s);
}

// Refunds a payment for items that were already gone. Idempotent: Stripe returns the same refund for
// the same key, so a webhook retry after a failure here simply tries again.
async function refundUnavailableSale(s) {
  const paymentIntent = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id;
  if (!paymentIntent) throw new Error(`Session ${s.id} has no payment intent to refund`);
  const refund = await stripe().refunds.create(
    { payment_intent: paymentIntent, reason: 'requested_by_customer', metadata: { orderId: s.id, why: 'item_no_longer_available' } },
    { idempotencyKey: `konnects-refund-unavailable-${s.id}` },
  );
  await db.doc(`orders/${s.id}`).set({ status: 'refunded', refundId: refund.id, refundedAt: FieldValue.serverTimestamp() }, { merge: true });
  logger.warn('Refunded a payment for an item that was no longer available', { orderId: s.id });
}

// Buyer cancels a wrongly-placed order before seller accepts: full Stripe
// refund, wallet credit reversed, items back on sale. Guard in lib.js.
exports.cancelOrderRefund = callable('cancelOrderRefund', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const orderId = req.data?.orderId;
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) throw new HttpsError('invalid-argument', 'Missing order.');
  const orderRef = db.doc(`orders/${orderId}`);
  const claimed = await db.runTransaction(async tx => {
    const snap = await tx.get(orderRef);
    const o = snap.exists ? snap.data() : null;
    const guard = canCancelOrder(o, req.auth.uid);
    if (!guard.ok) throw new HttpsError(guard.code, guard.message);
    if (!o.paymentIntentId) throw new HttpsError('failed-precondition', 'No card payment found for this order.');
    tx.set(orderRef, { status: 'refund_pending', fulfilmentStatus: 'cancelled', cancelledBy: req.auth.uid, cancelledAt: FieldValue.serverTimestamp() }, { merge: true });
    return o;
  });
  const refund = await stripe().refunds.create(
    { payment_intent: claimed.paymentIntentId, reason: 'requested_by_customer', metadata: { orderId, why: 'buyer_cancelled_before_accept' } },
    { idempotencyKey: `konnects-cancel-${orderId}` });
  await db.runTransaction(async tx => {
    const snap = await tx.get(orderRef); const o = snap.data() || {};
    const walletRef = walletDoc(o.sellerId);
    const creditRef = walletRef.collection('transactions').doc(`sale_${orderId}`);
    const [credit, wallet, holdDoc, ...items] = await Promise.all([
      tx.get(creditRef), tx.get(walletRef), tx.get(walletRef.collection('transactions').doc(`taxhold_${orderId}`)),
      ...(o.itemIds || []).map(id => tx.get(db.doc(`items/${id}`)))]);
    const c = credit.exists && credit.data().type === 'sale_credit' ? credit.data() : null;
    const r = refundReversal({ credit: c, holdPence: holdDoc.exists ? holdDoc.data().amount : 0, wallet: walletBalances(wallet.data(), o.livemode === true), sellerNetAmount: o.sellerNetAmount });
    tx.set(orderRef, { status: 'refunded', refundStatus: 'full', refundId: refund.id, refundedAt: FieldValue.serverTimestamp(), ...(r.action === 'review' ? { needsReview: true } : {}) }, { merge: true });
    items.forEach((it, i) => { if (it.exists && it.data().soldOrderId === orderId) tx.set(db.doc(`items/${o.itemIds[i]}`), { status: 'available', soldOrderId: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true }); });
    if (r.action === 'reverse') {
      tx.update(creditRef, { reversed: true, released: true, reversedAt: FieldValue.serverTimestamp() });
      tx.create(walletRef.collection('transactions').doc(`refund_${orderId}`), { type: 'sale_refund', orderId, amount: c.amount, currency: 'gbp', livemode: o.livemode === true, createdAt: FieldValue.serverTimestamp() });
      tx.set(walletRef, walletFields(r.wallet, o.livemode === true), { merge: true });
    }
  });
  return { refunded: true };
});

// A full refund made in Stripe (by support, or the refund above) takes the sale back out of the
// seller's wallet while it is still on hold. Partial refunds, and refunds of money the seller could
// already withdraw, are flagged on the order for a person to settle.
async function recordRefund(charge) {
  const paymentIntent = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (!paymentIntent) return;
  const q = await db.collection('orders').where('paymentIntentId', '==', paymentIntent).limit(1).get();
  if (q.empty) return; // not a marketplace bag (or recorded elsewhere)
  const orderRef = q.docs[0].ref;
  const full = charge.refunded === true || charge.amount_refunded >= charge.amount;
  await db.runTransaction(async tx => {
    const order = await tx.get(orderRef);
    const o = order.data() || {};
    if (o.kind === 'ride' || !o.sellerId) return; // ride refunds are handled by refundRidePayment/recordRidePayment
    const livemode = o.livemode === true;
    if (!full) {
      tx.set(orderRef, { refundStatus: 'partial', amountRefundedPence: charge.amount_refunded, needsReview: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return;
    }
    const walletRef = walletDoc(o.sellerId);
    const creditRef = walletRef.collection('transactions').doc(`sale_${order.id}`);
    const [credit, wallet, holdDoc] = await Promise.all([tx.get(creditRef), tx.get(walletRef), tx.get(walletRef.collection('transactions').doc(`taxhold_${order.id}`))]);
    const c = credit.exists && credit.data().type === 'sale_credit' ? credit.data() : null;
    const r = refundReversal({
      credit: c, holdPence: holdDoc.exists ? holdDoc.data().amount : 0,
      wallet: walletBalances(wallet.data(), livemode), sellerNetAmount: o.sellerNetAmount,
    });
    const orderFields = { status: 'refunded', refundStatus: 'full', amountRefundedPence: charge.amount_refunded, updatedAt: FieldValue.serverTimestamp() };
    if (r.action === 'review') orderFields.needsReview = true;
    tx.set(orderRef, orderFields, { merge: true });
    if (r.action !== 'reverse') return;
    tx.update(creditRef, { reversed: true, released: true, reversedAt: FieldValue.serverTimestamp() });
    tx.create(walletRef.collection('transactions').doc(`refund_${order.id}`), {
      type: 'sale_refund', orderId: order.id, amount: c.amount, currency: 'gbp', livemode, createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(walletRef, walletFields(r.wallet, livemode), { merge: true });
  });
}

// A chargeback: flag the order and freeze its credit while it is still on hold, so it cannot become
// withdrawable during the dispute. Money moves only when a person decides.
async function recordDispute(dispute) {
  const paymentIntent = typeof dispute.payment_intent === 'string' ? dispute.payment_intent : dispute.payment_intent?.id;
  if (!paymentIntent) return;
  const q = await db.collection('orders').where('paymentIntentId', '==', paymentIntent).limit(1).get();
  if (q.empty) return;
  const order = q.docs[0];
  const sellerId = order.data().sellerId;
  await db.runTransaction(async tx => {
    const creditRef = sellerId ? walletDoc(sellerId).collection('transactions').doc(`sale_${order.id}`) : null;
    const credit = creditRef ? await tx.get(creditRef) : null;
    tx.set(order.ref, { disputeStatus: dispute.status || 'needs_response', disputeId: dispute.id, needsReview: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (credit?.exists && credit.data().type === 'sale_credit' && !credit.data().released) {
      tx.update(creditRef, { frozen: true, frozenReason: 'dispute' });
    }
  });
}

// ---------------------------------------------------------------------------
// Seller wallet: wallets/{uid} and wallets/{uid}/transactions/{id}. Written only here (Admin SDK);
// Firestore rules let the seller read their own and let nobody write.
// ---------------------------------------------------------------------------
const walletDoc = uid => db.doc(`wallets/${uid}`);

// Moves held sale credits whose hold has ended from pending to available. Runs inside a transaction.
async function releaseMatured(tx, uid, wallet, livemode) {
  const walletRef = walletDoc(uid);
  const q = await tx.get(walletRef.collection('transactions').where('released', '==', false).limit(300));
  const credits = q.docs.filter(d => ['sale_credit', 'ride_credit'].includes(d.data().type) && d.data().frozen !== true).map(d => ({
    id: d.id, amount: d.data().amount, livemode: d.data().livemode === true, availableAtMs: d.data().availableAt?.toMillis?.() ?? NaN,
  }));
  const ready = releasableCredits(credits, Date.now(), livemode);
  for (const id of ready.ids) {
    tx.update(walletRef.collection('transactions').doc(id), { released: true, releasedAt: FieldValue.serverTimestamp() });
  }
  return {
    ...wallet,
    pendingBalance: Math.max(0, wallet.pendingBalance - ready.amount),
    availableBalance: wallet.availableBalance + ready.amount,
  };
}

function walletFields(w, livemode) {
  return {
    pendingBalance: w.pendingBalance, availableBalance: w.availableBalance, totalEarned: w.totalEarned, totalWithdrawn: w.totalWithdrawn,
    taxReserveBalance: w.taxReserveBalance || 0,
    commissionDueBalance: w.commissionDueBalance || 0,
    ...(w.taxYear ? { taxYear: w.taxYear, taxYearGross: w.taxYearGross || 0, taxYearFees: w.taxYearFees || 0 } : {}),
    withdrawalInProgress: w.withdrawalInProgress || FieldValue.delete(),
    currency: 'gbp', livemode, updatedAt: FieldValue.serverTimestamp(),
  };
}

// ---------------------------------------------------------------------------
// Ride audit archive: ride_audit/{id}, written only here (Admin SDK);
// firestore.rules allows admins to read and nobody to write from the app.
// One deterministic doc per money event (payment, cash confirmation, extra,
// tip, settlement), created inside the same transaction as the money move,
// with the receipt split snapshot, so the record can never drift from what
// was actually charged/credited. Append-only: ids are never reused.
function auditRideInTx(tx, id, fields) {
  tx.create(db.doc(`ride_audit/${id}`), {
    currency: 'gbp', ...fields, createdAt: FieldValue.serverTimestamp(),
  });
}
const receiptFields = (grossPence, commissionPence, wallet) => {
  const split = rideReceiptSplit({
    grossPence, commissionPence,
    ytdGrossPence: wallet?.taxYearGross || 0, ytdFeesPence: wallet?.taxYearFees || 0,
  });
  return {
    grossPence: split.grossPence, commissionPence: split.commissionPence,
    taxReserveEstimatePence: split.taxReserveEstimatePence, taxYear: split.taxYear,
    driverNetPence: split.driverNetPence, netAfterTaxReservePence: split.netAfterTaxReservePence,
  };
};

// ---------------------------------------------------------------------------
// Ride payments: rider pays the minimum fare at accept (held by KonnectS,
// credited to the driver's wallet on completion); diversion extra after
// arrival is paid in full on accept, or half on reject (50/50). Amounts are
// read from the ride document here, never sent by the app. Only the verified
// Stripe webhook marks a ride paid; the app cannot set payment fields
// (firestore.rules has no client transition for them).
exports.createRideCheckoutSession = callable('createRideCheckoutSession', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'Create an account to pay for a ride.');
  }
  const rideId = typeof req.data?.rideId === 'string' ? req.data.rideId : '';
  const kind = req.data?.kind;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(rideId)) throw new HttpsError('invalid-argument', 'Missing ride.');
  const snap = await db.doc(`ride_requests/${rideId}`).get();
  let pay;
  try { pay = rideCheckout({ ride: snap.exists ? snap.data() : null, rideId, riderId: req.auth.uid, kind, tipAmountPence: req.data?.tipAmountPence, launchStart: LAUNCH_START_DATE.value() }); }
  catch (err) { if (err.rideCode) throw new HttpsError(err.rideCode, err.message); throw err; }
  const ride = snap.data();
  const origins = allowedOrigins();
  const back = safeReturnUrl(req.data?.returnUrl, origins, origins[0] + '/');
  const meta = {
    kind: 'ride', rideId, paymentKind: kind, riderId: req.auth.uid, driverId: ride.driverId,
    amountPence: String(pay.amountPence), commissionPence: String(pay.commissionPence),
  };
  const expiry = checkoutExpiry(Date.now());
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    ...checkoutPaymentConfig(),
    expires_at: expiry.expiresAt,
    line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: pay.amountPence, product_data: { name: pay.label } } }],
    payment_intent_data: { transfer_group: `ride_${rideId}`.slice(0, 200), metadata: meta },
    metadata: meta,
    success_url: `${back}?ridePayment=done`,
    cancel_url: `${back}?ridePayment=cancelled`,
  }, { idempotencyKey: `konnects-ride-${expiry.bucket}-${rideId}-${kind}-${pay.amountPence}`.slice(0, 255) });
  return { url: session.url };
});

// Credits the driver once per payment (credit doc id is the guard), inside a
// transaction that has already read wallet/payout/credit.
function creditDriverInTx(tx, { driverId, creditRef, wallet, payout, amount, livemode, rideId, paymentKind }) {
  const hasBank = sellerCanWithdraw(payout);
  const w = walletBalances(wallet, livemode);
  // Commission owed from cash rides is cleared from this credit first.
  const { wallet: cleared, offset, credited } = offsetCommissionDue(w, amount);
  tx.create(creditRef, {
    type: 'ride_credit', rideId, paymentKind, amount: credited, grossCreditPence: amount,
    commissionDueOffsetPence: offset, currency: 'gbp',
    status: hasBank ? 'held' : 'held_no_bank', released: false,
    availableAt: Timestamp.fromMillis(saleAvailableAtMs(Date.now(), Number(SALE_HOLD_DAYS.value()))),
    livemode, createdAt: FieldValue.serverTimestamp(),
  });
  tx.set(walletDoc(driverId), walletFields({
    ...cleared, pendingBalance: cleared.pendingBalance + credited, totalEarned: cleared.totalEarned + amount,
  }, livemode), { merge: true });
}

async function recordRidePayment(s) {
  const m = s.metadata || {};
  if (s.payment_status !== 'paid' || !m.rideId || !m.riderId || !m.driverId) return;
  const kind = m.paymentKind;
  if (!['base', 'extra_full', 'extra_half', 'tip'].includes(kind)) return;
  const livemode = s.livemode === true;
  const rideRef = db.doc(`ride_requests/${m.rideId}`);
  const orderRef = db.doc(`orders/${s.id}`);
  const creditRef = walletDoc(m.driverId).collection('transactions').doc(`ride_${kind}_${s.id}`);
  const outcome = await db.runTransaction(async tx => {
    const [rideSnap, order, wallet, payout, credit] = await Promise.all([
      tx.get(rideRef), tx.get(orderRef), tx.get(walletDoc(m.driverId)), tx.get(payoutDoc(m.driverId)), tx.get(creditRef),
    ]);
    if (order.exists) return { refundDue: order.data().status === 'refund_due' }; // webhook retry: counted once
    const ride = rideSnap.exists ? rideSnap.data() : null;
    const amount = s.amount_total;
    // Commission fixed at checkout time (0% in the launch window, 5% after),
    // carried in metadata so the webhook never re-prices a paid ride.
    const commission = Number.isInteger(Number(m.commissionPence)) && Number(m.commissionPence) >= 0 && Number(m.commissionPence) < amount
      ? Number(m.commissionPence) : 0;
    const driverNet = amount - commission;
    // Re-derive what should have been paid; a session that no longer matches
    // the ride (already paid, driver changed, wrong amount) is refunded.
    let expected = null;
    try { expected = rideCheckout({ ride, rideId: m.rideId, riderId: m.riderId, kind, tipAmountPence: amount }).amountPence; } catch { expected = null; }
    if (!ride || ride.driverId !== m.driverId || expected !== amount) {
      tx.set(orderRef, {
        kind: 'ride', rideId: m.rideId, paymentKind: kind, riderId: m.riderId, driverId: m.driverId,
        grossAmount: amount, platformFee: 0, sellerNetAmount: 0, currency: 'gbp',
        paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || null,
        status: 'refund_due', refundReason: 'ride_payment_no_longer_valid', livemode,
        createdAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return { refundDue: true };
    }
    tx.set(orderRef, {
      kind: 'ride', rideId: m.rideId, paymentKind: kind, riderId: m.riderId, driverId: m.driverId,
      grossAmount: amount, platformFee: commission, sellerNetAmount: driverNet, currency: 'gbp',
      chargeModel: 'separate_charges_and_transfers',
      paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || null,
      status: 'paid', livemode, createdAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    const earnings = (Number.isInteger(ride.driverEarningsPence) ? ride.driverEarningsPence : 0);
    const w = walletBalances(wallet.data(), livemode);
    auditRideInTx(tx, `ride_${m.rideId}_${kind === 'base' ? 'payment' : kind}_${s.id}`, {
      type: kind === 'base' ? 'ride_payment' : kind === 'tip' ? 'ride_tip' : 'ride_extra',
      rideId: m.rideId, riderId: m.riderId, driverId: m.driverId, paymentKind: kind, method: 'card',
      sessionId: s.id, paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || null,
      ...(kind.startsWith('extra') ? { extraReason: ride.extraReason || null } : {}),
      ...receiptFields(amount, commission, w), livemode,
    });
    if (kind === 'base') {
      const settleNow = ride.status === 'completed' && !credit.exists;
      tx.update(rideRef, {
        paymentStatus: 'paid', paidAmountPence: amount, paymentCommissionPence: commission, paymentSessionId: s.id,
        paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || null,
        paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        ...(settleNow ? { paymentSettled: true, driverEarningsPence: earnings + driverNet } : {}),
      });
      if (settleNow) {
        creditDriverInTx(tx, { driverId: m.driverId, creditRef, wallet: wallet.data(), payout: payout.exists ? payout.data() : null, amount: driverNet, livemode, rideId: m.rideId, paymentKind: kind });
        auditRideInTx(tx, `ride_${m.rideId}_settlement_${s.id}`, {
          type: 'ride_settlement', rideId: m.rideId, riderId: m.riderId, driverId: m.driverId,
          paymentKind: kind, method: 'card', sessionId: s.id, ...receiptFields(amount, commission, w), livemode,
        });
      }
    } else if (kind === 'tip') {
      tx.update(rideRef, {
        tipStatus: 'paid', tipPaidAmountPence: amount, tipPaymentSessionId: s.id,
        driverEarningsPence: earnings + driverNet, updatedAt: FieldValue.serverTimestamp(),
      });
      if (!credit.exists) creditDriverInTx(tx, { driverId: m.driverId, creditRef, wallet: wallet.data(), payout: payout.exists ? payout.data() : null, amount: driverNet, livemode, rideId: m.rideId, paymentKind: kind });
    } else {
      tx.update(rideRef, {
        extraStatus: kind === 'extra_full' ? 'paid_full' : 'paid_half',
        extraPaidAmountPence: amount, extraCommissionPence: commission, extraPaymentSessionId: s.id,
        driverEarningsPence: earnings + driverNet, updatedAt: FieldValue.serverTimestamp(),
      });
      if (!credit.exists) creditDriverInTx(tx, { driverId: m.driverId, creditRef, wallet: wallet.data(), payout: payout.exists ? payout.data() : null, amount: driverNet, livemode, rideId: m.rideId, paymentKind: kind });
    }
    return { refundDue: false };
  });
  if (outcome?.refundDue) {
    const paymentIntent = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id;
    if (!paymentIntent) throw new Error(`Session ${s.id} has no payment intent to refund`);
    const refund = await stripe().refunds.create(
      { payment_intent: paymentIntent, reason: 'requested_by_customer', metadata: { rideId: m.rideId, why: 'ride_payment_no_longer_valid' } },
      { idempotencyKey: `konnects-ride-refund-${s.id}` },
    );
    await orderRef.set({ status: 'refunded', refundId: refund.id, refundedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
}

// Cash settlement: the rider pays the minimum fare in cash and the assigned
// driver confirms receipt. The ride is marked paid (method cash, settled:
// the driver already has the money, so no wallet credit), and KonnectS's
// commission for the dated window (0% first two months, then 5%) is debited
// from the driver's wallet — available, then pending, shortfall carried as
// commissionDueBalance. Idempotent: the ride_cash_<rideId> transaction doc
// is the guard, so a double tap / retry never debits twice. Amounts come
// from the ride document, never from the app.
// Pickup PIN verification: hash is in ride_requests/{id}/private/pickup
// (rider-only in rules); only the assigned driver may attempt, max 5 tries.
exports.verifyPickupPin = callable('verifyPickupPin', async req => {
  const uid = req.auth?.uid; if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const { rideId, pin } = req.data || {};
  if (typeof rideId !== 'string' || !/^[0-9]{4}$/.test(String(pin || ''))) throw new HttpsError('invalid-argument', 'Enter the 4-digit pickup PIN.');
  const rideRef = db.doc(`ride_requests/${rideId}`);
  const privRef = db.doc(`ride_requests/${rideId}/private/pickup`);
  const crypto = require('crypto');
  const hash = crypto.createHash('sha256').update(`konnects-pickup:${pin}`).digest('hex');
  return db.runTransaction(async tx => {
    const [rideSnap, privSnap] = await Promise.all([tx.get(rideRef), tx.get(privRef)]);
    if (!rideSnap.exists) throw new HttpsError('not-found', 'Ride not found.');
    const ride = rideSnap.data();
    if (ride.driverId !== uid) throw new HttpsError('permission-denied', 'Only the assigned driver can verify the PIN.');
    if (!privSnap.exists) return { verified: false, legacy: true };
    const priv = privSnap.data();
    if ((priv.attempts || 0) >= 5) throw new HttpsError('resource-exhausted', 'Too many PIN attempts. Message the rider.');
    if (priv.pickupPinHash === hash) {
      tx.update(rideRef, { pickupPinVerified: true, updatedAt: FieldValue.serverTimestamp() });
      return { verified: true };
    }
    tx.update(privRef, { attempts: FieldValue.increment(1) });
    return { verified: false };
  });
});
exports.confirmCashRidePayment = callable('confirmCashRidePayment', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'Create an account to drive.');
  }
  const rideId = typeof req.data?.rideId === 'string' ? req.data.rideId : '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(rideId)) throw new HttpsError('invalid-argument', 'Missing ride.');
  const rideRef = db.doc(`ride_requests/${rideId}`);
  const driverId = req.auth.uid;
  const livemode = stripe().__mode === 'live';
  return db.runTransaction(async tx => {
    const debitRef = walletDoc(driverId).collection('transactions').doc(`ride_cash_${rideId}`);
    const [rideSnap, wallet, debit] = await Promise.all([
      tx.get(rideRef), tx.get(walletDoc(driverId)), tx.get(debitRef),
    ]);
    if (debit.exists) {
      const d = debit.data();
      return { confirmed: true, alreadyConfirmed: true, amountPence: d.grossAmount, commissionPence: d.amount, driverNetPence: d.grossAmount - d.amount };
    }
    let settle;
    try {
      settle = cashRideSettlement({
        ride: rideSnap.exists ? rideSnap.data() : null, driverId, launchStart: LAUNCH_START_DATE.value(),
      });
    } catch (err) { if (err.rideCode) throw new HttpsError(err.rideCode, err.message); throw err; }
    const ride = rideSnap.data();
    const w = walletBalances(wallet.data(), livemode);
    const { wallet: debited, fromAvailable, fromPending, carriedDue } =
      applyCommissionDebit(w, settle.commissionPence);
    tx.create(debitRef, {
      type: 'cash_commission_debit', rideId, amount: settle.commissionPence,
      grossAmount: settle.amountPence, commissionRate: settle.commissionRate,
      fromAvailablePence: fromAvailable, fromPendingPence: fromPending, carriedDuePence: carriedDue,
      currency: 'gbp', livemode, createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(walletDoc(driverId), walletFields({
      ...debited, totalEarned: debited.totalEarned + settle.driverNetPence,
    }, livemode), { merge: true });
    tx.update(rideRef, {
      paymentStatus: 'paid', paymentMethod: 'cash', paymentSettled: true,
      paidAmountPence: settle.amountPence, paymentCommissionPence: settle.commissionPence,
      cashConfirmedBy: driverId, cashConfirmedAt: FieldValue.serverTimestamp(),
      driverEarningsPence: (Number.isInteger(ride.driverEarningsPence) ? ride.driverEarningsPence : 0) + settle.driverNetPence,
      updatedAt: FieldValue.serverTimestamp(),
    });
    auditRideInTx(tx, `ride_${rideId}_cash`, {
      type: 'ride_cash_payment', rideId, riderId: ride.riderId, driverId,
      paymentKind: 'base', method: 'cash', commissionRate: settle.commissionRate,
      fromAvailablePence: fromAvailable, fromPendingPence: fromPending, carriedDuePence: carriedDue,
      ...receiptFields(settle.amountPence, settle.commissionPence, w), livemode,
    });
    return {
      confirmed: true, alreadyConfirmed: false, amountPence: settle.amountPence,
      commissionPence: settle.commissionPence, driverNetPence: settle.driverNetPence,
      commissionDuePence: debited.commissionDueBalance,
    };
  });
});

// Moves the held base fare into the driver's wallet once the trip is
// completed. Either side may call it; it is idempotent (credit doc guard).
exports.settleRidePayment = callable('settleRidePayment', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const rideId = typeof req.data?.rideId === 'string' ? req.data.rideId : '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(rideId)) throw new HttpsError('invalid-argument', 'Missing ride.');
  const rideRef = db.doc(`ride_requests/${rideId}`);
  const livemode = stripe().__mode === 'live';
  return db.runTransaction(async tx => {
    const rideSnap = await tx.get(rideRef);
    if (!rideSnap.exists) throw new HttpsError('not-found', 'That ride no longer exists.');
    const ride = rideSnap.data();
    if (ride.riderId !== req.auth.uid && ride.driverId !== req.auth.uid) {
      throw new HttpsError('permission-denied', 'Only the rider or driver can settle this ride.');
    }
    if (ride.status !== 'completed' || ride.paymentStatus !== 'paid' || ride.paymentSettled) return { settled: false };
    const amount = ride.paidAmountPence;
    if (!Number.isInteger(amount) || amount <= 0 || !ride.paymentSessionId) return { settled: false };
    const commission = Number.isInteger(ride.paymentCommissionPence) && ride.paymentCommissionPence >= 0 && ride.paymentCommissionPence < amount
      ? ride.paymentCommissionPence : 0;
    const driverNet = amount - commission;
    const creditRef = walletDoc(ride.driverId).collection('transactions').doc(`ride_base_${ride.paymentSessionId}`);
    const [wallet, payout, credit] = await Promise.all([
      tx.get(walletDoc(ride.driverId)), tx.get(payoutDoc(ride.driverId)), tx.get(creditRef),
    ]);
    if (!credit.exists) {
      creditDriverInTx(tx, { driverId: ride.driverId, creditRef, wallet: wallet.data(), payout: payout.exists ? payout.data() : null, amount: driverNet, livemode, rideId, paymentKind: 'base' });
      tx.update(rideRef, {
        paymentSettled: true,
        driverEarningsPence: (Number.isInteger(ride.driverEarningsPence) ? ride.driverEarningsPence : 0) + driverNet,
        updatedAt: FieldValue.serverTimestamp(),
      });
      auditRideInTx(tx, `ride_${rideId}_settlement_${ride.paymentSessionId}`, {
        type: 'ride_settlement', rideId, riderId: ride.riderId, driverId: ride.driverId,
        paymentKind: 'base', method: 'card', sessionId: ride.paymentSessionId,
        ...receiptFields(amount, commission, walletBalances(wallet.data(), livemode)), livemode,
      });
    }
    return { settled: true };
  });
});

// Refunds the base fare when a paid ride is cancelled before completion.
// Rejecting a diversion extra never refunds the base fare; this is only for
// a ride that did not happen.
exports.refundRidePayment = callable('refundRidePayment', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const rideId = typeof req.data?.rideId === 'string' ? req.data.rideId : '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(rideId)) throw new HttpsError('invalid-argument', 'Missing ride.');
  const rideRef = db.doc(`ride_requests/${rideId}`);
  const snap = await rideRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That ride no longer exists.');
  const ride = snap.data();
  if (ride.riderId !== req.auth.uid && ride.driverId !== req.auth.uid) {
    throw new HttpsError('permission-denied', 'Only the rider or driver can refund this ride.');
  }
  if (ride.paymentStatus === 'refunded') return { refunded: true };
  if (ride.status !== 'cancelled' || ride.paymentStatus !== 'paid' || ride.paymentSettled || !ride.paymentIntentId) {
    throw new HttpsError('failed-precondition', 'This ride payment cannot be refunded here.');
  }
  const refund = await stripe().refunds.create(
    { payment_intent: ride.paymentIntentId, reason: 'requested_by_customer', metadata: { rideId, why: 'ride_cancelled' } },
    { idempotencyKey: `konnects-ride-cancel-refund-${rideId}` },
  );
  await rideRef.update({ paymentStatus: 'refunded', refundId: refund.id, updatedAt: FieldValue.serverTimestamp() });
  if (ride.paymentSessionId) {
    await db.doc(`orders/${ride.paymentSessionId}`).set(
      { status: 'refunded', refundId: refund.id, refundedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  return { refunded: true };
});

// The app calls this when the payout card opens, so sales past their hold show as available.
exports.syncSellerWallet = callable('syncSellerWallet', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = req.auth.uid;
  const livemode = stripe().__mode === 'live';
  return db.runTransaction(async tx => {
    const snap = await tx.get(walletDoc(uid));
    if (!snap.exists) return { pendingBalance: 0, availableBalance: 0 };
    const w = await releaseMatured(tx, uid, walletBalances(snap.data(), livemode), livemode);
    tx.set(walletDoc(uid), walletFields(w, livemode), { merge: true });
    return { pendingBalance: w.pendingBalance, availableBalance: w.availableBalance };
  });
});

// Moves the seller's HMRC tax reserve into their available balance. The app shows a warning first
// (KonnectS does not pay HMRC for them), and sends { confirm: true } once they accept it.
exports.releaseTaxReserve = callable('releaseTaxReserve', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.data?.confirm !== true) throw new HttpsError('failed-precondition', 'Confirm that you will pay your own tax to HMRC first.');
  const uid = req.auth.uid;
  const livemode = stripe().__mode === 'live';
  const walletRef = walletDoc(uid);
  return db.runTransaction(async tx => {
    const snap = await tx.get(walletRef);
    const w = walletBalances(snap.data(), livemode);
    if (w.withdrawalInProgress) throw new HttpsError('failed-precondition', 'A withdrawal is in progress. Try again when it has finished.');
    if (w.taxReserveBalance <= 0) return { released: 0, availableBalance: w.availableBalance };
    const ref = walletRef.collection('transactions').doc();
    tx.create(ref, { type: 'tax_reserve_release', amount: w.taxReserveBalance, currency: 'gbp', livemode, createdAt: FieldValue.serverTimestamp() });
    const next = { ...w, availableBalance: w.availableBalance + w.taxReserveBalance, taxReserveBalance: 0 };
    tx.set(walletRef, walletFields(next, livemode), { merge: true });
    return { released: w.taxReserveBalance, availableBalance: next.availableBalance };
  });
});

// Sends the seller's whole available balance to their bank (a Stripe transfer to their connected
// account, which Stripe then pays out). Safe to tap twice: a withdrawal in progress locks the
// wallet, and a retry finishes that same withdrawal instead of starting a second one.
exports.requestSellerWithdrawal = callable('requestSellerWithdrawal', async req => {
  await requireWorker(req);
  const uid = req.auth.uid;
  // Hard gate before any money moves: throws failed-precondition listing every missing check.
  if (typeof compliance?.assertWithdrawalAllowed !== 'function') {
    throw new HttpsError('failed-precondition', 'Withdrawals open once your seller verification is approved. Your balance stays safe until then.');
  }
  await compliance.assertWithdrawalAllowed(db, uid);
  const s = stripe();
  const livemode = s.__mode === 'live';
  const payoutSnap = await payoutDoc(uid).get();
  const payout = payoutSnap.exists && sameMode(payoutSnap.data()) ? payoutSnap.data() : null;
  if (!sellerCanWithdraw(payout)) {
    throw new HttpsError('failed-precondition', 'Link your bank account with Stripe first. Your balance stays safe until you do.');
  }

  // Step 1 (transaction): lock the wallet, take the available balance and log a payout_transfer.
  const walletRef = walletDoc(uid);
  const job = await db.runTransaction(async tx => {
    const snap = await tx.get(walletRef);
    let w = walletBalances(snap.data(), livemode);
    if (w.withdrawalInProgress) {
      const open = await tx.get(walletRef.collection('transactions').doc(w.withdrawalInProgress));
      if (open.exists && open.data().status === 'processing') return { id: open.id, ...open.data(), resumed: true };
    }
    if (w.commissionDueBalance > 0) {
      throw new HttpsError('failed-precondition', 'Commission from cash rides is still owed from your balance. It clears automatically from your next ride earnings.');
    }
    w = await releaseMatured(tx, uid, { ...w, withdrawalInProgress: null }, livemode);
    if (w.availableBalance <= 0) {
      tx.set(walletRef, walletFields(w, livemode), { merge: true });
      return null;
    }
    const ref = walletRef.collection('transactions').doc();
    const data = {
      type: 'payout_transfer', amount: w.availableBalance, currency: 'gbp', status: 'processing',
      destination: payout.stripeAccountId, transferGroup: `withdraw_${uid}_${ref.id}`, idempotencyKey: `konnects-withdraw-${ref.id}`,
      livemode, createdAt: FieldValue.serverTimestamp(),
    };
    tx.create(ref, data);
    tx.set(walletRef, walletFields({ ...w, availableBalance: 0, withdrawalInProgress: ref.id }, livemode), { merge: true });
    return { id: ref.id, ...data };
  });
  if (!job) throw new HttpsError('failed-precondition', 'You have nothing to withdraw yet. Sales can be withdrawn a few days after the buyer pays.');

  const txRef = walletRef.collection('transactions').doc(job.id);
  // Step 2: the Stripe transfer. A resumed withdrawal first checks whether Stripe already made it.
  let transfer;
  try {
    if (job.resumed) {
      const found = await s.transfers.list({ transfer_group: job.transferGroup, limit: 1 });
      transfer = found.data[0];
    }
    if (!transfer) {
      transfer = await s.transfers.create({
        amount: job.amount, currency: 'gbp', destination: job.destination, transfer_group: job.transferGroup,
        metadata: { firebaseUid: uid, walletTransactionId: job.id },
      }, { idempotencyKey: job.idempotencyKey });
    }
  } catch (err) {
    logger.error('Withdrawal transfer failed', { uid, id: job.id, type: err?.type, code: err?.code, reason: err?.message });
    if (!transferDefinitelyFailed(err)) {
      // Unknown outcome: keep the lock. The next tap checks Stripe and finishes this same withdrawal.
      throw new HttpsError('unavailable', 'Stripe did not answer in time. Your withdrawal is being checked: please try again in a minute.');
    }
    // Step 3a (transaction): Stripe refused, so give the money back to the balance and record why.
    await db.runTransaction(async tx => {
      const [snap, open] = await Promise.all([tx.get(walletRef), tx.get(txRef)]);
      if (!open.exists || open.data().status !== 'processing') return;
      const w = walletBalances(snap.data(), livemode);
      tx.update(txRef, { status: 'failed', error: String(err?.message || 'Transfer failed').slice(0, 300), failedAt: FieldValue.serverTimestamp() });
      tx.set(walletRef, walletFields({ ...w, availableBalance: w.availableBalance + open.data().amount, withdrawalInProgress: null }, livemode), { merge: true });
    });
    throw new HttpsError('failed-precondition', withdrawalErrorMessage(err));
  }

  // Step 3b (transaction): record the transfer and unlock.
  await db.runTransaction(async tx => {
    const [snap, open] = await Promise.all([tx.get(walletRef), tx.get(txRef)]);
    if (!open.exists || open.data().status !== 'processing') return;
    const w = walletBalances(snap.data(), livemode);
    tx.update(txRef, { status: 'paid', transferId: transfer.id, paidAt: FieldValue.serverTimestamp() });
    tx.set(walletRef, walletFields({ ...w, totalWithdrawn: w.totalWithdrawn + open.data().amount, withdrawalInProgress: null }, livemode), { merge: true });
  });
  return { amount: job.amount, transferId: transfer.id };
});

// Stripe calls this when a connected account changes. Register it in the Stripe dashboard as a
// "Connected accounts" webhook for the event account.updated (see README.md).
exports.stripeWebhook = onRequest(
  { region: 'europe-west2', secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET], maxInstances: 5 },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).send('Method not allowed'); return; }
    let event;
    try {
      // One secret per Stripe webhook destination; accept the event if any of them signed it.
      let lastErr;
      for (const secret of extractWebhookSecrets(STRIPE_WEBHOOK_SECRET.value())) {
        try { event = stripe().webhooks.constructEvent(req.rawBody, req.headers['stripe-signature'], secret); break; }
        catch (err) { lastErr = err; }
      }
      if (!event) throw lastErr;
    } catch (err) {
      logger.warn('Rejected Stripe webhook', { reason: err.message });
      res.status(400).send('Bad signature');
      return;
    }
    try {
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
        const session = event.data.object;
        if (session.metadata?.kind === 'ride') await recordRidePayment(session);
        else if (session.metadata?.kind === 'errand') await recordErrandPayment(session);
        else await recordSale(session);
      }
      if (event.type === 'charge.refunded') await recordRefund(event.data.object);
      if (event.type === 'charge.dispute.created' || event.type === 'charge.dispute.closed') await recordDispute(event.data.object);
      if (event.type === 'account.updated') {
        const account = event.data.object;
        // Only update a doc that already points at this exact account. Find it by metadata, or by
        // account id in case Stripe leaves metadata out of the v1 view of a v2 account.
        let uid = account.metadata?.firebaseUid;
        if (!uid) {
          const q = await db.collection('payout_accounts').where('stripeAccountId', '==', account.id).limit(1).get();
          if (!q.empty) uid = q.docs[0].id;
        }
        if (uid) {
          const snap = await payoutDoc(uid).get();
          if (snap.exists && snap.data().stripeAccountId === account.id) await saveStatus(uid, account);
        }
      }
      res.json({ received: true });
    } catch (err) {
      logger.error('Stripe webhook failed', { type: event.type, id: event.id, err: err.message });
      res.status(500).send('Error'); // Stripe retries
    }
  },
);

// ---------------------------------------------------------------------------
// HMRC tax estimates, payroll ledger and the S3 tax filing archive (see README.md, "Tax").
// ---------------------------------------------------------------------------

const AWS_ACCESS_KEY_ID = defineSecret('AWS_ACCESS_KEY_ID');
const AWS_SECRET_ACCESS_KEY = defineSecret('AWS_SECRET_ACCESS_KEY');
const AWS_REGION = defineSecret('AWS_REGION');
const AWS_S3_TAX_BUCKET = defineSecret('AWS_S3_TAX_BUCKET');

async function requireAdmin(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.auth.token.admin === true) return;
  const a = await db.doc(`admins/${req.auth.uid}`).get();
  if (!a.exists) throw new HttpsError('permission-denied', 'Admins only.');
}

// Admin-only functions do not need the Stripe key.
function adminCallable(name, handler, secrets = []) {
  return onCall({ region: 'europe-west2', secrets, maxInstances: 2, timeoutSeconds: 300 }, async req => {
    try {
      await requireAdmin(req);
      return await handler(req);
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      logger.error(`${name} failed`, { uid: req.auth?.uid, message: err?.message });
      throw new HttpsError('internal', `${name} failed. Check the function logs.`);
    }
  });
}

// A seller's own tax estimate for a tax year, from their paid orders (no money moves).
exports.getTaxEstimate = onCall({ region: 'europe-west2', maxInstances: 5 }, async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const taxYear = typeof req.data?.taxYear === 'string' ? req.data.taxYear : tax.taxYearFor(new Date());
  if (!tax.TAX_YEARS[taxYear]) throw new HttpsError('invalid-argument', `No tax figures for ${taxYear}.`);
  const statement = await taxArchive.sellerAnnualStatement(db, req.auth.uid, taxYear);
  const s = statement.summary;
  const estimate = tax.estimateAnnualTax({ grossPence: s.grossPence, expensesPence: s.platformFeesPence, taxYear });
  const vat = tax.vatThresholdStatus(await taxArchive.sellerRollingTurnover(db, req.auth.uid));
  return { taxYear, sales: s.sales, estimate, vat };
});

// Records one employee's payroll period, as worked out by the payroll provider (PAYE and NI need
// the employee's tax code and history, so they are not calculated here).
exports.recordPayrollPeriod = adminCallable('recordPayrollPeriod', async req => {
  const d = req.data || {};
  if (typeof d.employeeId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(d.employeeId)) throw new HttpsError('invalid-argument', 'Bad employeeId.');
  if (typeof d.period !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(d.period)) throw new HttpsError('invalid-argument', 'period must look like 2026-04.');
  if (typeof d.payDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.payDate)) throw new HttpsError('invalid-argument', 'payDate must look like 2026-04-30.');
  const money = ['grossPayPence', 'payePence', 'employeeNiPence', 'employerNiPence', 'pensionPence', 'netPayPence'];
  for (const k of money) {
    if (k === 'pensionPence' && d[k] === undefined) continue;
    if (!Number.isInteger(d[k]) || d[k] < 0 || d[k] > 100_000_000) throw new HttpsError('invalid-argument', `${k} must be whole pence.`);
  }
  if (d.netPayPence !== d.grossPayPence - d.payePence - d.employeeNiPence - (d.pensionPence || 0)) {
    throw new HttpsError('invalid-argument', 'netPayPence must equal gross pay minus PAYE, employee NI and pension.');
  }
  if (typeof d.taxCode !== 'string' || !/^[A-Z0-9]{2,10}$/.test(d.taxCode)) throw new HttpsError('invalid-argument', 'Bad taxCode.');
  if (typeof d.niCategory !== 'string' || !/^[A-Z]$/.test(d.niCategory)) throw new HttpsError('invalid-argument', 'Bad niCategory.');
  const ref = db.doc(`employee_payroll_ledger/${d.employeeId}/periods/${d.period}`);
  await ref.set({
    period: d.period, payDate: d.payDate, taxCode: d.taxCode, niCategory: d.niCategory,
    grossPayPence: d.grossPayPence, payePence: d.payePence, employeeNiPence: d.employeeNiPence,
    employerNiPence: d.employerNiPence, pensionPence: d.pensionPence || 0, netPayPence: d.netPayPence,
    taxYear: tax.taxYearFor(new Date(`${d.payDate}T12:00:00Z`)),
    recordedBy: req.auth.uid, updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { path: ref.path };
});

let s3Client = null;
function s3() {
  if (!s3Client) {
    const { S3Client } = require('@aws-sdk/client-s3');
    s3Client = new S3Client({
      region: AWS_REGION.value().trim(),
      credentials: { accessKeyId: AWS_ACCESS_KEY_ID.value().trim(), secretAccessKey: AWS_SECRET_ACCESS_KEY.value().trim() },
    });
  }
  return s3Client;
}

// Builds one filing and archives it in S3, e.g. { kind: 'seller_annual_statement', period: '2026-27', subjectId: '<uid>' }.
exports.exportTaxArchive = adminCallable('exportTaxArchive', async req => {
  const { kind, period, subjectId } = req.data || {};
  let built;
  if (kind === 'seller_annual_statement') {
    if (typeof subjectId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(subjectId)) throw new HttpsError('invalid-argument', 'subjectId (seller uid) is required.');
    if (!tax.TAX_YEARS[period]) throw new HttpsError('invalid-argument', 'period must be a tax year like 2026-27.');
    built = await taxArchive.sellerAnnualStatement(db, subjectId, period);
  } else if (kind === 'hmrc_platform_report') {
    if (!/^\d{4}$/.test(period || '')) throw new HttpsError('invalid-argument', 'period must be a calendar year like 2026.');
    built = await taxArchive.platformReport(db, Number(period));
  } else if (kind === 'company_tax_summary') {
    if (!/^\d{4}-\d{2}$/.test(period || '')) throw new HttpsError('invalid-argument', 'period must be a tax year like 2026-27.');
    built = await taxArchive.companyTaxSummary(db, period);
  } else if (kind === 'employee_payroll') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period || '')) throw new HttpsError('invalid-argument', 'period must be a month like 2026-04.');
    built = await taxArchive.payrollPeriod(db, period);
  } else {
    throw new HttpsError('invalid-argument', `kind must be one of ${Object.keys(taxArchive.KINDS).join(', ')}.`);
  }
  const filing = taxArchive.buildFiling({ kind, period, subjectId: kind === 'seller_annual_statement' ? subjectId : 'all', ...built });
  const { PutObjectCommand } = require('@aws-sdk/client-s3');
  return taxArchive.archiveFiling({ db, s3: s3(), PutObjectCommand, bucket: AWS_S3_TAX_BUCKET.value().trim(), filing, createdBy: req.auth.uid, FieldValue });
}, [AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, AWS_S3_TAX_BUCKET]);

// Admins review a seller's ID proof for withdrawals (konnects admin panel, Sellers tab). The file is private
// (storage.rules), so the admin gets a 5-minute signed link to exactly the file the seller's record names.
// Deploy note: the functions service account needs "Service Account Token Creator" to sign URLs.
exports.getSellerVerificationFileUrl = onCall({ region: 'europe-west2', maxInstances: 5 }, async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const isAdmin = req.auth.token.admin === true || (await db.doc(`admins/${req.auth.uid}`).get()).exists;
  if (!isAdmin) throw new HttpsError('permission-denied', 'Admins only.');
  const uid = req.data?.uid;
  if (typeof uid !== 'string') throw new HttpsError('invalid-argument', 'uid is required.');
  const snap = await db.doc(`users/${uid}/compliance/verification`).get();
  const path = compliance.sellerIdProofPath(uid, snap.exists ? snap.data() : null);
  if (!path) throw new HttpsError('not-found', 'This seller has no ID proof on file.');
  const [url] = await getStorage().bucket().file(path).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + 5 * 60 * 1000 });
  logger.info('seller ID proof opened', { admin: req.auth.uid, uid });
  return { url };
});

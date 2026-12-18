// KonnectS payment server: Stripe Connect onboarding for workers (step 1 and 2 of the payments plan).
// Deploy: see payments/README.md. Secrets live in Google Secret Manager, never in this repo.
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret, defineString, defineBoolean } = require('firebase-functions/params');
const { logger } = require('firebase-functions');
const admin = require('firebase-admin');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const Stripe = require('stripe');
const { saleSplit, saleAvailableAtMs, sellerCanWithdraw, walletBalances, releasableCredits, transferDefinitelyFailed, withdrawalErrorMessage, v2AccountParams, extractSecretKey, extractWebhookSecrets, bagCheckout, errandCheckout, explainError, assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl } = require('./lib');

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
  await payoutDoc(uid).set({
    ...payoutStatusFromAccount(account),
    livemode: account.livemode === true,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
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
// then credits the seller's in-app wallet with their share (items + delivery, minus KonnectS's 5%
// commission on the items), and the seller withdraws it with requestSellerWithdrawal.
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
  try { bag = bagCheckout({ items, buyerId: req.auth.uid, shipping: req.data?.shipping }); }
  catch (err) { if (err.bagCode) throw new HttpsError(err.bagCode, err.message); throw err; }

  const origins = allowedOrigins();
  const back = safeReturnUrl(req.data?.returnUrl, origins, origins[0] + '/');
  const meta = {
    itemIds: itemIds.join(','), buyerId: req.auth.uid, sellerId: bag.sellerId,
    itemsPence: String(bag.itemsPence), deliveryPence: String(bag.deliveryPence),
    commissionPence: String(bag.commissionPence), delivery: bag.method,
  };
  // One transfer group per bag, so the seller's later withdrawal can be traced back to the sale.
  const transferGroup = `bag_${req.auth.uid}_${itemIds.join('.')}`.slice(0, 200);
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: bag.lines,
    payment_intent_data: { transfer_group: transferGroup, metadata: meta },
    metadata: meta,
    success_url: `${back}?checkout=done`,
    cancel_url: `${back}?checkout=cancelled`,
  }, { idempotencyKey: `konnects-bag-${req.auth.uid}-${itemIds.join('.')}-${bag.method}-${bag.totalPence}`.slice(0, 255) });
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
  await db.runTransaction(async tx => {
    const [credit, wallet, payout] = await Promise.all([tx.get(creditRef), tx.get(walletRef), tx.get(payoutDoc(m.sellerId))]);
    if (credit.exists) return; // already recorded
    const p = payout.exists && (payout.data().livemode === true) === livemode ? payout.data() : null;
    const hasBank = sellerCanWithdraw(p);
    const w = walletBalances(wallet.data(), livemode);
    tx.set(orderRef, {
      itemIds, itemId: itemIds[0], buyerId: m.buyerId, sellerId: m.sellerId,
      // Older field names, kept for anything that already reads them.
      amountPence: split.grossAmount, itemsPence: split.itemsAmount, deliveryPence: split.deliveryFee, commissionPence: split.platformFee,
      grossAmount: split.grossAmount, deliveryFee: split.deliveryFee, platformFee: split.platformFee, sellerNetAmount: split.sellerNetAmount,
      currency: 'gbp', delivery: m.delivery || null,
      chargeModel: 'separate_charges_and_transfers',
      paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || null,
      payoutStatus: hasBank ? 'held' : 'held_pending_onboarding',
      status: 'paid', livemode,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    for (const id of itemIds) {
      tx.set(db.doc(`items/${id}`), { status: 'sold', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    tx.create(creditRef, {
      type: 'sale_credit', orderId: s.id, amount: split.sellerNetAmount, currency: 'gbp',
      status: hasBank ? 'held' : 'held_no_bank', released: false,
      availableAt: Timestamp.fromMillis(saleAvailableAtMs(nowMs, Number(SALE_HOLD_DAYS.value()))),
      livemode, createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(walletRef, walletFields({
      ...w,
      pendingBalance: w.pendingBalance + split.sellerNetAmount,
      totalEarned: w.totalEarned + split.sellerNetAmount,
    }, livemode), { merge: true });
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
  const credits = q.docs.filter(d => d.data().type === 'sale_credit').map(d => ({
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
    withdrawalInProgress: w.withdrawalInProgress || FieldValue.delete(),
    currency: 'gbp', livemode, updatedAt: FieldValue.serverTimestamp(),
  };
}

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
        if (session.metadata?.kind === 'errand') await recordErrandPayment(session);
        else await recordSale(session);
      }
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

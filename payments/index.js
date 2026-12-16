// KonnectS payment server: Stripe Connect onboarding for workers (step 1 and 2 of the payments plan).
// Deploy: see payments/README.md. Secrets live in Google Secret Manager, never in this repo.
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret, defineString, defineBoolean } = require('firebase-functions/params');
const { logger } = require('firebase-functions');
const admin = require('firebase-admin');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const Stripe = require('stripe');
const { sellerCanBePaid, v2AccountParams, extractSecretKey, extractWebhookSecret, explainError, assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl, commissionPence, priceToPence } = require('./lib');

admin.initializeApp();
// Same named database the app uses (see firebase.json).
const db = getFirestore('ai-studio-konnects-87071890-8411-47d0-a7f8-ca5231d684c3');

const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_WEBHOOK_SECRET = defineSecret('STRIPE_WEBHOOK_SECRET');
const ALLOW_LIVE_PAYMENTS = defineBoolean('ALLOW_LIVE_PAYMENTS', { default: false });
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
    if (snap.exists && snap.data().stripeAccountId) {
      return { id: snap.data().stripeAccountId, api: snap.data().accountsApi || 'v1' };
    }
    // Stripe Accounts v2 (POST /v2/core/accounts): Stripe no longer lets new platforms create v1 accounts.
    const account = await s.v2.core.accounts.create(
      v2AccountParams({ uid, email: req.auth.token.email, name: profile.fullName || profile.username }),
      { idempotencyKey: `konnects-connect-account-v2-${uid}` },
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
  const account = await stripe().accounts.retrieve(snap.data().stripeAccountId);
  await saveStatus(req.auth.uid, account);
  return payoutStatusFromAccount(account);
});

// A short-lived link to the worker's Stripe Express dashboard (payout history, bank details).
exports.createPayoutDashboardLink = callable('createPayoutDashboardLink', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const snap = await payoutDoc(req.auth.uid).get();
  if (!snap.exists || !snap.data().detailsSubmitted) {
    throw new HttpsError('failed-precondition', 'Finish payout setup first.');
  }
  const link = await stripe().accounts.createLoginLink(snap.data().stripeAccountId);
  return { url: link.url };
});


// Buyer pays for a marketplace item. Destination charge: Stripe holds the money,
// sends the seller their share to their Express account and keeps KonnectS 5% commission.
// The buyer never pays KonnectS bank directly and KonnectS never holds seller money.
exports.createCheckoutSession = callable('createCheckoutSession', async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'Create an account to buy.');
  }
  const itemId = req.data?.itemId;
  if (!itemId || typeof itemId !== 'string') throw new HttpsError('invalid-argument', 'Missing item.');
  const itemSnap = await db.doc(`items/${itemId}`).get();
  if (!itemSnap.exists) throw new HttpsError('not-found', 'Item not found.');
  const item = itemSnap.data();
  if (item.status !== 'available') throw new HttpsError('failed-precondition', 'Item is not available.');
  if (item.sellerId === req.auth.uid) throw new HttpsError('failed-precondition', 'You cannot buy your own item.');
  const sellerSnap = await payoutDoc(item.sellerId).get();
  const seller = sellerSnap.exists ? sellerSnap.data() : null;
  if (!sellerCanBePaid(seller)) {
    throw new HttpsError('failed-precondition', 'Seller has not set up payouts yet.');
  }
  let amount;
  try { amount = priceToPence(item.price); } catch { throw new HttpsError('failed-precondition', 'Item price is not payable.'); }
  const origins = allowedOrigins();
  const back = safeReturnUrl(req.data?.returnUrl, origins, origins[0] + '/');
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [{ quantity: 1, price_data: {
      currency: 'gbp', unit_amount: amount,
      product_data: { name: String(item.title || 'KonnectS item').slice(0, 200) },
    } }],
    payment_intent_data: {
      application_fee_amount: commissionPence(amount),
      transfer_data: { destination: seller.stripeAccountId },
      metadata: { itemId, buyerId: req.auth.uid, sellerId: item.sellerId },
    },
    metadata: { itemId, buyerId: req.auth.uid, sellerId: item.sellerId },
    success_url: `${back}?checkout=done`,
    cancel_url: `${back}?checkout=cancelled`,
  }, { idempotencyKey: `konnects-checkout-${itemId}-${req.auth.uid}-${amount}` });
  return { url: session.url };
});

// Stripe calls this when a connected account changes. Register it in the Stripe dashboard as a
// "Connected accounts" webhook for the event account.updated (see README.md).
exports.stripeWebhook = onRequest(
  { region: 'europe-west2', secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET], maxInstances: 5 },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).send('Method not allowed'); return; }
    let event;
    try {
      event = stripe().webhooks.constructEvent(req.rawBody, req.headers['stripe-signature'], extractWebhookSecret(STRIPE_WEBHOOK_SECRET.value()));
    } catch (err) {
      logger.warn('Rejected Stripe webhook', { reason: err.message });
      res.status(400).send('Bad signature');
      return;
    }
    try {
      if (event.type === 'checkout.session.completed') {
        const s = event.data.object;
        const m = s.metadata || {};
        if (s.payment_status === 'paid' && m.itemId && m.buyerId && m.sellerId) {
          await db.doc(`orders/${s.id}`).set({
            itemId: m.itemId, buyerId: m.buyerId, sellerId: m.sellerId,
            amountPence: s.amount_total, commissionPence: commissionPence(s.amount_total),
            status: 'paid', livemode: s.livemode === true,
            createdAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          await db.doc(`items/${m.itemId}`).set({ status: 'sold', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        }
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

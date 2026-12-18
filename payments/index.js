// KonnectS payment server: Stripe Connect onboarding for workers (step 1 and 2 of the payments plan).
// Deploy: see payments/README.md. Secrets live in Google Secret Manager, never in this repo.
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret, defineString, defineBoolean } = require('firebase-functions/params');
const { logger } = require('firebase-functions');
const admin = require('firebase-admin');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const Stripe = require('stripe');
const { sellerCanBePaid, v2AccountParams, extractSecretKey, extractWebhookSecrets, bagCheckout, explainError, assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl, commissionPence, priceToPence } = require('./lib');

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


// Buyer pays for a marketplace bag (or one item). Destination charge: Stripe takes the card payment,
// sends the seller their share to their connected account and keeps KonnectS 5% commission on the
// items. Prices and delivery come from Firestore and the server, never from the app.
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

  const sellerSnap = await payoutDoc(bag.sellerId).get();
  const sellerPayout = sellerSnap.exists && sameMode(sellerSnap.data()) ? sellerSnap.data() : null;
  if (!sellerCanBePaid(sellerPayout)) {
    throw new HttpsError('failed-precondition', 'This seller has not set up payouts yet, so they cannot take card payments.');
  }
  const origins = allowedOrigins();
  const back = safeReturnUrl(req.data?.returnUrl, origins, origins[0] + '/');
  const meta = {
    itemIds: itemIds.join(','), buyerId: req.auth.uid, sellerId: bag.sellerId,
    itemsPence: String(bag.itemsPence), deliveryPence: String(bag.deliveryPence),
    commissionPence: String(bag.commissionPence), delivery: bag.method,
  };
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: bag.lines,
    payment_intent_data: {
      application_fee_amount: bag.commissionPence,
      transfer_data: { destination: sellerSnap.data().stripeAccountId },
      metadata: meta,
    },
    metadata: meta,
    success_url: `${back}?checkout=done`,
    cancel_url: `${back}?checkout=cancelled`,
  }, { idempotencyKey: `konnects-bag-${req.auth.uid}-${itemIds.join('.')}-${bag.method}-${bag.totalPence}`.slice(0, 255) });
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
      if (event.type === 'checkout.session.completed') {
        const s = event.data.object;
        const m = s.metadata || {};
        // Bags carry itemIds; sessions made before bags carry a single itemId.
        const itemIds = (m.itemIds || m.itemId || '').split(',').filter(Boolean);
        if (s.payment_status === 'paid' && itemIds.length && m.buyerId && m.sellerId) {
          const batch = db.batch();
          batch.set(db.doc(`orders/${s.id}`), {
            itemIds, itemId: itemIds[0], buyerId: m.buyerId, sellerId: m.sellerId,
            amountPence: s.amount_total,
            itemsPence: Number(m.itemsPence) || s.amount_total,
            deliveryPence: Number(m.deliveryPence) || 0,
            delivery: m.delivery || null,
            commissionPence: Number(m.commissionPence) || commissionPence(s.amount_total),
            status: 'paid', livemode: s.livemode === true,
            createdAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          for (const id of itemIds) {
            batch.set(db.doc(`items/${id}`), { status: 'sold', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          }
          await batch.commit();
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

// ---------------------------------------------------------------------------
// HMRC tax estimates, payroll ledger and the S3 tax filing archive (see README.md, "Tax").
// ---------------------------------------------------------------------------
const tax = require('./taxCalculator');
const taxArchive = require('./taxArchive');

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

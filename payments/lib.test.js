const test = require('node:test');
const assert = require('node:assert');
const { assertKeyAllowed, payoutStatusFromAccount, safeReturnUrl, commissionPence, priceToPence } = require('./lib');

test('test keys are accepted', () => {
  assert.strictEqual(assertKeyAllowed('sk_test_abc', false), 'test');
  assert.strictEqual(assertKeyAllowed('rk_test_abc', false), 'test');
});
test('live keys are refused unless ALLOW_LIVE_PAYMENTS is true', () => {
  assert.throws(() => assertKeyAllowed('sk_live_abc', false), /Refusing/);
  assert.strictEqual(assertKeyAllowed('sk_live_abc', true), 'live');
});
test('missing or publishable keys are refused', () => {
  assert.throws(() => assertKeyAllowed('', false));
  assert.throws(() => assertKeyAllowed('pk_test_abc', false));
});
test('status mapping', () => {
  assert.strictEqual(payoutStatusFromAccount({ id: 'acct_1' }).status, 'onboarding');
  assert.strictEqual(payoutStatusFromAccount({ id: 'acct_1', details_submitted: true }).status, 'pending_verification');
  assert.strictEqual(payoutStatusFromAccount({ id: 'acct_1', details_submitted: true, requirements: { disabled_reason: 'requirements.past_due' } }).status, 'restricted');
  const ok = payoutStatusFromAccount({ id: 'acct_1', charges_enabled: true, payouts_enabled: true, details_submitted: true, requirements: { currently_due: [] } });
  assert.deepStrictEqual(ok, { stripeAccountId: 'acct_1', status: 'active', chargesEnabled: true, transfersEnabled: false, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0 });
});
test('return URL only goes back to our own sites', () => {
  const allowed = ['https://konnects1.web.app'];
  assert.strictEqual(safeReturnUrl('https://konnects1.web.app/worker?x=1', allowed, 'F'), 'https://konnects1.web.app/worker');
  assert.strictEqual(safeReturnUrl('https://evil.example/', allowed, 'F'), 'F');
  assert.strictEqual(safeReturnUrl('not a url', allowed, 'F'), 'F');
  assert.strictEqual(safeReturnUrl(undefined, allowed, 'F'), 'F');
});
test('commission: 0% in the launch window, standard 5% after it', () => {
  const inWindow = Date.UTC(2026, 11, 18); // default launch start 2026-12-17
  const afterWindow = Date.UTC(2027, 1, 17);
  assert.strictEqual(commissionPence(10000, inWindow), 0);
  assert.strictEqual(commissionPence(10000, afterWindow), 500);
  assert.strictEqual(commissionPence(999, afterWindow), 50);
  assert.throws(() => commissionPence(0, afterWindow));
});

const { launchWindow, commissionRateAt } = require('./lib');
test('launch window: start + 2 calendar months, boundary is exact', () => {
  assert.deepStrictEqual(
    (({ startDate, endDate }) => ({ startDate, endDate }))(launchWindow('2026-12-17')),
    { startDate: '2026-12-17', endDate: '2027-02-17' });
  assert.strictEqual(commissionRateAt(Date.UTC(2026, 11, 17), '2026-12-17'), 0); // launch day
  assert.strictEqual(commissionRateAt(Date.UTC(2027, 1, 16, 23, 59, 59), '2026-12-17'), 0); // last free moment
  assert.strictEqual(commissionRateAt(Date.UTC(2027, 1, 17), '2026-12-17'), 0.05); // boundary: 5% from here
  assert.strictEqual(commissionRateAt(Date.UTC(2026, 11, 1), '2026-12-17'), 0); // before launch: never charged
  // A different confirmed start date moves the whole window.
  assert.strictEqual(launchWindow('2027-01-31').endDate, '2027-03-31');
  assert.strictEqual(launchWindow('2026-12-31').endDate, '2027-02-28'); // month-end clamp
  // Unset/invalid config falls back to the advertised launch date, not 0% forever.
  assert.strictEqual(launchWindow(undefined).startDate, '2026-12-17');
  assert.strictEqual(launchWindow('not-a-date').startDate, '2026-12-17');
  assert.strictEqual(launchWindow('2027-02-30').startDate, '2026-12-17');
});
test('price to pence', () => {
  assert.strictEqual(priceToPence(10), 1000);
  assert.strictEqual(priceToPence('2.50'), 250);
  assert.throws(() => priceToPence(0.1));
});

const { cleanKey, explainError } = require('./lib');
test('pasted keys are trimmed', () => {
  assert.strictEqual(cleanKey('  sk_test_abc\r\n'), 'sk_test_abc');
  assert.strictEqual(cleanKey(undefined), '');
});
test('errors the app would only see as "internal" get a reason', () => {
  assert.strictEqual(explainError({ type: 'StripeAuthenticationError', message: 'Invalid API Key provided: sk_test_***' }).code, 'failed-precondition');
  assert.doesNotMatch(explainError({ type: 'StripeAuthenticationError', message: 'Invalid API Key provided: sk_test_abc' }).message, /sk_test_abc/);
  assert.match(explainError({ type: 'StripeInvalidRequestError', message: 'You can only create new accounts if you have signed up for Connect' }).message, /^Stripe: You can only/);
  assert.strictEqual(explainError({ type: 'StripeConnectionError' }).code, 'unavailable');
  let cfg; try { assertKeyAllowed('pk_test_abc', false); } catch (e) { cfg = e; }
  assert.match(explainError(cfg).message, /should start with sk_test_/);
  assert.strictEqual(explainError(new Error('boom')), null);
});

const { extractSecretKey, extractWebhookSecrets } = require('./lib');
test('the key is picked out of a messy file', () => {
  assert.strictEqual(extractSecretKey('﻿sk_test_Abc123\r\n'), 'sk_test_Abc123');
  // both keys saved in one file
  assert.strictEqual(extractSecretKey('sk_test_Abc123\r\nwhsec_Xyz/9=\r\n'), 'sk_test_Abc123');
  assert.deepStrictEqual(extractWebhookSecrets('sk_test_Abc123\r\nwhsec_Xyz/9=\r\n'), ['whsec_Xyz/9=']);
  // same key pasted twice
  assert.strictEqual(extractSecretKey('sk_test_Abc123 sk_test_Abc123'), 'sk_test_Abc123');
  assert.strictEqual(extractSecretKey('Secret key: sk_test_Abc123'), 'sk_test_Abc123');
  // pasted twice with nothing in between
  assert.strictEqual(extractSecretKey('sk_test_Abc123sk_test_Abc123'), 'sk_test_Abc123');
  assert.deepStrictEqual(extractWebhookSecrets('whsec_Xyz9whsec_Xyz9'), ['whsec_Xyz9']);
});
test('two different keys are refused with a clear reason', () => {
  assert.throws(() => extractSecretKey('sk_test_aaa\nsk_test_bbb'), /2 different keys/);
});
test('a bad header character is explained as a key problem, not an outage', () => {
  const r = explainError({ type: 'StripeConnectionError', message: 'Invalid character in header content ["Authorization"]' });
  assert.strictEqual(r.code, 'failed-precondition');
});

const { sellerCanBePaid, v2AccountParams } = require('./lib');
test('a v2 recipient account is active once transfers and payouts are on', () => {
  const v2 = payoutStatusFromAccount({ id: 'acct_2', charges_enabled: false, payouts_enabled: true, details_submitted: true, capabilities: { transfers: 'active' } });
  assert.strictEqual(v2.status, 'active');
  assert.strictEqual(v2.transfersEnabled, true);
  assert.strictEqual(payoutStatusFromAccount({ id: 'acct_2', payouts_enabled: true, capabilities: { transfers: 'pending' } }).status, 'onboarding');
});
test('checkout pays sellers on v1 or v2 accounts, never on unfinished ones', () => {
  assert.strictEqual(sellerCanBePaid({ stripeAccountId: 'acct_1', chargesEnabled: true }), true);
  assert.strictEqual(sellerCanBePaid({ stripeAccountId: 'acct_2', transfersEnabled: true }), true);
  assert.strictEqual(sellerCanBePaid({ stripeAccountId: 'acct_3', chargesEnabled: false, transfersEnabled: false }), false);
  assert.strictEqual(sellerCanBePaid(null), false);
});
test('v2 account request: UK recipient, Express dashboard, platform carries fees and losses', () => {
  const p = v2AccountParams({ uid: 'u1', email: 'a@example.com', name: 'Ann' });
  assert.strictEqual(p.dashboard, 'express');
  assert.deepStrictEqual(p.identity, { country: 'gb', entity_type: 'individual' });
  assert.deepStrictEqual(p.defaults.responsibilities, { fees_collector: 'application', losses_collector: 'application' });
  assert.strictEqual(p.configuration.recipient.capabilities.stripe_balance.stripe_transfers.requested, true);
  assert.strictEqual(p.metadata.firebaseUid, 'u1');
});

const { bagCheckout } = require('./lib');
const item = (o) => ({ id: 'i1', title: 'Chair', price: 20, sellerId: 'sel', status: 'available', ...o });
test('two webhook secrets (one per Stripe destination) are both kept', () => {
  assert.deepStrictEqual(extractWebhookSecrets('whsec_aaa\r\nwhsec_bbb\r\n'), ['whsec_aaa', 'whsec_bbb']);
});
test('a bag from one seller: server prices, delivery, 0% launch commission on items', () => {
  const b = bagCheckout({ items: [item(), item({ id: 'i2', price: 12.5 })], buyerId: 'buyer', shipping: 'individual', nowMs: Date.UTC(2026, 11, 18) });
  assert.strictEqual(b.itemsPence, 3250);
  assert.strictEqual(b.deliveryPence, 499);
  assert.strictEqual(b.totalPence, 3749);
  assert.strictEqual(b.commissionPence, 0);
  assert.strictEqual(b.commissionRate, 0);
  assert.strictEqual(b.sellerNetPence, 3749);
  // After the window the standard 5% applies to items only, not delivery.
  const after = bagCheckout({ items: [item(), item({ id: 'i2', price: 12.5 })], buyerId: 'buyer', shipping: 'individual', nowMs: Date.UTC(2027, 1, 17) });
  assert.strictEqual(after.commissionPence, 163);
  assert.strictEqual(after.commissionRate, 0.05);
  assert.strictEqual(after.sellerNetPence, 3749 - 163);
  assert.strictEqual(b.lines.length, 3);
  assert.strictEqual(b.sellerId, 'sel');
  assert.strictEqual(bagCheckout({ items: [item()], buyerId: 'b', shipping: 'group' }).deliveryPence, 350);
  assert.strictEqual(bagCheckout({ items: [item()], buyerId: 'b', shipping: 'anything' }).deliveryPence, 499);
});
test('a bag is refused when it cannot be one Stripe payment', () => {
  assert.throws(() => bagCheckout({ items: [item(), item({ id: 'i2', sellerId: 'other' })], buyerId: 'b' }), /different sellers/);
  assert.throws(() => bagCheckout({ items: [item({ status: 'sold' })], buyerId: 'b' }), /no longer available/);
  assert.throws(() => bagCheckout({ items: [item()], buyerId: 'sel' }), /your own item/);
  assert.throws(() => bagCheckout({ items: [item({ price: 0 })], buyerId: 'b' }), /free or under 30p/);
  assert.throws(() => bagCheckout({ items: [], buyerId: 'b' }), /empty/);
});

const { saleSplit, saleAvailableAtMs, sellerCanWithdraw, walletBalances, releasableCredits, transferDefinitelyFailed, withdrawalErrorMessage } = require('./lib');

test('sale split: seller keeps items and delivery minus commission on the items', () => {
  assert.deepStrictEqual(saleSplit({ amountTotal: 12499, itemsPence: 12000, deliveryPence: 499, commissionPence: 600 }),
    { grossAmount: 12499, itemsAmount: 12000, deliveryFee: 499, platformFee: 600, sellerNetAmount: 11899 });
  // A fee recorded at checkout inside the window stays 0 even if the webhook
  // is processed after the window ends.
  assert.strictEqual(saleSplit({ amountTotal: 12499, itemsPence: 12000, deliveryPence: 499, commissionPence: 0, nowMs: Date.UTC(2027, 2, 1) }).platformFee, 0);
  // Old sessions without the breakdown fall back to commission on total minus delivery.
  assert.strictEqual(saleSplit({ amountTotal: 1000, nowMs: Date.UTC(2026, 11, 18) }).platformFee, 0);
  assert.strictEqual(saleSplit({ amountTotal: 1000, nowMs: Date.UTC(2027, 1, 17) }).platformFee, 50);
  assert.throws(() => saleSplit({ amountTotal: 0 }));
});
test('sale hold', () => {
  assert.strictEqual(saleAvailableAtMs(0, 7), 7 * 86400000);
  assert.strictEqual(saleAvailableAtMs(1000, 0), 1000);
  assert.strictEqual(saleAvailableAtMs(0, 'x'), 7 * 86400000);
});
test('withdrawals need payouts on, not just an account', () => {
  assert.strictEqual(sellerCanWithdraw(null), false);
  assert.strictEqual(sellerCanWithdraw({ stripeAccountId: 'acct_1', transfersEnabled: true, payoutsEnabled: false }), false);
  assert.strictEqual(sellerCanWithdraw({ stripeAccountId: 'acct_1', transfersEnabled: true, payoutsEnabled: true }), true);
});
test('wallet from the other Stripe mode reads as empty', () => {
  const w = { livemode: false, pendingBalance: 500, availableBalance: 300, withdrawalInProgress: 'w1' };
  assert.strictEqual(walletBalances(w, false).availableBalance, 300);
  assert.strictEqual(walletBalances(w, false).withdrawalInProgress, 'w1');
  assert.deepStrictEqual(walletBalances(w, true), { sameMode: false, pendingBalance: 0, availableBalance: 0, totalEarned: 0, totalWithdrawn: 0, taxReserveBalance: 0, taxYear: null, taxYearGross: 0, taxYearFees: 0, withdrawalInProgress: null, commissionDueBalance: 0 });
  const t = walletBalances({ livemode: true, taxReserveBalance: 260, taxYear: '2026-27', taxYearGross: 9000, taxYearFees: 400 }, true);
  assert.strictEqual(t.taxReserveBalance, 260);
  assert.strictEqual(t.taxYear, '2026-27');
  assert.strictEqual(walletBalances({ livemode: false, taxReserveBalance: 260 }, true).taxReserveBalance, 0);
  assert.strictEqual(walletBalances(undefined, false).pendingBalance, 0);
  assert.strictEqual(walletBalances({ livemode: false, pendingBalance: -5 }, false).pendingBalance, 0);
});
test('only matured credits from the same mode are released', () => {
  const credits = [
    { id: 'a', amount: 100, availableAtMs: 10, livemode: false },
    { id: 'b', amount: 200, availableAtMs: 99, livemode: false },
    { id: 'c', amount: 300, availableAtMs: 10, livemode: true },
  ];
  assert.deepStrictEqual(releasableCredits(credits, 50, false), { ids: ['a'], amount: 100 });
  assert.deepStrictEqual(releasableCredits(credits, 100, false), { ids: ['a', 'b'], amount: 300 });
});
test('only definite Stripe refusals roll a withdrawal back', () => {
  assert.strictEqual(transferDefinitelyFailed({ type: 'StripeInvalidRequestError' }), true);
  assert.strictEqual(transferDefinitelyFailed({ type: 'StripeConnectionError' }), false);
  assert.strictEqual(transferDefinitelyFailed({ type: 'StripeAPIError' }), false);
  assert.match(withdrawalErrorMessage({ code: 'balance_insufficient' }), /clearing/);
});

// ---------- Shop & Drop errands ----------
{
  const { errandCheckout, errandPlatformFee } = require('./lib');
  const order = (extra = {}) => ({
    buyerId: 'cora', driverId: 'dave', status: 'awaiting_payment', itemsTotalPence: 4235,
    store: { name: 'Tesco Camden' },
    quote: { travelAllowancePence: 300, timeBlockPence: 600, timeBlocks: 2, driverCommissionPence: 200, platformFeePence: 0 },
    ...extra,
  });

  test('errand fee is 5% of the service charge, rounded half up (same as the app and rules)', () => {
    assert.strictEqual(errandPlatformFee(1700), 85);
    assert.strictEqual(errandPlatformFee(10), 1);
    assert.strictEqual(errandPlatformFee(9), 0);
    assert.strictEqual(errandPlatformFee(0), 0);
  });

  test('errand checkout charges every part and recomputes the fee', () => {
    const c = errandCheckout({ order: order(), buyerId: 'cora' });
    assert.strictEqual(c.totalPence, 4235 + 300 + 1200 + 200 + 85);
    assert.strictEqual(c.platformFeePence, 85); // not the 0 stored on the order
    assert.strictEqual(c.driverNetPence, c.totalPence - 85);
    assert.strictEqual(c.lines.reduce((s, l) => s + l.price_data.unit_amount, 0), c.totalPence);
    assert.deepStrictEqual(c.lines.map(l => l.price_data.product_data.name), [
      'Shopping at Tesco Camden (receipt total)', 'Travel allowance', 'Driver time (2 × 30 min)', 'Driver commission', 'KonnectS service fee',
    ]);
  });

  test('a free service charges the shopping only, with no £0 lines', () => {
    const c = errandCheckout({ order: order({ quote: { travelAllowancePence: 0, timeBlockPence: 0, timeBlocks: 1, driverCommissionPence: 0 } }), buyerId: 'cora' });
    assert.strictEqual(c.totalPence, 4235);
    assert.strictEqual(c.lines.length, 1);
  });

  test('errand checkout refuses the wrong buyer, the wrong stage and bad prices', () => {
    const code = (fn) => { try { fn(); } catch (e) { return e.bagCode; } return null; };
    assert.strictEqual(code(() => errandCheckout({ order: order(), buyerId: 'nina' })), 'permission-denied');
    assert.strictEqual(code(() => errandCheckout({ order: order({ status: 'shopping' }), buyerId: 'cora' })), 'failed-precondition');
    assert.strictEqual(code(() => errandCheckout({ order: order({ payment: { status: 'paid' } }), buyerId: 'cora' })), 'failed-precondition');
    assert.strictEqual(code(() => errandCheckout({ order: order({ itemsTotalPence: 50001 }), buyerId: 'cora' })), 'failed-precondition');
    assert.strictEqual(code(() => errandCheckout({ order: order({ itemsTotalPence: 10, quote: { travelAllowancePence: 0, timeBlockPence: 0, timeBlocks: 1, driverCommissionPence: 0 } }), buyerId: 'cora' })), 'failed-precondition');
  });
}

const { checkoutExpiry, saleConflicts, refundReversal } = require('./lib');

test('checkoutExpiry: 30 to 45 minutes ahead, same bucket for retries', () => {
  const t = Date.UTC(2026, 11, 18, 10, 7, 0);
  const a = checkoutExpiry(t);
  const b = checkoutExpiry(t + 5 * 60 * 1000);
  assert.equal(a.bucket, b.bucket);
  assert.equal(a.expiresAt, b.expiresAt);
  for (const now of [t, t + 5 * 60 * 1000]) {
    const ahead = a.expiresAt * 1000 - now;
    assert.ok(ahead >= 30 * 60 * 1000 && ahead <= 45 * 60 * 1000, `ahead ${ahead}`);
  }
  assert.notEqual(checkoutExpiry(t + 15 * 60 * 1000).bucket, a.bucket);
});

test('saleConflicts: flags items another order sold or the seller took down', () => {
  assert.deepEqual(saleConflicts([{ id: 'a', status: 'available' }], 'cs_1'), []);
  assert.deepEqual(saleConflicts([{ id: 'a', status: 'sold', soldOrderId: 'cs_1' }], 'cs_1'), []);
  assert.deepEqual(saleConflicts([{ id: 'a', status: 'sold', soldOrderId: 'cs_2' }], 'cs_1'), ['a']);
  assert.deepEqual(saleConflicts([{ id: 'a', status: 'sold' }, { id: 'b', status: 'deleted' }, { id: 'c', status: 'pending' }], 'cs_1'), ['a', 'b']);
  assert.deepEqual(saleConflicts([null], 'cs_1'), [null]);
});

test('refundReversal: takes back a held credit, leaves an available one for review', () => {
  const wallet = { pendingBalance: 900, availableBalance: 500, taxReserveBalance: 50, totalEarned: 2000, totalWithdrawn: 0 };
  const r = refundReversal({ credit: { amount: 850, released: false }, holdPence: 100, wallet, sellerNetAmount: 950 });
  assert.equal(r.action, 'reverse');
  assert.equal(r.wallet.pendingBalance, 50);
  assert.equal(r.wallet.taxReserveBalance, 0);
  assert.equal(r.wallet.totalEarned, 1050);
  assert.equal(r.wallet.availableBalance, 500);
  assert.equal(refundReversal({ credit: { amount: 850, released: true }, wallet }).action, 'review');
  assert.equal(refundReversal({ credit: { amount: 850, reversed: true }, wallet }).action, 'already');
  assert.equal(refundReversal({ credit: null, wallet }).action, 'none');
});

const { rideCheckout } = require('./lib');
const rideDoc = (o) => ({ riderId: 'cora', driverId: 'dave', status: 'accepted', fareEstimatePence: 710, ...o });
test('ride base fare: minimum shown at accept, 0% commission, rider only', () => {
  assert.deepStrictEqual(rideCheckout({ ride: rideDoc(), rideId: 'r1', riderId: 'cora', kind: 'base', nowMs: Date.UTC(2026, 11, 18) }),
    { amountPence: 710, commissionPence: 0, driverNetPence: 710, label: 'KonnectS ride fare' });
  for (const status of ['driver_arriving', 'in_progress', 'completed']) {
    assert.strictEqual(rideCheckout({ ride: rideDoc({ status }), rideId: 'r1', riderId: 'cora', kind: 'base' }).amountPence, 710);
  }
  assert.throws(() => rideCheckout({ ride: rideDoc({ status: 'searching', driverId: undefined }), rideId: 'r1', riderId: 'cora', kind: 'base' }), /driver must accept/);
  assert.throws(() => rideCheckout({ ride: rideDoc({ status: 'cancelled' }), rideId: 'r1', riderId: 'cora', kind: 'base' }), /cannot be paid/);
  assert.throws(() => rideCheckout({ ride: rideDoc({ paymentStatus: 'paid' }), rideId: 'r1', riderId: 'cora', kind: 'base' }), /already paid/);
  assert.throws(() => rideCheckout({ ride: rideDoc(), rideId: 'r1', riderId: 'dave', kind: 'base' }), /Only the rider/);
  assert.throws(() => rideCheckout({ ride: null, rideId: 'r1', riderId: 'cora', kind: 'base' }), /no longer exists/);
});
test('ride extra: accept pays full £5, reject pays half £2.50, capped', () => {
  const done = rideDoc({ status: 'completed', paymentStatus: 'paid', extraStatus: 'requested', extraAmountPence: 500 });
  assert.strictEqual(rideCheckout({ ride: done, rideId: 'r1', riderId: 'cora', kind: 'extra_full' }).amountPence, 500);
  assert.strictEqual(rideCheckout({ ride: done, rideId: 'r1', riderId: 'cora', kind: 'extra_half' }).amountPence, 250);
  assert.strictEqual(rideCheckout({ ride: { ...done, extraAmountPence: 501 }, rideId: 'r1', riderId: 'cora', kind: 'extra_half' }).amountPence, 251);
  assert.throws(() => rideCheckout({ ride: { ...done, extraAmountPence: 711 }, rideId: 'r1', riderId: 'cora', kind: 'extra_full' }), /not valid/);
  assert.throws(() => rideCheckout({ ride: { ...done, paymentStatus: 'unpaid' }, rideId: 'r1', riderId: 'cora', kind: 'extra_full' }), /fare first/);
  assert.throws(() => rideCheckout({ ride: { ...done, extraStatus: 'paid_half' }, rideId: 'r1', riderId: 'cora', kind: 'extra_half' }), /No extra/);
  assert.throws(() => rideCheckout({ ride: { ...done, status: 'in_progress' }, rideId: 'r1', riderId: 'cora', kind: 'extra_full' }), /after arrival/);
});

test('ride minimum derives from driver per-mile x distance when set', () => {
  const r = rideDoc({ driverPerMilePence: 200, tripDistanceMiles: 4.25 });
  assert.strictEqual(rideCheckout({ ride: r, rideId: 'r1', riderId: 'cora', kind: 'base' }).amountPence, 850);
});

test('ride commission follows the same window: 0% at launch, 5% after', () => {
  const inWindow = rideCheckout({ ride: rideDoc(), rideId: 'r1', riderId: 'cora', kind: 'base', nowMs: Date.UTC(2026, 11, 18) });
  assert.deepStrictEqual(
    { commissionPence: inWindow.commissionPence, driverNetPence: inWindow.driverNetPence },
    { commissionPence: 0, driverNetPence: 710 });
  const after = rideCheckout({ ride: rideDoc(), rideId: 'r1', riderId: 'cora', kind: 'base', nowMs: Date.UTC(2027, 1, 17) });
  assert.strictEqual(after.commissionPence, 36); // 5% of 710, rounded
  assert.strictEqual(after.driverNetPence, 710 - 36);
  const done = rideDoc({ status: 'completed', paymentStatus: 'paid', extraStatus: 'requested', extraAmountPence: 500 });
  const extraAfter = rideCheckout({ ride: done, rideId: 'r1', riderId: 'cora', kind: 'extra_full', nowMs: Date.UTC(2027, 1, 17) });
  assert.strictEqual(extraAfter.commissionPence, 25);
  assert.strictEqual(extraAfter.driverNetPence, 475);
});

const { cashRideSettlement, applyCommissionDebit, offsetCommissionDue, classifyExtraReason,
  rideReceiptSplit, checkoutPaymentConfig } = require('./lib');
test('cash settlement: driver confirms minimum, 0% in launch window, nothing debited', () => {
  const ride = rideDoc({ status: 'completed' });
  const s = cashRideSettlement({ ride, driverId: 'dave', nowMs: Date.UTC(2026, 11, 18) });
  assert.deepStrictEqual(s, { amountPence: 710, commissionPence: 0, commissionRate: 0, driverNetPence: 710 });
  const d = applyCommissionDebit({ availableBalance: 100, pendingBalance: 50, commissionDueBalance: 0 }, s.commissionPence);
  assert.deepStrictEqual([d.fromAvailable, d.fromPending, d.carriedDue], [0, 0, 0]);
  assert.equal(d.wallet.availableBalance, 100);
});
test('cash settlement: 5% after window debited available, then pending, shortfall carried', () => {
  const s = cashRideSettlement({ ride: rideDoc(), driverId: 'dave', nowMs: Date.UTC(2027, 1, 17) });
  assert.equal(s.commissionPence, 36); // 5% of 710 rounded
  assert.equal(s.driverNetPence, 674);
  const rich = applyCommissionDebit({ availableBalance: 1000, pendingBalance: 0, commissionDueBalance: 0 }, 36);
  assert.deepStrictEqual([rich.wallet.availableBalance, rich.fromAvailable, rich.carriedDue], [964, 36, 0]);
  const poor = applyCommissionDebit({ availableBalance: 10, pendingBalance: 20, commissionDueBalance: 5 }, 36);
  assert.deepStrictEqual([poor.fromAvailable, poor.fromPending, poor.carriedDue], [10, 20, 6]);
  assert.equal(poor.wallet.commissionDueBalance, 11);
  // Later credit clears the carried commission first.
  const cleared = offsetCommissionDue(poor.wallet, 100);
  assert.deepStrictEqual([cleared.offset, cleared.credited, cleared.wallet.commissionDueBalance], [11, 89, 0]);
  assert.equal(walletBalances({ livemode: false, commissionDueBalance: 11 }, false).commissionDueBalance, 11);
  assert.equal(walletBalances({ livemode: true, commissionDueBalance: 11 }, false).commissionDueBalance, 0);
});
test('cash settlement: only assigned driver, not twice, not before accept', () => {
  assert.throws(() => cashRideSettlement({ ride: rideDoc(), driverId: 'cora' }), /assigned driver/);
  assert.throws(() => cashRideSettlement({ ride: rideDoc({ paymentStatus: 'paid' }), driverId: 'dave' }), /already paid/);
  assert.throws(() => cashRideSettlement({ ride: rideDoc({ status: 'cancelled' }), driverId: 'dave' }), /only be confirmed/);
  // Per-mile minimum matches card checkout exactly.
  const r = rideDoc({ driverPerMilePence: 200, tripDistanceMiles: 4.25 });
  assert.equal(cashRideSettlement({ ride: r, driverId: 'dave' }).amountPence,
    rideCheckout({ ride: r, rideId: 'r1', riderId: 'cora', kind: 'base' }).amountPence);
});
test('tip checkout: rider-chosen, driver keeps 100%, once, capped', () => {
  const done = rideDoc({ status: 'completed', paymentStatus: 'paid' });
  assert.deepStrictEqual(rideCheckout({ ride: done, rideId: 'r1', riderId: 'cora', kind: 'tip', tipAmountPence: 300, nowMs: Date.UTC(2027, 1, 17) }),
    { amountPence: 300, commissionPence: 0, driverNetPence: 300, label: 'KonnectS driver tip' });
  assert.throws(() => rideCheckout({ ride: done, rideId: 'r1', riderId: 'cora', kind: 'tip', tipAmountPence: 29 }), /between 30p/);
  assert.throws(() => rideCheckout({ ride: done, rideId: 'r1', riderId: 'cora', kind: 'tip', tipAmountPence: 5001 }), /between 30p/);
  assert.throws(() => rideCheckout({ ride: { ...done, tipStatus: 'paid' }, rideId: 'r1', riderId: 'cora', kind: 'tip', tipAmountPence: 300 }), /already paid/);
  assert.throws(() => rideCheckout({ ride: rideDoc({ paymentStatus: 'paid' }), rideId: 'r1', riderId: 'cora', kind: 'tip', tipAmountPence: 300 }), /after arrival/);
});
test('tolls extra: pass-through, no commission; diversion extra keeps commission', () => {
  assert.equal(classifyExtraReason('Dartford toll'), 'tolls');
  assert.equal(classifyExtraReason('Congestion charge'), 'tolls');
  assert.equal(classifyExtraReason('Diversion, road closed'), 'diversion');
  assert.equal(classifyExtraReason('Waited 10 minutes'), 'other');
  const base = { status: 'completed', paymentStatus: 'paid', extraStatus: 'requested', extraAmountPence: 500 };
  const tolls = rideCheckout({ ride: rideDoc({ ...base, extraReason: 'ULEZ charge' }), rideId: 'r1', riderId: 'cora', kind: 'extra_full', nowMs: Date.UTC(2027, 1, 17) });
  assert.deepStrictEqual([tolls.commissionPence, tolls.driverNetPence, tolls.extraReasonClass], [0, 500, 'tolls']);
  const div = rideCheckout({ ride: rideDoc({ ...base, extraReason: 'Diversion' }), rideId: 'r1', riderId: 'cora', kind: 'extra_full', nowMs: Date.UTC(2027, 1, 17) });
  assert.deepStrictEqual([div.commissionPence, div.driverNetPence], [25, 475]);
});
test('receipt split: gross, commission, tax reserve estimate, driver net', () => {
  // £200 fare at 5%, driver already over the personal allowance this tax
  // year: the estimate must be positive and the split must add up.
  const r = rideReceiptSplit({ grossPence: 20000, commissionPence: 1000,
    ytdGrossPence: 3000000, ytdFeesPence: 150000, taxYear: '2026-27' });
  assert.equal(r.driverNetPence, 19000);
  assert.ok(r.taxReserveEstimatePence > 0 && r.taxReserveEstimatePence < r.driverNetPence);
  assert.equal(r.netAfterTaxReservePence, r.driverNetPence - r.taxReserveEstimatePence);
  assert.equal(r.grossPence, r.commissionPence + r.taxReserveEstimatePence + r.netAfterTaxReservePence);
  // Small first ride of the year: under trading/personal allowances, no reserve.
  const small = rideReceiptSplit({ grossPence: 710, commissionPence: 0, taxYear: '2026-27' });
  assert.deepStrictEqual([small.taxReserveEstimatePence, small.driverNetPence, small.netAfterTaxReservePence], [0, 710, 710]);
  // Commission derived from the dated window when not supplied.
  assert.equal(rideReceiptSplit({ grossPence: 710, nowMs: Date.UTC(2026, 11, 18) }).commissionPence, 0);
  assert.equal(rideReceiptSplit({ grossPence: 710, nowMs: Date.UTC(2027, 1, 17) }).commissionPence, 36);
  // Unknown tax year: no invented estimate.
  const unknown = rideReceiptSplit({ grossPence: 710, commissionPence: 0, taxYear: '2099-00' });
  assert.deepStrictEqual([unknown.taxEstimateAvailable, unknown.taxReserveEstimatePence], [false, 0]);
});
test('checkout payment config: card (Apple/Google Pay presentations), 3DS automatic', () => {
  assert.deepStrictEqual(checkoutPaymentConfig(), {
    allowed_payment_method_types: ['card'],
    payment_method_options: { card: { request_three_d_secure: 'automatic' } },
  });
});
// ---------- Shop & Drop: restricted goods ----------
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { errandCheckout } = require('./lib');
  const { RULES } = require('./restrictedItems');

  test('the server list of restricted words matches the app list', () => {
    const ts = fs.readFileSync(path.join(__dirname, '..', 'konnects', 'src', 'lib', 'restrictedItems.ts'), 'utf8');
    for (const r of RULES) {
      for (const term of r.terms) assert.ok(ts.includes(`'${term}'`), `app list is missing "${term}"`);
    }
    const appTerms = [...ts.matchAll(/terms: \[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]));
    assert.strictEqual(appTerms.length, RULES.reduce((n, r) => n + r.terms.length, 0));
  });

  test('errand checkout refuses restricted goods in items, notes or the order notes', () => {
    const base = {
      buyerId: 'cora', driverId: 'dave', status: 'awaiting_payment', itemsTotalPence: 1000, store: { name: 'Tesco' },
      quote: { travelAllowancePence: 300, timeBlockPence: 600, timeBlocks: 1, driverCommissionPence: 0 },
      items: [{ name: 'Milk', qty: 1, note: '' }], notes: '',
    };
    const code = (o) => { try { errandCheckout({ order: o, buyerId: 'cora' }); } catch (e) { return e.bagCode; } return null; };
    assert.strictEqual(code(base), null);
    assert.strictEqual(code({ ...base, items: [{ name: 'Vodka 70cl', qty: 1, note: '' }] }), 'failed-precondition');
    assert.strictEqual(code({ ...base, items: [{ name: 'Bread', qty: 1, note: 'and 20 cigarettes' }] }), 'failed-precondition');
    assert.strictEqual(code({ ...base, notes: 'add a kitchen knife' }), 'failed-precondition');
    assert.strictEqual(code({ ...base, items: [{ name: 'Ginger beer', qty: 1, note: '' }] }), null);
  });
}

const { canCancelOrder } = require('./lib');
test('collection checkout charges no delivery fee', () => {
  const item = (o = {}) => ({ id: 'i1', sellerId: 'sel', status: 'available', price: 10, title: 'Thing', ...o });
  const b = bagCheckout({ items: [item()], buyerId: 'b', shipping: 'collect' });
  assert.strictEqual(b.method, 'collect'); assert.strictEqual(b.deliveryPence, 0);
  assert.strictEqual(b.totalPence, b.itemsPence); assert.strictEqual(b.lines.length, 1);
});
test('buyer cancel guard: 24h window and before accept only', () => {
  const now = Date.UTC(2026, 11, 19, 12);
  const order = { buyerId: 'b', sellerId: 's', status: 'paid', fulfilmentStatus: 'paid', createdAt: { seconds: (now - 3600000) / 1000 } };
  assert.strictEqual(canCancelOrder(order, 'b', now).ok, true);
  assert.strictEqual(canCancelOrder(order, 's', now).ok, false);
  assert.strictEqual(canCancelOrder({ ...order, fulfilmentStatus: 'accepted' }, 'b', now).ok, false);
  assert.strictEqual(canCancelOrder({ ...order, fulfilmentStatus: 'out_for_delivery' }, 'b', now).ok, false);
  assert.strictEqual(canCancelOrder({ ...order, createdAt: { seconds: (now - 25 * 3600000) / 1000 } }, 'b', now).ok, false);
});

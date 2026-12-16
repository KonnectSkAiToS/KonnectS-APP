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
test('5% commission', () => {
  assert.strictEqual(commissionPence(10000), 500);
  assert.strictEqual(commissionPence(999), 50);
  assert.throws(() => commissionPence(0));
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

const { extractSecretKey, extractWebhookSecret } = require('./lib');
test('the key is picked out of a messy file', () => {
  assert.strictEqual(extractSecretKey('﻿sk_test_Abc123\r\n'), 'sk_test_Abc123');
  // both keys saved in one file
  assert.strictEqual(extractSecretKey('sk_test_Abc123\r\nwhsec_Xyz/9=\r\n'), 'sk_test_Abc123');
  assert.strictEqual(extractWebhookSecret('sk_test_Abc123\r\nwhsec_Xyz/9=\r\n'), 'whsec_Xyz/9=');
  // same key pasted twice
  assert.strictEqual(extractSecretKey('sk_test_Abc123 sk_test_Abc123'), 'sk_test_Abc123');
  assert.strictEqual(extractSecretKey('Secret key: sk_test_Abc123'), 'sk_test_Abc123');
  // pasted twice with nothing in between
  assert.strictEqual(extractSecretKey('sk_test_Abc123sk_test_Abc123'), 'sk_test_Abc123');
  assert.strictEqual(extractWebhookSecret('whsec_Xyz9whsec_Xyz9'), 'whsec_Xyz9');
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

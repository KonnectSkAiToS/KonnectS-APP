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
  assert.deepStrictEqual(ok, { stripeAccountId: 'acct_1', status: 'active', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0 });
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

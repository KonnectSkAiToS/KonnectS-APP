const test = require('node:test');
const assert = require('node:assert');
const { missingWithdrawalChecks, assertWithdrawalAllowed, sellerIdProofPath, stripeAccountLinked } = require('./compliance');

const approved = {
  status: 'approved', stripeAccountLinked: true,
  idProof: { documentType: 'passport', storagePath: 'seller_verifications/u1/1700.jpg', verified: true },
  rightToWork: { shareCode: 'W12345678', dateOfBirth: '1990-01-01', verified: true },
};
const payoutOk = { payoutsEnabled: true, chargesEnabled: true };

test('a fully approved seller has nothing missing', () => {
  assert.deepStrictEqual(missingWithdrawalChecks(approved, payoutOk), []);
});

test('no record at all: every check is missing', () => {
  assert.deepStrictEqual(missingWithdrawalChecks(null, null), ['stripe', 'idProof', 'rightToWork', 'approval']);
});

test('each check fails on its own', () => {
  assert.deepStrictEqual(missingWithdrawalChecks({ ...approved, stripeAccountLinked: false }, payoutOk), ['stripe']);
  assert.deepStrictEqual(missingWithdrawalChecks(approved, { payoutsEnabled: false, chargesEnabled: true }), ['stripe']);
  assert.deepStrictEqual(missingWithdrawalChecks({ ...approved, idProof: { ...approved.idProof, verified: false } }, payoutOk), ['idProof']);
  assert.deepStrictEqual(missingWithdrawalChecks({ ...approved, idProof: { verified: true } }, payoutOk), ['idProof']);
  assert.deepStrictEqual(missingWithdrawalChecks({ ...approved, rightToWork: { ...approved.rightToWork, verified: false } }, payoutOk), ['rightToWork']);
  assert.deepStrictEqual(missingWithdrawalChecks({ ...approved, rightToWork: { verified: true } }, payoutOk), ['rightToWork']);
  for (const status of ['unverified', 'pending_review', 'rejected', undefined]) {
    assert.deepStrictEqual(missingWithdrawalChecks({ ...approved, status }, payoutOk), ['approval']);
  }
});

test('values of the wrong type never count as passed', () => {
  assert.deepStrictEqual(
    missingWithdrawalChecks({ status: 'approved', stripeAccountLinked: 'true', idProof: { storagePath: 'x', verified: 'yes' }, rightToWork: { shareCode: 'w1', verified: 1 } }, payoutOk),
    ['stripe', 'idProof', 'rightToWork'],
  );
});

function fakeDb(docs) {
  return { doc: path => ({ get: async () => ({ exists: path in docs, data: () => docs[path] }) }) };
}

test('assertWithdrawalAllowed throws failed-precondition with the missing items', async () => {
  await assert.rejects(
    assertWithdrawalAllowed(fakeDb({ 'users/u1/compliance/verification': { ...approved, status: 'pending_review' }, 'payout_accounts/u1': payoutOk }), 'u1'),
    err => err.code === 'failed-precondition' && err.details.missing.join() === 'approval',
  );
  await assert.rejects(assertWithdrawalAllowed(fakeDb({}), 'u1'), err => err.details.missing.length === 4);
  await assert.rejects(assertWithdrawalAllowed(fakeDb({}), ''), err => err.code === 'unauthenticated');
});

test('assertWithdrawalAllowed passes an approved seller', async () => {
  await assertWithdrawalAllowed(fakeDb({ 'users/u1/compliance/verification': approved, 'payout_accounts/u1': payoutOk }), 'u1');
});

test('stripeAccountLinked needs payouts and charges', () => {
  assert.strictEqual(stripeAccountLinked(payoutOk), true);
  assert.strictEqual(stripeAccountLinked({ payoutsEnabled: true }), false);
  assert.strictEqual(stripeAccountLinked(null), false);
});

test('sellerIdProofPath only returns the seller\'s own file', () => {
  assert.strictEqual(sellerIdProofPath('u1', approved), 'seller_verifications/u1/1700.jpg');
  assert.strictEqual(sellerIdProofPath('u2', approved), null);
  assert.strictEqual(sellerIdProofPath('u1', { idProof: { storagePath: 'seller_verifications/u1/../u2/a.jpg' } }), null);
  assert.strictEqual(sellerIdProofPath('u1', { idProof: { storagePath: 'verifications/u1/identity/a.jpg' } }), null);
  assert.strictEqual(sellerIdProofPath('../x', approved), null);
});

test('British or Irish citizens pass with a verified passport and no share code', () => {
  const bi = { ...approved, rightToWork: { route: 'british_irish', dateOfBirth: '1990-01-01', verified: true } };
  assert.deepStrictEqual(missingWithdrawalChecks(bi, payoutOk), []);
  assert.deepStrictEqual(missingWithdrawalChecks({ ...bi, idProof: { ...bi.idProof, documentType: 'driving_licence' } }, payoutOk), ['rightToWork']);
  assert.deepStrictEqual(missingWithdrawalChecks({ ...bi, rightToWork: { ...bi.rightToWork, verified: false } }, payoutOk), ['rightToWork']);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { isJobReview, ratingSummary, shouldPurgeMedia, mediaPrefix, verificationFilePath } = require('./lib');

const review = (id, rating, extra = {}) => ({ id, providerId: 'wanda', bookingId: id, rating, ...extra });

test('only booking-linked reviews stored under their booking ID count', () => {
  assert.equal(isJobReview('b1', review('b1', 5)), true);
  assert.equal(isJobReview('random', review('b1', 5)), false);
  assert.equal(isJobReview('b1', { providerId: 'wanda', rating: 5 }), false);
  assert.equal(isJobReview('b1', review('b1', 4.5)), false);
  assert.equal(isJobReview('b1', review('b1', 0)), false);
  assert.equal(isJobReview('b1', review('b1', 6)), false);
  assert.equal(isJobReview('b1', review('b1', 5, { providerId: '../x' })), false);
  assert.equal(isJobReview('b1', null), false);
});

test('rating is the average of job reviews to 2 decimal places, ignoring old open reviews', () => {
  const reviews = [
    review('b1', 5),
    review('b2', 4),
    review('b3', 4),
    { id: 'legacy', providerId: 'wanda', rating: 1 }, // written before phase 3: shown, not counted
  ];
  assert.deepEqual(ratingSummary(reviews), { rating: 4.33, reviewCount: 3 });
});

test('no job reviews means no rating', () => {
  assert.deepEqual(ratingSummary([]), { rating: 0, reviewCount: 0 });
  assert.deepEqual(ratingSummary([{ id: 'legacy', providerId: 'wanda', rating: 5 }]), { rating: 0, reviewCount: 0 });
});

test('photos are deleted when the customer declines or removes, not when hidden or unchanged', () => {
  assert.equal(shouldPurgeMedia({ status: 'pending_consent' }, { status: 'declined_by_customer' }), true);
  assert.equal(shouldPurgeMedia({ status: 'live' }, { status: 'removed_by_customer' }), true);
  assert.equal(shouldPurgeMedia({ status: 'removed_by_customer' }, { status: 'removed_by_customer' }), false);
  assert.equal(shouldPurgeMedia({ status: 'live' }, { status: 'hidden' }), false);
  assert.equal(shouldPurgeMedia({ status: 'pending_consent' }, { status: 'live' }), false);
  assert.equal(shouldPurgeMedia(undefined, { status: 'removed_by_customer' }), false);
});

test('the Storage prefix is one item folder and never wider', () => {
  assert.equal(mediaPrefix('wanda', 'b1'), 'portfolio/wanda/b1/');
  assert.equal(mediaPrefix('', 'b1'), null);
  assert.equal(mediaPrefix('wanda', ''), null);
  assert.equal(mediaPrefix('wanda/..', 'b1'), null);
  assert.equal(mediaPrefix('wanda', 'b1/'), null);
  assert.equal(mediaPrefix(undefined, 'b1'), null);
});

test('verification files: only the path inside that user and document folder', () => {
  const rec = (path, storage = 'firebase') => ({ storage, path });
  assert.equal(verificationFilePath('vic', 'identity', rec('verifications/vic/identity/1765.jpg')), 'verifications/vic/identity/1765.jpg');
  assert.equal(verificationFilePath('vic', 'motorInsurance', rec('verifications/vic/motorInsurance/1.pdf')), 'verifications/vic/motorInsurance/1.pdf');
  assert.equal(verificationFilePath('vic', 'identity', rec('verifications/eve/identity/1.jpg')), null);
  assert.equal(verificationFilePath('vic', 'identity', rec('verifications/vic/drivingLicence/1.jpg')), null);
  assert.equal(verificationFilePath('vic', 'identity', rec('verifications/vic/identity/../../eve/x.jpg')), null);
  assert.equal(verificationFilePath('vic', 'identity', rec('documents/vic/a.pdf', 'aws')), null);
  assert.equal(verificationFilePath('vic', 'dbsCertificate', rec('verifications/vic/dbsCertificate/1.pdf')), 'verifications/vic/dbsCertificate/1.pdf');
  assert.equal(verificationFilePath('vic', 'phvDriverLicence', rec('verifications/vic/phvDriverLicence/1.jpg')), 'verifications/vic/phvDriverLicence/1.jpg');
  assert.equal(verificationFilePath('vic', 'phvVehicleLicence', rec('verifications/vic/phvVehicleLicence/1.jpg')), 'verifications/vic/phvVehicleLicence/1.jpg');
  assert.equal(verificationFilePath('vic', 'motCertificate', rec('verifications/vic/motCertificate/1.jpg')), 'verifications/vic/motCertificate/1.jpg');
  // Driver licence path must not open under the vehicle licence type, or vice versa.
  assert.equal(verificationFilePath('vic', 'phvVehicleLicence', rec('verifications/vic/phvDriverLicence/1.jpg')), null);
  assert.equal(verificationFilePath('vic', 'passport', rec('verifications/vic/passport/1.jpg')), null);
  assert.equal(verificationFilePath('', 'identity', rec('verifications//identity/1.jpg')), null);
});

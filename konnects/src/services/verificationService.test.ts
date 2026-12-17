import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/firebase', () => ({ db: {}, storage: {}, auth: {} }));

import {
  badgeFor, canChange, validateVerificationFile, verificationContentType, verificationFileName,
  verificationProgress, type VerificationDocRecord, type VerificationDocs, type VerificationDocStatus,
} from './verificationService';

const rec = (docType: VerificationDocRecord['docType'], status: VerificationDocStatus): VerificationDocRecord => ({
  docType, status, storage: 'firebase', path: `verifications/u/${docType}/1.jpg`,
  fileName: 'a.jpg', contentType: 'image/jpeg', size: 100, source: 'upload',
});

describe('verificationProgress', () => {
  it('counts nothing for a new user', () => {
    expect(verificationProgress({})).toMatchObject({ done: 0, total: 4, percent: 0, canSubmit: false, allVerified: false });
  });

  it('counts attached documents and only allows submit once all 4 are in', () => {
    const docs: VerificationDocs = { identity: rec('identity', 'uploaded'), drivingLicence: rec('drivingLicence', 'uploaded') };
    expect(verificationProgress(docs)).toMatchObject({ done: 2, percent: 50, canSubmit: false });
    docs.vehicleLogbook = rec('vehicleLogbook', 'uploaded');
    docs.motorInsurance = rec('motorInsurance', 'uploaded');
    expect(verificationProgress(docs)).toMatchObject({ done: 4, percent: 100, canSubmit: true });
    expect(verificationProgress(docs).readyToSubmit).toHaveLength(4);
  });

  it('does not count a document that needs re-upload', () => {
    const docs: VerificationDocs = {
      identity: rec('identity', 'verified'), drivingLicence: rec('drivingLicence', 'needs_reupload'),
      vehicleLogbook: rec('vehicleLogbook', 'pending_review'), motorInsurance: rec('motorInsurance', 'pending_review'),
    };
    expect(verificationProgress(docs)).toMatchObject({ done: 3, percent: 75, canSubmit: false });
  });

  it('allows resubmitting just the replaced document', () => {
    const docs: VerificationDocs = {
      identity: rec('identity', 'verified'), drivingLicence: rec('drivingLicence', 'uploaded'),
      vehicleLogbook: rec('vehicleLogbook', 'pending_review'), motorInsurance: rec('motorInsurance', 'verified'),
    };
    const p = verificationProgress(docs);
    expect(p.canSubmit).toBe(true);
    expect(p.readyToSubmit).toEqual(['drivingLicence']);
  });

  it('knows when everything is verified and nothing is left to submit', () => {
    const docs: VerificationDocs = {
      identity: rec('identity', 'verified'), drivingLicence: rec('drivingLicence', 'verified'),
      vehicleLogbook: rec('vehicleLogbook', 'verified'), motorInsurance: rec('motorInsurance', 'verified'),
    };
    expect(verificationProgress(docs)).toMatchObject({ allVerified: true, canSubmit: false, percent: 100 });
  });
});

describe('badges and locking', () => {
  it('labels each state', () => {
    expect(badgeFor(undefined).label).toBe('Not uploaded');
    expect(badgeFor(rec('identity', 'uploaded')).label).toBe('Uploaded');
    expect(badgeFor(rec('identity', 'pending_review')).label).toBe('Pending review');
    expect(badgeFor(rec('identity', 'verified')).label).toBe('Verified');
    expect(badgeFor(rec('identity', 'needs_reupload')).label).toBe('Needs re-upload');
  });

  it('locks documents under review or verified', () => {
    expect(canChange(undefined)).toBe(true);
    expect(canChange(rec('identity', 'uploaded'))).toBe(true);
    expect(canChange(rec('identity', 'needs_reupload'))).toBe(true);
    expect(canChange(rec('identity', 'pending_review'))).toBe(false);
    expect(canChange(rec('identity', 'verified'))).toBe(false);
  });
});

describe('file checks', () => {
  it('accepts photos and PDFs up to 10 MB', () => {
    expect(validateVerificationFile({ type: 'image/jpeg', name: 'a.jpg', size: 1000 })).toBeNull();
    expect(validateVerificationFile({ type: 'application/pdf', name: 'a.pdf', size: 10 * 1024 * 1024 })).toBeNull();
    expect(validateVerificationFile({ type: '', name: 'IMG_1.HEIC', size: 1000 })).toBeNull();
  });

  it('rejects other types, empty and oversized files', () => {
    expect(validateVerificationFile({ type: 'text/plain', name: 'a.txt', size: 10 })).toMatch(/PDF/);
    expect(validateVerificationFile({ type: 'image/png', name: 'a.png', size: 0 })).toMatch(/empty/);
    expect(validateVerificationFile({ type: 'image/png', name: 'a.png', size: 11 * 1024 * 1024 })).toMatch(/10 MB/);
  });

  it('normalises content types and builds safe storage names', () => {
    expect(verificationContentType({ type: 'image/jpg' })).toBe('image/jpeg');
    expect(verificationFileName('application/pdf', 123)).toBe('123.pdf');
    expect(verificationFileName('image/jpeg', 5)).toMatch(/^[A-Za-z0-9_-]{1,64}[.](jpg|png|webp|heic|pdf)$/);
  });
});

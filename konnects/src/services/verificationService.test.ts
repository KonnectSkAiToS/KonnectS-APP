import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/firebase', () => ({ db: {}, storage: {}, auth: {} }));

import {
  normaliseShareCode, formatShareCode, validateRightToWork,
  badgeFor, canChange, validateVerificationFile, verificationContentType, verificationFileName,
  verificationProgress, validateVerificationMetadata, cleanVerificationMetadata,
  VERIFICATION_REQUIREMENTS, VERIFICATION_DOC_TYPES, requiredDocTypes, requirementsForServices, needsPhvDriverLicence,
  type VerificationDocRecord, type VerificationDocs, type VerificationDocStatus,
} from './verificationService';

const rec = (docType: VerificationDocRecord['docType'], status: VerificationDocStatus): VerificationDocRecord => ({
  docType, status, storage: 'firebase', path: `verifications/u/${docType}/1.jpg`,
  fileName: 'a.jpg', contentType: 'image/jpeg', size: 100, source: 'upload',
});

describe('verificationProgress', () => {
  it('counts nothing for a new user', () => {
    expect(verificationProgress({})).toMatchObject({ done: 0, total: 9, percent: 0, canSubmit: false, allVerified: false });
  });

  it('counts attached documents and only allows submit once all 9 are in', () => {
    const docs: VerificationDocs = { identity: rec('identity', 'uploaded'), drivingLicence: rec('drivingLicence', 'uploaded') };
    expect(verificationProgress(docs)).toMatchObject({ done: 2, canSubmit: false });
    docs.vehicleLogbook = rec('vehicleLogbook', 'uploaded');
    docs.motorInsurance = rec('motorInsurance', 'uploaded');
    expect(verificationProgress(docs)).toMatchObject({ done: 4, canSubmit: false });
    docs.rightToWork = { docType: 'rightToWork', status: 'uploaded', route: 'british_irish', dateOfBirth: '1990-01-01' };
    expect(verificationProgress(docs)).toMatchObject({ done: 5, canSubmit: false });
    docs.motCertificate = rec('motCertificate', 'uploaded');
    docs.phvVehicleLicence = rec('phvVehicleLicence', 'uploaded');
    expect(verificationProgress(docs)).toMatchObject({ done: 7, canSubmit: false });
    docs.dbsCertificate = rec('dbsCertificate', 'uploaded');
    docs.phvDriverLicence = rec('phvDriverLicence', 'uploaded');
    expect(verificationProgress(docs)).toMatchObject({ done: 9, percent: 100, canSubmit: true });
    expect(verificationProgress(docs).readyToSubmit).toHaveLength(9);
  });

  it('does not count a document that needs re-upload', () => {
    const docs: VerificationDocs = {
      identity: rec('identity', 'verified'), drivingLicence: rec('drivingLicence', 'needs_reupload'),
      vehicleLogbook: rec('vehicleLogbook', 'pending_review'), motorInsurance: rec('motorInsurance', 'pending_review'),
      rightToWork: rec('rightToWork', 'pending_review'),
    };
    expect(verificationProgress(docs)).toMatchObject({ done: 4, canSubmit: false });
  });

  it('allows resubmitting just the replaced document', () => {
    const docs: VerificationDocs = {
      identity: rec('identity', 'verified'), drivingLicence: rec('drivingLicence', 'uploaded'),
      vehicleLogbook: rec('vehicleLogbook', 'pending_review'), motorInsurance: rec('motorInsurance', 'verified'),
      motCertificate: rec('motCertificate', 'verified'), phvVehicleLicence: rec('phvVehicleLicence', 'verified'),
      dbsCertificate: rec('dbsCertificate', 'verified'), phvDriverLicence: rec('phvDriverLicence', 'verified'),
      rightToWork: rec('rightToWork', 'verified'),
    };
    const p = verificationProgress(docs);
    expect(p.canSubmit).toBe(true);
    expect(p.readyToSubmit).toEqual(['drivingLicence']);
  });

  it('knows when everything is verified and nothing is left to submit', () => {
    const docs: VerificationDocs = {
      identity: rec('identity', 'verified'), drivingLicence: rec('drivingLicence', 'verified'),
      vehicleLogbook: rec('vehicleLogbook', 'verified'), motorInsurance: rec('motorInsurance', 'verified'),
      motCertificate: rec('motCertificate', 'verified'), phvVehicleLicence: rec('phvVehicleLicence', 'verified'),
      dbsCertificate: rec('dbsCertificate', 'verified'), phvDriverLicence: rec('phvDriverLicence', 'verified'),
      rightToWork: rec('rightToWork', 'verified'),
    };
    expect(verificationProgress(docs)).toMatchObject({ allVerified: true, canSubmit: false, percent: 100 });
  });
});

describe('PHV driver licence is passenger-only (Kamal 2026-12-18)', () => {
  const allButPhv: VerificationDocs = {
    identity: rec('identity', 'uploaded'), drivingLicence: rec('drivingLicence', 'uploaded'),
    dbsCertificate: rec('dbsCertificate', 'uploaded'), vehicleLogbook: rec('vehicleLogbook', 'uploaded'),
    motorInsurance: rec('motorInsurance', 'uploaded'), motCertificate: rec('motCertificate', 'uploaded'),
    phvVehicleLicence: rec('phvVehicleLicence', 'uploaded'),
    rightToWork: { docType: 'rightToWork', status: 'uploaded', route: 'british_irish', dateOfBirth: '1990-01-01' },
  };
  it('packers/commercial-only drivers can submit without it', () => {
    for (const services of [['packers_movers'], ['commercial'], ['commercial', 'packers_movers']]) {
      expect(needsPhvDriverLicence(services)).toBe(false);
      expect(requiredDocTypes(services)).not.toContain('phvDriverLicence');
      expect(requirementsForServices(services)).toHaveLength(8);
      expect(verificationProgress(allButPhv, services)).toMatchObject({ done: 8, total: 8, percent: 100, canSubmit: true });
    }
  });
  it('passenger drivers still need it, alone or mixed', () => {
    for (const services of [['passenger'], ['passenger', 'packers_movers'], undefined, []]) {
      expect(needsPhvDriverLicence(services)).toBe(true);
      expect(verificationProgress(allButPhv, services)).toMatchObject({ done: 8, total: 9, canSubmit: false });
    }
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

describe('DBS + PHV driver licence requirements', () => {
  it('has both as separate file documents, distinct from the PHV vehicle licence', () => {
    expect(VERIFICATION_DOC_TYPES).toContain('dbsCertificate');
    expect(VERIFICATION_DOC_TYPES).toContain('phvDriverLicence');
    expect(VERIFICATION_DOC_TYPES).toContain('phvVehicleLicence');
    expect(new Set(VERIFICATION_DOC_TYPES).size).toBe(VERIFICATION_DOC_TYPES.length);
    const driver = VERIFICATION_REQUIREMENTS.find((r) => r.id === 'phvDriverLicence')!;
    const vehicle = VERIFICATION_REQUIREMENTS.find((r) => r.id === 'phvVehicleLicence')!;
    expect(driver.title).toMatch(/driver licence/);
    expect(vehicle.title).toMatch(/vehicle licence/);
  });

  it('copy is honest: manual review, issued externally, no provider/liveness claim', () => {
    const all = VERIFICATION_REQUIREMENTS.map((r) => [r.title, r.accepts, r.check, ...r.notes].join(' ')).join(' ');
    expect(all).not.toMatch(/checked by an ID verification provider/i);
    expect(all).toMatch(/manual/i);
    expect(all).toMatch(/does not run a selfie\/liveness/i);
    expect(all).toMatch(/not a live DBS Update Service check/i);
    expect(all).toMatch(/Issued externally by TfL or your local council/);
    expect(all).toMatch(/KonnectS cannot issue/);
  });
});

describe('expiry / issuing-authority metadata', () => {
  const today = new Date(2026, 11, 18);
  it('requires expiry + issuer for a PHV driver licence and issuer for DBS', () => {
    expect(validateVerificationMetadata('phvDriverLicence', {}, today)).toMatch(/expiry date/);
    expect(validateVerificationMetadata('phvDriverLicence', { expiryDate: '2028-01-01' }, today)).toMatch(/who issued/);
    expect(validateVerificationMetadata('phvDriverLicence', { expiryDate: '2028-01-01', issuingAuthority: 'TfL' }, today)).toBeNull();
    expect(validateVerificationMetadata('dbsCertificate', {}, today)).toMatch(/who issued/);
    expect(validateVerificationMetadata('dbsCertificate', { issuingAuthority: 'DBS' }, today)).toBeNull();
  });

  it('keeps legacy document types valid with no metadata, but validates what is given', () => {
    for (const t of ['identity', 'drivingLicence', 'vehicleLogbook', 'motorInsurance', 'motCertificate', 'phvVehicleLicence'] as const) {
      expect(validateVerificationMetadata(t, undefined, today), t).toBeNull();
      expect(validateVerificationMetadata(t, {}, today), t).toBeNull();
    }
    expect(validateVerificationMetadata('motCertificate', { expiryDate: '2027-06-01' }, today)).toBeNull();
    expect(validateVerificationMetadata('motCertificate', { expiryDate: '2026-12-17' }, today)).toMatch(/passed/);
    expect(validateVerificationMetadata('motCertificate', { expiryDate: '2027-02-30' }, today)).toMatch(/real date/);
    expect(validateVerificationMetadata('identity', { issuingAuthority: 'x' }, today)).toMatch(/who issued/);
  });

  it('cleans metadata for storage', () => {
    expect(cleanVerificationMetadata({ expiryDate: ' 2028-01-01 ', issuingAuthority: ' TfL ' }))
      .toEqual({ expiryDate: '2028-01-01', issuingAuthority: 'TfL' });
    expect(cleanVerificationMetadata({ expiryDate: '', issuingAuthority: '  ' })).toEqual({});
    expect(cleanVerificationMetadata(undefined)).toEqual({});
  });
});

describe('right to work', () => {
  const today = new Date(2026, 11, 17);
  it('normalises and formats share codes', () => {
    expect(normaliseShareCode('w12 345-678')).toBe('W12345678');
    expect(normaliseShareCode('W12 345')).toBeNull();
    expect(normaliseShareCode('W12 345 67!')).toBeNull();
    expect(formatShareCode('W12345678')).toBe('W12 345 678');
  });

  it('needs a valid code (unless British or Irish) and an adult date of birth', () => {
    expect(validateRightToWork({ route: 'share_code', shareCode: 'W12 345 678', dateOfBirth: '1990-05-01' }, today)).toBeNull();
    expect(validateRightToWork({ route: 'british_irish', dateOfBirth: '1990-05-01' }, today)).toBeNull();
    expect(validateRightToWork({ route: 'share_code', shareCode: '123', dateOfBirth: '1990-05-01' }, today)).toMatch(/9 letters/);
    expect(validateRightToWork({ route: 'british_irish', dateOfBirth: '' }, today)).toMatch(/date of birth/);
    expect(validateRightToWork({ route: 'british_irish', dateOfBirth: '2010-01-01' }, today)).toMatch(/18/);
    expect(validateRightToWork({ route: 'british_irish', dateOfBirth: '2010-01-01' }, today, 'You must be 18 or over to sell with KonnectS.')).toBe('You must be 18 or over to sell with KonnectS.');
    expect(validateRightToWork({ route: 'british_irish', dateOfBirth: '2008-12-17' }, today)).toBeNull();
  });
});

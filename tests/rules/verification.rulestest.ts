import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';

// ID & vehicle verification: users/{uid}/verification_documents/{docType} and the
// verifications/ Storage path (konnects/src/services/verificationService.ts).
// Run with: npm run test:rules

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await seedUser('vic');
  await seedUser('mallory');
});

const ctx = (uid: string, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims });
const as = (uid: string, claims: Record<string, unknown> = {}) => ctx(uid, claims).firestore();
const guest = () => env.authenticatedContext('vic', { firebase: { sign_in_provider: 'anonymous' } });
const seed = (fn: (db: any) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (c) => { await fn(c.firestore()); });
const seedUser = (uid: string, extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'users', uid), {
    uid, email: `${uid}@example.com`, username: uid, createdAt: Timestamp.now(), rewardsPoints: 0, isWorker: true, ...extra,
  }));

const vdoc = (db: any, uid: string, type: string) => doc(db, 'users', uid, 'verification_documents', type);
const record = (uid = 'vic', type = 'identity', extra: Record<string, unknown> = {}) => ({
  docType: type, status: 'uploaded', storage: 'firebase', path: `verifications/${uid}/${type}/1765900000000.jpg`,
  fileName: 'passport.jpg', contentType: 'image/jpeg', size: 120_000, source: 'upload',
  uploadedAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});
const seedDoc = (status: string, type = 'identity', extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(vdoc(db, 'vic', type), {
    ...record('vic', type), uploadedAt: Timestamp.now(), updatedAt: Timestamp.now(), status, ...extra,
  }));
const seedAgent = (uid: string) => seed((db) => setDoc(doc(db, 'support_agents', uid), { email: `${uid}@example.com` }));

describe('verification_documents: owner', () => {
  it('lets you add each document, including DBS and PHV driver licence', async () => {
    for (const t of ['identity', 'drivingLicence', 'vehicleLogbook', 'motorInsurance', 'motCertificate', 'phvVehicleLicence']) {
      await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', t), record('vic', t)));
    }
    // New UK KYC/licensing documents, with expiry/issuer metadata.
    await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', 'dbsCertificate'),
      record('vic', 'dbsCertificate', { issuingAuthority: 'DBS' })));
    await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', 'phvDriverLicence'),
      record('vic', 'phvDriverLicence', { expiryDate: '2028-01-31', issuingAuthority: 'TfL' })));
    // Legacy shape (no metadata) stays valid for the older document types.
    await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', 'motCertificate'),
      record('vic', 'motCertificate', { expiryDate: '2027-06-01' })));
    await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', 'motorInsurance'), record('vic', 'motorInsurance', {
      storage: 'aws', path: 'documents/vic/abc.pdf', contentType: 'application/pdf',
    })));
  });

  it('blocks guests, other users, unknown types and bad shapes', async () => {
    await assertFails(setDoc(vdoc(guest().firestore(), 'vic', 'identity'), record()));
    await assertFails(setDoc(vdoc(as('mallory'), 'vic', 'identity'), record()));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'passport'), record('vic', 'passport')));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { status: 'verified' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { status: 'pending_review' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { docType: 'drivingLicence' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { path: 'verifications/mallory/identity/1.jpg' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { size: 11 * 1024 * 1024 })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { contentType: 'text/html' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { documentNumber: 'AB123' })));
    // PHV driver licence needs expiry + issuer; DBS needs issuer; metadata must be sane.
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'phvDriverLicence'), record('vic', 'phvDriverLicence')));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'phvDriverLicence'),
      record('vic', 'phvDriverLicence', { issuingAuthority: 'TfL' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'dbsCertificate'), record('vic', 'dbsCertificate')));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'phvDriverLicence'),
      record('vic', 'phvDriverLicence', { expiryDate: '31/01/2028', issuingAuthority: 'TfL' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'phvDriverLicence'),
      record('vic', 'phvDriverLicence', { expiryDate: '2028-13-01', issuingAuthority: 'TfL' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'dbsCertificate'),
      record('vic', 'dbsCertificate', { issuingAuthority: 'x' })));
    // Driver licence record cannot masquerade as the vehicle licence (or vice versa).
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'phvVehicleLicence'),
      record('vic', 'phvDriverLicence', { expiryDate: '2028-01-31', issuingAuthority: 'TfL' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { reviewNote: 'ok' })));
  });

  it('is private to the owner', async () => {
    await seedDoc('uploaded');
    await assertSucceeds(getDoc(vdoc(as('vic'), 'vic', 'identity')));
    await assertSucceeds(getDocs(collection(as('vic'), 'users', 'vic', 'verification_documents')));
    await assertFails(getDoc(vdoc(as('mallory'), 'vic', 'identity')));
    await assertFails(getDocs(collection(as('mallory'), 'users', 'vic', 'verification_documents')));
    await assertSucceeds(getDoc(vdoc(as('boss', { admin: true }), 'vic', 'identity')));
  });

  it('lets you replace or remove a document before review and after a re-upload request', async () => {
    await seedDoc('uploaded');
    await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', 'identity'), record('vic', 'identity', { fileName: 'new.jpg' })));
    await seedDoc('needs_reupload', 'drivingLicence', { reviewNote: 'Blurry' });
    await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', 'drivingLicence'), record('vic', 'drivingLicence')));
    await assertSucceeds(deleteDoc(vdoc(as('vic'), 'vic', 'identity')));
  });

  it('lets you add expiry/issuer details to a legacy record without re-uploading', async () => {
    await seedDoc('uploaded', 'motCertificate'); // legacy: no metadata
    await assertSucceeds(updateDoc(vdoc(as('vic'), 'vic', 'motCertificate'),
      { expiryDate: '2027-06-01', updatedAt: serverTimestamp() }));
    await seedDoc('uploaded', 'phvVehicleLicence');
    await assertSucceeds(updateDoc(vdoc(as('vic'), 'vic', 'phvVehicleLicence'),
      { expiryDate: '2027-06-01', issuingAuthority: 'TfL', updatedAt: serverTimestamp() }));
    // Bad metadata, other fields, other users and locked documents are refused.
    await assertFails(updateDoc(vdoc(as('vic'), 'vic', 'motCertificate'),
      { expiryDate: 'June 2027', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(vdoc(as('vic'), 'vic', 'motCertificate'),
      { expiryDate: '2027-07-01', status: 'verified', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(vdoc(as('mallory'), 'vic', 'motCertificate'),
      { expiryDate: '2027-07-01', updatedAt: serverTimestamp() }));
    await seedDoc('pending_review', 'drivingLicence');
    await assertFails(updateDoc(vdoc(as('vic'), 'vic', 'drivingLicence'),
      { expiryDate: '2027-07-01', updatedAt: serverTimestamp() }));
  });

  it('locks documents under review or verified', async () => {
    await seedDoc('pending_review');
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), record()));
    await assertFails(deleteDoc(vdoc(as('vic'), 'vic', 'identity')));
    await seedDoc('verified', 'drivingLicence');
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'drivingLicence'), record('vic', 'drivingLicence')));
    await assertFails(deleteDoc(vdoc(as('vic'), 'vic', 'drivingLicence')));
    await assertFails(updateDoc(vdoc(as('vic'), 'vic', 'drivingLicence'), { status: 'pending_review', updatedAt: serverTimestamp() }));
  });

  it('lets you submit (uploaded -> pending_review) and flag the account pending, but not approve yourself', async () => {
    await seedDoc('uploaded');
    const db = as('vic');
    const batch = writeBatch(db);
    batch.update(vdoc(db, 'vic', 'identity'), { status: 'pending_review', submittedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    batch.update(doc(db, 'users', 'vic'), { verificationStatus: 'pending', verificationStep: 'Documents under review', updatedAt: serverTimestamp() });
    await assertSucceeds(batch.commit());

    await seedDoc('uploaded', 'drivingLicence');
    await assertFails(updateDoc(vdoc(as('vic'), 'vic', 'drivingLicence'), { status: 'verified', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(vdoc(as('vic'), 'vic', 'drivingLicence'), {
      status: 'pending_review', submittedAt: serverTimestamp(), updatedAt: serverTimestamp(), path: 'x',
    }));
  });
});

describe('verification_documents: reviewers', () => {
  it('lets a support agent read and decide a submitted document with an audit entry', async () => {
    await seedAgent('nataraj');
    await seedDoc('pending_review');
    await seedDoc('pending_review', 'drivingLicence');
    const db = as('nataraj');
    await assertSucceeds(getDocs(collection(db, 'users', 'vic', 'verification_documents')));

    const batch = writeBatch(db);
    batch.set(doc(db, 'support_audit_logs', 'log1'), {
      agentId: 'nataraj', targetUserId: 'vic', actionTaken: 'verify_document', reason: 'Passport matches', timestamp: serverTimestamp(),
    });
    batch.update(vdoc(db, 'vic', 'identity'), {
      status: 'verified', reviewedBy: 'nataraj', reviewedAt: serverTimestamp(), lastSupportAuditId: 'log1', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(batch.commit());

    const b2 = writeBatch(db);
    b2.set(doc(db, 'support_audit_logs', 'log2'), {
      agentId: 'nataraj', targetUserId: 'vic', actionTaken: 'reject_document', reason: 'Expired', timestamp: serverTimestamp(),
    });
    b2.update(vdoc(db, 'vic', 'drivingLicence'), {
      status: 'needs_reupload', reviewNote: 'This licence has expired.', reviewedBy: 'nataraj', reviewedAt: serverTimestamp(),
      lastSupportAuditId: 'log2', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(b2.commit());
  });

  it('blocks a review without an audit entry, a reason, or a submitted document', async () => {
    await seedAgent('nataraj');
    await seedDoc('pending_review');
    await assertFails(updateDoc(vdoc(as('nataraj'), 'vic', 'identity'), {
      status: 'verified', reviewedBy: 'nataraj', reviewedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    const db = as('nataraj');
    const batch = writeBatch(db);
    batch.set(doc(db, 'support_audit_logs', 'log1'), {
      agentId: 'nataraj', targetUserId: 'vic', actionTaken: 'reject_document', reason: 'x', timestamp: serverTimestamp(),
    });
    batch.update(vdoc(db, 'vic', 'identity'), {
      status: 'needs_reupload', reviewedBy: 'nataraj', reviewedAt: serverTimestamp(), lastSupportAuditId: 'log1', updatedAt: serverTimestamp(),
    });
    await assertFails(batch.commit());
    await assertFails(getDocs(collection(as('mallory'), 'users', 'vic', 'verification_documents')));
  });
});

describe('verifications/ storage', () => {
  const file = (uid: string, type: string, name: string, c = ctx(uid)) => ref(c.storage(), `verifications/${uid}/${type}/${name}`);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

  it('lets the owner upload, read and delete their own documents', async () => {
    const r = file('vic', 'identity', '1765900000000.jpg');
    await assertSucceeds(uploadBytes(r, jpg, { contentType: 'image/jpeg' }));
    await assertSucceeds(getBytes(r));
    await assertSucceeds(uploadBytes(file('vic', 'motorInsurance', '1765900000001.pdf'), jpg, { contentType: 'application/pdf' }));
    await assertSucceeds(uploadBytes(file('vic', 'dbsCertificate', '1765900000002.pdf'), jpg, { contentType: 'application/pdf' }));
    await assertSucceeds(uploadBytes(file('vic', 'phvDriverLicence', '1765900000003.jpg'), jpg, { contentType: 'image/jpeg' }));
    await assertSucceeds(deleteObject(r));
  });

  it('keeps documents private and blocks bad uploads', async () => {
    await assertSucceeds(uploadBytes(file('vic', 'identity', '1.jpg'), jpg, { contentType: 'image/jpeg' }));
    await assertFails(getBytes(file('vic', 'identity', '1.jpg', ctx('mallory'))));
    await assertSucceeds(getBytes(file('vic', 'identity', '1.jpg', ctx('boss', { admin: true }))));
    await assertFails(uploadBytes(file('vic', 'identity', '2.jpg', ctx('mallory')), jpg, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(file('vic', 'identity', '3.jpg', guest()), jpg, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(file('vic', 'passport', '4.jpg'), jpg, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(file('vic', 'identity', '5.html'), jpg, { contentType: 'text/html' }));
    await assertFails(uploadBytes(file('vic', 'identity', '1.jpg'), jpg, { contentType: 'image/jpeg' })); // no overwrite
  });
});

describe('right to work', () => {
  const rtw = (extra: Record<string, unknown> = {}) => ({
    docType: 'rightToWork', status: 'uploaded', route: 'share_code', shareCode: 'W12345678', dateOfBirth: '1990-05-01',
    uploadedAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
  });

  it('accepts a share code or a British/Irish citizen answer', async () => {
    await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', 'rightToWork'), rtw()));
    const { shareCode: _drop, ...citizen } = rtw({ route: 'british_irish' }); void _drop;
    await assertSucceeds(setDoc(vdoc(as('vic'), 'vic', 'rightToWork'), citizen));
  });

  it('rejects bad codes, files, extra fields and other users', async () => {
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'rightToWork'), rtw({ shareCode: 'w12 345' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'rightToWork'), rtw({ route: 'british_irish' }))); // code not allowed
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'rightToWork'), rtw({ dateOfBirth: '1 May 1990' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'rightToWork'), rtw({ status: 'verified' })));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'rightToWork'), { ...record('vic', 'rightToWork'), path: 'verifications/vic/rightToWork/1.jpg' }));
    await assertFails(setDoc(vdoc(as('mallory'), 'vic', 'rightToWork'), rtw()));
    await assertFails(setDoc(vdoc(as('vic'), 'vic', 'identity'), rtw({ docType: 'identity' })));
  });
});

describe('review queue and driver approval', () => {
  it('lets only support list submitted documents across users', async () => {
    await seedAgent('nataraj');
    await seedDoc('pending_review');
    const q = (db: any) => query(collectionGroup(db, 'verification_documents'), where('status', '==', 'pending_review'));
    await assertSucceeds(getDocs(q(as('nataraj'))));
    await assertFails(getDocs(q(as('vic'))));
  });

  it('lets support set driverVerified with an audited decision, never the user', async () => {
    await seedAgent('nataraj');
    await assertFails(updateDoc(doc(as('vic'), 'users', 'vic'), { driverVerified: true }));
    await assertFails(setDoc(doc(as('newbie'), 'users', 'newbie'), {
      uid: 'newbie', email: 'newbie@example.com', username: 'newbie', createdAt: serverTimestamp(), driverVerified: true,
    }));
    const db = as('nataraj');
    const batch = writeBatch(db);
    batch.set(doc(db, 'support_audit_logs', 'log9'), {
      agentId: 'nataraj', targetUserId: 'vic', actionTaken: 'document_verified_rightToWork', reason: 'ok', timestamp: serverTimestamp(),
    });
    batch.update(doc(db, 'users', 'vic'), {
      verificationStatus: 'verified', driverVerified: true, verificationNote: 'All documents verified',
      verifiedBy: 'nataraj', verifiedAt: serverTimestamp(), lastSupportAuditId: 'log9', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(batch.commit());
  });
});

describe('ride_requests: only verified drivers in worker mode see and accept requests', () => {
  const seedRide = () => seed((db) => setDoc(doc(db, 'ride_requests', 'r1'), {
    riderId: 'rita', riderName: 'Rita', pickup: 'A', destination: 'B', vehicleClass: 'standard',
    fareEstimatePence: 1200, status: 'searching', createdAt: Timestamp.now(),
  }));
  const accept = (uid: string) => updateDoc(doc(as(uid), 'ride_requests', 'r1'), {
    driverId: uid, driverName: uid, status: 'accepted', updatedAt: serverTimestamp(),
    driverVehicle: {
      size: 'medium', type: 'car', wheels: '4', makeModel: 'Toyota Prius',
      photoUrl: 'https://example.com/car.jpg', licenceCategory: 'B', services: ['passenger'],
      seats: 4, maxDistanceMiles: 100, maxHours: 8, pricePerMilePence: 150,
    }, driverPerMilePence: 150,
  });
  const searching = (uid: string) => getDocs(query(collection(as(uid), 'ride_requests'), where('status', '==', 'searching')));

  beforeEach(async () => {
    await seedUser('rita', { isWorker: false });
    await seedUser('dev', { isWorkerMode: true, driverVerified: true, vehicle: {
      size: 'medium', type: 'car', wheels: '4', makeModel: 'Toyota Prius',
      photoUrl: 'https://example.com/car.jpg', licenceCategory: 'B', services: ['passenger'],
      seats: 4, maxDistanceMiles: 100, maxHours: 8, pricePerMilePence: 150,
    } }); // verified driver, worker mode, complete vehicle
    await seedUser('una', { isWorkerMode: true });                          // worker mode, not verified
    await seedUser('uma', { isWorkerMode: false, driverVerified: true });   // verified, but in user mode
    await seedRide();
  });

  it('lets a verified driver in worker mode see and accept a request', async () => {
    await assertSucceeds(searching('dev'));
    await assertSucceeds(accept('dev'));
  });

  it('blocks unverified workers and verified drivers in user mode', async () => {
    await assertFails(searching('una'));
    await assertFails(accept('una'));
    await assertFails(searching('uma'));
    await assertFails(accept('uma'));
  });

  it('still lets a user-mode rider book and see their own ride', async () => {
    await assertSucceeds(getDoc(doc(as('rita'), 'ride_requests', 'r1')));
    await assertSucceeds(setDoc(doc(as('rita'), 'ride_requests', 'r2'), {
      riderId: 'rita', pickup: 'A', destination: 'B', vehicleClass: 'standard', fareEstimatePence: 900,
      status: 'searching', createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(as('dev'), 'ride_requests', 'r3'), {
      riderId: 'dev', pickup: 'A', destination: 'B', vehicleClass: 'standard', fareEstimatePence: 900,
      status: 'searching', createdAt: serverTimestamp(),
    }));
  });
});

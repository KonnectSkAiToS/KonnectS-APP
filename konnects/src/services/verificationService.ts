/**
 * ID & Vehicle Verification: documents, their status, and where the files go.
 *
 * How a document moves from upload to approval:
 *
 *   (no doc)          Not uploaded
 *      │ attachDocument()      file goes to storage, users/{uid}/verification_documents/{docType} is written
 *      ▼
 *   uploaded          Uploaded. The user can still replace or remove it.
 *      │ submitForVerification()   all required docs move together, users/{uid}.verificationStatus = 'pending'
 *      ▼
 *   pending_review    Pending review. Locked: the user can't change it.
 *      │ a reviewer (support portal / admin) — manual review only today
 *      ▼
 *   verified          or   needs_reupload (with a reviewNote) → the user replaces it and submits again
 *
 * Two seams keep the UI independent of the back end:
 *  - VerificationFileStore: where files live. AWS S3 (private "document" kind) when VITE_AWS_STORAGE_URL is
 *    set, otherwise Firebase Storage at verifications/{uid}/{docType}/{file}. Same rule as profile photos.
 *  - VerificationProvider: who checks the documents. Today only `manualReviewProvider` exists and is
 *    connected: it queues documents for staff. There is NO external ID provider, selfie/liveness check,
 *    DBS Update Service check or TfL/council licence lookup behind this — copy must never claim one.
 *    DBS certificates and taxi/PHV driver/vehicle licences are issued externally (DBS / TfL / the
 *    local council); KonnectS cannot issue or renew them, it only manually reviews the copy uploaded.
 *    Nothing here talks to HMRC: HMRC does not offer ID or driving-licence checks.
 *
 * Right to work is one item with no file: a GOV.UK share code plus date of birth (staff check it on
 * gov.uk/view-right-to-work), or a statement that the user is a British or Irish citizen.
 *
 * Driving: once staff approve all nine items, the support portal sets users/{uid}.driverVerified = true. Only
 * then can a worker-mode account see or accept ride requests (firestore.rules, ride_requests).
 *
 * Privacy: documents are never copied to public_profiles, and the Firestore records hold only a storage
 * path, never the document's number or a public link. Only the owner and staff can read them.
 */
import {
  collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { db, storage } from '../lib/firebase';
import { awsStorageEnabled, deleteFromAws, getAwsFileUrl, uploadToAws } from '../lib/awsStorage';

// ---------- What we ask for ----------

export type VerificationFileDocType = 'identity' | 'drivingLicence' | 'dbsCertificate' | 'phvDriverLicence' | 'vehicleLogbook' | 'motorInsurance' | 'motCertificate' | 'phvVehicleLicence';
export type VerificationDocType = VerificationFileDocType | 'rightToWork';

export interface VerificationRequirement {
  id: VerificationDocType;
  /** 'file': a photo or PDF. 'shareCode': a Right to Work share code (or British/Irish citizen). */
  kind: 'file' | 'shareCode';
  title: string;
  accepts: string;
  /** Short tips shown on the card. */
  notes: string[];
  /** How the document is checked, shown as a small line on the card. */
  check: string;
  /**
   * Expiry / issuing-authority metadata captured with the upload, where the
   * document has them. 'required' blocks a new upload without it; 'optional'
   * is asked for but legacy records without it stay valid; 'none' = the
   * document has no such date/authority worth recording.
   */
  expiryDate: 'required' | 'optional' | 'none';
  issuingAuthority: 'required' | 'optional' | 'none';
  /** Label/placeholder for the authority field, e.g. "TfL or your council". */
  authorityHint?: string;
}

const PHOTO_TIPS = 'All four edges in view, text sharp, no heavy glare or fingers over the details.';

export const VERIFICATION_REQUIREMENTS: VerificationRequirement[] = [
  {
    id: 'identity', kind: 'file',
    title: 'Identity document',
    accepts: 'UK passport, UK photocard driving licence, EU/EEA national ID, or BRP / eVisa share code printout',
    notes: ['Must be valid and in date.', PHOTO_TIPS, 'The photo page only; your name must match your KonnectS account.'],
    check: 'Reviewed manually by our team. KonnectS does not run a selfie/liveness or external ID-provider check.',
    expiryDate: 'optional', issuingAuthority: 'optional', authorityHint: 'e.g. HM Passport Office',
  },
  {
    id: 'drivingLicence', kind: 'file',
    title: 'Driving licence (front)',
    accepts: 'Full UK photocard driving licence',
    notes: ['Must be a full licence, not provisional, and in date.', PHOTO_TIPS],
    check: 'Reviewed manually by our team. We may ask for a DVLA check code later.',
    expiryDate: 'optional', issuingAuthority: 'optional', authorityHint: 'DVLA (or DVA in Northern Ireland)',
  },
  {
    id: 'dbsCertificate', kind: 'file',
    title: 'DBS certificate',
    accepts: 'Enhanced DBS certificate in your name (or the equivalent disclosure your licensing authority accepts in Scotland / Northern Ireland)',
    notes: [
      'Issued externally by the Disclosure and Barring Service (DBS) — KonnectS cannot issue one. Apply through your licensing authority if you do not have one.',
      'Upload the whole certificate page; the name must match your KonnectS account.',
      PHOTO_TIPS,
    ],
    check: 'Reviewed manually by our team. This is not a live DBS Update Service check.',
    // A DBS certificate shows an issue date, not an expiry date, so expiry is
    // optional (record a renewal date only if your authority gave you one).
    expiryDate: 'optional', issuingAuthority: 'required', authorityHint: 'e.g. DBS (England & Wales)',
  },
  {
    id: 'phvDriverLicence', kind: 'file',
    title: 'Taxi / private hire driver licence',
    accepts: 'Your own TfL private hire driver licence, or council taxi / private hire driver licence, in your name',
    notes: [
      'This is the driver licence for you personally — separate from the taxi/PHV vehicle licence for the car below. Only needed for passenger rides; packers & movers / commercial-only drivers do not need it.',
      'Issued externally by TfL or your local council — KonnectS cannot issue or renew it. It must be in date.',
      PHOTO_TIPS,
    ],
    check: 'Reviewed manually by our team. We do not have a live TfL/council licence lookup.',
    expiryDate: 'required', issuingAuthority: 'required', authorityHint: 'e.g. TfL, or your council name',
  },
  {
    id: 'vehicleLogbook', kind: 'file',
    title: 'Vehicle logbook (V5C)',
    accepts: 'V5C registration certificate in your name, or proof you are the registered keeper',
    notes: ['The page with the registration number and keeper details.', PHOTO_TIPS],
    check: 'Reviewed manually by our team.',
    expiryDate: 'none', issuingAuthority: 'optional', authorityHint: 'DVLA (or DVA in Northern Ireland)',
  },
  {
    id: 'motorInsurance', kind: 'file',
    title: 'Motor insurance certificate',
    accepts: 'Current certificate that covers hire and reward (or courier use for deliveries)',
    notes: ['Must be in date and name you as a driver.', 'A PDF from your insurer is best.'],
    check: 'Reviewed manually by our team.',
    expiryDate: 'optional', issuingAuthority: 'optional', authorityHint: 'Your insurer',
  },
  {
    id: 'motCertificate', kind: 'file',
    title: 'MOT certificate',
    accepts: 'Current MOT certificate for this vehicle (or proof it is MOT-exempt / under 3 years old)',
    notes: ['Must be in date and show this vehicle\'s registration.', PHOTO_TIPS],
    check: 'Reviewed manually by our team. Private: customers never see it.',
    expiryDate: 'optional', issuingAuthority: 'none',
  },
  {
    id: 'phvVehicleLicence', kind: 'file',
    title: 'Taxi / private hire vehicle licence',
    accepts: 'Council or TfL taxi/PHV vehicle licence for this vehicle (passenger work, max 8 passenger seats), or your operator licence',
    notes: [
      'This licences the vehicle — separate from your personal taxi/PHV driver licence above. Both are needed before carrying paying passengers.',
      'Issued externally by TfL or your local council — KonnectS cannot issue or renew it. It must be in date.',
      'Commercial-only drivers: upload your operator/goods licence instead.',
    ],
    check: 'Reviewed manually by our team. Private: customers never see it.',
    expiryDate: 'optional', issuingAuthority: 'optional', authorityHint: 'e.g. TfL, or your council name',
  },
  {
    id: 'rightToWork',
    kind: 'shareCode',
    title: 'Right to work in the UK',
    accepts: 'A share code from GOV.UK “Prove your right to work”, or confirm you are a British or Irish citizen',
    notes: [
      'Get a share code at gov.uk/prove-right-to-work. Right to work codes start with W and last 90 days.',
      'British or Irish citizens don’t need a code: your passport above proves it.',
      'We need your date of birth to check the code on GOV.UK.',
    ],
    check: 'Checked manually by our team on GOV.UK’s right to work service.',
    expiryDate: 'none', issuingAuthority: 'none',
  },
];

export const VERIFICATION_DOC_TYPES = VERIFICATION_REQUIREMENTS.map((r) => r.id);

/**
 * Kamal (2026-12-18): the taxi/PHV driver licence is only for passenger
 * rides. Packers & movers / commercial-only drivers do not need it (they
 * still need identity, driving licence, DBS, V5C, insurance, MOT,
 * operator/goods licence and right to work). Unknown services (vehicle not
 * completed yet) keep the full list, so nobody is waved through by omission.
 */
export type DriverService = 'passenger' | 'commercial' | 'packers_movers';
export const needsPhvDriverLicence = (services?: readonly string[] | null): boolean =>
  !services || services.length === 0 || services.includes('passenger');
export const requiredDocTypes = (services?: readonly string[] | null): VerificationDocType[] =>
  VERIFICATION_DOC_TYPES.filter((t) => t !== 'phvDriverLicence' || needsPhvDriverLicence(services));
export const requirementsForServices = (services?: readonly string[] | null): VerificationRequirement[] =>
  VERIFICATION_REQUIREMENTS.filter((r) => r.id !== 'phvDriverLicence' || needsPhvDriverLicence(services));

// ---------- Records ----------

export type VerificationDocStatus = 'uploaded' | 'pending_review' | 'verified' | 'needs_reupload';

export interface VerificationDocRecord {
  docType: VerificationDocType;
  status: VerificationDocStatus;
  reviewNote?: string;
  // File documents
  storage?: 'firebase' | 'aws';
  /** Firebase Storage path or S3 key. Never a public URL. */
  path?: string;
  fileName?: string;
  contentType?: string;
  size?: number;
  source?: 'upload' | 'camera';
  /** YYYY-MM-DD expiry shown on the document, when captured. Absent on legacy records — still valid. */
  expiryDate?: string;
  /** Who issued it, e.g. "TfL", "DBS", "DVLA", an insurer. Absent on legacy records — still valid. */
  issuingAuthority?: string;
  // Right to work
  route?: 'share_code' | 'british_irish';
  /** 9 characters, upper case, no spaces. */
  shareCode?: string;
  /** YYYY-MM-DD */
  dateOfBirth?: string;
}

export const isFileRecord = (r: VerificationDocRecord): r is VerificationDocRecord & StoredFile =>
  (r.storage === 'firebase' || r.storage === 'aws') && typeof r.path === 'string';

export type VerificationDocs = Partial<Record<VerificationDocType, VerificationDocRecord>>;

// ---------- Pure helpers (tested in verificationService.test.ts) ----------

export const MAX_VERIFICATION_FILE_BYTES = 10 * 1024 * 1024;
export const VERIFICATION_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf',
};

/** The file's type, from the browser or (for HEIC files some browsers leave blank) its extension. */
export function verificationContentType(file: { type?: string; name?: string }): string | null {
  const t = (file.type || '').toLowerCase();
  if (VERIFICATION_CONTENT_TYPES.includes(t)) return t;
  if (t === 'image/jpg') return 'image/jpeg';
  const ext = (file.name || '').toLowerCase().split('.').pop();
  if (!t && (ext === 'heic' || ext === 'heif')) return 'image/heic';
  return null;
}

/** A message to show if the file can't be used, otherwise null. */
export function validateVerificationFile(file: { type?: string; name?: string; size: number }): string | null {
  if (!verificationContentType(file)) return 'Use a photo (JPG, PNG, WebP or HEIC) or a PDF.';
  if (file.size <= 0) return 'That file is empty. Try again.';
  if (file.size > MAX_VERIFICATION_FILE_BYTES) return 'That file is over 10 MB. Try a smaller photo or PDF.';
  return null;
}

export interface VerificationMetadata {
  /** YYYY-MM-DD */
  expiryDate?: string;
  issuingAuthority?: string;
}

export const requirementFor = (docType: VerificationDocType): VerificationRequirement | undefined =>
  VERIFICATION_REQUIREMENTS.find((r) => r.id === docType);

/** Trimmed metadata with empty fields dropped, as stored on the record. */
export function cleanVerificationMetadata(input: VerificationMetadata | undefined): VerificationMetadata {
  const expiryDate = input?.expiryDate?.trim();
  const issuingAuthority = input?.issuingAuthority?.trim().slice(0, 80);
  return {
    ...(expiryDate ? { expiryDate } : {}),
    ...(issuingAuthority ? { issuingAuthority } : {}),
  };
}

/**
 * A message if the expiry/authority metadata can't be used, otherwise null.
 * Required fields depend on the document (see VERIFICATION_REQUIREMENTS);
 * legacy records with no metadata at all are never re-validated here, so
 * they stay valid — this only gates new uploads and metadata edits.
 */
export function validateVerificationMetadata(
  docType: VerificationDocType,
  input: VerificationMetadata | undefined,
  today = new Date(),
  underageMessage = 'You must be 18 or over to drive with KonnectS.',
): string | null {
  const req = requirementFor(docType);
  const meta = cleanVerificationMetadata(input);
  if (req?.expiryDate === 'required' && !meta.expiryDate) {
    return `Add the expiry date shown on your ${req.title.toLowerCase()}.`;
  }
  if (req?.issuingAuthority === 'required' && !meta.issuingAuthority) {
    return `Add who issued your ${req.title.toLowerCase()}${req.authorityHint ? ` (${req.authorityHint})` : ''}.`;
  }
  if (meta.expiryDate) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(meta.expiryDate);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    if (!d || d.getFullYear() !== Number(m![1]) || d.getMonth() !== Number(m![2]) - 1 || d.getDate() !== Number(m![3])) {
      return 'Enter the expiry date as a real date.';
    }
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (d < startOfToday) return 'That expiry date has passed. Upload a document that is in date.';
  }
  if (meta.issuingAuthority && meta.issuingAuthority.length < 2) {
    return 'Add who issued this document, e.g. TfL, DBS or DVLA.';
  }
  return null;
}

export type BadgeKind = 'not_uploaded' | VerificationDocStatus;

export function badgeFor(rec: VerificationDocRecord | undefined): { kind: BadgeKind; label: string } {
  if (!rec) return { kind: 'not_uploaded', label: 'Not uploaded' };
  switch (rec.status) {
    case 'uploaded': return { kind: 'uploaded', label: 'Uploaded' };
    case 'pending_review': return { kind: 'pending_review', label: 'Pending review' };
    case 'verified': return { kind: 'verified', label: 'Verified' };
    case 'needs_reupload': return { kind: 'needs_reupload', label: 'Needs re-upload' };
  }
}

/** The user may replace or remove the file only before it is submitted, or after a reviewer asked for a new one. */
export function canChange(rec: VerificationDocRecord | undefined): boolean {
  return !rec || rec.status === 'uploaded' || rec.status === 'needs_reupload';
}

export interface VerificationProgress {
  /** Documents with a file attached (any status except needs_reupload). */
  done: number;
  total: number;
  percent: number;
  /** Uploaded but not yet submitted. */
  readyToSubmit: VerificationDocType[];
  /** Every required document is attached and at least one still needs submitting. */
  canSubmit: boolean;
  allVerified: boolean;
}

export function verificationProgress(
  docs: VerificationDocs,
  services?: readonly string[] | null,
): VerificationProgress {
  const required = requiredDocTypes(services);
  const total = required.length;
  const recs = required.map((t) => docs[t]);
  const done = recs.filter((r) => r && r.status !== 'needs_reupload').length;
  const readyToSubmit = required.filter((t) => docs[t]?.status === 'uploaded');
  return {
    done,
    total,
    percent: Math.round((done / total) * 100),
    readyToSubmit,
    canSubmit: done === total && readyToSubmit.length > 0,
    allVerified: recs.every((r) => r?.status === 'verified'),
  };
}

/** Share code as stored: upper case, spaces and dashes removed. Null if it isn't 9 letters/digits. */
export function normaliseShareCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z0-9]{9}$/.test(code) ? code : null;
}

/** "W12345678" -> "W12 345 678", as GOV.UK shows it. */
export const formatShareCode = (code: string) => code.replace(/^(.{3})(.{3})(.{3})$/, '$1 $2 $3');

/** A message if the right to work answer can't be used, otherwise null. Drivers must be 18 or over. */
export function validateRightToWork(
  input: { route: 'share_code' | 'british_irish'; shareCode?: string; dateOfBirth: string },
  today = new Date(),
  underageMessage = 'You must be 18 or over to drive with KonnectS.',
): string | null {
  if (input.route === 'share_code') {
    const code = normaliseShareCode(input.shareCode || '');
    if (!code) return 'A share code is 9 letters and numbers, like W12 345 678.';
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.dateOfBirth || '');
  if (!m) return 'Enter your date of birth.';
  const dob = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dob.getTime()) || dob > today) return 'Enter a real date of birth.';
  const eighteen = new Date(dob.getFullYear() + 18, dob.getMonth(), dob.getDate());
  if (eighteen > today) return underageMessage;
  return null;
}

/** Storage file name: a timestamp plus the right extension. The user's own file name is kept only as a label. */
export function verificationFileName(contentType: string, now = Date.now()): string {
  return `${now}.${EXT[contentType] || 'bin'}`;
}

// ---------- Where files live ----------

export interface StoredFile { storage: 'firebase' | 'aws'; path: string }

export interface VerificationFileStore {
  upload(uid: string, docType: VerificationDocType, file: Blob, contentType: string, onProgress?: (f: number) => void): Promise<StoredFile>;
  remove(file: StoredFile): Promise<void>;
  /** A short-lived link for the owner to look at their own file. */
  viewUrl(file: StoredFile): Promise<string>;
}

export const fileStore: VerificationFileStore = {
  async upload(uid, docType, file, contentType, onProgress) {
    if (awsStorageEnabled) {
      // Private "document" kind: no public address; the signer serves 5-minute links to the owner and admins.
      const { key } = await uploadToAws(file, 'document', { contentType, onProgress });
      return { storage: 'aws', path: key };
    }
    const path = `verifications/${uid}/${docType}/${verificationFileName(contentType)}`;
    await new Promise<void>((resolve, reject) => {
      const task = uploadBytesResumable(ref(storage, path), file, { contentType, cacheControl: 'private,max-age=0' });
      task.on('state_changed', (s) => onProgress?.(s.totalBytes ? s.bytesTransferred / s.totalBytes : 0), reject, () => resolve());
    });
    onProgress?.(1);
    return { storage: 'firebase', path };
  },
  async remove(file) {
    if (file.storage === 'aws') await deleteFromAws(file.path);
    else await deleteObject(ref(storage, file.path));
  },
  async viewUrl(file) {
    return file.storage === 'aws' ? getAwsFileUrl(file.path) : getDownloadURL(ref(storage, file.path));
  },
};

// ---------- Who checks them ----------

export interface SubmissionResult {
  /** 'manual_review': queued for our team (the only path connected today). 'redirect' is unused. */
  next: 'manual_review' | 'redirect';
  redirectUrl?: string;
}

export interface VerificationProvider {
  id: string;
  submit(uid: string, docTypes: VerificationDocType[], opts: { alreadyVerified: boolean }): Promise<SubmissionResult>;
}

const docRef = (uid: string, docType: VerificationDocType) => doc(db, 'users', uid, 'verification_documents', docType);

/** Marks the documents as submitted and puts the account in the review queue (users.verificationStatus = pending). */
export const manualReviewProvider: VerificationProvider = {
  id: 'manual',
  async submit(uid, docTypes, { alreadyVerified }) {
    const batch = writeBatch(db);
    for (const t of docTypes) {
      batch.update(docRef(uid, t), { status: 'pending_review', submittedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
    // Rules don't let a verified account move itself back to pending; its new documents are still queued.
    if (!alreadyVerified) {
      batch.update(doc(db, 'users', uid), {
        verificationStatus: 'pending',
        verificationStep: 'Documents under review',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return { next: 'manual_review' };
  },
};

// No external verification provider is connected. Do not claim one in copy until an adapter is really wired up here.
export let verificationProvider: VerificationProvider = manualReviewProvider;
export function setVerificationProvider(p: VerificationProvider) { verificationProvider = p; }

// ---------- Firestore ----------

export function watchVerificationDocs(uid: string, onChange: (docs: VerificationDocs) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'users', uid, 'verification_documents'),
    (snap) => {
      const out: VerificationDocs = {};
      snap.forEach((d) => {
        const data = d.data() as VerificationDocRecord;
        if ((VERIFICATION_DOC_TYPES as string[]).includes(d.id)) out[d.id as VerificationDocType] = data;
      });
      onChange(out);
    },
    (e) => onError?.(e),
  );
}

/** Upload a file for one requirement and record it, replacing (and deleting) any earlier file. */
export async function attachDocument(
  uid: string,
  docType: VerificationFileDocType,
  file: File | Blob,
  opts: { source: 'upload' | 'camera'; fileName?: string; previous?: VerificationDocRecord; metadata?: VerificationMetadata; onProgress?: (f: number) => void },
): Promise<void> {
  const name = opts.fileName || (file as File).name || `${docType}.jpg`;
  const problem = validateVerificationFile({ type: file.type, name, size: file.size });
  if (problem) throw new Error(problem);
  // Keep metadata already captured if this upload doesn't supply new values.
  const metadata = cleanVerificationMetadata({
    expiryDate: opts.metadata?.expiryDate ?? opts.previous?.expiryDate,
    issuingAuthority: opts.metadata?.issuingAuthority ?? opts.previous?.issuingAuthority,
  });
  const metadataProblem = validateVerificationMetadata(docType, metadata);
  if (metadataProblem) throw new Error(metadataProblem);
  if (!canChange(opts.previous)) throw new Error('This document is being reviewed, so it can’t be changed now.');
  const contentType = verificationContentType({ type: file.type, name })!;

  const stored = await fileStore.upload(uid, docType, file, contentType, opts.onProgress);
  try {
    // A full set (no merge) so an old reviewNote doesn't stick to the new file.
    await setDoc(docRef(uid, docType), {
      docType,
      status: 'uploaded',
      storage: stored.storage,
      path: stored.path,
      fileName: name.slice(0, 200),
      contentType,
      size: file.size,
      source: opts.source,
      ...metadata,
      uploadedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    await fileStore.remove(stored).catch(() => {});
    throw err;
  }
  if (opts.previous && isFileRecord(opts.previous)) {
    await fileStore.remove(opts.previous).catch((e) => console.warn('[verification] old file not deleted:', e));
  }
}

/**
 * Save expiry/issuing-authority details for an already-uploaded document
 * (e.g. a legacy record with none), without re-uploading the file. Only
 * while the document can still change; firestore.rules enforces the same.
 */
export async function updateDocumentMetadata(
  uid: string,
  docType: VerificationFileDocType,
  metadata: VerificationMetadata,
  previous?: VerificationDocRecord,
): Promise<void> {
  if (!previous || !canChange(previous)) throw new Error('This document is being reviewed, so it can’t be changed now.');
  const clean = cleanVerificationMetadata(metadata);
  const problem = validateVerificationMetadata(docType, clean);
  if (problem) throw new Error(problem);
  if (!clean.expiryDate && !clean.issuingAuthority) throw new Error('Add an expiry date or who issued this document.');
  await updateDoc(docRef(uid, docType), { ...clean, updatedAt: serverTimestamp() });
}

/** Save the right to work answer (a share code, or British/Irish citizen). Replaces any earlier answer. */
export async function saveRightToWork(
  uid: string,
  input: { route: 'share_code' | 'british_irish'; shareCode?: string; dateOfBirth: string },
  previous?: VerificationDocRecord,
): Promise<void> {
  const problem = validateRightToWork(input);
  if (problem) throw new Error(problem);
  if (!canChange(previous)) throw new Error('This is being reviewed, so it can’t be changed now.');
  await setDoc(docRef(uid, 'rightToWork'), {
    docType: 'rightToWork',
    status: 'uploaded',
    route: input.route,
    ...(input.route === 'share_code' ? { shareCode: normaliseShareCode(input.shareCode || '') } : {}),
    dateOfBirth: input.dateOfBirth,
    uploadedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function removeDocument(uid: string, rec: VerificationDocRecord): Promise<void> {
  if (!canChange(rec)) throw new Error('This document is being reviewed, so it can’t be removed now.');
  await deleteDoc(docRef(uid, rec.docType));
  if (isFileRecord(rec)) await fileStore.remove(rec).catch((e) => console.warn('[verification] file not deleted:', e));
}

export async function submitForVerification(
  uid: string, docs: VerificationDocs, alreadyVerified: boolean,
  services?: readonly string[] | null,
): Promise<SubmissionResult> {
  const progress = verificationProgress(docs, services);
  if (!progress.canSubmit) throw new Error(`Complete all ${progress.total} items before you submit.`);
  return verificationProvider.submit(uid, progress.readyToSubmit, { alreadyVerified });
}

/** Friendly text for a failed upload or submit. */
export function verificationErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code.includes('permission-denied') || code.includes('unauthorized')) return 'We couldn’t save that. Sign in again and retry.';
  if (code.includes('canceled')) return 'Upload cancelled.';
  if (code.includes('quota') || code.includes('retry-limit') || code.includes('unavailable')) return 'Connection problem. Check your signal and try again.';
  const msg = (err as Error)?.message;
  return msg && msg.length < 160 ? msg : 'Something went wrong. Please try again.';
}

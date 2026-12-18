import { doc, onSnapshot, serverTimestamp, setDoc, type Unsubscribe } from 'firebase/firestore';
import { ref, uploadBytesResumable } from 'firebase/storage';
import { db, storage } from '../../lib/firebase';
import {
  normaliseShareCode, validateRightToWork, validateVerificationFile, verificationContentType, verificationFileName,
} from '../../services/verificationService';
import { canEdit, type IdDocumentType, type RtwRoute, type PayoutAccount, type SellerCompliance } from './model';

// users/{uid}/compliance/verification: the seller writes ID + share code and submits; only admins decide
// and only the payment server sets stripeAccountLinked (firestore.rules, tests/rules/seller-compliance).
const complianceRef = (uid: string) => doc(db, 'users', uid, 'compliance', 'verification');

export function watchCompliance(uid: string, onChange: (c: SellerCompliance | null) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(complianceRef(uid), (s) => onChange(s.exists() ? (s.data() as SellerCompliance) : null), (e) => onError?.(e));
}

export function watchPayoutAccount(uid: string, onChange: (p: PayoutAccount | null) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(doc(db, 'payout_accounts', uid), (s) => onChange(s.exists() ? (s.data() as PayoutAccount) : null), (e) => onError?.(e));
}

const lockedMessage = 'Your details are being reviewed, so they can’t be changed now.';

/** Upload the ID to seller_verifications/{uid}/ (private: admins only) and record it. */
export async function uploadSellerIdProof(
  uid: string, file: File, documentType: IdDocumentType, current: SellerCompliance | null, onProgress?: (f: number) => void,
): Promise<void> {
  const problem = validateVerificationFile(file);
  if (problem) throw new Error(problem);
  if (!canEdit(current)) throw new Error(lockedMessage);
  const contentType = verificationContentType(file)!;
  const storagePath = `seller_verifications/${uid}/${verificationFileName(contentType)}`;
  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(ref(storage, storagePath), file, { contentType, cacheControl: 'private,max-age=0' });
    task.on('state_changed', (s) => onProgress?.(s.totalBytes ? s.bytesTransferred / s.totalBytes : 0), reject, () => resolve());
  });
  await setDoc(complianceRef(uid), {
    status: 'unverified',
    idProof: { documentType, storagePath, uploadedAt: serverTimestamp() },
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

export async function saveSellerRightToWork(
  uid: string, input: { route: RtwRoute; shareCode?: string; dateOfBirth: string }, current: SellerCompliance | null,
): Promise<void> {
  const problem = validateRightToWork(input, new Date(), 'You must be 18 or over to sell with KonnectS.');
  if (problem) throw new Error(problem);
  if (!canEdit(current)) throw new Error(lockedMessage);
  await setDoc(complianceRef(uid), {
    status: 'unverified',
    rightToWork: input.route === 'british_irish'
      ? { route: 'british_irish', dateOfBirth: input.dateOfBirth, verified: false }
      : { route: 'share_code', shareCode: normaliseShareCode(input.shareCode || '')!, dateOfBirth: input.dateOfBirth, verified: false },
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

/** Send the ID and share code to the KonnectS compliance review. */
export async function submitSellerCompliance(uid: string): Promise<void> {
  await setDoc(complianceRef(uid), { status: 'pending_review', submittedAt: serverTimestamp(), updatedAt: serverTimestamp() }, { merge: true });
}

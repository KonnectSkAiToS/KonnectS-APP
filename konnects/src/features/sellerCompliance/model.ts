/**
 * Seller withdrawal compliance: what a seller must finish before money can leave their KonnectS balance.
 * Buyers never see any of this. The same four checks run on the server before any payout
 * (payments/compliance.js, missingWithdrawalChecks); keep the two in step.
 */
import type { Timestamp } from 'firebase/firestore';

export type ComplianceStatus = 'unverified' | 'pending_review' | 'approved' | 'rejected';
export type RtwRoute = 'share_code' | 'british_irish';
export type IdDocumentType = 'passport' | 'driving_licence' | 'brp' | 'other';

export interface SellerCompliance {
  status?: ComplianceStatus;
  idProof?: { documentType: IdDocumentType; storagePath: string; uploadedAt?: Timestamp; verified?: boolean };
  /** route 'british_irish': no share code exists for them; a verified passport proves it. */
  rightToWork?: { route?: RtwRoute; shareCode?: string; dateOfBirth: string; verified: boolean };
  /** Written only by the payment server from Stripe's account.updated (payouts and charges enabled). */
  stripeAccountLinked?: boolean;
  reviewedBy?: string | null;
  reviewedAt?: Timestamp | null;
  rejectionReason?: string | null;
  submittedAt?: Timestamp;
}

/** payout_accounts/{uid}, written only by the payment server. */
export interface PayoutAccount { payoutsEnabled?: boolean; chargesEnabled?: boolean; status?: string }

export const ID_DOCUMENT_TYPES: { id: IdDocumentType; label: string }[] = [
  { id: 'passport', label: 'Passport' },
  { id: 'driving_licence', label: 'UK photocard driving licence' },
  { id: 'brp', label: 'Biometric residence permit (BRP)' },
  { id: 'other', label: 'Other government photo ID' },
];

export type CheckId = 'stripe' | 'idProof' | 'rightToWork' | 'approval';
export type CheckState = 'todo' | 'submitted' | 'done' | 'rejected';

export interface Check { id: CheckId; title: string; state: CheckState; label: string }

export const WITHDRAW_NOTE =
  'Buyers can purchase immediately. Your earnings stay safely in your KonnectS balance until your ID, share code, and bank account are verified.';

const stripeLinked = (c: SellerCompliance, p: PayoutAccount | null) =>
  c.stripeAccountLinked === true && (!p || (p.payoutsEnabled === true && p.chargesEnabled === true));

/** The four checklist items with their badges. Same pass rules as payments/compliance.js. */
export function withdrawalChecks(compliance: SellerCompliance | null, payout: PayoutAccount | null): Check[] {
  const c = compliance ?? {};
  const status = c.status ?? 'unverified';
  const rejected = status === 'rejected';
  const inReview = status === 'pending_review';

  const stripe: CheckState = stripeLinked(c, payout) ? 'done' : 'todo';
  const id: CheckState = c.idProof?.storagePath
    ? c.idProof.verified === true ? 'done' : rejected ? 'rejected' : 'submitted'
    : 'todo';
  const rtwGiven = !!c.rightToWork && (c.rightToWork.route === 'british_irish' || !!c.rightToWork.shareCode);
  const rtw: CheckState = rtwGiven
    ? c.rightToWork!.verified === true ? 'done' : rejected ? 'rejected' : 'submitted'
    : 'todo';
  const approval: CheckState = status === 'approved' ? 'done' : rejected ? 'rejected' : inReview ? 'submitted' : 'todo';

  const label = (s: CheckState, done: string, submitted: string) =>
    s === 'done' ? done : s === 'submitted' ? submitted : s === 'rejected' ? 'Rejected' : 'Not started';
  return [
    { id: 'stripe', title: 'Link your bank account with Stripe', state: stripe, label: stripe === 'done' ? 'Linked' : 'Not linked' },
    { id: 'idProof', title: 'Upload valid ID proof (passport or UK driving licence)', state: id, label: label(id, 'Verified', inReview ? 'In review' : 'Uploaded') },
    { id: 'rightToWork', title: 'Prove your right to work in the UK (share code, or British/Irish passport)', state: rtw, label: label(rtw, 'Verified', inReview ? 'In review' : 'Saved') },
    { id: 'approval', title: 'KonnectS compliance review', state: approval, label: label(approval, 'Approved', 'Pending') },
  ];
}

export function withdrawalReady(compliance: SellerCompliance | null, payout: PayoutAccount | null): boolean {
  return withdrawalChecks(compliance, payout).every((c) => c.state === 'done');
}

/** The seller can change their ID and share code only before submitting, or after a rejection. */
export const canEdit = (c: SellerCompliance | null) => !c?.status || c.status === 'unverified' || c.status === 'rejected';

/** Ready to send for review: ID and share code on file, and not already in review or approved. */
export const canSubmit = (c: SellerCompliance | null) => !submitProblem(c) && canEdit(c);

/** Why the seller can't submit yet, or null. British/Irish citizens must use a passport as their ID. */
export function submitProblem(c: SellerCompliance | null): string | null {
  if (!c?.idProof?.storagePath || !c.rightToWork) return 'Add your ID and right to work first.';
  if (c.rightToWork.route === 'british_irish') {
    return c.idProof.documentType === 'passport' ? null : 'As a British or Irish citizen, upload your passport as your ID.';
  }
  return c.rightToWork.shareCode ? null : 'Add your ID and right to work first.';
}

import { describe, expect, it } from 'vitest';
import { canEdit, canSubmit, submitProblem, withdrawalChecks, withdrawalReady, type SellerCompliance } from './model';

const approved: SellerCompliance = {
  status: 'approved', stripeAccountLinked: true,
  idProof: { documentType: 'passport', storagePath: 'seller_verifications/u1/1.jpg', verified: true },
  rightToWork: { shareCode: 'W12345678', dateOfBirth: '1990-01-01', verified: true },
};
const payout = { payoutsEnabled: true, chargesEnabled: true };
const states = (c: SellerCompliance | null, p = payout) => withdrawalChecks(c, p).map((x) => x.state);

describe('withdrawal checklist', () => {
  it('is all done only for an approved seller with a live Stripe account', () => {
    expect(states(approved)).toEqual(['done', 'done', 'done', 'done']);
    expect(withdrawalReady(approved, payout)).toBe(true);
    expect(withdrawalReady(approved, { payoutsEnabled: false, chargesEnabled: true })).toBe(false);
    expect(withdrawalReady({ ...approved, stripeAccountLinked: false }, payout)).toBe(false);
  });

  it('starts with everything to do', () => {
    expect(states(null, null as never)).toEqual(['todo', 'todo', 'todo', 'todo']);
    expect(withdrawalReady(null, null)).toBe(false);
  });

  it('shows submitted items while in review, and rejected ones after a rejection', () => {
    const inReview: SellerCompliance = {
      ...approved, status: 'pending_review',
      idProof: { ...approved.idProof!, verified: false }, rightToWork: { ...approved.rightToWork!, verified: false },
    };
    expect(states(inReview)).toEqual(['done', 'submitted', 'submitted', 'submitted']);
    expect(withdrawalChecks(inReview, payout)[3].label).toBe('Pending');
    expect(states({ ...inReview, status: 'rejected' })).toEqual(['done', 'rejected', 'rejected', 'rejected']);
  });

  it('never opens withdrawals on approval alone', () => {
    expect(withdrawalReady({ ...approved, idProof: { ...approved.idProof!, verified: false } }, payout)).toBe(false);
    expect(withdrawalReady({ ...approved, rightToWork: { ...approved.rightToWork!, verified: false } }, payout)).toBe(false);
  });
});

describe('editing and submitting', () => {
  it('allows changes before review and after a rejection only', () => {
    expect(canEdit(null)).toBe(true);
    expect(canEdit({ status: 'rejected' })).toBe(true);
    expect(canEdit({ status: 'pending_review' })).toBe(false);
    expect(canEdit({ status: 'approved' })).toBe(false);
  });

  it('needs both the ID and the share code to submit', () => {
    expect(canSubmit({ idProof: approved.idProof })).toBe(false);
    expect(canSubmit({ rightToWork: approved.rightToWork })).toBe(false);
    expect(canSubmit({ status: 'unverified', idProof: approved.idProof, rightToWork: approved.rightToWork })).toBe(true);
    expect(canSubmit({ ...approved, status: 'pending_review' })).toBe(false);
  });
});

describe('British or Irish citizens', () => {
  const bi = { route: 'british_irish' as const, dateOfBirth: '1990-01-01', verified: false };
  it('submit with a passport and no share code', () => {
    expect(canSubmit({ idProof: approved.idProof, rightToWork: bi })).toBe(true);
    expect(submitProblem({ idProof: { ...approved.idProof!, documentType: 'driving_licence' }, rightToWork: bi })).toMatch(/passport/);
    expect(states({ ...approved, rightToWork: { ...bi, verified: true } })).toEqual(['done', 'done', 'done', 'done']);
  });
});

import { describe, expect, it } from 'vitest';
import { buildEmailSignupProfile, needsMobileNumberGate, verifiedMobileForProfile } from './signupProfile';

// P0-2: email sign-up must complete honestly. The profile it writes carries
// an empty mobileNumber (the rules reject an unverified typed-in number, which
// used to break profile creation); the real SMS OTP gate collects and verifies
// the number afterwards. See tests/rules/signup.rulestest.ts for the same
// payload against firestore.rules.

const base = {
  uid: 'newuser1',
  email: 'newuser1@example.com',
  username: 'newuser1',
  firstName: 'New',
  lastName: 'User',
  dateOfBirth: '1990-01-01',
  gender: 'other',
  referralCode: 'ABC1234',
};

describe('buildEmailSignupProfile', () => {
  it('writes an empty mobileNumber for a fresh email account', () => {
    const profile = buildEmailSignupProfile({ ...base, authPhoneNumber: null }, 'TS');
    expect(profile.mobileNumber).toBe('');
    expect(profile).toEqual({
      uid: 'newuser1',
      email: 'newuser1@example.com',
      username: 'newuser1',
      firstName: 'New',
      lastName: 'User',
      fullName: 'New User',
      dateOfBirth: '1990-01-01',
      gender: 'other',
      mobileNumber: '',
      rewardsPoints: 0,
      carbonSavingsKg: 0,
      earnedBadges: [],
      referralCode: 'ABC1234',
      isWorker: false,
      hasCompletedOnboarding: false,
      requiresEmailVerification: true,
      createdAt: 'TS',
    });
  });

  it('keeps an already SMS-verified number (phone-first / linked account)', () => {
    const profile = buildEmailSignupProfile({ ...base, authPhoneNumber: '+447700900123' }, 'TS');
    expect(profile.mobileNumber).toBe('+447700900123');
  });

  it('treats a blank Auth phone number as no number', () => {
    expect(verifiedMobileForProfile(undefined)).toBe('');
    expect(verifiedMobileForProfile(null)).toBe('');
    expect(verifiedMobileForProfile('  ')).toBe('');
  });
});

describe('needsMobileNumberGate', () => {
  const user = { uid: 'u1' };
  it('shows after email sign-up (profile exists, mobile empty)', () => {
    expect(needsMobileNumberGate({ loading: false, user, profile: { uid: 'u1', mobileNumber: '' } })).toBe(true);
  });
  it('shows for a legacy profile with no mobileNumber field', () => {
    expect(needsMobileNumberGate({ loading: false, user, profile: { uid: 'u1' } })).toBe(true);
  });
  it('does not show once a verified number is saved', () => {
    expect(needsMobileNumberGate({ loading: false, user, profile: { uid: 'u1', mobileNumber: '+447700900123' } })).toBe(false);
  });
  it('does not show while loading, signed out, or for someone else\'s profile', () => {
    expect(needsMobileNumberGate({ loading: true, user, profile: { uid: 'u1', mobileNumber: '' } })).toBe(false);
    expect(needsMobileNumberGate({ loading: false, user: null, profile: { uid: 'u1', mobileNumber: '' } })).toBe(false);
    expect(needsMobileNumberGate({ loading: false, user, profile: null })).toBe(false);
    expect(needsMobileNumberGate({ loading: false, user, profile: { uid: 'other', mobileNumber: '' } })).toBe(false);
  });
});

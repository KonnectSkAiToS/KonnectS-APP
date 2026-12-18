/**
 * Mobile-number honesty for new profiles (P0-2).
 *
 * Firestore rules only accept `users/{uid}.mobileNumber` when it is empty or
 * exactly the SMS-verified `phone_number` claim on the caller's ID token.
 * A number typed into a sign-up form has not been verified, so it must never
 * be written to the profile: email sign-up writes an empty mobileNumber and
 * MobileNumberGate then collects the number through the real SMS OTP flow
 * (linkWithPhoneNumber), after which confirmPhoneCode saves the verified
 * number. A phone-first (SMS) user's number is already verified by Firebase
 * Auth, so theirs is written straight away.
 */

/** The only mobileNumber a new profile may carry: the Auth-verified one, or empty. */
export function verifiedMobileForProfile(authPhoneNumber: string | null | undefined): string {
  return authPhoneNumber?.trim() ? authPhoneNumber : '';
}

export interface EmailSignupProfileInput {
  uid: string;
  email: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  dateOfBirth?: string;
  gender?: string;
  /** Firebase Auth's SMS-verified number for this account, if any. Never a typed-in value. */
  authPhoneNumber?: string | null;
  referralCode: string;
}

/**
 * The exact profile document email sign-up writes to users/{uid}.
 * There is deliberately no parameter for a typed-in mobile number.
 * `createdAt` is passed in so the caller can supply serverTimestamp()
 * (the rules require createdAt == request.time).
 */
export function buildEmailSignupProfile<T>(input: EmailSignupProfileInput, createdAt: T) {
  return {
    uid: input.uid,
    email: input.email,
    username: input.username || 'User',
    firstName: input.firstName || '',
    lastName: input.lastName || '',
    fullName: `${input.firstName || ''} ${input.lastName || ''}`.trim(),
    dateOfBirth: input.dateOfBirth || '',
    gender: input.gender || '',
    mobileNumber: verifiedMobileForProfile(input.authPhoneNumber),
    rewardsPoints: 0,
    carbonSavingsKg: 0,
    earnedBadges: [] as string[],
    referralCode: input.referralCode,
    isWorker: false,
    hasCompletedOnboarding: false,
    requiresEmailVerification: true,
    createdAt,
  };
}

/**
 * Whether the post-sign-in mobile gate should show: a real signed-in user
 * whose own profile exists but has no (verified) mobile number yet.
 * Legacy profiles with no mobileNumber field at all also need the gate.
 */
export function needsMobileNumberGate(args: {
  loading: boolean;
  user: { uid: string } | null | undefined;
  profile: { uid: string; mobileNumber?: string | null } | null | undefined;
}): boolean {
  const { loading, user, profile } = args;
  return !loading && !!user && !!profile && profile.uid === user.uid && !profile.mobileNumber?.trim();
}

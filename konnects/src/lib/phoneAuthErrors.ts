/** Seconds before "Resend code" can be pressed again (Firebase also rate-limits SMS per number). */
export const RESEND_COOLDOWN_SECONDS = 30;

/**
 * Maps Firebase phone-auth error codes to a plain reason the user (or the app owner) can act on.
 * Each message names the actual cause, so "no code arrived" can be told apart from a project setting.
 */
export function phoneAuthErrorMessage(err: any): string {
  const code: string = err?.code || '';
  const message: string = String(err?.message || '');
  if (code.includes('invalid-phone-number')) return 'Enter the number in international format, e.g. +447700900123.';
  if (code.includes('too-many-requests')) return 'Too many attempts from this device or number. Please wait a while and try again.';
  if (code.includes('invalid-verification-code')) return 'That code is not correct. Check the SMS and try again.';
  if (code.includes('code-expired') || code.includes('session-expired')) return 'That code has expired. Tap "Resend code" to get a new one.';
  if (code.includes('quota-exceeded')) return 'The daily SMS limit for this app has been reached. Please try again later.';
  if (code.includes('operation-not-allowed')) {
    if (/region/i.test(message)) {
      return 'SMS to this country is blocked. The app owner must allow it in Firebase > Authentication > Settings > SMS region policy.';
    }
    return 'Phone sign-in is turned off for this app. The app owner must enable Phone in Firebase > Authentication > Sign-in method.';
  }
  if (code.includes('billing-not-enabled')) return 'Sending SMS needs billing (the Blaze plan) on the Firebase project.';
  if (code.includes('unauthorized-domain')) return 'This website address is not allowed to send codes. Add it in Firebase > Authentication > Settings > Authorized domains.';
  if (code.includes('invalid-app-credential') || code.includes('missing-app-credential') || code.includes('captcha')) {
    return 'The security check (reCAPTCHA) failed. Reload the page and try again; if it keeps failing, check the authorized domains in Firebase.';
  }
  if (code.includes('network-request-failed')) return 'No connection to the server. Check your internet and try again.';
  if (code.includes('credential-already-in-use') || code.includes('account-exists')) return 'This number is already linked to another account.';
  if (code.includes('requires-recent-login')) return 'Please sign in again before verifying a number.';
  return 'Phone verification failed. Please try again.';
}

/** The Firebase error code, shown in small print so a failure can be diagnosed from a screenshot. */
export function phoneAuthErrorCode(err: any): string | null {
  const code = err?.code;
  return typeof code === 'string' && code.startsWith('auth/') ? code : null;
}

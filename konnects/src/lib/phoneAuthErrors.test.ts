import { describe, expect, it } from 'vitest';
import { phoneAuthErrorCode, phoneAuthErrorMessage } from './phoneAuthErrors';

describe('phoneAuthErrorMessage', () => {
  it('tells a blocked SMS region apart from Phone being switched off', () => {
    expect(phoneAuthErrorMessage({ code: 'auth/operation-not-allowed', message: 'SMS unable to be sent until this region enabled by the app developer.' }))
      .toMatch(/SMS region policy/);
    expect(phoneAuthErrorMessage({ code: 'auth/operation-not-allowed', message: 'Firebase: Error (auth/operation-not-allowed).' }))
      .toMatch(/Sign-in method/);
  });

  it('names billing, domain and reCAPTCHA problems', () => {
    expect(phoneAuthErrorMessage({ code: 'auth/billing-not-enabled' })).toMatch(/Blaze/);
    expect(phoneAuthErrorMessage({ code: 'auth/unauthorized-domain' })).toMatch(/Authorized domains/);
    expect(phoneAuthErrorMessage({ code: 'auth/invalid-app-credential' })).toMatch(/reCAPTCHA/);
  });

  it('falls back to a generic message and only shows auth/ codes', () => {
    expect(phoneAuthErrorMessage(new Error('boom'))).toBe('Phone verification failed. Please try again.');
    expect(phoneAuthErrorCode({ code: 'auth/too-many-requests' })).toBe('auth/too-many-requests');
    expect(phoneAuthErrorCode(new Error('boom'))).toBeNull();
  });
});

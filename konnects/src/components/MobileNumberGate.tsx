import { Phone } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { PhoneVerification } from './PhoneVerification';
import { needsMobileNumberGate } from '../features/auth/signupProfile';

/**
 * Asks for a mobile number right after sign-in when the account has none.
 * Firestore rules only accept a mobileNumber that Firebase Auth has verified
 * by SMS, so this collects the number through the OTP flow (which links it
 * to the signed-in account) instead of saving an unverified value.
 */
export function MobileNumberGate() {
  const { user, profile, loading, logout } = useAuth();

  const needsNumber = needsMobileNumberGate({ loading, user, profile });
  if (!needsNumber) return null;

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-gate-title"
    >
      <div className="w-full max-w-md rounded-[2rem] bg-white p-8 shadow-2xl space-y-5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          <Phone size={24} />
        </div>

        <div className="space-y-1.5 text-center">
          <h2 id="mobile-gate-title" className="text-xl font-black tracking-tight text-slate-900">
            Add your mobile number
          </h2>
          <p className="text-xs font-medium leading-relaxed text-slate-500">
            {user?.email ? <>Signed in as <span className="font-bold text-slate-700">{user.email}</span>. </> : null}
            We need a mobile number for booking updates and to help you recover your account.
            We'll text you a 6-digit code to verify it.
          </p>
        </div>

        <PhoneVerification submitLabel="Verify and continue" />

        <button
          type="button"
          onClick={() => logout()}
          className="mx-auto block cursor-pointer text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-slate-600"
        >
          Sign out instead
        </button>
      </div>
    </div>
  );
}

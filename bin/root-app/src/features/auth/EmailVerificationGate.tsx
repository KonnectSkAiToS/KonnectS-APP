import { useState } from 'react';
import { reload, sendEmailVerification, signOut, type User } from 'firebase/auth';
import { auth } from '../../lib/firebase';

// Ported from PR #33 (konnects/src/features/auth/EmailVerificationGate.tsx)
// so the root-app flip keeps the verified-email gate the live copy gained
// on Dec 3. Shown when profile.requiresEmailVerification is true and the
// Firebase user has not verified yet.
export function EmailVerificationGate({ user }: { user: User }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const checkVerification = async () => {
    setBusy(true);
    setMessage('');
    try {
      await reload(user);
      if (user.emailVerified) {
        window.location.reload();
      } else {
        setMessage('Your email is not verified yet. Open the link in your inbox, then check again.');
      }
    } catch {
      setMessage('Could not check verification. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const resendEmail = async () => {
    setBusy(true);
    setMessage('');
    try {
      await sendEmailVerification(user);
      setMessage('Verification email sent. Check your inbox and spam folder.');
    } catch {
      setMessage('Could not resend the email. Please try again later.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <section className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-lg">
        <h1 className="text-2xl font-bold">Verify your email</h1>
        <p className="mt-3 text-slate-600">
          We sent a verification link to <strong>{user.email}</strong>.
          Open the link before continuing to onboarding.
        </p>
        {message && <p role="status" className="mt-4 text-sm">{message}</p>}
        <button
          type="button"
          onClick={checkVerification}
          disabled={busy}
          className="mt-6 w-full rounded-xl bg-indigo-600 p-3 font-bold text-white disabled:opacity-50"
        >
          I've verified my email
        </button>
        <button type="button" onClick={resendEmail} disabled={busy} className="mt-4 text-indigo-600 disabled:opacity-50">
          Resend verification email
        </button>
        <button type="button" onClick={() => signOut(auth)} className="mt-4 block w-full text-slate-500">
          Sign out
        </button>
      </section>
    </main>
  );
}

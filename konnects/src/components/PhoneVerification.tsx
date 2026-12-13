/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { Phone, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { RESEND_COOLDOWN_SECONDS, phoneAuthErrorCode, phoneAuthErrorMessage } from '../lib/phoneAuthErrors';

const RECAPTCHA_CONTAINER_ID = 'konnects-phone-recaptcha';

interface PhoneVerificationProps {
  /** Called after the SMS code has been accepted. */
  onVerified?: () => void;
  submitLabel?: string;
}

/**
 * Two-step SMS flow: enter a number in E.164 format, then the 6-digit code.
 * Signed in: the number is linked to the current account. Signed out: it signs the user in.
 */
export function PhoneVerification({ onVerified, submitLabel = 'Verify' }: PhoneVerificationProps) {
  const { sendPhoneCode, confirmPhoneCode } = useAuth();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const showError = (err: unknown) => {
    setError(phoneAuthErrorMessage(err));
    setErrorCode(phoneAuthErrorCode(err));
  };
  const clearError = () => { setError(null); setErrorCode(null); };

  const send = async (isResend = false) => {
    setBusy(true);
    clearError();
    setNotice(null);
    try {
      await sendPhoneCode(phone, RECAPTCHA_CONTAINER_ID);
      setStep('code');
      setCode('');
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setNotice(`${isResend ? 'New code sent' : 'Code sent'} to ${phone.trim()}. It can take up to a minute to arrive.`);
    } catch (err) {
      console.warn('[PhoneVerification] send failed:', err);
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    clearError();
    try {
      await confirmPhoneCode(code);
      onVerified?.();
    } catch (err) {
      console.warn('[PhoneVerification] confirm failed:', err);
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {step === 'phone' ? (
        <>
          <div className="relative">
            <Phone size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+44 7700 900123"
              value={phone}
              onChange={(e) => { setPhone(e.target.value); clearError(); }}
              className="w-full pl-11 pr-4 py-4 bg-white rounded-xl text-xs outline-none font-bold shadow-sm focus:ring-2 focus:ring-emerald-500 transition-all"
            />
          </div>
          <button
            type="button"
            onClick={() => send(false)}
            disabled={busy || phone.trim().length < 8}
            className="w-full py-4 bg-emerald-500 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-lg shadow-emerald-500/20 active:scale-95 transition-all disabled:opacity-50"
          >
            {busy ? 'Sending...' : 'Send code'}
          </button>
        </>
      ) : (
        <>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="6-digit code"
            value={code}
            onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); clearError(); }}
            className="w-full px-4 py-4 bg-white rounded-xl text-center tracking-[0.5em] text-sm outline-none font-black shadow-sm focus:ring-2 focus:ring-emerald-500 transition-all"
          />
          <button
            type="button"
            onClick={confirm}
            disabled={busy || code.length !== 6}
            className="w-full py-4 bg-emerald-500 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-lg shadow-emerald-500/20 active:scale-95 transition-all flex items-center justify-center space-x-2 disabled:opacity-50"
          >
            <ShieldCheck size={16} />
            <span>{busy ? 'Checking...' : submitLabel}</span>
          </button>
          <button
            type="button"
            onClick={() => send(true)}
            disabled={busy || cooldown > 0}
            className="w-full py-3 bg-white text-emerald-600 border border-emerald-200 rounded-2xl font-black uppercase tracking-widest text-[10px] active:scale-95 transition-all disabled:opacity-50"
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
          </button>
          <button
            type="button"
            onClick={() => { setStep('phone'); setCode(''); clearError(); setNotice(null); setCooldown(0); }}
            className="w-full text-[10px] font-black text-slate-400 uppercase tracking-widest hover:underline"
          >
            Use a different number
          </button>
        </>
      )}
      {notice && !error && <p className="text-emerald-700 text-[11px] font-bold leading-tight">{notice}</p>}
      {error && (
        <p className="text-rose-500 text-[11px] font-bold leading-tight">
          {error}
          {errorCode && <span className="block mt-1 text-[10px] font-medium text-slate-400">Error code: {errorCode}</span>}
        </p>
      )}
      <div id={RECAPTCHA_CONTAINER_ID} />
    </div>
  );
}

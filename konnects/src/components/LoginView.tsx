/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../contexts/AuthContext';
import { PhoneVerification } from './PhoneVerification';
import { AppleIcon, GoogleIcon, MicrosoftIcon } from '../features/auth/BrandIcons';
import { type LucideIcon, LogIn, UserPlus, HelpCircle, ArrowLeft, Eye, EyeOff, Mail, Lock, User, Phone, Calendar, Heart, ShieldCheck, CheckCircle2, FileText, Info, Compass } from 'lucide-react';
import { haptics } from '../utils/haptics';

// The OTP step is a simulation: the code is generated in the browser and nothing is actually sent.
// It is therefore only available in development, or when explicitly enabled with VITE_SHOW_DEMO_OTP=true
// (for testers). Production never displays the code or accepts the built-in test codes.
const SHOW_DEMO_OTP =
  Boolean((import.meta as any).env?.DEV) || (import.meta as any).env?.VITE_SHOW_DEMO_OTP === 'true';


// Demo code generator (the OTP step is a simulation; see SHOW_DEMO_OTP above)
const generateOtpCode = () => Math.floor(100000 + Math.random() * 900000).toString();

const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
const isValidMobile = (v: string) => {
  const digits = v.replace(/\D/g, '');
  return /^\+?[0-9\s().-]+$/.test(v.trim()) && digits.length >= 7 && digits.length <= 15;
};

/** Shared look for every text field on the auth screens (sign-up). */
const authInput = 'h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 text-base sm:text-sm font-medium text-slate-900 outline-none transition-all placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:ring-2 focus:ring-slate-900/20';
const authIcon = 'absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none';

/** Password input with its own show/hide toggle (used for both password fields on sign-up). */
function PasswordField({ name, placeholder, value, onChange, icon: Icon, autoComplete }: {
  name: string;
  placeholder: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  icon: LucideIcon;
  autoComplete: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Icon size={18} aria-hidden="true" className={authIcon} />
      <input
        name={name}
        type={visible ? 'text' : 'password'}
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        onChange={onChange}
        required
        autoComplete={autoComplete}
        className={`${authInput} pl-11 pr-12`}
      />
      <button
        type="button"
        onClick={() => setVisible(v => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 cursor-pointer"
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

type AuthMode = 'gateway' | 'login' | 'signup' | 'forgot' | 'forgot-success' | 'otp-verification' | 'verify-account' | 'email-link' | 'email-link-sent';

export function LoginView({ initialMode, onClose }: { initialMode?: 'signup' | 'login'; onClose?: () => void } = {}) {
  const { signIn, emailSignIn, emailSignUp, resetPassword, enterGuestMode, sendEmailSignInLink } = useAuth();
  const [mode, setMode] = useState<AuthMode>(initialMode ?? 'gateway');
  const [showPass, setShowPass] = useState(false);
  const [signupStep, setSignupStep] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // OTP Verification preference & input states
  const [otpChannel, setOtpChannel] = useState<'mobile' | 'email'>('mobile');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  // Mirror of otpDigits that is updated synchronously, so keystrokes that arrive faster than React re-renders
  // (fast typing, SMS autofill, paste) never overwrite each other.
  const otpRef = useRef<string[]>(['', '', '', '', '', '']);
  const updateOtp = (next: string[]) => {
    otpRef.current = next;
    setOtpDigits(next);
  };
  const [generatedOtp, setGeneratedOtp] = useState<string>('');
  const [resendCountdown, setResendCountdown] = useState<number>(30);

  // Terms & consent states (unticked by default: consent must be an active choice)
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    confirmPassword: '',
    username: '',
    firstName: '',
    lastName: '',
    mobileNumber: '',
    dob: '',
    gender: ''
  });

  // Leaving the sign-up flow starts it fresh next time (the OTP screen keeps step 2 so "back" returns to it).
  // Done while rendering (React's recommended "adjust state on prop change" pattern) rather than in an effect.
  const [prevMode, setPrevMode] = useState<AuthMode>(mode);
  if (mode !== prevMode) {
    setPrevMode(mode);
    if (mode !== 'signup' && mode !== 'otp-verification') setSignupStep(1);
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.name === 'username' ? e.target.value.toLowerCase() : e.target.value;
    setFormData(prev => ({ ...prev, [e.target.name]: value }));
    setError(null);
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      if (mode === 'login') {
        if (!agreeTerms) {
          throw new Error("Please accept the Terms and Conditions to log in.");
        }
        const finalEmail = formData.email;

        // Sign-in is by email only. Looking up a username or mobile number before sign-in would
        // let anyone read other people's email addresses, so that lookup was removed.
        // Mobile users sign in with a text code instead (the "verify-account" screen).
        if (formData.email && !formData.email.includes('@')) {
          throw new Error("Please enter the email address you signed up with.");
        }

        await emailSignIn(finalEmail, formData.password);
        localStorage.setItem('lastUserEmail', finalEmail);
        // Never store the password. Remove any copy saved by an older build.
        localStorage.removeItem('lastUserPass');
      } else if (mode === 'signup') {
        if (signupStep === 1) {
          // Step 1 only validates the account details, then moves on to the profile step.
          if (!isValidEmail(formData.email)) {
            throw new Error("Please enter a valid email address.");
          }
          if (formData.mobileNumber.includes('@')) {
            throw new Error("The mobile number field contains an email address. Please enter your phone number, e.g. +44 7700 900123.");
          }
          if (!isValidMobile(formData.mobileNumber)) {
            throw new Error("Please enter a valid mobile number with country code, e.g. +44 7700 900123.");
          }
          if (formData.password.length < 6) {
            throw new Error("Password must be at least 6 characters.");
          }
          if (formData.password !== formData.confirmPassword) {
            throw new Error("Passwords do not match");
          }
          setFormData(prev => ({
            ...prev,
            username: prev.username || `${prev.firstName}${prev.lastName}`.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20)
          }));
          setSignupStep(2);
          haptics.light();
          return;
        }
        if (!agreeTerms) {
          throw new Error("You must agree to the Terms and Conditions of service.");
        }
        if (!/^[a-z0-9_.]+$/.test(formData.username.trim().toLowerCase())) {
          throw new Error("Username can only use lowercase letters, numbers, underscores and dots.");
        }
        if (formData.password !== formData.confirmPassword) {
          throw new Error("Passwords do not match");
        }
        await emailSignUp(
          {
            email: formData.email.trim(),
            username: formData.username.trim(),
            firstName: formData.firstName.trim(),
            lastName: formData.lastName.trim(),
            mobileNumber: formData.mobileNumber.trim(),
            dateOfBirth: formData.dob,
            gender: formData.gender,
          },
          formData.password
        );
        haptics.success();
        return;
      } else if (mode === 'forgot') {
        await resetPassword(formData.email);
        setMode('forgot-success');
      } else if (mode === 'email-link') {
        if (!isValidEmail(formData.email)) {
          throw new Error("Please enter a valid email address.");
        }
        if (!agreeTerms) {
          throw new Error("Please accept the Terms and Conditions to sign in.");
        }
        await sendEmailSignInLink(formData.email);
        setMode('email-link-sent');
      }
    } catch (err: any) {
      console.error("Auth error detail:", err);
      let msg = err.message || "Authentication failed. Please try again.";
      const code = err.code || '';
      
      if (code.includes('auth/operation-not-allowed')) {
        msg = "This sign-in method is not available yet. Please sign in with your email and password instead.";
      } else if (code.includes('auth/email-already-in-use')) {
        msg = "This email is already registered. Try logging in instead.";
      } else if (code.includes('auth/wrong-password') || code.includes('auth/user-not-found') || code.includes('auth/invalid-credential')) {
        msg = "Invalid email, username, mobile, or password.";
      } else if (code.includes('auth/invalid-email')) {
        msg = "Please enter a valid email address.";
      } else if (code.includes('auth/too-many-requests')) {
        msg = "Too many attempts. Please try again later.";
      } else if (code.includes('auth/user-disabled')) {
        msg = "This account has been disabled.";
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const focusOtpBox = (index: number) => {
    // Immediately, so the very next keystroke already lands in the right box...
    document.getElementById(`otp-input-${index}`)?.focus();
    // ...and again after React re-renders, in case the render moved focus.
    setTimeout(() => document.getElementById(`otp-input-${index}`)?.focus(), 0);
  };

  // Guards against a double submit (auto-submit on the 6th digit + a tap on the button)
  const verifyingRef = useRef(false);

  const verifyOtpCode = async (enteredCode: string) => {
    if (verifyingRef.current) return;
    if (enteredCode.length < 6) {
      setError("Please enter the complete 6-digit verification code.");
      return;
    }
    verifyingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      if (!SHOW_DEMO_OTP) {
        throw new Error("Verification codes can't be delivered on this site yet, so the account can't be created.");
      }
      if (!generatedOtp || enteredCode !== generatedOtp) {
        throw new Error("Invalid OTP code. Please check the code and try again.");
      }
      localStorage.setItem('otpVerificationChannel', otpChannel);
      await emailSignUp(formData, formData.password);
      haptics.success();
    } catch (err: any) {
      console.error("OTP Verification Error:", err);
      let msg = err.message || "OTP verification failed. Please try again.";
      if (err.code?.includes('auth/email-already-in-use')) {
        msg = "This email address is already registered. Please log in to your existing account.";
      }
      setError(msg);
      // Start over from the first box so a retry is quick
      updateOtp(['', '', '', '', '', '']);
      focusOtpBox(0);
    } finally {
      verifyingRef.current = false;
      setLoading(false);
    }
  };

  const handleVerifyOtpAndCreateAccount = (e: React.FormEvent) => {
    e.preventDefault();
    verifyOtpCode(otpDigits.join(''));
  };

  // Put digits into the boxes starting at `startIdx` (typing, paste and SMS autofill all end up here)
  const fillOtpFrom = (startIdx: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!digits) return;
    const next = [...otpRef.current];
    let i = startIdx;
    for (const ch of digits) {
      if (i > 5) break;
      next[i++] = ch;
    }
    updateOtp(next);
    if (next.every(Boolean)) {
      // The 6th digit is in: verify straight away
      verifyOtpCode(next.join(''));
    } else {
      focusOtpBox(Math.min(i, 5));
    }
  };

  const handleResendOtp = () => {
    const newCode = generateOtpCode();
    setGeneratedOtp(newCode);
    updateOtp(['', '', '', '', '', '']);
    setResendCountdown(30);
    setError(null);
    focusOtpBox(0);
    haptics.success();
  };

  const handleSocialLogin = async (provider: 'google' | 'apple' | 'microsoft') => {
    setLoading(true);
    setError(null);
    try {
      await signIn(provider);
      haptics.success();
    } catch (err: any) {
      const code = err.code || err.message || '';
      const providerLabel = provider === 'google' ? 'Google' : provider.charAt(0).toUpperCase() + provider.slice(1);
      
      if (code.includes('auth/popup-closed-by-user') || code.includes('auth/cancelled-popup-request')) {
        setLoading(false);
        return;
      }
      
      console.warn(`Social auth notice (${provider}):`, err);

      // No simulated fallback: if the provider is not enabled, say so honestly.
      let msg = `${providerLabel} sign in failed. Please try again.`;
      if (code.includes('auth/operation-not-allowed')) {
        msg = provider === 'apple'
          ? "Apple sign-in is not available yet. Please sign in with your email and password, or with Google."
          : `${providerLabel} sign-in is not available yet. Please sign in with your email and password, or with Google.`;
      } else if (code.includes('auth/popup-blocked')) {
        msg = `Your browser blocked the ${providerLabel} sign-in window. Allow pop-ups for this site and try again.`;
      } else if (code.includes('auth/unauthorized-domain')) {
        msg = `${providerLabel} sign-in is not enabled for this web address yet.`;
      } else if (code.includes('auth/network-request-failed')) {
        msg = "Network error. Check your connection and try again.";
      } else if (code.includes('auth/account-exists-with-different-credential')) {
        msg = "An account already exists with the same email address but different sign-in credentials. Please sign in using your original method.";
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const socialLogins = [
    { name: 'Google', Icon: GoogleIcon, className: '', action: () => handleSocialLogin('google') },
    { name: 'Apple', Icon: AppleIcon, className: 'text-black', action: () => handleSocialLogin('apple') },
    { name: 'Microsoft', Icon: MicrosoftIcon, className: '', action: () => handleSocialLogin('microsoft') },
  ];

  return (
    <div className="relative min-h-dvh bg-slate-50 flex flex-col items-center justify-center px-4 py-4">
      {onClose && (
        <div className="mb-3 w-full max-w-md lg:absolute lg:left-6 lg:top-6 lg:mb-0 lg:w-auto">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 active:scale-95"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Back to browsing
          </button>
        </div>
      )}
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md bg-white rounded-3xl shadow-xl shadow-slate-300/40 p-5 sm:p-6 border border-slate-100"
      >
        <div className="flex justify-center mb-4">
          <img src="/assets/logo-full.png" alt="KonnectS — Third hand for you" className="w-16 h-16 [@media(max-height:760px)]:w-12 [@media(max-height:760px)]:h-12 rounded-2xl object-cover shadow-md shadow-brand/20" />
        </div>

        <AnimatePresence mode="wait">
          {mode === 'gateway' && (
            <motion.div
              key="gateway"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-6 text-center"
            >
              <div className="mb-4">
                <h1 className="text-2xl font-black tracking-tight mb-2">Welcome to KonnectS</h1>
                <p className="text-xs text-slate-500 font-bold uppercase tracking-widest leading-relaxed">
                  UK's All-In-One Super App
                </p>
              </div>

              <div className="space-y-4">
                <button
                  type="button"
                  onClick={async () => {
                    haptics.light();
                    setLoading(true);
                    setError(null);
                    try {
                      await enterGuestMode();
                    } catch (err: any) {
                      setError(err.message || 'Failed to enter guest mode');
                    } finally {
                      setLoading(false);
                    }
                  }}
                  disabled={loading}
                  className="w-full p-5 bg-gradient-to-br from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-2xl border border-emerald-500/30 transition-all text-left flex items-center justify-between group shadow-lg shadow-emerald-600/20 active:scale-[0.98] border-none cursor-pointer"
                >
                  <div className="flex items-center space-x-4">
                    <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-xl flex items-center justify-center text-white shadow-sm border border-white/30">
                      <Compass size={22} className="group-hover:rotate-45 transition-transform duration-300" />
                    </div>
                    <div>
                      <p className="font-black text-xs uppercase tracking-wider text-white">Explore Home Screen as Guest</p>
                      <p className="text-[10px] text-emerald-100 font-bold">Browse everything — sign in when you want to act</p>
                    </div>
                  </div>
                  <span className="text-lg font-black text-white group-hover:translate-x-1 transition-transform">→</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    haptics.light();
                    setMode('signup');
                  }}
                  className="w-full p-5 bg-gradient-to-br from-indigo-50 to-indigo-100 hover:from-indigo-100 hover:to-indigo-200 text-indigo-950 rounded-2xl border border-indigo-200/50 transition-all text-left flex items-center justify-between group shadow-sm active:scale-[0.98]"
                >
                  <div className="flex items-center space-x-4">
                    <div className="w-12 h-12 bg-white rounded-xl flex items-center justify-center text-indigo-600 shadow-sm border border-indigo-100">
                      <UserPlus size={22} className="group-hover:scale-110 transition-transform" />
                    </div>
                    <div>
                      <p className="font-black text-xs uppercase tracking-wider">Create New Account</p>
                      <p className="text-[10px] text-indigo-600/80 font-bold">Register and join the community</p>
                    </div>
                  </div>
                  <span className="text-lg font-black text-indigo-600 group-hover:translate-x-1 transition-transform">→</span>
                </button>                <button
                  type="button"
                  onClick={() => {
                    haptics.light();
                    setMode('login');
                  }}
                  className="w-full p-5 bg-gradient-to-br from-slate-55 to-slate-100 hover:from-slate-100 hover:to-slate-200 text-slate-900 rounded-2xl border border-slate-200/50 transition-all text-left flex items-center justify-between group shadow-sm active:scale-[0.98]"
                >
                  <div className="flex items-center space-x-4">
                    <div className="w-12 h-12 bg-white rounded-xl flex items-center justify-center text-slate-700 shadow-sm border border-slate-150">
                      <LogIn size={22} className="group-hover:scale-110 transition-transform" />
                    </div>
                    <div>
                      <p className="font-black text-xs uppercase tracking-wider">Log In to Existing Account</p>
                      <p className="text-[10px] text-slate-500 font-bold">Access with ID, Email, or Mobile</p>
                    </div>
                  </div>
                  <span className="text-lg font-black text-slate-700 group-hover:translate-x-1 transition-transform">→</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    haptics.light();
                    setMode('verify-account');
                  }}
                  className="w-full p-5 bg-gradient-to-br from-emerald-50 to-emerald-100 hover:from-emerald-100 hover:to-emerald-200 text-emerald-950 rounded-2xl border border-emerald-200/50 transition-all text-left flex items-center justify-between group shadow-sm active:scale-[0.98]"
                >
                  <div className="flex items-center space-x-4">
                    <div className="w-12 h-12 bg-white rounded-xl flex items-center justify-center text-emerald-600 shadow-sm border border-emerald-100">
                      <Phone size={22} className="group-hover:scale-110 transition-transform" />
                    </div>
                    <div>
                      <p className="font-black text-xs uppercase tracking-wider">Sign in with Mobile OTP</p>
                      <p className="text-[10px] text-emerald-600/80 font-bold">We text a 6-digit code to your phone</p>
                    </div>
                  </div>
                  <span className="text-lg font-black text-emerald-600 group-hover:translate-x-1 transition-transform">→</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    haptics.light();
                    setError(null);
                    setMode('email-link');
                  }}
                  className="w-full p-5 bg-gradient-to-br from-sky-50 to-sky-100 hover:from-sky-100 hover:to-sky-200 text-sky-950 rounded-2xl border border-sky-200/50 transition-all text-left flex items-center justify-between group shadow-sm active:scale-[0.98]"
                >
                  <div className="flex items-center space-x-4">
                    <div className="w-12 h-12 bg-white rounded-xl flex items-center justify-center text-sky-600 shadow-sm border border-sky-100">
                      <Mail size={22} className="group-hover:scale-110 transition-transform" />
                    </div>
                    <div>
                      <p className="font-black text-xs uppercase tracking-wider">Sign in with Email Link (No SIM Needed)</p>
                      <p className="text-[10px] text-sky-600/80 font-bold">We email you a link — tap it to sign in</p>
                    </div>
                  </div>
                  <span className="text-lg font-black text-sky-600 group-hover:translate-x-1 transition-transform">→</span>
                </button>
              </div>

              <AnimatePresence>
                {error && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    className="bg-rose-50 border border-rose-100 p-4 rounded-2xl flex items-start space-x-3 text-left"
                  >
                    <HelpCircle size={18} className="text-rose-500 mt-0.5 flex-shrink-0" />
                    <div className="flex-1">
                      <p className="text-rose-600 text-[10px] font-black uppercase tracking-widest leading-relaxed">Identity Check</p>
                      <p className="text-rose-500 text-[11px] font-bold leading-tight mt-0.5">{error}</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="relative py-2">
                <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-slate-100"></div></div>
                <div className="relative flex justify-center text-[10px] uppercase tracking-widest"><span className="bg-white px-2 text-slate-400 font-bold">Quick Access</span></div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {socialLogins.map((s, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={s.action}
                    disabled={loading}
                    className="flex items-center justify-center h-14 rounded-2xl border border-slate-100 bg-white hover:bg-slate-50 shadow-sm transition-all active:scale-90"
                  >
                    <s.Icon size={22} className={s.className} />
                  </button>
                ))}
              </div>
            </motion.div>
          )}

          {mode === 'login' && (
            <motion.form 
              key="login"
              initial={{ x: -20, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 20, opacity: 0 }}
              onSubmit={handleAuth}
              className="space-y-3"
            >
              <div className="text-center">
                <div>
                  <h1 className="text-xl font-bold leading-tight tracking-tight text-slate-900">Log in</h1>
                  <p className="text-sm text-slate-600">Welcome back to KonnectS</p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="relative">
                  <User size={18} aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    name="email"
                    type="text"
                    required
                    aria-label="Email address"
                    autoComplete="username"
                    placeholder="Email address"
                    value={formData.email}
                    onChange={handleChange}
                    className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-11 pr-4 text-base sm:text-sm font-medium text-slate-900 outline-none transition-all placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:ring-2 focus:ring-slate-900/20"
                  />
                </div>
                <div className="relative">
                  <Lock size={18} aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    name="password"
                    type={showPass ? 'text' : 'password'}
                    required
                    aria-label="Password"
                    autoComplete="current-password"
                    placeholder="Password"
                    value={formData.password}
                    onChange={handleChange}
                    className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-11 pr-12 text-base sm:text-sm font-medium text-slate-900 outline-none transition-all placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:ring-2 focus:ring-slate-900/20"
                  />
                  <button 
                    type="button" 
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPass(!showPass)} 
                    className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                  >
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={showPass ? 'visible' : 'hidden'}
                        initial={{ opacity: 0, rotate: -20, scale: 0.8 }}
                        animate={{ opacity: 1, rotate: 0, scale: 1 }}
                        exit={{ opacity: 0, rotate: 20, scale: 0.8 }}
                        transition={{ duration: 0.15 }}
                      >
                        {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                      </motion.div>
                    </AnimatePresence>
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <button type="button" onClick={() => setMode('forgot')} className="min-h-8 cursor-pointer text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 rounded">Forgot password?</button>
              </div>

              {/* Terms & Conditions consent */}
              <div className="text-left">
                <div className="flex items-start gap-3">
                  <input
                    id="loginAgreeTerms"
                    type="checkbox"
                    checked={agreeTerms}
                    onChange={(e) => setAgreeTerms(e.target.checked)}
                    required
                    className="mt-0.5 h-4 w-4 accent-slate-900 cursor-pointer shrink-0"
                  />
                  <label htmlFor="loginAgreeTerms" className="text-xs sm:text-[13px] font-normal text-slate-700 leading-relaxed">
                    I accept the{' '}
                    <button
                      type="button"
                      onClick={() => setShowTermsModal(true)}
                      className="cursor-pointer font-semibold text-slate-900 underline underline-offset-2 hover:text-slate-700"
                    >
                      Terms & Conditions and Privacy Policy
                    </button>{' '}
                    (App is strictly for communication purposes; ultimate decisions remain with individual users).
                  </label>
                </div>
              </div>

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    role="alert"
                    className="bg-rose-50 border border-rose-200 p-4 rounded-2xl flex items-start gap-3"
                  >
                    <HelpCircle size={20} className="text-rose-600 mt-0.5 flex-shrink-0" />
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-rose-800">Couldn’t sign you in</p>
                      <p className="mt-0.5 text-sm text-rose-700 leading-snug">{error}</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <button 
                type="submit" 
                disabled={loading}
                className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-900 text-sm font-semibold text-white shadow-lg shadow-slate-900/20 transition-all hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-70"
              >
                {loading ? <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div> : <span>Log in</span>}
              </button>

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-slate-200"></div></div>
                <div className="relative flex justify-center"><span className="bg-white px-3 text-xs font-medium text-slate-600">or continue with</span></div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {socialLogins.map((s, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={s.action}
                    disabled={loading}
                    aria-label={`Continue with ${s.name}`}
                    title={s.name}
                    className={`flex h-10 cursor-pointer items-center justify-center rounded-xl border border-slate-200 shadow-sm bg-white transition-all hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 active:scale-95 disabled:opacity-50`}
                  >
                    <s.Icon size={22} className={s.className} />
                  </button>
                ))}
              </div>

              <div className="space-y-2 pt-2 text-center">
                <p className="text-sm text-slate-600">Don’t have an account yet?</p>
                <button
                  type="button"
                  onClick={() => { haptics.light(); setMode('signup'); }}
                  className="h-10 w-full cursor-pointer rounded-xl border border-slate-300 bg-transparent px-5 text-sm font-semibold text-slate-900 transition-all hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98]"
                >
                  Create account
                </button>
              </div>
            </motion.form>
          )}

          {mode === 'signup' && (
            <motion.form 
              key="signup"
              initial={{ x: 20, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -20, opacity: 0 }}
              onSubmit={handleAuth}
              className="space-y-3"
            >
              <div className="space-y-3">
                <div className="relative text-center">
                  {signupStep === 2 && (
                    <button
                      type="button"
                      aria-label="Back"
                      onClick={() => { setError(null); setSignupStep(1); }}
                      className="absolute left-0 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-xl bg-slate-50 text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                    >
                      <ArrowLeft size={18} />
                    </button>
                  )}
                  <div className="min-w-0 px-12">
                    <h1 className="text-xl font-bold leading-tight tracking-tight text-slate-900">Create account</h1>
                    <p className="text-sm text-slate-600">
                      Step {signupStep} of 2 · {signupStep === 1 ? 'Your account' : 'Your profile'}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2" role="progressbar" aria-valuemin={1} aria-valuemax={2} aria-valuenow={signupStep} aria-label={`Step ${signupStep} of 2`}>
                  <div className="h-1 flex-1 rounded-full bg-slate-900" />
                  <div className={`h-1 flex-1 rounded-full transition-colors ${signupStep === 2 ? 'bg-slate-900' : 'bg-slate-200'}`} />
                </div>
              </div>

              {signupStep === 1 && (
                <>
                  {/* One-tap sign-up */}
                  <div className="grid grid-cols-3 gap-3">
                    {socialLogins.map((sl) => (
                      <button
                        key={sl.name}
                        type="button"
                        onClick={sl.action}
                        disabled={loading}
                        aria-label={`Sign up with ${sl.name}`}
                        title={sl.name}
                        className="flex h-10 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white shadow-sm transition-all hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 active:scale-95 disabled:opacity-50"
                      >
                        <sl.Icon size={22} className={sl.className} />
                      </button>
                    ))}
                  </div>

                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-slate-200"></div></div>
                    <div className="relative flex justify-center"><span className="bg-white px-3 text-xs font-medium text-slate-600">or sign up with email</span></div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <input name="firstName" placeholder="First name" aria-label="First name" autoComplete="given-name" value={formData.firstName} onChange={handleChange} required className={`${authInput} px-4`} />
                    <input name="lastName" placeholder="Last name" aria-label="Last name" autoComplete="family-name" value={formData.lastName} onChange={handleChange} required className={`${authInput} px-4`} />
                  </div>

                  <div className="space-y-3">
                    <div className="relative">
                      <Mail size={18} aria-hidden="true" className={authIcon} />
                      <input name="email" type="email" placeholder="Email address" aria-label="Email address" autoComplete="email" value={formData.email} onChange={handleChange} required className={`${authInput} pl-11 pr-4`} />
                    </div>
                    <div className="relative">
                      <Phone size={18} aria-hidden="true" className={authIcon} />
                      <input name="mobileNumber" type="tel" placeholder="Mobile number (e.g. +44...)" aria-label="Mobile number" inputMode="tel" autoComplete="tel" value={formData.mobileNumber} onChange={handleChange} required className={`${authInput} pl-11 pr-4`} />
                    </div>
                    <PasswordField name="password" placeholder="Password" value={formData.password} onChange={handleChange} icon={Lock} autoComplete="new-password" />
                    <PasswordField name="confirmPassword" placeholder="Confirm password" value={formData.confirmPassword} onChange={handleChange} icon={ShieldCheck} autoComplete="new-password" />
                  </div>

                  <p role="status" className="text-xs text-slate-600">
                    We’ll email you a verification link after you create your account.
                  </p>
                </>
              )}

              {signupStep === 2 && (
                <>
                  <div className="space-y-3">
                    <div className="relative">
                      <User size={18} aria-hidden="true" className={authIcon} />
                      <input name="username" placeholder="Choose a username" aria-label="Username" autoComplete="username" value={formData.username} onChange={handleChange} required className={`${authInput} pl-11 pr-4`} />
                    </div>

                    <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <label htmlFor="dob" className="block text-xs font-medium text-slate-600">Date of birth</label>
                        <div className="relative">
                          <Calendar size={18} aria-hidden="true" className={authIcon} />
                          <input id="dob" name="dob" type="date" autoComplete="bday" value={formData.dob} onChange={handleChange} required className={`${authInput} pl-11 pr-3`} />
                        </div>
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <label htmlFor="gender" className="block text-xs font-medium text-slate-600">Gender</label>
                        <div className="relative">
                          <Heart size={18} aria-hidden="true" className={authIcon} />
                          <select id="gender" name="gender" value={formData.gender} onChange={handleChange} required className={`${authInput} appearance-none pl-11 pr-3`}>
                            <option value="">Select</option>
                            <option value="male">Male</option>
                            <option value="female">Female</option>
                            <option value="other">Other</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>

                  <p role="status" className="text-left text-xs text-slate-600">
                    We’ll send a verification link to {formData.email}.
                  </p>

                  {/* OTP DELIVERY PREFERENCE SELECTOR */}
                  {/* <div className="p-3.5 bg-slate-50/90 rounded-2xl border border-slate-200/80 space-y-2 text-left">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                        Send Verification OTP Code To:
                      </span>
                      <span className="text-[9px] font-extrabold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full uppercase">
                        Verification
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => { setOtpChannel('mobile'); haptics.light(); }}
                        className={`py-2.5 px-3 rounded-xl border text-[11px] font-extrabold flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                          otpChannel === 'mobile'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm shadow-indigo-600/20'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <Phone size={14} />
                        <span>Mobile SMS</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => { setOtpChannel('email'); haptics.light(); }}
                        className={`py-2.5 px-3 rounded-xl border text-[11px] font-extrabold flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                          otpChannel === 'email'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm shadow-indigo-600/20'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <Mail size={14} />
                        <span>Email Address</span>
                      </button>
                    </div>

                    <p className="text-[10px] text-slate-400 font-medium leading-tight pt-0.5">
                      {otpChannel === 'mobile' 
                        ? `OTP code will be sent via SMS text message to ${formData.mobileNumber || 'your mobile phone'}`
                        : `OTP code will be sent via email message to ${formData.email || 'your email address'}`}
                    </p>
                  </div> */}

                  {/* Terms: plain rows, no heavy box */}
                  <div className="space-y-3 text-left">
                    <label htmlFor="agreeTerms" className="flex items-start gap-3 cursor-pointer select-none">
                      <input
                        id="agreeTerms"
                        type="checkbox"
                        checked={agreeTerms}
                        onChange={(e) => setAgreeTerms(e.target.checked)}
                        required
                        className="mt-0.5 h-4 w-4 shrink-0 rounded accent-slate-900 cursor-pointer"
                      />
                      <span className="text-xs sm:text-[13px] leading-relaxed text-slate-700">
                        I accept the{' '}
                        <button
                          type="button"
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShowTermsModal(true); }}
                          className="cursor-pointer font-semibold text-slate-900 underline underline-offset-2 hover:text-slate-700"
                        >
                          Terms & Conditions and Privacy Policy
                        </button>{' '}
                        (App is strictly for communication purposes; ultimate decisions remain with individual users).
                      </span>
                    </label>
                  </div>
                </>
              )}

              <AnimatePresence>
                {error && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    role="alert"
                    className="bg-rose-50 border border-rose-200 p-4 rounded-2xl flex items-start gap-3 text-left"
                  >
                    <HelpCircle size={20} className="text-rose-600 mt-0.5 flex-shrink-0" />
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-rose-800">Couldn’t create your account</p>
                      <p className="mt-0.5 text-sm text-rose-700 leading-snug">{error}</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <button 
                type="submit" 
                disabled={loading}
                className="flex h-11 w-full cursor-pointer items-center justify-center rounded-xl bg-slate-900 text-sm font-semibold text-white shadow-lg shadow-slate-900/20 transition-all hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? 'Processing...' : signupStep === 1 ? 'Continue' : 'Create account'}
              </button>

              <p className="text-center text-sm text-slate-600">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => { haptics.light(); setMode('login'); }}
                  className="cursor-pointer font-semibold text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 rounded"
                >
                  Log in
                </button>
              </p>
            </motion.form>
          )}

          {mode === 'otp-verification' && (
            <motion.form
              key="otp-verification"
              initial={{ x: 20, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -20, opacity: 0 }}
              onSubmit={handleVerifyOtpAndCreateAccount}
              className="space-y-4 text-left"
            >
              <div className="flex items-center justify-between mb-2">
                <button type="button" onClick={() => setMode('signup')} className="p-2 bg-slate-50 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer">
                  <ArrowLeft size={18} />
                </button>
                <h1 className="text-xl font-black tracking-tight text-center flex-1 pr-6">Verify OTP Code</h1>
              </div>

              <div className="p-4 bg-indigo-50/80 border border-indigo-150 rounded-3xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-widest text-indigo-700">Verification Destination</span>
                  <span className="px-2 py-0.5 bg-indigo-600 text-white rounded-full text-[9px] font-black uppercase tracking-wider">
                    {otpChannel === 'mobile' ? 'Mobile SMS' : 'Email'}
                  </span>
                </div>

                <p className="text-xs text-indigo-950 font-medium leading-relaxed">
                  {otpChannel === 'mobile'
                    ? 'We sent a 6-digit security code by SMS to'
                    : 'We sent a 6-digit security code by email to'}
                  <br />
                  <span className="font-black text-indigo-700 text-sm break-all">
                    {otpChannel === 'mobile' ? formData.mobileNumber.trim() : formData.email.trim()}
                  </span>
                </p>

                {/* Channel toggle option on verification screen */}
                <div className="pt-2 border-t border-indigo-200/60 flex items-center justify-between gap-3 text-[10px]">
                  <span className="text-slate-500 font-bold shrink-0">Didn't get it?</span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextChannel = otpChannel === 'mobile' ? 'email' : 'mobile';
                      setOtpChannel(nextChannel);
                      // A new channel means a new code
                      setGeneratedOtp(generateOtpCode());
                      updateOtp(['', '', '', '', '', '']);
                      setResendCountdown(30);
                      setError(null);
                      focusOtpBox(0);
                      haptics.light();
                    }}
                    className="text-indigo-600 font-extrabold hover:underline cursor-pointer text-right"
                  >
                    {otpChannel === 'mobile'
                      ? `Send it by email to ${formData.email.trim()} instead →`
                      : `Send it by SMS to ${formData.mobileNumber.trim()} instead →`}
                  </button>
                </div>
              </div>

              {/* 6-DIGIT OTP INPUT FIELD */}
              <div className="space-y-2 text-center">
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block">
                  Enter 6-Digit Verification Code
                </label>
                <div className="flex items-center justify-between gap-1.5">
                  {otpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      id={`otp-input-${idx}`}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      enterKeyHint="done"
                      autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                      autoFocus={idx === 0}
                      aria-label={`Digit ${idx + 1} of 6`}
                      value={digit}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '') {
                          const cleared = [...otpRef.current];
                          cleared[idx] = '';
                          updateOtp(cleared);
                          return;
                        }
                        fillOtpFrom(idx, raw);
                      }}
                      onPaste={(e) => {
                        e.preventDefault();
                        const pasted = e.clipboardData.getData('text').replace(/\D/g, '');
                        // A full code always starts from the first box
                        fillOtpFrom(pasted.length >= 6 ? 0 : idx, pasted);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Backspace' && !otpRef.current[idx] && idx > 0) {
                          const cleared = [...otpRef.current];
                          cleared[idx - 1] = '';
                          updateOtp(cleared);
                          focusOtpBox(idx - 1);
                        } else if (e.key === 'ArrowLeft' && idx > 0) {
                          e.preventDefault();
                          focusOtpBox(idx - 1);
                        } else if (e.key === 'ArrowRight' && idx < 5) {
                          e.preventDefault();
                          focusOtpBox(idx + 1);
                        }
                      }}
                      className="w-11 h-13 text-center text-lg font-black bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-brand outline-none transition-all"
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between text-[10px] pt-1 px-1">
                  {SHOW_DEMO_OTP ? (
                    <span className="text-slate-500 font-bold">
                      Demo OTP: <span className="font-mono font-black text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">{generatedOtp}</span>
                    </span>
                  ) : <span />}
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    disabled={resendCountdown > 0}
                    className="text-brand font-extrabold hover:underline disabled:text-slate-500 disabled:no-underline disabled:cursor-default cursor-pointer"
                  >
                    {resendCountdown > 0 ? `Resend in ${resendCountdown}s` : 'Resend Code'}
                  </button>
                </div>
              </div>

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    role="alert"
                    className="bg-rose-50 border border-rose-100 p-3 rounded-2xl text-rose-600 text-xs font-bold"
                  >
                    {error}
                  </motion.div>
                )}
              </AnimatePresence>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-slate-900 text-white py-4 rounded-2xl font-black uppercase tracking-widest shadow-xl shadow-slate-900/10 active:scale-95 transition-all text-xs flex items-center justify-center space-x-2 cursor-pointer"
              >
                {loading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                ) : (
                  <span>Verify OTP & Create Account</span>
                )}
              </button>

              <div className="pt-2 text-center">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                  Already registered?{' '}
                  <button
                    type="button"
                    onClick={() => { haptics.light(); setMode('login'); }}
                    className="text-brand font-black hover:underline cursor-pointer"
                  >
                    Log In to Existing Account
                  </button>
                </p>
              </div>
            </motion.form>
          )}

          {mode === 'forgot' && (
            <motion.form 
              key="forgot"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              onSubmit={handleAuth}
              className="space-y-4"
            >
              <div className="relative text-center">
                <button
                  type="button"
                  aria-label="Back to log in"
                  onClick={() => { setError(null); setMode('login'); }}
                  className="absolute left-0 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-xl bg-slate-50 text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                >
                  <ArrowLeft size={18} />
                </button>
                <div className="px-12">
                  <h1 className="text-xl font-bold leading-tight tracking-tight text-slate-900">Forgot password</h1>
                  <p className="text-sm text-slate-600">We’ll email you a link to reset it</p>
                </div>
              </div>

              <div className="relative">
                <Mail size={18} aria-hidden="true" className={authIcon} />
                <input
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  aria-label="Email address"
                  placeholder="Email address"
                  value={formData.email}
                  onChange={handleChange}
                  className={`${authInput} pl-11 pr-4`}
                />
              </div>

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    role="alert"
                    className="bg-rose-50 border border-rose-200 p-4 rounded-2xl flex items-start gap-3 text-left"
                  >
                    <HelpCircle size={20} className="text-rose-600 mt-0.5 flex-shrink-0" />
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-rose-800">Couldn’t send the link</p>
                      <p className="mt-0.5 text-sm text-rose-700 leading-snug">{error}</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <button 
                type="submit"
                disabled={loading}
                className="flex h-11 w-full cursor-pointer items-center justify-center rounded-xl bg-slate-900 text-sm font-semibold text-white shadow-lg shadow-slate-900/20 transition-all hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? 'Sending link...' : 'Send reset link'}
              </button>

              <p className="text-center text-sm text-slate-600">
                Remembered it?{' '}
                <button
                  type="button"
                  onClick={() => { setError(null); setMode('login'); }}
                  className="cursor-pointer rounded font-semibold text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                >
                  Log in
                </button>
              </p>
            </motion.form>
          )}

          {mode === 'forgot-success' && (
            <motion.div 
              key="forgot-success"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="space-y-4 text-center"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50">
                <CheckCircle2 size={28} className="text-emerald-600" />
              </div>
              <div>
                <h1 className="text-xl font-bold leading-tight tracking-tight text-slate-900">Check your email</h1>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">
                  We’ve sent password reset instructions to <span className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{formData.email}</span>. Check your inbox, and your spam folder if it doesn’t arrive.
                </p>
              </div>
              <button 
                type="button"
                onClick={() => setMode('login')}
                className="flex h-11 w-full cursor-pointer items-center justify-center rounded-xl bg-slate-900 text-sm font-semibold text-white shadow-lg shadow-slate-900/20 transition-all hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98]"
              >
                Back to log in
              </button>
            </motion.div>
          )}

          {mode === 'email-link' && (
            <motion.form
              key="email-link"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              onSubmit={handleAuth}
              className="space-y-6"
            >
              <div className="flex items-center space-x-4">
                <button type="button" onClick={() => setMode('gateway')} className="p-2 bg-slate-50 rounded-xl hover:bg-slate-100 transition-colors">
                  <ArrowLeft size={18} />
                </button>
                <h1 className="text-xl font-black tracking-tight">Sign in with email link</h1>
              </div>

              <div className="bg-sky-50 p-6 rounded-[32px] border border-sky-100">
                <p className="text-xs text-slate-600 font-medium leading-relaxed mb-6">
                  No SIM or password needed. Enter your email and we'll send you a sign-in link — tap it and you're in. New here? The link creates your account.
                </p>
                <div className="relative mb-4">
                  <Mail size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="Enter your email"
                    value={formData.email}
                    onChange={handleChange}
                    className="w-full pl-12 pr-4 py-4 bg-white rounded-2xl outline-none focus:ring-2 focus:ring-brand font-bold text-sm shadow-sm"
                  />
                </div>
                <div className="flex items-start space-x-2.5 mb-6">
                  <input
                    id="emailLinkAgreeTerms"
                    type="checkbox"
                    checked={agreeTerms}
                    onChange={(e) => { setAgreeTerms(e.target.checked); setError(null); }}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-brand cursor-pointer"
                  />
                  <label htmlFor="emailLinkAgreeTerms" className="text-[10px] font-bold text-slate-600 leading-normal select-none">
                    I accept the Terms and Conditions.
                  </label>
                </div>
                <AnimatePresence>
                  {error && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      className="bg-rose-50 border border-rose-100 p-4 rounded-2xl flex items-start space-x-3 mb-4"
                    >
                      <HelpCircle size={18} className="text-rose-500 mt-0.5 flex-shrink-0" />
                      <div className="flex-1">
                        <p className="text-rose-600 text-[10px] font-black uppercase tracking-widest leading-relaxed">Identity Check</p>
                        <p className="text-rose-500 text-[11px] font-bold leading-tight mt-0.5">{error}</p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-4 bg-brand text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-lg shadow-brand/20 active:scale-95 transition-all disabled:opacity-50"
                >
                  {loading ? 'Sending Link...' : 'Email Me a Sign-In Link'}
                </button>
              </div>
            </motion.form>
          )}

          {mode === 'email-link-sent' && (
            <motion.div
              key="email-link-sent"
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="text-center py-8"
            >
              <div className="w-20 h-20 bg-emerald-50 rounded-[32px] flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 size={40} className="text-emerald-500" />
              </div>
              <h2 className="text-xl font-black tracking-tight mb-2">Check Your Email</h2>
              <p className="text-xs text-slate-400 font-medium leading-relaxed px-4 mb-8">
                We've emailed a sign-in link to <span className="text-slate-900 font-bold">{formData.email}</span>. Tap the link in that email to sign in — it works once and expires, so use it soon. Check spam/junk if it doesn't arrive in a few minutes.
              </p>
              {error && (
                <p className="text-rose-500 text-[11px] font-bold leading-tight px-4 mb-4">{error}</p>
              )}
              <div className="flex flex-col items-center space-y-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setLoading(true);
                    setError(null);
                    try {
                      await sendEmailSignInLink(formData.email);
                    } catch (err: any) {
                      setError(err.message || 'Could not resend the link. Please try again.');
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="px-8 py-3 bg-slate-900 text-white rounded-xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all shadow-lg disabled:opacity-50"
                >
                  {loading ? 'Sending...' : 'Resend Link'}
                </button>
                <button
                  type="button"
                  onClick={() => { setError(null); setMode('email-link'); }}
                  className="text-[10px] font-black text-brand uppercase tracking-widest hover:underline"
                >
                  Use a different email
                </button>
              </div>
            </motion.div>
          )}

          {mode === 'verify-account' && (
            <motion.div
              key="verify"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="space-y-6"
            >
              <div className="flex items-center space-x-4">
                <button type="button" onClick={() => setMode('gateway')} className="p-2 bg-slate-50 rounded-xl">
                  <ArrowLeft size={18} />
                </button>
                <h1 className="text-xl font-black tracking-tight">Sign in with mobile OTP</h1>
              </div>

              <div className="p-6 bg-emerald-50 rounded-3xl border border-emerald-100 space-y-4">
                <p className="text-xs text-emerald-700 font-medium leading-relaxed italic">
                  We'll text a 6-digit code to your mobile number (international format, e.g. +44...). Standard SMS rates may apply.
                </p>
                <PhoneVerification submitLabel="Verify & Sign In" />
              </div>
            </motion.div>
          )}

        </AnimatePresence>

      </motion.div>

      {/* PRIVACY TERMS DEFINITION MODAL */}
      <AnimatePresence>
        {showTermsModal && (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.9, y: 15, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.9, y: 15, opacity: 0 }}
              className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 p-8 rounded-[40px] max-w-md w-full shadow-2xl flex flex-col text-slate-800 dark:text-slate-150"
            >
              <div className="flex items-center space-x-3 mb-4">
                <div className="w-10 h-10 bg-brand/10 text-brand rounded-xl flex items-center justify-center">
                  <FileText size={18} />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white tracking-tight leading-none">Privacy Terms & Conditions</h3>
                  <p className="text-[8px] font-mono text-slate-400 font-black uppercase tracking-widest mt-1">Section 14.2 Compliance Policy</p>
                </div>
              </div>

              <div className="space-y-4 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar text-[12px] font-semibold text-slate-500 dark:text-slate-355 leading-relaxed">
                <div className="p-4 bg-amber-50/50 border border-amber-100 dark:bg-amber-950/20 dark:border-amber-900 rounded-2xl flex items-start space-x-2.5">
                  <Info size={16} className="text-amber-600 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-amber-900 dark:text-amber-200">
                    <strong>Please review:</strong> Specific data holding periods apply in compliance with local government audits.
                  </p>
                </div>

                <p>
                  Welcome to KonnectS. By registering an account with us, you consent to the following strict, compliance-vetted policies regarding data holding, recovery, and username rights:
                </p>

                <div>
                  <h4 className="font-extrabold text-[#1e1b4b] dark:text-indigo-400 uppercase tracking-wider text-[10px] mb-1">1. Government Auditing & Data Erasure</h4>
                  <p>
                    In accordance with regional authorities, if a user requests to delete their account, all personal identify documents and user parameters will be safely stored in an encrypted offline cache for exactly <strong>one (1) year</strong> for sole verification of government inquiry checks. After this 1-year compliance period expires, all associated database records are fully, permanently erased from our data storage systems automatically.
                  </p>
                </div>

                <div>
                  <h4 className="font-extrabold text-[#1e1b4b] dark:text-indigo-400 uppercase tracking-wider text-[10px] mb-1">2. 60-Day Grace Period for Recovery</h4>
                  <p>
                    Upon dispatching an account deletion request, the account enters a deactivated state for a duration of <strong>60 days</strong>. Within these 60 days, you can sign in to fully recover your account, profile score, and credentials.
                  </p>
                </div>

                <div>
                  <h4 className="font-extrabold text-[#1e1b4b] dark:text-indigo-400 uppercase tracking-wider text-[10px] mb-1">3. Permanent Username Lock-out</h4>
                  <p>
                    If the 60-day deactivation period passes without recovery, the profile is permanently retired. For fraud protection and security, the unique username associated with the retired profile becomes **permanently locked**. No new user will ever be permitted to register using that locked username.
                  </p>
                </div>

                <div className="p-3.5 bg-blue-50/50 border border-blue-100 dark:bg-blue-950/20 dark:border-blue-900 rounded-2xl">
                  <h4 className="font-extrabold text-blue-900 dark:text-blue-400 uppercase tracking-wider text-[10px] mb-1 flex items-center gap-1">
                    <Info size={12} /> 4. Communication & User Decision Autonomy
                  </h4>
                  <p className="text-[11px] text-blue-800 dark:text-blue-300 leading-normal font-medium">
                    This software is provided <strong>strictly and exclusively as a communication medium</strong>. Any and all other interactions, transactions, plans, commutes, agreements, work requests, or peer-to-peer activities are decided and structured <strong>exclusively by individual users</strong> on an independent basis. Each user has full self-determination to decide what to do or what not to do under their own subjective criteria and responsibility.
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                <button
                  onClick={() => {
                    setAgreeTerms(true);
                    setShowTermsModal(false);
                  }}
                  className="px-6 py-3 bg-[#1e1b4b] text-white rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all text-center border-none cursor-pointer"
                >
                  I Understand & Agree
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
}

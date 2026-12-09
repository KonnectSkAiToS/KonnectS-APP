import React from 'react';

/**
 * Brand splash shown while the app loads (auth/profile resolution).
 * Matches the approved mockup: full logo with tagline, KonnectS wordmark,
 * three loading dots (pink, purple, gold), encrypted & secure footer.
 */
export function SplashScreen({ showBypass, onEnter }: { showBypass?: boolean; onEnter?: () => void }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#fdf9f6] p-6 select-none font-sans relative overflow-hidden">
      <div className="flex flex-col items-center text-center">
        <img
          src="/assets/logo-full.png"
          alt="KonnectS — Third hand for you"
          className="w-52 h-52 sm:w-60 sm:h-60 object-contain"
        />
        <h1 className="mt-6 text-4xl sm:text-5xl font-black tracking-tight text-[#5b21b6]">KonnectS</h1>
        <p className="mt-3 text-[11px] sm:text-xs font-bold uppercase tracking-[0.32em] text-slate-500">
          UK's All-In-One Super App
        </p>
        <div className="mt-10 flex items-center gap-3" aria-label="Loading">
          <span className="w-3 h-3 rounded-full bg-[#e91e63] animate-bounce" style={{ animationDelay: '0ms' }} />
          <span className="w-3 h-3 rounded-full bg-[#7c3aed] animate-bounce" style={{ animationDelay: '150ms' }} />
          <span className="w-3 h-3 rounded-full bg-[#d4a017] animate-bounce" style={{ animationDelay: '300ms' }} />
        </div>
        {showBypass && (
          <div className="mt-8 flex flex-col items-center space-y-3 animate-pulse text-center">
            <p className="text-xs text-slate-500 font-medium">
              Bypassing network sync / auth loading...
            </p>
            <button
              onClick={onEnter}
              className="px-4 py-2 bg-brand text-white font-extrabold text-[10px] uppercase tracking-widest rounded-xl transition-all shadow-md active:scale-95 border-none cursor-pointer"
            >
              Enter Application
            </button>
          </div>
        )}
      </div>
      <p className="absolute bottom-8 left-0 right-0 text-center text-[10px] font-bold uppercase tracking-[0.28em] text-slate-400">
        KonnectS · Encrypted &amp; Secure
      </p>
    </div>
  );
}

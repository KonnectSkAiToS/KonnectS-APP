import { useEffect, useState } from 'react';
import { watchCompliance, watchPayoutAccount } from './service';
import { withdrawalChecks, type Check, type CheckId, type PayoutAccount, type SellerCompliance } from './model';

export interface WithdrawalReadiness {
  /** True only when all four checks pass. The server checks again before any payout. */
  ready: boolean;
  /** The checks still to finish, in checklist order. */
  missing: CheckId[];
  checks: Check[];
  compliance: SellerCompliance | null;
  payout: PayoutAccount | null;
  loading: boolean;
  error: string | null;
}

/** Live withdrawal readiness for a seller. Use it to keep "Withdraw to bank" disabled until ready. */
export function useWithdrawalReady(uid: string | null | undefined): WithdrawalReadiness {
  const [compliance, setCompliance] = useState<SellerCompliance | null>(null);
  const [payout, setPayout] = useState<PayoutAccount | null>(null);
  const [loaded, setLoaded] = useState({ c: false, p: false });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!uid) return;
    const fail = (e: Error) => setError(e.message || 'Could not load your verification.');
    const offC = watchCompliance(uid, (c) => { setCompliance(c); setLoaded((l) => ({ ...l, c: true })); }, fail);
    const offP = watchPayoutAccount(uid, (p) => { setPayout(p); setLoaded((l) => ({ ...l, p: true })); }, fail);
    return () => { offC(); offP(); };
  }, [uid]);

  const checks = withdrawalChecks(compliance, payout);
  const missing = checks.filter((c) => c.state !== 'done').map((c) => c.id);
  return { ready: !!uid && missing.length === 0, missing, checks, compliance, payout, loading: !!uid && !(loaded.c && loaded.p) && !error, error };
}

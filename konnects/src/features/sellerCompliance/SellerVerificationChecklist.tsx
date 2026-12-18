import { useState } from 'react';
import { AlertCircle, CheckCircle2, Circle, Clock, Loader2, ShieldCheck, Upload, XCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatShareCode, verificationErrorMessage } from '../../services/verificationService';
import { canEdit, canSubmit, ID_DOCUMENT_TYPES, submitProblem, WITHDRAW_NOTE, type CheckState, type IdDocumentType, type RtwRoute } from './model';
import { saveSellerRightToWork, submitSellerCompliance, uploadSellerIdProof } from './service';
import { useWithdrawalReady } from './useWithdrawalReady';

const BADGE: Record<CheckState, { style: string; Icon: typeof Circle }> = {
  todo: { style: 'bg-slate-100 text-slate-500', Icon: Circle },
  submitted: { style: 'bg-amber-50 text-amber-700', Icon: Clock },
  done: { style: 'bg-emerald-50 text-emerald-700', Icon: CheckCircle2 },
  rejected: { style: 'bg-rose-50 text-rose-700', Icon: XCircle },
};

const field = 'w-full min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-indigo-500';
const primaryBtn = 'flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-none bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40';

/**
 * Withdrawal Verification Checklist (HMRC & Tax tab). Selling is never blocked; withdrawing needs all four.
 * "Withdraw to bank" lives on the payout card and uses useWithdrawalReady too.
 */
export function SellerVerificationChecklist() {
  const { profile, isGuest } = useAuth();
  const uid = !isGuest ? profile?.uid : undefined;
  const { checks, compliance, ready, loading, error: loadError } = useWithdrawalReady(uid);
  const editable = canEdit(compliance);

  const [docType, setDocType] = useState<IdDocumentType>('passport');
  const [progress, setProgress] = useState<number | null>(null);
  const [route, setRoute] = useState<RtwRoute>('share_code');
  const [code, setCode] = useState('');
  const [dob, setDob] = useState('');
  const [editingRtw, setEditingRtw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!uid) return null;

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try { await fn(); return true; } catch (e) { setError(verificationErrorMessage(e)); return false; } finally { setBusy(false); }
  };

  const onFile = async (file: File) => {
    setProgress(0);
    await run(() => uploadSellerIdProof(uid, file, docType, compliance, setProgress));
    setProgress(null);
  };

  const rtw = compliance?.rightToWork;
  const showRtwForm = editable && (!rtw || editingRtw);
  const id = compliance?.idProof;
  const idLabel = ID_DOCUMENT_TYPES.find((t) => t.id === id?.documentType)?.label ?? 'ID';
  const status = compliance?.status;

  return (
    <section aria-labelledby="withdraw-checklist-title" className="space-y-4 rounded-[32px] border border-slate-100 bg-white p-5 text-left shadow-sm sm:p-6">
      <div className="flex items-start gap-3">
        <div className="rounded-2xl border border-slate-100 bg-indigo-50 p-2.5"><ShieldCheck size={20} className="text-indigo-600" /></div>
        <div className="min-w-0">
          <h3 id="withdraw-checklist-title" className="text-sm font-black text-slate-900">Withdrawal verification checklist</h3>
          <p className="mt-1 text-[11px] font-medium leading-relaxed text-slate-500">{WITHDRAW_NOTE}</p>
        </div>
      </div>

      {loading && <p className="flex items-center gap-2 text-xs text-slate-400"><Loader2 size={14} className="animate-spin" /> Loading your checklist…</p>}
      {(loadError || error) && (
        <p role="alert" className="flex items-start gap-1.5 rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">
          <AlertCircle size={14} className="mt-px shrink-0" /> {error || loadError}
        </p>
      )}
      {ready && (
        <p role="status" className="rounded-xl bg-emerald-50 p-3 text-xs font-bold text-emerald-800">All checks passed. You can withdraw your balance to your bank.</p>
      )}

      <ol className="space-y-3">
        {checks.map((c, i) => {
          const { style, Icon } = BADGE[c.state];
          return (
            <li key={c.id} className="rounded-2xl border border-slate-100 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-extrabold text-slate-800">{i + 1}. {c.title}</p>
                <span className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${style}`}>
                  <Icon size={11} aria-hidden="true" /> {c.label}
                </span>
              </div>

              {c.id === 'stripe' && c.state !== 'done' && (
                <p className="mt-1.5 text-[11px] text-slate-500">Use <b>Set up payouts</b> below. Stripe checks your bank details; we never see them.</p>
              )}

              {c.id === 'idProof' && (
                <div className="mt-2 space-y-2">
                  {id && (
                    <p className="text-[11px] text-slate-500">{idLabel} on file{id.uploadedAt ? `, added ${id.uploadedAt.toDate().toLocaleDateString('en-GB')}` : ''}. Only the KonnectS review team can see it.</p>
                  )}
                  {editable && (
                    <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                      <label className="sr-only" htmlFor="seller-id-type">ID type</label>
                      <select id="seller-id-type" value={docType} onChange={(e) => setDocType(e.target.value as IdDocumentType)} className={field} disabled={busy}>
                        {ID_DOCUMENT_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                      </select>
                      <label className={`${primaryBtn} ${busy ? 'pointer-events-none opacity-40' : ''}`}>
                        {progress !== null ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                        {progress !== null ? `Uploading ${Math.round(progress * 100)}%` : id ? 'Replace ID' : 'Upload ID'}
                        <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,image/heic,.heic,application/pdf"
                          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f); }} />
                      </label>
                    </div>
                  )}
                  {editable && <p className="text-[10px] text-slate-400">The photo page, all four edges in view, in date. Photo or PDF, up to 10 MB.</p>}
                </div>
              )}

              {c.id === 'rightToWork' && (
                <div className="mt-2 space-y-2">
                  {rtw && !showRtwForm && (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        {rtw.route === 'british_irish'
                          ? 'British or Irish citizen (your passport proves it)'
                          : <>Share code <span className="font-mono font-bold text-slate-700">{formatShareCode(rtw.shareCode || '')}</span></>}
                        {' '}· born {rtw.dateOfBirth}
                      </span>
                      {editable && (
                        <button type="button" onClick={() => {
                          setRoute(rtw.route ?? 'share_code'); setCode(formatShareCode(rtw.shareCode || '')); setDob(rtw.dateOfBirth); setEditingRtw(true);
                        }} className="min-h-11 cursor-pointer rounded-lg border-none bg-transparent px-2 text-[11px] font-bold text-indigo-600">Change</button>
                      )}
                    </div>
                  )}
                  {showRtwForm && (
                    <form className="space-y-2" onSubmit={async (e) => {
                      e.preventDefault();
                      const input = { route, shareCode: route === 'share_code' ? code : undefined, dateOfBirth: dob };
                      if (await run(() => saveSellerRightToWork(uid, input, compliance))) setEditingRtw(false);
                    }}>
                      <div role="radiogroup" aria-label="How you prove your right to work" className="grid grid-cols-2 gap-2">
                        {([['share_code', 'I have a share code'], ['british_irish', 'British or Irish citizen']] as const).map(([value, text]) => (
                          <button key={value} type="button" role="radio" aria-checked={route === value} onClick={() => setRoute(value)}
                            className={`min-h-11 cursor-pointer rounded-xl border px-2 text-[11px] font-bold ${route === value ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600'}`}>
                            {text}
                          </button>
                        ))}
                      </div>
                      <div className={`grid gap-2 ${route === 'share_code' ? 'sm:grid-cols-[1fr_1fr_auto]' : 'sm:grid-cols-[1fr_auto]'}`}>
                        {route === 'share_code' && (
                          <label className="text-[11px] font-bold text-slate-600">Share code
                            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="W12 345 678" maxLength={11}
                              autoCapitalize="characters" autoComplete="off" spellCheck={false} className={`${field} mt-1 font-mono tracking-widest`} />
                          </label>
                        )}
                        <label className="text-[11px] font-bold text-slate-600">Date of birth
                          <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} className={`${field} mt-1`} />
                        </label>
                        <button type="submit" disabled={busy} className={`${primaryBtn} sm:self-end`}>Save</button>
                      </div>
                      {route === 'british_irish' && (
                        <p className="text-[10px] text-slate-500">No share code needed. Upload your British or Irish passport as your ID above.</p>
                      )}
                    </form>
                  )}
                  {editable && (
                    <p className="text-[10px] text-slate-400">Get a share code at gov.uk/prove-right-to-work. We check it on GOV.UK with your date of birth.</p>
                  )}
                </div>
              )}

              {c.id === 'approval' && (
                <div className="mt-2 space-y-2">
                  {status === 'rejected' && compliance?.rejectionReason && (
                    <p className="rounded-lg bg-rose-50 px-2.5 py-2 text-[11px] font-semibold text-rose-700">Reason: {compliance.rejectionReason}. Fix it above and submit again.</p>
                  )}
                  {status === 'unverified' && compliance?.rejectionReason && (
                    <p className="text-[11px] text-slate-500">Last review: {compliance.rejectionReason}</p>
                  )}
                  {status === 'pending_review' && <p className="text-[11px] text-slate-500">We’re checking your ID and share code, usually within 1 to 2 working days.</p>}
                  {editable && (
                    <button type="button" disabled={busy || !canSubmit(compliance)} onClick={() => run(() => submitSellerCompliance(uid))} className={`${primaryBtn} w-full`}>
                      Submit for review
                    </button>
                  )}
                  {editable && !canSubmit(compliance) && (
                    <p className="text-center text-[10px] text-slate-400">{submitProblem(compliance)}</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

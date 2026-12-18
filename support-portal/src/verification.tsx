import { useEffect, useState } from 'react';
import { collection, collectionGroup, doc, getDoc, onSnapshot, query, serverTimestamp, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, audited, db, fns, useLive, Agent } from './lib';

// Review queue for ID & vehicle verification (the app's konnects/src/services/verificationService.ts).
// Each user's documents live in users/{uid}/verification_documents/{docType}. A reviewer approves each
// submitted document or sends it back with a note; every decision is one audited batch (firestore.rules).
// The account itself becomes `verified` (and `driverVerified`, which unlocks offering rides) when the last
// item is approved, and `rejected` (with the note, driverVerified off) when any item needs a new upload.
// The user's resubmission moves it back to `pending`.
// Manual review only: there is no ID-provider/liveness, DBS Update Service or TfL/council lookup behind
// this. DBS certificates and taxi/PHV driver/vehicle licences are issued externally (DBS / TfL / council);
// reviewers check the uploaded copy, its expiry date and issuing authority by eye.

const DOC_TYPES = [
  { id: 'identity', title: 'Identity document' },
  { id: 'drivingLicence', title: 'Driving licence (front)' },
  { id: 'dbsCertificate', title: 'DBS certificate' },
  { id: 'phvDriverLicence', title: 'Taxi / private hire driver licence' },
  { id: 'vehicleLogbook', title: 'Vehicle logbook (V5C)' },
  { id: 'motorInsurance', title: 'Motor insurance certificate' },
  { id: 'motCertificate', title: 'MOT certificate' },
  { id: 'phvVehicleLicence', title: 'Taxi / private hire vehicle licence' },
  { id: 'rightToWork', title: 'Right to work in the UK' },
] as const;
const shareCode = (c = '') => c.replace(/^(.{3})(.{3})(.{3})$/, '$1 $2 $3');

const STATUS_LABEL: Record<string, [string, string]> = {
  uploaded: ['Uploaded, not submitted', 'bg-slate-100 text-slate-600'],
  pending_review: ['Pending review', 'bg-amber-100 text-amber-800'],
  verified: ['Verified', 'bg-emerald-100 text-emerald-800'],
  needs_reupload: ['Needs re-upload', 'bg-rose-100 text-rose-700'],
};

const card = 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const btn = 'rounded-xl px-3 py-2 text-sm font-semibold text-white disabled:opacity-40';
const fmt = (t: any) => t?.toDate?.().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) ?? '';
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const awsUrl = (import.meta.env.VITE_AWS_STORAGE_URL as string | undefined)?.replace(/\/+$/, '') || '';

/** A short-lived link to the file. Firebase files go through the getVerificationFileUrl function;
 *  AWS files through the storage signer, which serves private documents to the admin claim only. */
async function fileUrl(uid: string, d: any): Promise<string> {
  if (d.storage === 'aws') {
    if (!awsUrl) throw new Error('VITE_AWS_STORAGE_URL is not set for the portal.');
    const res = await fetch(`${awsUrl}/download`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await auth.currentUser!.getIdToken()}` },
      body: JSON.stringify({ key: d.path }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 403 ? 'Files on AWS open for Super Admins only.' : data?.error || 'Could not open the file.');
    return data.url;
  }
  const r = await httpsCallable<{ uid: string; docType: string }, { url: string }>(fns, 'getVerificationFileUrl')({ uid, docType: d.docType });
  return r.data.url;
}

/** Accounts to review: any with a submitted document (including already-verified accounts adding new
 *  documents), plus older accounts marked pending without per-document records. */
function useQueue() {
  const pendingUsers = useLive('ver', () => query(collection(db, 'users'), where('verificationStatus', 'in', ['pending', 'in_progress'])));
  // Collection group: the owner's UID is the parent of the parent (users/{uid}/verification_documents/{doc}).
  const [pendingDocs, setPendingDocs] = useState<{ uid: string }[]>([]);
  useEffect(() => onSnapshot(
    query(collectionGroup(db, 'verification_documents'), where('status', '==', 'pending_review')),
    s => setPendingDocs(s.docs.map(d => ({ uid: d.ref.parent.parent?.id ?? '' })).filter(d => d.uid)),
    e => console.error('pending documents', e),
  ), []);
  const [extra, setExtra] = useState<Record<string, any>>({});
  const docUserIds = [...new Set(pendingDocs.map(d => d.uid))];
  const missing = docUserIds.filter(id => !pendingUsers.some(u => u.id === id) && !extra[id]);
  const missingKey = missing.join(',');
  useEffect(() => {
    if (!missingKey) return;
    let live = true;
    Promise.all(missingKey.split(',').map(id => getDoc(doc(db, 'users', id)))).then(snaps => {
      if (live) setExtra(e => ({ ...e, ...Object.fromEntries(snaps.filter(s => s.exists()).map(s => [s.id, { id: s.id, ...s.data() }])) }));
    }, err => console.error('queue users', err));
    return () => { live = false; };
  }, [missingKey]);
  const byId = new Map<string, any>(pendingUsers.map(u => [u.id, u]));
  docUserIds.forEach(id => { if (!byId.has(id) && extra[id]) byId.set(id, extra[id]); });
  return [...byId.values()].map(u => ({ ...u, pendingCount: pendingDocs.filter(d => d.uid === u.id).length }));
}

export function Verification({ agent }: { agent: Agent }) {
  const queue = useQueue();
  const [sel, setSel] = useState<string | null>(null);
  const user = queue.find(u => u.id === sel) ?? null;

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <div className={`space-y-2 ${user ? 'hidden lg:block' : ''}`}>
        <p className="text-sm text-slate-500">{queue.length} account{queue.length === 1 ? '' : 's'} waiting for review</p>
        {!queue.length && <div className={card}><p className="text-slate-500">Queue is empty 🎉</p></div>}
        {queue.map(u => (
          <button key={u.id} onClick={() => setSel(u.id)}
            className={`${card} block w-full text-left transition hover:border-brand ${sel === u.id ? 'border-brand ring-2 ring-brand/20' : ''}`}>
            <p className="font-semibold">{u.fullName || u.username || u.id}</p>
            <p className="truncate text-xs text-slate-500">{u.workerType || 'worker'} · {u.email}</p>
            <p className="mt-1 text-xs text-amber-700">
              {u.pendingCount ? `${u.pendingCount} item${u.pendingCount === 1 ? '' : 's'} to review` : u.verificationStep || 'Documents under review'}
              {u.verificationStatus === 'verified' ? ' · already verified' : ''}
            </p>
          </button>
        ))}
      </div>
      <div>
        {user ? <Review agent={agent} user={user} onBack={() => setSel(null)} />
          : queue.length > 0 && <div className={`${card} hidden text-slate-500 lg:block`}>Pick an account to review its documents.</div>}
      </div>
    </div>
  );
}

function Review({ agent, user, onBack }: { agent: Agent; user: any; onBack: () => void }) {
  const docs = useLive('vdocs' + user.id, () => collection(db, 'users', user.id, 'verification_documents'));
  const byType = Object.fromEntries(docs.map(d => [d.id, d]));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const legacy = [...(user.documents ?? []), user.verificationPhoto].filter(Boolean) as string[];

  const open = async (d: any) => {
    setErr(null);
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    try { const url = await fileUrl(user.id, d); if (win) win.location.href = url; else window.location.assign(url); }
    catch (e: any) { win?.close(); setErr(e.message || 'Could not open the file.'); }
  };

  const decide = async (d: any, status: 'verified' | 'needs_reupload') => {
    const note = (notes[d.id] || '').trim();
    if (status === 'needs_reupload' && !note) { setErr('Write what the user needs to fix before sending a document back.'); return; }
    const title = DOC_TYPES.find(t => t.id === d.id)?.title ?? d.id;
    // After this decision: every document verified -> the account is verified; any sent back -> rejected.
    const after = DOC_TYPES.map(t => (t.id === d.id ? status : byType[t.id]?.status));
    const accountStatus = after.every(s => s === 'verified') ? 'verified' : status === 'needs_reupload' ? 'rejected' : null;
    setBusy(d.id); setErr(null);
    try {
      await audited(agent, {
        targetUserId: user.id,
        actionTaken: status === 'verified' ? `document_verified_${d.id}` : `document_reupload_${d.id}`,
        reason: note || `${title} approved`,
      }, (b, id) => {
        b.update(doc(db, 'users', user.id, 'verification_documents', d.id), {
          status, ...(status === 'needs_reupload' ? { reviewNote: note } : {}),
          reviewedBy: agent.uid, reviewedAt: serverTimestamp(), lastSupportAuditId: id, updatedAt: serverTimestamp(),
        });
        if (accountStatus) b.update(doc(db, 'users', user.id), {
          verificationStatus: accountStatus,
          driverVerified: accountStatus === 'verified',
          verificationNote: accountStatus === 'verified' ? 'All documents verified' : `${title}: ${note}`,
          verifiedBy: agent.uid, verifiedAt: serverTimestamp(), lastSupportAuditId: id, updatedAt: serverTimestamp(),
        });
      });
      setNotes(n => ({ ...n, [d.id]: '' }));
      if (!DOC_TYPES.some(t => t.id !== d.id && byType[t.id]?.status === 'pending_review')) onBack(); // nothing left to review
    } catch (e: any) {
      setErr(e.message || 'Could not save the decision.');
    } finally { setBusy(null); }
  };

  return (
    <div className="space-y-3">
      <button onClick={onBack} className="text-sm font-semibold text-brand lg:hidden">← Back to queue</button>
      <div className={card}>
        <p className="text-lg font-bold">{user.fullName || user.username}</p>
        <p className="break-all text-xs text-slate-500">{user.id} · {user.email} · {user.mobileNumber || 'no phone'}</p>
        <p className="mt-1 text-xs text-slate-500">Manual review: check the name matches the account, documents are in date, and photos are readable. The PHV driver licence (the person) and PHV vehicle licence (the car) are separate documents — both must be approved. Approve each document, or send it back with a note the user will see.</p>
      </div>
      {err && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{err}</p>}

      {DOC_TYPES.map((t, i) => {
        const d = byType[t.id];
        const [label, tone] = d ? STATUS_LABEL[d.status] ?? [d.status, 'bg-slate-100'] : ['Not uploaded', 'bg-slate-100 text-slate-500'];
        const reviewable = d?.status === 'pending_review';
        return (
          <div key={t.id} className={card}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-semibold">{i + 1}. {t.title}</p>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>
            </div>
            {d && t.id === 'rightToWork' ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-2.5 text-sm">
                <div>
                  <p className="font-medium">{d.route === 'british_irish' ? 'Says they are a British or Irish citizen (check the passport above)' : <>Share code <span className="font-mono">{shareCode(d.shareCode)}</span></>}</p>
                  <p className="text-xs text-slate-500">Date of birth {d.dateOfBirth} · submitted {fmt(d.submittedAt) || fmt(d.uploadedAt)}</p>
                </div>
                {d.route === 'share_code' && <a className={`${btn} bg-slate-700`} href="https://www.gov.uk/view-right-to-work" target="_blank" rel="noreferrer noopener">Check on GOV.UK</a>}
              </div>
            ) : null}
            {d && t.id !== 'rightToWork' ? (
              <>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{d.fileName} <span className="text-xs text-slate-400">{size(d.size)} · {d.source === 'camera' ? 'camera photo' : 'uploaded file'}</span></p>
                    <p className="text-xs text-slate-500">Submitted {fmt(d.submittedAt) || fmt(d.uploadedAt)}{d.reviewedAt ? ` · reviewed ${fmt(d.reviewedAt)}` : ''}</p>
                    {(d.expiryDate || d.issuingAuthority) && (
                      <p className={`text-xs ${d.expiryDate && d.expiryDate < new Date().toISOString().slice(0, 10) ? 'font-semibold text-rose-700' : 'text-slate-500'}`}>
                        {d.issuingAuthority ? `Issued by ${d.issuingAuthority}` : ''}
                        {d.issuingAuthority && d.expiryDate ? ' · ' : ''}
                        {d.expiryDate ? `Expires ${d.expiryDate}${d.expiryDate < new Date().toISOString().slice(0, 10) ? ' (expired)' : ''}` : ''}
                      </p>
                    )}
                    {!d.expiryDate && !d.issuingAuthority && (
                      <p className="text-xs text-slate-400">No expiry/issuer recorded (legacy upload) — check the document itself.</p>
                    )}
                  </div>
                  <button className={`${btn} bg-slate-700`} onClick={() => open(d)}>View file</button>
                </div>
                {d.reviewNote && <p className="mt-2 text-xs text-rose-700">Last note: {d.reviewNote}</p>}
                {reviewable && (
                  <div className="mt-3 space-y-2">
                    <textarea rows={2} placeholder="Note for the user (required to send back), e.g. “Licence has expired”"
                      value={notes[t.id] ?? ''} onChange={e => setNotes({ ...notes, [t.id]: e.target.value })} />
                    <div className="grid grid-cols-2 gap-2 sm:flex">
                      <button disabled={busy === t.id} className={`${btn} bg-emerald-600`} onClick={() => decide(d, 'verified')}>Approve</button>
                      <button disabled={busy === t.id} className={`${btn} bg-rose-600`} onClick={() => decide(d, 'needs_reupload')}>Needs re-upload</button>
                    </div>
                  </div>
                )}
              </>
            ) : !d && <p className="mt-1 text-sm text-slate-500">The user hasn’t uploaded this yet.</p>}
            {d && t.id === 'rightToWork' && d.reviewNote && <p className="mt-2 text-xs text-rose-700">Last note: {d.reviewNote}</p>}
            {d && t.id === 'rightToWork' && d.status === 'pending_review' && (
              <div className="mt-3 space-y-2">
                <textarea rows={2} placeholder="Note for the user (required to send back), e.g. “Share code has expired”"
                  value={notes[t.id] ?? ''} onChange={e => setNotes({ ...notes, [t.id]: e.target.value })} />
                <div className="grid grid-cols-2 gap-2 sm:flex">
                  <button disabled={busy === t.id} className={`${btn} bg-emerald-600`} onClick={() => decide(d, 'verified')}>Approve</button>
                  <button disabled={busy === t.id} className={`${btn} bg-rose-600`} onClick={() => decide(d, 'needs_reupload')}>Needs re-upload</button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {legacy.length > 0 && <LegacyDecision agent={agent} user={user} links={legacy} onDone={onBack} />}
    </div>
  );
}

/** Accounts that submitted before per-document review (links on users.documents): decide the whole account. */
function LegacyDecision({ agent, user, links, onDone }: { agent: Agent; user: any; links: string[]; onDone: () => void }) {
  const [note, setNote] = useState('');
  const decide = (status: 'verified' | 'rejected') => {
    if (!note.trim()) return alert('Feedback note is required.');
    audited(agent, { targetUserId: user.id, actionTaken: `verification_${status}`, reason: note }, (b, id) => b.update(doc(db, 'users', user.id),
      { verificationStatus: status, verificationNote: note, verifiedBy: agent.uid, verifiedAt: serverTimestamp(), updatedAt: serverTimestamp(), lastSupportAuditId: id }))
      .then(onDone, (e: any) => alert(e.message));
  };
  return (
    <div className={card}>
      <p className="font-semibold">Older submission</p>
      <div className="my-2 flex flex-wrap gap-2 text-sm">{links.map((d, i) =>
        /^https:/.test(d) ? <a key={i} className="text-brand underline" href={d} target="_blank" rel="noreferrer noopener">Document {i + 1}</a> : <span key={i}>{d}</span>)}</div>
      <textarea placeholder="Feedback note (required)" value={note} onChange={e => setNote(e.target.value)} />
      <div className="mt-2 flex gap-2"><button className={`${btn} bg-emerald-600`} onClick={() => decide('verified')}>Approve account</button>
        <button className={`${btn} bg-rose-600`} onClick={() => decide('rejected')}>Reject account</button></div>
    </div>
  );
}

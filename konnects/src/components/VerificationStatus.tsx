import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle, ArrowRight, Camera, Check, CheckCircle2, Clock, Eye, FileText, Info, Loader2, RefreshCw,
  ShieldCheck, Trash2, Upload, X,
} from 'lucide-react';
import { haptics } from '../utils/haptics';
import { useAuth } from '../contexts/AuthContext';
import {
  VERIFICATION_REQUIREMENTS, attachDocument, badgeFor, canChange, fileStore, removeDocument,
  submitForVerification, verificationErrorMessage, verificationProgress, watchVerificationDocs,
  requirementsForServices, needsPhvDriverLicence,
  isFileRecord, saveRightToWork, formatShareCode, updateDocumentMetadata,
  type BadgeKind, type VerificationDocRecord, type VerificationDocs, type VerificationDocType, type VerificationFileDocType,
} from '../services/verificationService';
import { parseVehicle } from '../features/vehicle/model';

const BADGE_STYLE: Record<BadgeKind, string> = {
  not_uploaded: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  uploaded: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  pending_review: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  verified: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  needs_reupload: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300',
};
const BADGE_ICON: Record<BadgeKind, typeof Check> = {
  not_uploaded: AlertCircle, uploaded: Check, pending_review: Clock, verified: CheckCircle2, needs_reupload: RefreshCw,
};

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function VerificationStatus({ onBack }: { onBack?: () => void }) {
  const { profile, isGuest } = useAuth();
  const uid = !isGuest ? profile?.uid : undefined;

  const [docs, setDocs] = useState<VerificationDocs>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Per-card upload progress (0..1) and errors
  const [busy, setBusy] = useState<Partial<Record<VerificationDocType, number>>>({});
  const [cardError, setCardError] = useState<Partial<Record<VerificationDocType, string>>>({});
  // Expiry / issuing-authority drafts per card; falls back to the saved record.
  const [metadataDraft, setMetadataDraft] = useState<Partial<Record<VerificationDocType, { expiryDate: string; issuingAuthority: string }>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  // Camera
  const [cameraFor, setCameraFor] = useState<VerificationFileDocType | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const captureInputs = useRef<Partial<Record<VerificationFileDocType, HTMLInputElement | null>>>({});

  useEffect(() => {
    if (!uid) return;
    return watchVerificationDocs(
      uid,
      (d) => { setDocs(d); setLoading(false); setLoadError(null); },
      (e) => { setLoading(false); setLoadError(verificationErrorMessage(e)); },
    );
  }, [uid]);

  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [stream, cameraFor]);

  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);

  // PHV driver licence only for passenger rides (Kamal 2026-12-18).
  const services = parseVehicle(profile?.vehicle)?.services;
  const requirements = requirementsForServices(services);
  const progress = verificationProgress(docs, services);
  const alreadyVerified = profile?.verificationStatus === 'verified';

  const metadataFor = (docType: VerificationDocType) => ({
    expiryDate: metadataDraft[docType]?.expiryDate ?? docs[docType]?.expiryDate ?? '',
    issuingAuthority: metadataDraft[docType]?.issuingAuthority ?? docs[docType]?.issuingAuthority ?? '',
  });

  const saveMetadata = async (docType: VerificationFileDocType) => {
    if (!uid) return;
    setCardError((e) => ({ ...e, [docType]: undefined }));
    setBusy((b) => ({ ...b, [docType]: 0 }));
    try {
      await updateDocumentMetadata(uid, docType, metadataFor(docType), docs[docType]);
      haptics.success();
    } catch (err) {
      haptics.heavy();
      setCardError((e) => ({ ...e, [docType]: verificationErrorMessage(err) }));
    } finally {
      setBusy((b) => { const n = { ...b }; delete n[docType]; return n; });
    }
  };

  const attach = async (docType: VerificationFileDocType, file: Blob, source: 'upload' | 'camera', fileName?: string) => {
    if (!uid) return;
    setCardError((e) => ({ ...e, [docType]: undefined }));
    setSubmitError(null);
    setBusy((b) => ({ ...b, [docType]: 0 }));
    try {
      await attachDocument(uid, docType, file, {
        source, fileName, previous: docs[docType], metadata: metadataFor(docType),
        onProgress: (f) => setBusy((b) => ({ ...b, [docType]: f })),
      });
      haptics.success();
    } catch (err) {
      haptics.heavy();
      setCardError((e) => ({ ...e, [docType]: verificationErrorMessage(err) }));
    } finally {
      setBusy((b) => { const n = { ...b }; delete n[docType]; return n; });
    }
  };

  const remove = async (docType: VerificationDocType) => {
    const rec = docs[docType];
    if (!uid || !rec) return;
    haptics.light();
    setBusy((b) => ({ ...b, [docType]: 0 }));
    try {
      await removeDocument(uid, rec);
    } catch (err) {
      setCardError((e) => ({ ...e, [docType]: verificationErrorMessage(err) }));
    } finally {
      setBusy((b) => { const n = { ...b }; delete n[docType]; return n; });
    }
  };

  const view = async (docType: VerificationDocType) => {
    const rec = docs[docType];
    if (!rec || !isFileRecord(rec)) return;
    // Open the tab first so pop-up blockers allow it, then point it at the short-lived link.
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    try {
      const url = await fileStore.viewUrl(rec);
      if (win) win.location.href = url; else window.location.assign(url);
    } catch (err) {
      win?.close();
      setCardError((e) => ({ ...e, [docType]: verificationErrorMessage(err) }));
    }
  };

  const openCamera = async (docType: VerificationFileDocType) => {
    haptics.light();
    if (!navigator.mediaDevices?.getUserMedia) {
      captureInputs.current[docType]?.click();
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
      setStream(s);
      setCameraFor(docType);
    } catch {
      // No camera permission or no camera: fall back to the phone's own camera picker.
      captureInputs.current[docType]?.click();
    }
  };

  const closeCamera = () => {
    stream?.getTracks().forEach((t) => t.stop());
    setStream(null);
    setCameraFor(null);
  };

  const snap = () => {
    const video = videoRef.current;
    const docType = cameraFor;
    if (!video || !docType || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      closeCamera();
      if (blob) void attach(docType, blob, 'camera', `${docType}-photo.jpg`);
    }, 'image/jpeg', 0.92);
  };

  const submit = async () => {
    if (!uid || !progress.canSubmit) return;
    haptics.heavy();
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await submitForVerification(uid, docs, alreadyVerified, services);
      // The Rides screen still reads this flag to unlock its driver section.
      localStorage.setItem('konnects_vehicle_proof_submitted', 'true');
      setSubmitted(true);
      haptics.success();
      if (result.next === 'redirect' && result.redirectUrl) window.location.assign(result.redirectUrl);
    } catch (err) {
      setSubmitError(verificationErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const anyBusy = Object.keys(busy).length > 0;
  const pendingCount = requirements.filter((r) => docs[r.id]?.status === 'pending_review').length;

  return (
    <div className="relative space-y-5 overflow-hidden rounded-[28px] border border-slate-100 bg-slate-50 p-4 text-left sm:p-6 dark:border-slate-800 dark:bg-slate-900">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-200/60 pb-4 dark:border-slate-800">
        <div>
          <h2 className="text-lg font-black tracking-tight text-slate-900 dark:text-white">ID &amp; Vehicle Verification</h2>
          <p className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            Add all {progress.total} items — identity, driving licence{needsPhvDriverLicence(services) ? ', taxi/PHV driver licence (passenger rides only)' : ''}, DBS certificate, vehicle
            documents and your right to work — then submit them for manual review. Only you and the KonnectS review
            team can see them. DBS certificates and TfL/council licences are issued externally; KonnectS cannot issue them.
          </p>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Close verification"
            className="shrink-0 cursor-pointer rounded-xl border-none bg-slate-100 p-2 text-slate-500 transition-all hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* Progress */}
      <div className="space-y-2 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between text-xs">
          <span className="font-extrabold text-slate-700 dark:text-slate-300">Documents upload progress</span>
          <span className="font-mono font-black text-indigo-600 dark:text-indigo-400" aria-live="polite">
            {progress.done} of {progress.total} ({progress.percent}%)
          </span>
        </div>
        <div
          className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
          role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}
          aria-label="Documents upload progress"
        >
          <div
            className={`h-full transition-all duration-500 ${progress.allVerified ? 'bg-emerald-500' : 'bg-gradient-to-r from-indigo-500 to-brand'}`}
            style={{ width: `${progress.percent}%` }}
          />
        </div>
        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          Driving for KonnectS needs all {progress.total} items, approved after manual review by our team. There is
          no selfie/liveness or external ID-provider check, and no live DBS or TfL/council licence lookup — we
          review the copies you upload. Nothing is checked by HMRC.
        </p>
      </div>

      {progress.allVerified && (
        <Banner tone="success" icon={ShieldCheck}>All your documents are verified. You’re good to go.</Banner>
      )}
      {!progress.allVerified && pendingCount > 0 && !submitted && (
        <Banner tone="info" icon={Clock}>
          {pendingCount === 1 ? '1 document is' : `${pendingCount} documents are`} being reviewed. This usually takes 1 to 2 working days.
        </Banner>
      )}
      {submitted && (
        <Banner tone="success" icon={CheckCircle2}>
          Submitted. Your documents are now pending review, usually 1 to 2 working days. We’ll notify you, and any document
          we can’t accept will show “Needs re-upload” with the reason.
        </Banner>
      )}
      {loadError && <Banner tone="error" icon={AlertCircle}>{loadError}</Banner>}
      {!uid && <Banner tone="info" icon={Info}>Sign in to add your verification documents.</Banner>}

      {/* Camera */}
      {cameraFor && (
        <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950 p-3 text-center">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase tracking-wider text-indigo-300">
              {VERIFICATION_REQUIREMENTS.find((r) => r.id === cameraFor)?.title}
            </span>
            <button type="button" onClick={closeCamera} aria-label="Close camera" className="cursor-pointer border-none bg-transparent text-slate-400 hover:text-white">
              <X size={18} />
            </button>
          </div>
          <div className="relative aspect-[4/3] overflow-hidden rounded-xl border border-slate-800 bg-black">
            <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
            {/* Frame guide */}
            <div className="pointer-events-none absolute inset-[8%] rounded-xl border-2 border-dashed border-white/60" />
          </div>
          <p className="text-[11px] text-slate-400">Fit the whole document inside the frame, flat and without glare.</p>
          <div className="flex justify-center gap-2">
            <button type="button" onClick={snap} className="flex cursor-pointer items-center gap-1.5 rounded-xl border-none bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-500">
              <Camera size={14} /> Take photo
            </button>
            <button type="button" onClick={closeCamera} className="cursor-pointer rounded-xl border-none bg-slate-800 px-4 py-2.5 text-xs font-bold text-slate-300 hover:bg-slate-700">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Documents */}
      <div className="space-y-3">
        {requirements.map((req, i) => {
          const rec = docs[req.id];
          const badge = badgeFor(rec);
          const BadgeIcon = BADGE_ICON[badge.kind];
          const uploading = busy[req.id];
          const isBusy = uploading !== undefined;
          const editable = canChange(rec) && !!uid && !submitting;
          const fileInputId = `verif-file-${req.id}`;

          return (
            <section
              key={req.id}
              aria-labelledby={`verif-title-${req.id}`}
              className={`rounded-2xl border p-4 transition-colors ${
                badge.kind === 'needs_reupload'
                  ? 'border-rose-200 bg-white dark:border-rose-900/60 dark:bg-slate-950'
                  : badge.kind === 'verified'
                  ? 'border-emerald-200/70 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/10'
                  : 'border-slate-100 bg-white dark:border-slate-800 dark:bg-slate-950'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 id={`verif-title-${req.id}`} className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
                    {i + 1}. {req.title}
                  </h3>
                  <p className="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">{req.accepts}</p>
                </div>
                <span className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${BADGE_STYLE[badge.kind]}`}>
                  <BadgeIcon size={11} aria-hidden="true" />
                  {badge.label}
                </span>
              </div>

              <ul className="mt-2 space-y-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {req.notes.map((n) => (
                  <li key={n} className="flex gap-1.5"><span aria-hidden="true">•</span><span>{n}</span></li>
                ))}
                <li className="flex gap-1.5 text-slate-400 dark:text-slate-500">
                  <Info size={11} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{req.check}</span>
                </li>
              </ul>

              {rec?.status === 'needs_reupload' && rec.reviewNote && (
                <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-2 text-[11px] font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                  Reviewer: {rec.reviewNote}
                </p>
              )}

              {req.kind === 'shareCode' && (
                <RightToWork
                  rec={rec}
                  editable={editable}
                  onSave={async (input) => {
                    if (!uid) return false;
                    setCardError((e) => ({ ...e, [req.id]: undefined }));
                    try { await saveRightToWork(uid, input, rec); haptics.success(); return true; }
                    catch (err) { setCardError((e) => ({ ...e, [req.id]: verificationErrorMessage(err) })); return false; }
                  }}
                  onRemove={() => remove(req.id)}
                />
              )}

              {/* Attached file */}
              {rec && isFileRecord(rec) && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                  <div className="flex min-w-0 items-center gap-2">
                    <FileText size={16} className="shrink-0 text-indigo-600 dark:text-indigo-400" />
                    <span className="truncate">{rec.fileName}</span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-400">{formatSize(rec.size ?? 0)}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton label={`View ${req.title}`} onClick={() => view(req.id)}><Eye size={15} /></IconButton>
                    {editable && (
                      <IconButton label={`Remove ${req.title}`} onClick={() => remove(req.id)} disabled={isBusy} danger>
                        <Trash2 size={15} />
                      </IconButton>
                    )}
                  </div>
                </div>
              )}

              {/* Expiry / issuing authority, where the document has them */}
              {req.kind === 'file' && (req.expiryDate !== 'none' || req.issuingAuthority !== 'none') && (
                editable ? (
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {req.expiryDate !== 'none' && (
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        Expiry date{req.expiryDate === 'required' ? ' (required)' : ' (if shown)'}
                        <input
                          type="date"
                          value={metadataFor(req.id).expiryDate}
                          onChange={(e) => setMetadataDraft((d) => ({ ...d, [req.id]: { ...metadataFor(req.id), expiryDate: e.target.value } }))}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </label>
                    )}
                    {req.issuingAuthority !== 'none' && (
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        Issued by{req.issuingAuthority === 'required' ? ' (required)' : ''}
                        <input
                          type="text"
                          value={metadataFor(req.id).issuingAuthority}
                          maxLength={80}
                          placeholder={req.authorityHint}
                          onChange={(e) => setMetadataDraft((d) => ({ ...d, [req.id]: { ...metadataFor(req.id), issuingAuthority: e.target.value } }))}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </label>
                    )}
                    {rec && isFileRecord(rec) && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => saveMetadata(req.id as VerificationFileDocType)}
                        className="min-h-11 cursor-pointer rounded-xl border border-indigo-100 bg-indigo-50/40 px-3 py-2 text-[11px] font-black uppercase tracking-wider text-indigo-600 transition-colors hover:bg-indigo-50 disabled:opacity-50 dark:border-indigo-900/60 dark:bg-indigo-950/20 dark:text-indigo-300 sm:col-span-2"
                      >
                        Save expiry / issuer details
                      </button>
                    )}
                  </div>
                ) : (rec?.expiryDate || rec?.issuingAuthority) ? (
                  <p className="mt-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {rec.issuingAuthority ? `Issued by ${rec.issuingAuthority}` : ''}
                    {rec.issuingAuthority && rec.expiryDate ? ' · ' : ''}
                    {rec.expiryDate ? `Expires ${rec.expiryDate}` : ''}
                  </p>
                ) : null
              )}

              {/* Upload progress */}
              {isBusy && (
                <div className="mt-3 flex items-center gap-2 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                  <Loader2 size={13} className="animate-spin" />
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className="h-full bg-indigo-500 transition-all" style={{ width: `${Math.round((uploading ?? 0) * 100)}%` }} />
                  </div>
                  <span>{Math.round((uploading ?? 0) * 100)}%</span>
                </div>
              )}

              {cardError[req.id] && (
                <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  <AlertCircle size={13} className="mt-px shrink-0" /> {cardError[req.id]}
                </p>
              )}

              {/* Actions: shown while the document can still change */}
              {editable && !isBusy && req.kind === 'file' && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <label
                    htmlFor={fileInputId}
                    className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-200 px-2 py-2 text-[11px] font-black uppercase tracking-wider text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900"
                  >
                    <Upload size={14} />
                    {rec ? 'Replace' : 'Upload doc'}
                    <input
                      id={fileInputId}
                      type="file"
                      className="sr-only"
                      accept="image/jpeg,image/png,image/webp,image/heic,.heic,application/pdf"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void attach(req.id as VerificationFileDocType, f, 'upload');
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => openCamera(req.id as VerificationFileDocType)}
                    className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-indigo-100 bg-indigo-50/40 px-2 py-2 text-[11px] font-black uppercase tracking-wider text-indigo-600 transition-colors hover:bg-indigo-50 dark:border-indigo-900/60 dark:bg-indigo-950/20 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
                  >
                    <Camera size={14} />
                    Snap photo
                  </button>
                  {/* Fallback when the in-page camera can't start: the phone's own camera */}
                  <input
                    ref={(el) => { captureInputs.current[req.id as VerificationFileDocType] = el; }}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void attach(req.id as VerificationFileDocType, f, 'camera');
                    }}
                  />
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Submit */}
      <div className="space-y-2 pt-1">
        {submitError && <Banner tone="error" icon={AlertCircle}>{submitError}</Banner>}
        <button
          type="button"
          onClick={submit}
          disabled={!progress.canSubmit || submitting || anyBusy || loading}
          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border-none bg-slate-900 py-4 text-xs font-black uppercase tracking-widest text-white shadow-xl transition-all hover:bg-slate-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
        >
          {submitting ? (<><Loader2 size={14} className="animate-spin" /> Submitting…</>) : (<>Submit for verification <ArrowRight size={14} /></>)}
        </button>
        {!progress.canSubmit && !progress.allVerified && (
          <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
            {progress.done < progress.total
              ? `Add ${progress.total - progress.done} more document${progress.total - progress.done === 1 ? '' : 's'} to submit.`
              : 'Nothing new to submit. We’ll let you know when the review is done.'}
          </p>
        )}
      </div>
    </div>
  );
}

type RightToWorkInput = { route: 'share_code' | 'british_irish'; shareCode?: string; dateOfBirth: string };

/** The right to work item: a GOV.UK share code with date of birth, or "I'm a British or Irish citizen". */
function RightToWork({ rec, editable, onSave, onRemove }: {
  rec?: VerificationDocRecord; editable: boolean; onSave: (input: RightToWorkInput) => Promise<boolean>; onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [route, setRoute] = useState<'share_code' | 'british_irish'>(rec?.route ?? 'share_code');
  const [code, setCode] = useState(rec?.shareCode ? formatShareCode(rec.shareCode) : '');
  const [dob, setDob] = useState(rec?.dateOfBirth ?? '');
  const [saving, setSaving] = useState(false);
  const showForm = editable && (!rec || editing);

  // The saved answer arrives after the first render, so fill the form from it each time "Change" opens it.
  const startEditing = () => {
    setRoute(rec?.route ?? 'share_code');
    setCode(rec?.shareCode ? formatShareCode(rec.shareCode) : '');
    setDob(rec?.dateOfBirth ?? '');
    setEditing(true);
  };

  if (!showForm) {
    if (!rec) return null;
    return (
      <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
        <div className="min-w-0">
          <p className="truncate">
            {rec.route === 'british_irish' ? 'British or Irish citizen' : <>Share code <span className="font-mono">{formatShareCode(rec.shareCode || '')}</span></>}
          </p>
          <p className="text-[10px] font-medium text-slate-400">Date of birth {rec.dateOfBirth}</p>
        </div>
        {editable && (
          <div className="flex shrink-0 gap-0.5">
            <button type="button" onClick={startEditing} className="cursor-pointer rounded-lg border-none bg-transparent px-2 py-1.5 text-[11px] font-bold text-indigo-600 hover:bg-slate-100 dark:text-indigo-300 dark:hover:bg-slate-800">Change</button>
            <IconButton label="Remove right to work" onClick={onRemove} danger><Trash2 size={15} /></IconButton>
          </div>
        )}
      </div>
    );
  }

  const field = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white';
  return (
    <form
      className="mt-3 space-y-2.5"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        const saved = await onSave({ route, shareCode: route === 'share_code' ? code : undefined, dateOfBirth: dob });
        setSaving(false);
        // Keep the form and what was typed if it wasn't saved; the error shows under the card.
        if (saved) setEditing(false);
      }}
    >
      <div role="radiogroup" aria-label="How you prove your right to work" className="grid grid-cols-2 gap-2">
        {([['share_code', 'I have a share code'], ['british_irish', 'British or Irish citizen']] as const).map(([value, label]) => (
          <button
            key={value} type="button" role="radio" aria-checked={route === value} onClick={() => setRoute(value)}
            className={`min-h-11 cursor-pointer rounded-xl border px-2 py-2 text-[11px] font-bold transition-colors ${
              route === value
                ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/40 dark:text-indigo-200'
                : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {route === 'share_code' && (
        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
          Share code
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="W12 345 678" maxLength={11}
            autoCapitalize="characters" autoComplete="off" spellCheck={false} className={`${field} mt-1 font-mono tracking-widest`} />
        </label>
      )}
      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
        Date of birth
        <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} className={`${field} mt-1`} />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={saving}
          className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-none bg-indigo-600 px-3 text-[11px] font-black uppercase tracking-wider text-white hover:bg-indigo-500 disabled:opacity-50">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save
        </button>
        {rec && (
          <button type="button" onClick={() => setEditing(false)}
            className="min-h-11 cursor-pointer rounded-xl border-none bg-slate-100 px-3 text-[11px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function IconButton({ label, onClick, disabled, danger, children }: {
  label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 transition-all disabled:opacity-40 ${
        danger ? 'hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-950/30' : 'hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800'
      }`}
    >
      {children}
    </button>
  );
}

function Banner({ tone, icon: Icon, children }: { tone: 'success' | 'info' | 'error'; icon: typeof Check; children: React.ReactNode }) {
  const style = {
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
    info: 'border-indigo-100 bg-indigo-50 text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-200',
    error: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-2xl border p-3.5 text-xs font-semibold ${style}`}>
      <Icon size={16} className="mt-px shrink-0" />
      <div>{children}</div>
    </div>
  );
}

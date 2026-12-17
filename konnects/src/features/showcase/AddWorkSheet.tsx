import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Check, Columns2, ImagePlus, Images, Loader2, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { listWorkerCompletedJobs } from '../jobs/jobService';
import type { Job } from '../jobs/model';
import { forgetPublicProfile, publishPublicProfile } from '../profile/publicProfile';
import { outcodeFromAddress, resolveOutcode, type ResolvedArea } from './location';
import {
  CAPTION_MAX, DETAIL_MAX, MAX_EXTRA_PHOTOS_WITH_PAIR, MAX_PHOTOS, TITLE_MAX, validateDraft, validateText,
  type DraftErrors, type PortfolioDraft, type PortfolioItem,
} from './model';
import { preparePhoto, validateSourcePhoto } from './photo';
import { createPortfolioItem, friendlyError, listMyItems, updatePortfolioText } from './portfolioService';
import { isTrade, TRADE_LABELS, TRADES, tradeForWorkerType, type Trade } from './trades';
import { Field } from './Field';
import { formatDate } from './helpers';
import { useAsyncResource } from './useAsyncResource';
import { useProfiles } from './useProfiles';
import { inputClass, primaryButton, secondaryButton } from './ui';

const LAST_DISTRICT_KEY = 'konnects_portfolio_district_v1';

interface PickedPhoto {
  key: string;
  file: File;
  preview: string;
}

interface Props {
  /** Edit the text of an existing item instead of posting a new one. */
  editing?: PortfolioItem | null;
  /** Start with this completed job chosen as "This was a KonnectS job". */
  linkedJob?: Job | null;
  onClose: () => void;
  onSaved: (message: string, itemId: string) => void;
}

let keyCounter = 0;
const pick = (file: File): PickedPhoto => ({ key: `p${++keyCounter}`, file, preview: URL.createObjectURL(file) });

export function AddWorkSheet({ editing, linkedJob = null, onClose, onSaved }: Props) {
  const { user, profile } = useAuth();
  const isEdit = Boolean(editing);
  const ids = { trade: useId(), title: useId(), caption: useId(), time: useId(), price: useId(), district: useId(), job: useId() };
  const uid = user && !user.isAnonymous ? user.uid : null;

  // "This was a KonnectS job": completed bookings that have no item yet (one item per job).
  const { data: jobOptions } = useAsyncResource(isEdit || !uid ? null : uid, async () => {
    const [jobs, mine] = await Promise.all([listWorkerCompletedJobs(uid as string), listMyItems(uid as string)]);
    const used = new Set(mine.map((i) => i.id));
    return jobs.filter((j) => !used.has(j.id));
  });
  const choices = linkedJob && !(jobOptions ?? []).some((j) => j.id === linkedJob.id) ? [linkedJob, ...(jobOptions ?? [])] : jobOptions ?? [];
  const [jobId, setJobId] = useState(linkedJob?.id ?? '');
  const job = choices.find((j) => j.id === jobId) ?? null;
  const { profiles: customers } = useProfiles(choices.map((j) => j.customerId));
  const customerName = (j: Job) => customers.get(j.customerId)?.fullName ?? 'Customer';

  const [mode, setMode] = useState<'photos' | 'pair'>(editing?.before ? 'pair' : 'photos');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [before, setBefore] = useState<PickedPhoto | null>(null);
  const [after, setAfter] = useState<PickedPhoto | null>(null);
  const [trade, setTrade] = useState<Trade | ''>(() => {
    if (editing) return editing.trade;
    if (linkedJob?.trade) return linkedJob.trade;
    // Profiles store a worker type ('plumber'), not a trade ('plumbing').
    return tradeForWorkerType(profile?.workerType) ?? '';
  });
  const [title, setTitle] = useState(editing?.title ?? '');
  const [caption, setCaption] = useState(editing?.caption ?? '');
  const [timeTaken, setTimeTaken] = useState(editing?.timeTaken ?? '');
  const [priceRange, setPriceRange] = useState(editing?.priceRange ?? '');
  const [district, setDistrict] = useState(() => {
    try {
      return localStorage.getItem(LAST_DISTRICT_KEY) ?? outcodeFromAddress(profile?.location?.address) ?? '';
    } catch {
      return outcodeFromAddress(profile?.location?.address) ?? '';
    }
  });
  const [area, setArea] = useState<ResolvedArea | null>(null);
  const [areaBusy, setAreaBusy] = useState(false);
  const [areaError, setAreaError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const submitting = status !== null;

  const firstFieldRef = useRef<HTMLSelectElement>(null);

  // Previews are revoked when a photo is removed, and whatever is left when the sheet closes.
  const picked = useRef<PickedPhoto[]>([]);
  useEffect(() => {
    picked.current = [...photos, ...(before ? [before] : []), ...(after ? [after] : [])];
  });
  useEffect(() => () => { picked.current.forEach((p) => URL.revokeObjectURL(p.preview)); }, []);

  useEffect(() => { firstFieldRef.current?.focus(); }, []);

  const dirty = isEdit
    ? trade !== editing!.trade || title !== editing!.title || caption !== editing!.caption || timeTaken !== editing!.timeTaken || priceRange !== editing!.priceRange
    : photos.length > 0 || before !== null || after !== null || title.trim() !== '' || caption.trim() !== '';

  const requestClose = () => {
    if (submitting) return;
    if (dirty && !window.confirm('Discard your changes?')) return;
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const release = (p: PickedPhoto | null) => {
    if (p) URL.revokeObjectURL(p.preview);
  };

  const maxPhotos = mode === 'pair' ? MAX_EXTRA_PHOTOS_WITH_PAIR : MAX_PHOTOS;

  const addPhotos = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    setPhotoError(null);
    const room = maxPhotos - photos.length;
    const accepted: PickedPhoto[] = [];
    for (const file of files) {
      const problem = validateSourcePhoto(file);
      if (problem) { setPhotoError(problem); continue; }
      if (accepted.length >= room) { setPhotoError(`You can add up to ${maxPhotos} photos.`); break; }
      accepted.push(pick(file));
    }
    if (accepted.length) setPhotos((cur) => [...cur, ...accepted]);
  };

  const setPairPhoto = (which: 'before' | 'after') => (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const problem = validateSourcePhoto(file);
    if (problem) { setPhotoError(problem); return; }
    setPhotoError(null);
    const next = pick(file);
    if (which === 'before') { release(before); setBefore(next); } else { release(after); setAfter(next); }
  };

  const removePhoto = (key: string) => {
    release(photos.find((p) => p.key === key) ?? null);
    setPhotos((cur) => cur.filter((p) => p.key !== key));
  };

  const switchMode = (next: 'photos' | 'pair') => {
    if (next === mode) return;
    setMode(next);
    setPhotoError(null);
    if (next === 'pair' && photos.length > MAX_EXTRA_PHOTOS_WITH_PAIR) {
      photos.slice(MAX_EXTRA_PHOTOS_WITH_PAIR).forEach(release);
      setPhotos(photos.slice(0, MAX_EXTRA_PHOTOS_WITH_PAIR));
      setPhotoError(`With a before/after pair you can add up to ${MAX_EXTRA_PHOTOS_WITH_PAIR} more photos, so the last ones were removed.`);
    }
  };

  const checkDistrict = async (): Promise<ResolvedArea | null> => {
    if (!district.trim()) { setAreaError('Enter the postcode district, like SW11.'); return null; }
    setAreaBusy(true);
    setAreaError(null);
    try {
      const resolved = await resolveOutcode(district);
      setArea(resolved);
      setDistrict(resolved.outcode);
      return resolved;
    } catch (err) {
      setArea(null);
      setAreaError(err instanceof Error ? err.message : 'Could not check that area.');
      return null;
    } finally {
      setAreaBusy(false);
    }
  };

  // Set at once, unlike `status`, so a second tap while the district is still being
  // checked (before `status` is set) cannot post the same work twice.
  const inFlight = useRef(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlight.current || submitting || !user || user.isAnonymous) return;
    inFlight.current = true;
    try {
      await submitOnce();
    } finally {
      inFlight.current = false;
    }
  };

  const submitOnce = async () => {
    if (!user || user.isAnonymous) return;
    setSubmitError(null);

    if (isEdit && editing) {
      const draftErrors = validateText({ trade, title, caption, timeTaken, priceRange });
      setErrors(draftErrors);
      if (Object.keys(draftErrors).length || !trade) return;
      setStatus('Saving…');
      try {
        await updatePortfolioText(editing.id, { trade, title, caption, timeTaken, priceRange });
        onSaved('Changes saved.', editing.id);
      } catch (err) {
        console.error('[showcase] update failed', err);
        setSubmitError(friendlyError(err, 'Could not save your changes. Please try again.'));
      } finally {
        setStatus(null);
      }
      return;
    }

    // The rules only let worker mode post (editing is allowed in either mode). Say so now,
    // not after the photos have been prepared and the write has been refused.
    if (!profile?.isWorkerMode) {
      setSubmitError('Switch to worker mode to post work.');
      return;
    }

    const resolvedArea = area && area.outcode === district.trim().toUpperCase() ? area : await checkDistrict();
    // In before/after mode with neither photo chosen, extra photos alone still make a valid post.
    const usePair = mode === 'pair' && (before !== null || after !== null);
    const draft: PortfolioDraft = {
      trade, title, caption, timeTaken, priceRange,
      photoCount: photos.length,
      hasBefore: usePair && before !== null,
      hasAfter: usePair && after !== null,
      area: resolvedArea,
    };
    const draftErrors = validateDraft(draft);
    if (mode === 'pair' && !usePair && photos.length === 0) draftErrors.photos = 'Add a before and an after photo.';
    setErrors(draftErrors);
    if (Object.keys(draftErrors).length || !trade || !resolvedArea) return;

    try {
      const pair = usePair && before && after ? [before.file, after.file] : [];
      const sources = [...pair, ...photos.map((p) => p.file)];
      const prepared: Blob[] = [];
      for (let i = 0; i < sources.length; i++) {
        setStatus(`Preparing photo ${i + 1} of ${sources.length}…`);
        prepared.push(await preparePhoto(sources[i]));
      }
      const media = pair.length
        ? { before: prepared[0], after: prepared[1], photos: prepared.slice(2) }
        : { before: null, after: null, photos: prepared };

      // Make sure customers see a real name and picture next to the work.
      if (profile?.username) {
        await publishPublicProfile(user.uid, profile).catch((err) => console.warn('[showcase] public profile not refreshed', err));
        forgetPublicProfile(user.uid);
      }

      const link = job ? { bookingId: job.id, customerId: job.customerId } : null;
      const id = await createPortfolioItem(user.uid, { ...draft, trade, area: resolvedArea }, media, (done, total) => {
        setStatus(done < total ? `Uploading photo ${done + 1} of ${total}…` : link ? 'Sending for approval…' : 'Publishing…');
      }, link);
      try { localStorage.setItem(LAST_DISTRICT_KEY, resolvedArea.outcode); } catch { /* ignore */ }
      onSaved(link
        ? `Sent to ${customerName(job as Job)} for approval. It goes live with a Verified job badge when they approve.`
        : `Posted. Customers near ${resolvedArea.outcode} can now see it.`, id);
    } catch (err) {
      console.error('[showcase] post failed', err);
      setSubmitError(friendlyError(err, 'Could not post your work. Please try again.'));
    } finally {
      setStatus(null);
    }
  };

  const thumb = (p: PickedPhoto, label: string, onRemove: () => void) => (
    <div key={p.key} className="relative aspect-square overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
      <img src={p.preview} alt={label} className="h-full w-full object-cover" />
      <button
        type="button"
        onClick={onRemove}
        disabled={submitting}
        aria-label={`Remove ${label}`}
        className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white hover:bg-black/80 cursor-pointer"
      >
        <X size={14} />
      </button>
    </div>
  );

  const addTile = (label: string, onChange: (e: ChangeEvent<HTMLInputElement>) => void, multiple = false) => (
    <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 text-slate-500 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:text-slate-400">
      <ImagePlus size={22} aria-hidden="true" />
      <span className="text-xs font-semibold">{label}</span>
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple={multiple} onChange={onChange} disabled={submitting} className="sr-only" />
    </label>
  );

  return (
    <div className="fixed inset-0 z-[200] flex items-end justify-center bg-slate-950/50 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="add-work-title" className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <h2 id="add-work-title" className="text-lg font-extrabold text-slate-900 dark:text-white">{isEdit ? 'Edit work' : 'Add work to your portfolio'}</h2>
          <button type="button" onClick={requestClose} disabled={submitting} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer dark:hover:bg-slate-800">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
            {!isEdit && (
              <section className="space-y-3">
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800" role="group" aria-label="Type of photos">
                  {([['photos', 'Photos', Images], ['pair', 'Before & after', Columns2]] as const).map(([value, label, Icon]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={mode === value}
                      onClick={() => switchMode(value)}
                      disabled={submitting}
                      className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold transition cursor-pointer ${
                        mode === value ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-white' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Icon size={15} aria-hidden="true" /> {label}
                    </button>
                  ))}
                </div>

                {mode === 'pair' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Before</span>
                      {before ? thumb(before, 'before photo', () => { release(before); setBefore(null); }) : addTile('Add before', setPairPhoto('before'))}
                    </div>
                    <div className="space-y-1">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">After</span>
                      {after ? thumb(after, 'after photo', () => { release(after); setAfter(null); }) : addTile('Add after', setPairPhoto('after'))}
                    </div>
                  </div>
                )}

                <div>
                  {mode === 'pair' && <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">More photos (optional)</span>}
                  <div className="grid grid-cols-3 gap-2">
                    {photos.map((p, i) => thumb(p, `photo ${i + 1}`, () => removePhoto(p.key)))}
                    {photos.length < maxPhotos && addTile(mode === 'pair' ? 'Add more' : 'Add photos', addPhotos, true)}
                  </div>
                </div>
                {(photoError || errors.photos) && (
                  <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">{photoError ?? errors.photos}</p>
                )}
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Only post work you did yourself. Leave out people, house numbers and anything private. Photo location data is removed before upload.
                </p>
              </section>
            )}

            {!isEdit && choices.length > 0 && (
              <Field
                label="Was this a KonnectS job? (optional)"
                htmlFor={ids.job}
                hint="Link a job you finished through KonnectS to show a Verified job badge and the customer's review."
              >
                <select
                  id={ids.job}
                  value={jobId}
                  onChange={(e) => {
                    setJobId(e.target.value);
                    const picked = choices.find((j) => j.id === e.target.value);
                    if (picked?.trade && !trade) setTrade(picked.trade);
                  }}
                  disabled={submitting}
                  className={inputClass}
                >
                  <option value="">No, not booked through KonnectS</option>
                  {choices.map((j) => (
                    <option key={j.id} value={j.id}>
                      {[j.serviceType, customerName(j), formatDate(j.completedAt ?? j.createdAt)].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
                {job && (
                  <p className="flex gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                    <ShieldCheck size={16} aria-hidden="true" className="shrink-0" />
                    <span>
                      {customerName(job)} will be asked to approve these photos first. Nobody else sees them until they do, and they can ask for them to be removed later. You can edit the text until they approve.
                    </span>
                  </p>
                )}
              </Field>
            )}

            <Field label="Trade" htmlFor={ids.trade} error={errors.trade}>
              <select
                id={ids.trade}
                ref={firstFieldRef}
                value={trade}
                onChange={(e) => setTrade(isTrade(e.target.value) ? e.target.value : '')}
                disabled={submitting}
                aria-invalid={Boolean(errors.trade)}
                className={inputClass}
              >
                <option value="">Choose a trade</option>
                {TRADES.map((t) => <option key={t} value={t}>{TRADE_LABELS[t]}</option>)}
              </select>
            </Field>

            <Field label="Title" htmlFor={ids.title} error={errors.title} hint={`${title.trim().length}/${TITLE_MAX}`}>
              <input
                id={ids.title}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={TITLE_MAX}
                placeholder="e.g. Combi boiler swap in a two-bed flat"
                disabled={submitting}
                aria-invalid={Boolean(errors.title)}
                className={inputClass}
              />
            </Field>

            <Field label="What you did (optional)" htmlFor={ids.caption} error={errors.caption} hint={`${caption.trim().length}/${CAPTION_MAX}`}>
              <textarea
                id={ids.caption}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={CAPTION_MAX}
                rows={4}
                placeholder="The problem, what you did, materials used…"
                disabled={submitting}
                className={`${inputClass} resize-y`}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Time taken (optional)" htmlFor={ids.time} error={errors.timeTaken}>
                <input id={ids.time} value={timeTaken} onChange={(e) => setTimeTaken(e.target.value)} maxLength={DETAIL_MAX} placeholder="e.g. 2 days" disabled={submitting} className={inputClass} />
              </Field>
              <Field label="Price range (optional)" htmlFor={ids.price} error={errors.priceRange}>
                <input id={ids.price} value={priceRange} onChange={(e) => setPriceRange(e.target.value)} maxLength={DETAIL_MAX} placeholder="e.g. £800 to £1,200" disabled={submitting} className={inputClass} />
              </Field>
            </div>

            {!isEdit && (
              <Field
                label="Postcode district of the job"
                htmlFor={ids.district}
                error={areaError ?? errors.area}
                hint="Only the district (like SW11) is shown, never the address."
              >
                <div className="flex gap-2">
                  <input
                    id={ids.district}
                    value={district}
                    onChange={(e) => { setDistrict(e.target.value); setArea(null); setAreaError(null); }}
                    onBlur={() => { if (district.trim() && !area) void checkDistrict(); }}
                    maxLength={8}
                    autoCapitalize="characters"
                    autoComplete="off"
                    placeholder="e.g. SW11"
                    disabled={submitting}
                    aria-invalid={Boolean(areaError ?? errors.area)}
                    className={inputClass}
                  />
                  <button type="button" onClick={() => void checkDistrict()} disabled={submitting || areaBusy} className={secondaryButton}>
                    {areaBusy ? <Loader2 size={16} className="animate-spin" aria-label="Checking" /> : area ? <Check size={16} className="text-emerald-600" aria-label="Checked" /> : 'Check'}
                  </button>
                </div>
                {area && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Shown as “{area.area}”</p>}
              </Field>
            )}
          </div>

          <div className="space-y-2 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
            {submitError && <p role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-400">{submitError}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={requestClose} disabled={submitting} className={`${secondaryButton} flex-1`}>Cancel</button>
              <button type="submit" disabled={submitting} className={`${primaryButton} flex-[2]`}>
                {submitting ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" /> <span aria-live="polite">{status}</span></> : isEdit ? 'Save changes' : job ? 'Send for approval' : 'Post work'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

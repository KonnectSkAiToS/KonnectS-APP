import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ImagePlus, Loader2, MapPin, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { haptics } from '../../utils/haptics';
import { Field } from '../showcase/Field';
import { validateSourcePhoto } from '../showcase/photo';
import { inputClass, primaryButton, secondaryButton } from '../showcase/ui';
import { createListing, friendlyError, updateListing, type FormPhoto } from './listingService';
import {
  CATEGORIES, CATEGORY_LABELS, coarseLocation, CONDITION_LABELS, CONDITIONS, DESCRIPTION_MAX, draftFromListing,
  MAX_LISTING_PHOTOS, TITLE_MAX, validateListingDraft, type Listing, type ListingDraft, type ListingErrors,
} from './model';

interface Props {
  /** The listing to edit, or null to post a new one. */
  listing: Listing | null;
  /** Prefills the title of a new listing (e.g. from "KonnectS, sell my bike"). */
  initialTitle?: string;
  onClose: () => void;
  onSaved: (id: string, isNew: boolean) => void;
}

const EMPTY: ListingDraft = { title: '', description: '', price: '', isFree: false, category: 'other', condition: 'used_good' };

export function ListingFormSheet({ listing, initialTitle = '', onClose, onSaved }: Props) {
  const { user, profile } = useAuth();
  const ids = { title: useId(), price: useId(), category: useId(), description: useId() };
  const [draft, setDraft] = useState<ListingDraft>(() => (listing ? draftFromListing(listing) : { ...EMPTY, title: initialTitle }));
  const [photos, setPhotos] = useState<FormPhoto[]>(() => (listing ? listing.images.map((url) => ({ kind: 'existing' as const, url })) : []));
  const [errors, setErrors] = useState<ListingErrors>({});
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const area = listing ? listing.area : coarseLocation(profile?.location)?.address ?? null;

  // Free the object URLs made for previews.
  const photosRef = useRef(photos);
  useEffect(() => { photosRef.current = photos; }, [photos]);
  useEffect(() => () => {
    for (const p of photosRef.current) if (p.kind === 'new') URL.revokeObjectURL(p.preview);
  }, []);

  const update = <K extends keyof ListingDraft>(key: K, value: ListingDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty(true);
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const addFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const room = MAX_LISTING_PHOTOS - photos.length;
    const picked = Array.from(files);
    const accepted: FormPhoto[] = [];
    let note: string | null = null;
    for (const file of picked) {
      const problem = validateSourcePhoto(file);
      if (problem) { note = problem; continue; }
      if (accepted.length >= room) { note = `You can add up to ${MAX_LISTING_PHOTOS} photos.`; break; }
      accepted.push({ kind: 'new', file, preview: URL.createObjectURL(file) });
    }
    if (accepted.length) {
      setPhotos((cur) => [...cur, ...accepted]);
      setDirty(true);
      setErrors((e) => ({ ...e, photos: undefined }));
    } else if (note) {
      // A rejected photo must be unmissable: as a faint note it looked like
      // the upload worked, then Post kept saying "add a photo".
      setErrors((e) => ({ ...e, photos: note }));
    }
    setPhotoNote(note);
  };

  const removePhoto = (index: number) => {
    setPhotos((cur) => {
      const p = cur[index];
      if (p?.kind === 'new') URL.revokeObjectURL(p.preview);
      return cur.filter((_, i) => i !== index);
    });
    setDirty(true);
  };

  const makeCover = (index: number) => {
    if (index === 0) return;
    setPhotos((cur) => [cur[index], ...cur.filter((_, i) => i !== index)]);
    setDirty(true);
  };

  const requestClose = () => {
    if (saving) return;
    if (dirty && !window.confirm('Discard your changes?')) return;
    onClose();
  };
  const closeRef = useRef(requestClose);
  useEffect(() => { closeRef.current = requestClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || saving) return;
    const found = validateListingDraft(draft, photos.length);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (listing) {
        await updateListing({ uid: user.uid, listing, draft, photos });
        onSaved(listing.id, false);
      } else {
        const id = await createListing({ uid: user.uid, draft, photos, profileLocation: profile?.location });
        onSaved(id, true);
      }
      haptics.success();
    } catch (err) {
      console.error('[marketplace] save listing failed', err);
      setSaveError(err instanceof Error && !('code' in err) ? err.message : friendlyError(err, "We couldn't save your listing. Please try again."));
      setSaving(false);
    }
  };

  const newCount = photos.filter((p) => p.kind === 'new').length;

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end justify-center bg-slate-950/50 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="listing-form-title" className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-3xl">
        <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <h2 id="listing-form-title" className="text-lg font-semibold text-slate-900 dark:text-white">{listing ? 'Edit listing' : 'Sell an item'}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{listing ? 'Changes show to buyers straight away.' : 'Buyers near you will see it straight away.'}</p>
          </div>
          <button type="button" onClick={requestClose} disabled={saving} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40 cursor-pointer dark:hover:bg-slate-800">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
            <section aria-labelledby="photos-label" className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h3 id="photos-label" className="text-sm font-semibold text-slate-800 dark:text-slate-200">Photos</h3>
                <span className="text-xs text-slate-500">{photos.length}/{MAX_LISTING_PHOTOS}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {photos.map((p, i) => (
                  <div key={p.kind === 'new' ? p.preview : p.url} className="relative aspect-square overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
                    <button type="button" onClick={() => makeCover(i)} className="h-full w-full cursor-pointer" aria-label={i === 0 ? 'Cover photo' : `Make photo ${i + 1} the cover`}>
                      <img src={p.kind === 'new' ? p.preview : p.url} alt="" className="h-full w-full object-cover" />
                    </button>
                    {i === 0 && <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">Cover</span>}
                    <button
                      type="button"
                      onClick={() => removePhoto(i)}
                      disabled={saving}
                      aria-label={`Remove photo ${i + 1}`}
                      className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
                {photos.length < MAX_LISTING_PHOTOS && (
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    disabled={saving}
                    className={`flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-sm font-medium transition cursor-pointer ${
                      errors.photos ? 'border-rose-300 text-rose-600' : 'border-slate-200 text-slate-500 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700'
                    }`}
                  >
                    <ImagePlus size={22} aria-hidden="true" />
                    Add photo
                  </button>
                )}
              </div>
              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                multiple
                className="hidden"
                onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
              />
              {errors.photos ? (
                <p role="alert" className="text-xs font-semibold text-rose-600">{errors.photos}</p>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">{photoNote ?? 'Use your own photos of the real item. Tap a photo to make it the cover.'}</p>
              )}
            </section>

            <Field label="Title" htmlFor={ids.title} error={errors.title}>
              <input
                id={ids.title}
                value={draft.title}
                maxLength={TITLE_MAX}
                onChange={(e) => update('title', e.target.value)}
                placeholder="e.g. Oak dining table, seats 6"
                className={inputClass}
                aria-invalid={Boolean(errors.title)}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Price" htmlFor={ids.price} error={errors.price}>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-500">£</span>
                  <input
                    id={ids.price}
                    inputMode="decimal"
                    value={draft.isFree ? '' : draft.price}
                    disabled={draft.isFree}
                    onChange={(e) => update('price', e.target.value.replace(/[^\d.]/g, ''))}
                    placeholder={draft.isFree ? 'Free' : '25'}
                    className={`${inputClass} pl-7 disabled:bg-slate-50 disabled:text-slate-400`}
                    aria-invalid={Boolean(errors.price)}
                  />
                </div>
              </Field>
              <Field label="Category" htmlFor={ids.category}>
                <select id={ids.category} value={draft.category} onChange={(e) => update('category', e.target.value)} className={inputClass}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
                </select>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input type="checkbox" checked={draft.isFree} onChange={(e) => { update('isFree', e.target.checked); setErrors((x) => ({ ...x, price: undefined })); }} className="h-4 w-4 accent-indigo-600" />
              Give it away for free
            </label>

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-slate-800 dark:text-slate-200">Condition</legend>
              <div className="grid grid-cols-2 gap-2">
                {CONDITIONS.map((c) => (
                  <label
                    key={c}
                    className={`flex min-h-11 items-center justify-center rounded-xl border px-3 text-sm font-medium transition cursor-pointer ${
                      draft.condition === c ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <input type="radio" name="condition" value={c} checked={draft.condition === c} onChange={() => update('condition', c)} className="sr-only" />
                    {CONDITION_LABELS[c]}
                  </label>
                ))}
              </div>
            </fieldset>

            <Field label="Description" htmlFor={ids.description} error={errors.description} hint={`${draft.description.length}/${DESCRIPTION_MAX} · Size, age, any marks or faults, collection times.`}>
              <textarea
                id={ids.description}
                value={draft.description}
                maxLength={DESCRIPTION_MAX}
                onChange={(e) => update('description', e.target.value)}
                rows={4}
                placeholder="What should a buyer know?"
                className={`${inputClass} resize-y`}
              />
            </Field>

            <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <MapPin size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              {area
                ? <span>Buyers see the area <strong className="font-semibold">{area}</strong>, never your address.</span>
                : <span>Add your address in your profile so buyers can see roughly how far away the item is. Only the area is shown.</span>}
            </p>

            {saveError && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2.5 text-sm font-medium text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{saveError}</p>}
          </div>

          <div className="flex gap-2 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
            <button type="button" onClick={requestClose} disabled={saving} className={`${secondaryButton} flex-1`}>Cancel</button>
            <button type="submit" disabled={saving} className={`${primaryButton} flex-[2]`}>
              {saving ? (
                <><Loader2 size={16} className="animate-spin" aria-hidden="true" />{newCount ? 'Uploading photos…' : 'Saving…'}</>
              ) : listing ? 'Save changes' : 'Post listing'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

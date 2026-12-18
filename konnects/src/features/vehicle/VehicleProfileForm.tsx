import { useState, type ReactNode } from 'react';
import { Car, Check, Loader2 } from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, storage } from '../../lib/firebase';
import type { UserProfile } from '../../types';
import { publishPublicProfile } from '../profile/publicProfile';
import { inputClass, panel, primaryButton } from '../showcase/ui';
import {
  HOUSE_SIZES, HOUSE_SIZE_LABELS, LICENCE_CATEGORIES, VEHICLE_SERVICES,
  VEHICLE_SERVICE_LABELS, VEHICLE_SIZES, VEHICLE_SIZE_LABELS, VEHICLE_TYPES,
  VEHICLE_TYPE_LABELS, VEHICLE_WHEELS, VEHICLE_WHEEL_LABELS, cleanVehicle,
  maskRegistration, normaliseRegistration, parseVehicle, vehicleProblem,
  vehicleServicesLine, vehicleSummary, type HouseSize, type LicenceCategory,
  type VehicleProfile, type VehicleService, type VehicleSize, type VehicleType,
  type VehicleWheels,
} from './model';

/** The one line customers see about a driver's vehicle, with its photo. */
export function VehicleSummaryLine({ vehicle }: { vehicle: unknown }) {
  const parsed = parseVehicle(vehicle);
  if (!parsed) return null;
  return (
    <span className="flex items-start gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
      <img src={parsed.photoUrl} alt="" className="h-10 w-14 shrink-0 rounded-lg object-cover" loading="lazy" />
      <span>
        <span className="block">{vehicleSummary(parsed)}</span>
        <span className="block text-slate-500 dark:text-slate-400">
          {vehicleServicesLine(parsed)} · up to {parsed.maxDistanceMiles} miles · up to {parsed.maxHours} hours
        </span>
      </span>
    </span>
  );
}

function ChipGroup<T extends string>({ label, values, labels, value, onChange }: {
  label: string; values: readonly T[]; labels: Record<T, string>;
  value: T | ''; onChange: (v: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {values.map((v) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
            className={`min-h-10 rounded-full border px-3 py-1.5 text-sm font-medium transition cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
              value === v
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'}`}>
            {labels[v]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const num = (s: string) => (s.trim() === '' ? undefined : Number(s));

interface Props {
  uid: string;
  profile: UserProfile | null;
  heading?: string;
  intro?: string;
  onSaved?: (vehicle: VehicleProfile) => void;
}

/**
 * Add or edit your vehicle. Everything here is required before a driver can
 * see or accept work (firestore.rules enforces it too): photo, make/model,
 * size/kind/wheels, licence category, services, seats, load, range and
 * charge per mile. Proof documents are uploaded separately in verification
 * (private); the plate is optional, private, and only shown masked.
 */
export function VehicleProfileForm({ uid, profile, heading, intro, onSaved }: Props) {
  const existing = parseVehicle(profile?.vehicle);
  const [size, setSize] = useState<VehicleSize | ''>(existing?.size ?? '');
  const [type, setType] = useState<VehicleType | ''>(existing?.type ?? '');
  const [wheels, setWheels] = useState<VehicleWheels | ''>(existing?.wheels ?? '');
  const [makeModel, setMakeModel] = useState(existing?.makeModel ?? '');
  const [detail, setDetail] = useState(existing?.detail ?? '');
  const [photoUrl, setPhotoUrl] = useState(existing?.photoUrl ?? '');
  const [licenceCategory, setLicenceCategory] = useState<LicenceCategory | ''>(existing?.licenceCategory ?? '');
  const [services, setServices] = useState<VehicleService[]>(existing?.services ?? []);
  const [seats, setSeats] = useState(existing ? String(existing.seats) : '');
  const [loadKg, setLoadKg] = useState(existing?.loadCapacityKg ? String(existing.loadCapacityKg) : '');
  const [loadM3, setLoadM3] = useState(existing?.loadVolumeM3 ? String(existing.loadVolumeM3) : '');
  const [houseSize, setHouseSize] = useState<HouseSize | ''>(existing?.houseSize ?? '');
  const [maxMiles, setMaxMiles] = useState(existing ? String(existing.maxDistanceMiles) : '');
  const [maxHours, setMaxHours] = useState(existing ? String(existing.maxHours) : '');
  const [perMile, setPerMile] = useState(existing ? (existing.pricePerMilePence / 100).toFixed(2) : '');
  const [registration, setRegistration] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const masked = maskRegistration(profile?.vehicleRegistration);
  const needsLoad = services.includes('commercial') || services.includes('packers_movers');

  const toggleService = (s: VehicleService) =>
    setServices((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  const uploadPhoto = async (file: File | undefined) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Vehicle photo must be a JPG, PNG or WebP image.'); return;
    }
    if (file.size > 5 * 1024 * 1024) { setError('Vehicle photo is over 5 MB. Try a smaller photo.'); return; }
    setUploading(true); setError(null);
    try {
      const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
      const fileRef = ref(storage, `vehicle_photos/${uid}/${Date.now()}.${ext}`);
      await uploadBytes(fileRef, file, { contentType: file.type, cacheControl: 'public,max-age=86400' });
      setPhotoUrl(await getDownloadURL(fileRef));
    } catch (err) {
      console.warn('[vehicle] photo upload failed', err);
      setError("We couldn't upload the vehicle photo. Check your connection and try again.");
    } finally { setUploading(false); }
  };

  const save = async () => {
    const input = {
      size, type, wheels, makeModel, detail, photoUrl, licenceCategory, services,
      seats: num(seats), loadCapacityKg: num(loadKg), loadVolumeM3: num(loadM3),
      houseSize: houseSize || undefined, maxDistanceMiles: num(maxMiles),
      maxHours: num(maxHours),
      pricePerMilePence: perMile.trim() ? Math.round(Number(perMile) * 100) : undefined,
    };
    const problem = vehicleProblem(input);
    if (problem) { setError(problem); return; }
    const plate = registration.trim() ? normaliseRegistration(registration) : null;
    if (registration.trim() && !plate) {
      setError('That registration plate does not look right. Check it, or leave it blank.'); return;
    }
    const vehicle = cleanVehicle(input as VehicleProfile);
    setBusy(true); setError(null);
    try {
      await updateDoc(doc(db, 'users', uid), {
        vehicle, ...(plate ? { vehicleRegistration: plate } : {}), updatedAt: serverTimestamp(),
      });
      if (profile) {
        await publishPublicProfile(uid, { ...profile, vehicle })
          .catch((err) => console.warn('[vehicle] public profile not refreshed', err));
      }
      setSaved(true); setRegistration(''); onSaved?.(vehicle);
    } catch (err) {
      console.warn('[vehicle] save failed', err);
      setError("We couldn't save your vehicle. Check your connection and try again.");
    } finally { setBusy(false); }
  };

  const field = (label: string, el: ReactNode, hint?: string) => (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</span>
      {el}
      {hint && <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
  const numberInput = (value: string, set: (s: string) => void, placeholder: string, step = '1') => (
    <input className={inputClass} type="number" inputMode="decimal" min="0" step={step}
      value={value} placeholder={placeholder} onChange={(e) => set(e.target.value)} />
  );

  return (
    <section className={`${panel} space-y-4 p-5`} aria-labelledby="vehicle-profile-title">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300">
          <Car size={20} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id="vehicle-profile-title" className="text-base font-semibold text-slate-900 dark:text-white">
            {heading ?? (existing ? 'Your vehicle' : 'Add your vehicle')}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {intro ?? 'Upload a photo and tell customers what you drive, what work you do, and your charge per mile. They see this before booking.'}
          </p>
          {existing && !saved && <div className="mt-2"><VehicleSummaryLine vehicle={existing} /></div>}
        </div>
      </div>

      {field('Photo of your vehicle (required)', (
        <span className="flex items-center gap-3">
          {photoUrl && <img src={photoUrl} alt="Your vehicle" className="h-16 w-24 rounded-xl object-cover" />}
          <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Upload a photo of your vehicle"
            onChange={(e) => void uploadPhoto(e.target.files?.[0])} className="text-sm text-slate-600 dark:text-slate-300" />
          {uploading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
        </span>
      ), 'Customers see this photo. Do not include documents or people.')}

      {field("What's your vehicle? Make and model (required)",
        <input className={inputClass} value={makeModel} maxLength={60} onChange={(e) => setMakeModel(e.target.value)}
          placeholder="e.g. Ford Transit Custom, Toyota Prius, Scania P280" />)}

      <ChipGroup label="Vehicle size" values={VEHICLE_SIZES} labels={VEHICLE_SIZE_LABELS} value={size} onChange={setSize} />
      <ChipGroup label="What kind of vehicle?" values={VEHICLE_TYPES} labels={VEHICLE_TYPE_LABELS} value={type} onChange={setType} />
      <ChipGroup label="Wheels" values={VEHICLE_WHEELS} labels={VEHICLE_WHEEL_LABELS} value={wheels} onChange={setWheels} />
      <ChipGroup label="UK licence category" values={LICENCE_CATEGORIES}
        labels={Object.fromEntries(LICENCE_CATEGORIES.map((c) => [c, c])) as Record<LicenceCategory, string>}
        value={licenceCategory} onChange={setLicenceCategory} />

      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Your work (choose any that apply)
        </legend>
        <div className="flex flex-wrap gap-1.5">
          {VEHICLE_SERVICES.map((s) => (
            <button key={s} type="button" aria-pressed={services.includes(s)} onClick={() => toggleService(s)}
              className={`min-h-10 rounded-full border px-3 py-1.5 text-sm font-medium transition cursor-pointer ${
                services.includes(s)
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'}`}>
              {VEHICLE_SERVICE_LABELS[s]}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        {field('Passenger seats', numberInput(seats, setSeats, 'e.g. 4'), 'How many people it can hold, not counting you. Passenger rides: max 8 (taxi/private hire limit).')}
        {field('Charge per mile (£)', numberInput(perMile, setPerMile, 'e.g. 1.80', '0.01'),
          'Customer price = this × trip miles, shown before booking.')}
        {field('Max distance (miles)', numberInput(maxMiles, setMaxMiles, 'e.g. 50'), 'How far you will go for one job.')}
        {field('Max hours per job', numberInput(maxHours, setMaxHours, 'e.g. 8', '0.5'), 'How long you can ride/work on one job.')}
        {needsLoad && field('Load capacity (kg)', numberInput(loadKg, setLoadKg, 'e.g. 1000'))}
        {needsLoad && field('Load volume (m³)', numberInput(loadM3, setLoadM3, 'e.g. 18', '0.1'),
          'Small van ≈3m³, medium ≈6, large 10–15, Luton 17–19.')}
      </div>

      {services.includes('packers_movers') && (
        <ChipGroup label="Biggest home you can move in one load" values={HOUSE_SIZES}
          labels={HOUSE_SIZE_LABELS} value={houseSize} onChange={setHouseSize} />
      )}

      {field(type === 'other' ? 'What type is it? (required)' : 'Detail (optional)',
        <input className={inputClass} value={detail} maxLength={80} onChange={(e) => setDetail(e.target.value)}
          placeholder="e.g. Tipper, refrigerated, tail lift, 7 seats" />)}

      {field('Registration plate (optional, private)',
        <input className={inputClass} value={registration} maxLength={15} autoCapitalize="characters"
          onChange={(e) => setRegistration(e.target.value)}
          placeholder={masked ? `Saved: ${masked} — type to change` : 'e.g. AB12 CDE'} />,
        'Only you and the KonnectS team can see the full plate. Customers never see it.')}

      <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
        Proof is separate and private: driving licence, DBS certificate, taxi/PHV driver licence, V5C
        logbook, insurance, MOT and taxi/PHV vehicle licence are uploaded in driver verification and
        reviewed manually. Only you and our team can see them.
      </p>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}
      {saved && !error && (
        <p className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <Check size={16} aria-hidden="true" /> Vehicle saved. Customers will see it, with your per-mile price, before booking.
        </p>
      )}

      <button type="button" onClick={() => void save()} disabled={busy || uploading} className={`${primaryButton} w-full`}>
        {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
        {existing ? 'Save vehicle' : 'Save vehicle and continue'}
      </button>
    </section>
  );
}

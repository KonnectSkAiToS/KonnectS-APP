import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { AlertCircle, ArrowRight, Check, Clock, ShieldCheck, X } from 'lucide-react';
import { profilePath } from '../../routes';
import {
  badgeFor, requirementsForServices, verificationProgress, watchVerificationDocs,
  type BadgeKind, type VerificationDocs,
} from '../../services/verificationService';
import { panel, primaryButton } from '../showcase/ui';
import type { UserProfile } from '../../types';
import { hasCompleteVehicle, parseVehicle } from '../vehicle/model';
import { VehicleProfileForm } from '../vehicle/VehicleProfileForm';

const ICON: Record<BadgeKind, typeof Check> = {
  verified: Check,
  pending_review: Clock,
  needs_reupload: AlertCircle,
  uploaded: Check,
  not_uploaded: X,
};

const TONE: Record<BadgeKind, string> = {
  verified: 'text-emerald-600 dark:text-emerald-400',
  pending_review: 'text-amber-600 dark:text-amber-400',
  needs_reupload: 'text-rose-600 dark:text-rose-400',
  uploaded: 'text-indigo-600 dark:text-indigo-400',
  not_uploaded: 'text-slate-400',
};

/**
 * Shown in worker mode until staff approve the driver (users.driverVerified).
 * firestore.rules hide ride requests from unapproved drivers, so without this
 * screen they would only see a "couldn't load" error.
 */
export function DriverRegistration({ uid, profile }: { uid: string; profile: UserProfile | null }) {
  const navigate = useNavigate();
  const [docs, setDocs] = useState<VerificationDocs>({});

  useEffect(() => watchVerificationDocs(uid, setDocs, (err) => console.warn('[rides] verification docs failed', err)), [uid]);

  const services = parseVehicle(profile?.vehicle)?.services;
  const progress = verificationProgress(docs, services);
  const submitted = progress.done === progress.total && progress.readyToSubmit.length === 0;

  return (
    <>
    <section className={`${panel} space-y-4 p-5`} aria-labelledby="driver-registration-title">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300">
          <ShieldCheck size={20} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id="driver-registration-title" className="text-base font-semibold text-slate-900 dark:text-white">
            Register as a driver
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Before you can take ride or Shop &amp; Drop requests, our team checks these {progress.total} items.
          </p>
        </div>
      </div>

      <ul className="space-y-2">
        {requirementsForServices(services).map((r) => {
          const badge = badgeFor(docs[r.id]);
          const Icon = ICON[badge.kind];
          return (
            <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-2 text-slate-700 dark:text-slate-200">
                <Icon size={16} aria-hidden="true" className={`shrink-0 ${TONE[badge.kind]}`} />
                <span className="truncate">{r.title}</span>
              </span>
              <span className={`shrink-0 text-xs font-semibold ${TONE[badge.kind]}`}>{badge.label}</span>
            </li>
          );
        })}
      </ul>

      {submitted && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          Submitted. We'll switch on ride requests as soon as everything is approved, usually within 1 to 2 working days.
        </p>
      )}

      <button type="button" onClick={() => navigate(profilePath('verification'))} className={`${primaryButton} w-full`}>
        {progress.done === 0 ? 'Start driver registration' : submitted ? 'View your documents' : 'Continue registration'}
        <ArrowRight size={16} aria-hidden="true" />
      </button>
    </section>
    <div className="mt-4">
      <VehicleProfileForm
        uid={uid}
        profile={profile}
        heading={hasCompleteVehicle(profile) ? 'Your vehicle' : 'Add your vehicle (required)'}
        intro="Drivers must upload a vehicle photo and say what vehicle they have: make/model, size and kind, 4-wheeler/6-wheeler, seats, load, range, charge per mile and work type. Customers see this and your price before booking. Proof documents below stay private. You cannot accept work until this is saved and your documents are approved."
      />
    </div>
    </>
  );
}

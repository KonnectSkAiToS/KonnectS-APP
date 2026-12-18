/**
 * public_profiles/{uid} is the safe, readable-by-everyone mirror of a user's
 * profile (firestore.rules section 1.2). The owner publishes it; the rules
 * force the trust fields (rating, reviewCount, verificationStatus,
 * isPremiumWorker, featured, isWorker, isWorkerMode) to equal the owner's
 * real users doc, so other screens can show them without trusting the client.
 */
import { collection, deleteField, doc, documentId, getDoc, getDocs, limit, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import type { UserProfile } from '../../types';
import { parseVehicle, type VehicleProfile } from '../vehicle/model';

export interface PublicProfile {
  uid: string;
  username: string;
  fullName: string;
  avatarUrl: string | null;
  workerType: string | null;
  isWorker: boolean;
  rating: number;
  reviewCount: number;
  verified: boolean;
  hourlyRate: number | null;
  /** Driver/worker vehicle shown on their card; null on legacy profiles. */
  vehicle: VehicleProfile | null;
}

type ProfileSource = Pick<UserProfile, 'username' | 'fullName' | 'isWorker' | 'isWorkerMode' | 'workerType' | 'rating' | 'reviewCount' | 'verificationStatus' | 'isPremiumWorker' | 'avatarUrl' | 'photoURL' | 'hourlyRate' | 'vehicle'> & { featured?: boolean };

/** The fields written to public_profiles/{uid}. Only keys the rules allow, with trust fields copied unchanged. */
export function publicProfileFields(uid: string, profile: ProfileSource): Record<string, unknown> {
  const avatar = profile.avatarUrl || profile.photoURL;
  const fields: Record<string, unknown> = {
    uid,
    username: profile.username,
    fullName: profile.fullName || profile.username,
    isWorker: Boolean(profile.isWorker),
    isWorkerMode: Boolean(profile.isWorkerMode),
    rating: profile.rating || 0,
    reviewCount: profile.reviewCount || 0,
    verificationStatus: profile.verificationStatus || '',
    isPremiumWorker: Boolean(profile.isPremiumWorker),
    featured: Boolean(profile.featured),
  };
  if (profile.workerType) fields.workerType = profile.workerType;
  // Public-safe vehicle only (size/type/wheels/detail/make-model). The
  // registration plate is private and never mirrored.
  const vehicle = parseVehicle(profile.vehicle);
  if (vehicle) fields.vehicle = vehicle;
  if (avatar) fields.avatarUrl = avatar;
  if (profile.isWorker && typeof profile.hourlyRate === 'number' && Number.isFinite(profile.hourlyRate) && profile.hourlyRate > 0) {
    fields.hourlyRate = profile.hourlyRate;
  }
  return fields;
}

/** Optional fields that disappear from the mirror when the profile no longer has them. */
const OPTIONAL_FIELDS = ['workerType', 'avatarUrl', 'hourlyRate', 'vehicle'] as const;

/** Mirrors the signed-in user's safe profile fields. Callers decide whether a failure matters. */
export async function publishPublicProfile(uid: string, profile: ProfileSource): Promise<void> {
  if (!profile.username) throw new Error('Profile has no username yet');
  const fields = publicProfileFields(uid, profile);
  // A merge keeps old keys, so clear the optional ones the profile dropped
  // (otherwise a removed hourly rate or photo stayed public).
  const cleared = Object.fromEntries(OPTIONAL_FIELDS.filter((k) => !(k in fields)).map((k) => [k, deleteField()]));
  await setDoc(doc(db, 'public_profiles', uid), { ...fields, ...cleared, updatedAt: serverTimestamp() }, { merge: true });
  forgetPublicProfile(uid);
}

/** True when the stored mirror differs from what the profile would publish now. */
export function publicProfileIsStale(stored: unknown, fields: Record<string, unknown>): boolean {
  if (!stored || typeof stored !== 'object') return true;
  const d = stored as Record<string, unknown>;
  // Vehicle is a map, so compare it by value, not identity.
  if (Object.entries(fields).some(([k, v]) => k === 'vehicle'
    ? JSON.stringify(parseVehicle(d.vehicle)) !== JSON.stringify(v)
    : d[k] !== v)) return true;
  return OPTIONAL_FIELDS.some((k) => !(k in fields) && d[k] !== undefined);
}

/**
 * Publish the mirror only when it is out of date. Reads it first so an
 * unchanged profile costs one read, not a write, on every app start.
 */
export async function syncPublicProfile(uid: string, profile: ProfileSource): Promise<boolean> {
  if (!profile.username) return false;
  const snap = await getDoc(doc(db, 'public_profiles', uid));
  if (!publicProfileIsStale(snap.exists() ? snap.data() : null, publicProfileFields(uid, profile))) return false;
  await publishPublicProfile(uid, profile);
  return true;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function parsePublicProfile(uid: string, data: unknown): PublicProfile | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const username = typeof d.username === 'string' ? d.username : '';
  const fullName = typeof d.fullName === 'string' && d.fullName.trim() ? d.fullName.trim() : username;
  if (!fullName) return null;
  const rate = num(d.hourlyRate);
  return {
    uid,
    username,
    fullName,
    avatarUrl: typeof d.avatarUrl === 'string' && d.avatarUrl ? d.avatarUrl : null,
    workerType: typeof d.workerType === 'string' && d.workerType ? d.workerType : null,
    isWorker: d.isWorker === true,
    rating: num(d.rating),
    reviewCount: num(d.reviewCount),
    verified: d.verificationStatus === 'verified',
    hourlyRate: rate > 0 ? rate : null,
    vehicle: parseVehicle(d.vehicle),
  };
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; profile: PublicProfile | null }>();
const IN_QUERY_MAX = 30;

/** Loads public profiles by uid, 30 per query, with a short in-memory cache. Missing profiles map to null. */
export async function fetchPublicProfiles(uids: string[]): Promise<Map<string, PublicProfile | null>> {
  const now = Date.now();
  const result = new Map<string, PublicProfile | null>();
  const missing: string[] = [];
  for (const uid of new Set(uids.filter(Boolean))) {
    const hit = cache.get(uid);
    if (hit && now - hit.at < CACHE_TTL_MS) result.set(uid, hit.profile);
    else missing.push(uid);
  }
  for (let i = 0; i < missing.length; i += IN_QUERY_MAX) {
    const chunk = missing.slice(i, i + IN_QUERY_MAX);
    const snap = await getDocs(query(collection(db, 'public_profiles'), where(documentId(), 'in', chunk), limit(IN_QUERY_MAX)));
    const found = new Map(snap.docs.map((d) => [d.id, parsePublicProfile(d.id, d.data())]));
    for (const uid of chunk) {
      const profile = found.get(uid) ?? null;
      cache.set(uid, { at: now, profile });
      result.set(uid, profile);
    }
  }
  return result;
}

/** Drop a cached profile, e.g. after publishing your own. */
export function forgetPublicProfile(uid: string) {
  cache.delete(uid);
}

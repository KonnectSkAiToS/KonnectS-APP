/**
 * The ride a person is filling in, kept in sessionStorage so it survives a
 * mode switch (the view remounts) and a guest's sign-up round trip.
 */
import { VEHICLE_CLASSES, type VehicleClass } from './model';
import { VEHICLE_SERVICES, type VehicleService } from '../vehicle/model';
import type { Place } from './geocode';

export const DRAFT_KEY = 'konnects_ride_draft';

export interface RideDraft {
  pickup: string;
  destination: string;
  /** Set once the typed pickup has been matched to a place; cleared when the text changes. */
  pickupPlace: Place | null;
  destinationPlace: Place | null;
  vehicleClass: VehicleClass;
  serviceType: VehicleService;
}

export const EMPTY_DRAFT: RideDraft = {
  pickup: '',
  destination: '',
  pickupPlace: null,
  destinationPlace: null,
  vehicleClass: 'standard',
  serviceType: 'passenger',
};

function readPlace(value: unknown): Place | null {
  if (!value || typeof value !== 'object') return null;
  const { lat, lng, label } = value as Record<string, unknown>;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, label: typeof label === 'string' ? label.slice(0, 300) : '' };
}

const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 300) : '');

/** Anything malformed becomes an empty draft. */
export function parseDraft(raw: string | null): RideDraft {
  if (!raw) return EMPTY_DRAFT;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY_DRAFT;
  }
  if (!data || typeof data !== 'object') return EMPTY_DRAFT;
  const d = data as Record<string, unknown>;
  return {
    pickup: text(d.pickup),
    destination: text(d.destination),
    pickupPlace: readPlace(d.pickupPlace),
    destinationPlace: readPlace(d.destinationPlace),
    vehicleClass: VEHICLE_CLASSES.includes(d.vehicleClass as VehicleClass) ? (d.vehicleClass as VehicleClass) : 'standard',
    serviceType: VEHICLE_SERVICES.includes(d.serviceType as VehicleService) ? (d.serviceType as VehicleService) : 'passenger',
  };
}

export function loadDraft(): RideDraft {
  try {
    return parseDraft(sessionStorage.getItem(DRAFT_KEY));
  } catch {
    return EMPTY_DRAFT;
  }
}

export function saveDraft(draft: RideDraft): void {
  try {
    const empty = !draft.pickup && !draft.destination && draft.vehicleClass === 'standard' && draft.serviceType === 'passenger';
    if (empty) sessionStorage.removeItem(DRAFT_KEY);
    else sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage blocked (private mode): the draft just isn't kept across reloads.
  }
}

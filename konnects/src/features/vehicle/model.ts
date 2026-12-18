/**
 * Vehicle profile: pure logic only (no React, no Firebase), so it is easy to test.
 *
 * Every driver/worker says what vehicle they have and what work it does
 * (Kamal, 2026-12-18): size, kind, 4-wheeler/6-wheeler, make/model, photo,
 * seats, load capacity, how far/long they will go, charge per mile, and
 * whether they do passenger rides, commercial work, or packers & movers.
 * Only a complete profile may see/accept requests, and only then is a
 * customer price quoted: pricePerMilePence x trip miles (quoteForTrip).
 *
 * UK grounding (docs/VEHICLE_PROFILE.md): licence categories AM/A/B/C1/C/D1/D
 * (GOV.UK/DVLA) must fit the vehicle kind (motorcycle AM/A, car/van B or
 * higher, minibus D1/D, truck/tanker C1/C, bus D), passenger work is capped
 * at 8 passenger seats (taxi/PHV limit, GOV.UK), van load volumes
 * small ~3m3, medium ~6m3, large 10-15m3, Luton 17-19m3, 7.5t lorry ~32m3.
 *
 * The public-safe map lives on users/{uid}.vehicle, is mirrored to
 * public_profiles and copied onto a ride at accept. firestore.rules enforces
 * the same shape and that the copy equals the driver's own profile.
 * Proof documents (licence, DBS, PHV driver/vehicle licences, V5C, insurance, MOT) stay private in
 * verification_documents; the registration plate stays in the private
 * users/{uid}.vehicleRegistration field and is only ever shown masked.
 */

export const VEHICLE_SIZES = ['small', 'medium', 'large', 'extra_large'] as const;
export type VehicleSize = (typeof VEHICLE_SIZES)[number];

export const VEHICLE_TYPES = [
  'motorcycle', 'car', 'van', 'luton_van', 'pickup', 'truck_lorry',
  'tanker_lorry', 'minibus', 'bus', 'other',
] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

/** 4- and 6-wheeler first: they are what most drivers here have. */
export const VEHICLE_WHEELS = ['4', '6', '2', '3', '8+', 'other'] as const;
export type VehicleWheels = (typeof VEHICLE_WHEELS)[number];

/** UK driving licence categories (GOV.UK/DVLA). */
export const LICENCE_CATEGORIES = ['AM', 'A1', 'A2', 'A', 'B', 'C1', 'C', 'D1', 'D'] as const;
export type LicenceCategory = (typeof LICENCE_CATEGORIES)[number];

/**
 * Licence categories that fit each vehicle kind. "B+" for car/van/pickup:
 * C1/C/D1/D holders took category B first, so those entitlements count too.
 * 'other' cannot be sanity-checked, so any valid category is accepted (the
 * detail text + manual document review carry it).
 */
export const LICENCE_CATEGORIES_BY_TYPE: Record<VehicleType, readonly LicenceCategory[]> = {
  motorcycle: ['AM', 'A1', 'A2', 'A'],
  car: ['B', 'C1', 'C', 'D1', 'D'],
  van: ['B', 'C1', 'C', 'D1', 'D'],
  luton_van: ['B', 'C1', 'C', 'D1', 'D'],
  pickup: ['B', 'C1', 'C', 'D1', 'D'],
  truck_lorry: ['C1', 'C'],
  tanker_lorry: ['C1', 'C'],
  minibus: ['D1', 'D'],
  bus: ['D'],
  other: LICENCE_CATEGORIES,
};

export function licenceCategoryOkForVehicle(type: unknown, category: unknown): boolean {
  if (!isOneOf(VEHICLE_TYPES, type) || !isOneOf(LICENCE_CATEGORIES, category)) return false;
  return LICENCE_CATEGORIES_BY_TYPE[type].includes(category);
}

/** Taxi/PHV passenger-work cap: at most 8 passenger seats (not counting the driver). */
export const MAX_PASSENGER_SEATS = 8;

export const VEHICLE_SERVICES = ['passenger', 'commercial', 'packers_movers'] as const;
export type VehicleService = (typeof VEHICLE_SERVICES)[number];

export const HOUSE_SIZES = ['studio', 'one_bed', 'two_bed', 'three_bed', 'four_bed_plus'] as const;
export type HouseSize = (typeof HOUSE_SIZES)[number];

export interface VehicleProfile {
  size: VehicleSize;
  type: VehicleType;
  wheels: VehicleWheels;
  /** What's your vehicle: make and model, e.g. "Ford Transit Custom". */
  makeModel: string;
  /** Public photo of the vehicle (https URL). */
  photoUrl: string;
  licenceCategory: LicenceCategory;
  services: VehicleService[];
  /** Passenger seats (not counting the driver). */
  seats: number;
  /** Load capacity; required for commercial / packers & movers. */
  loadCapacityKg?: number;
  loadVolumeM3?: number;
  /** Biggest home it can move in one load; required for packers & movers. */
  houseSize?: HouseSize;
  /** How far / how long they will go for one job. */
  maxDistanceMiles: number;
  maxHours: number;
  /** Charge per mile, whole pence. Customer price = this x trip miles. */
  pricePerMilePence: number;
  /** Free text, e.g. "tipper" or "refrigerated". Required when type is "other". */
  detail?: string;
  year?: number;
}

export const VEHICLE_SIZE_LABELS: Record<VehicleSize, string> = {
  small: 'Small', medium: 'Medium', large: 'Large', extra_large: 'Extra large',
};
export const VEHICLE_TYPE_LABELS: Record<VehicleType, string> = {
  motorcycle: 'Motorcycle / 2-wheeler', car: 'Car', van: 'Van', luton_van: 'Luton van',
  pickup: 'Pickup', truck_lorry: 'Truck / lorry', tanker_lorry: 'Tanker lorry',
  minibus: 'Minibus', bus: 'Bus', other: 'Other',
};
export const VEHICLE_WHEEL_LABELS: Record<VehicleWheels, string> = {
  '2': '2-wheeler', '3': '3-wheeler', '4': '4-wheeler', '6': '6-wheeler',
  '8+': '8+ wheels', other: 'Other wheels',
};
export const VEHICLE_SERVICE_LABELS: Record<VehicleService, string> = {
  passenger: 'Passenger rides', commercial: 'Commercial', packers_movers: 'Packers & movers',
};
export const HOUSE_SIZE_LABELS: Record<HouseSize, string> = {
  studio: 'Studio', one_bed: '1-bed home', two_bed: '2-bed home',
  three_bed: '3-bed home', four_bed_plus: '4-bed+ home',
};

export const VEHICLE_DETAIL_MAX = 80;
export const VEHICLE_MAKE_MODEL_MAX = 60;
/** Sanity caps, mirrored in firestore.rules. */
export const VEHICLE_LIMITS = {
  seatsMax: 60, passengerSeatsMax: MAX_PASSENGER_SEATS, loadKgMax: 44000, loadM3Max: 120, maxDistanceMilesMax: 1000,
  maxHoursMax: 24, pricePerMilePenceMin: 10, pricePerMilePenceMax: 2000,
} as const;

const isOneOf = <T extends string>(values: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (values as readonly string[]).includes(v);
const cleanText = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().slice(0, max);
  return t ? t : undefined;
};
const numIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/**
 * A stored vehicle, strictly checked, or null. Legacy profiles with no
 * vehicle (or an incomplete one) come back null, never a guess: those
 * drivers are prompted to complete it and cannot accept work meanwhile.
 */
export function parseVehicle(value: unknown): VehicleProfile | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (!isOneOf(VEHICLE_SIZES, v.size) || !isOneOf(VEHICLE_TYPES, v.type)
    || !isOneOf(VEHICLE_WHEELS, v.wheels) || !isOneOf(LICENCE_CATEGORIES, v.licenceCategory)) return null;
  const makeModel = cleanText(v.makeModel, VEHICLE_MAKE_MODEL_MAX);
  const detail = cleanText(v.detail, VEHICLE_DETAIL_MAX);
  if (!makeModel || (v.type === 'other' && !detail)) return null;
  if (typeof v.photoUrl !== 'string' || !/^https:\/\//.test(v.photoUrl) || v.photoUrl.length > 2048) return null;
  if (!Array.isArray(v.services) || v.services.length < 1 || v.services.length > 3
    || !v.services.every((s) => isOneOf(VEHICLE_SERVICES, s))
    || new Set(v.services).size !== v.services.length) return null;
  const services = v.services as VehicleService[];
  if (!licenceCategoryOkForVehicle(v.type, v.licenceCategory)) return null;
  if (!numIn(v.seats, 0, VEHICLE_LIMITS.seatsMax) || !Number.isInteger(v.seats)) return null;
  if (services.includes('passenger') && (v.seats < 1 || v.seats > MAX_PASSENGER_SEATS)) return null;
  const needsLoad = services.includes('commercial') || services.includes('packers_movers');
  if (needsLoad && (!numIn(v.loadCapacityKg, 1, VEHICLE_LIMITS.loadKgMax)
    || !numIn(v.loadVolumeM3, 0.1, VEHICLE_LIMITS.loadM3Max))) return null;
  if (services.includes('packers_movers') && !isOneOf(HOUSE_SIZES, v.houseSize)) return null;
  if (!numIn(v.maxDistanceMiles, 1, VEHICLE_LIMITS.maxDistanceMilesMax)) return null;
  if (!numIn(v.maxHours, 0.5, VEHICLE_LIMITS.maxHoursMax)) return null;
  if (!numIn(v.pricePerMilePence, VEHICLE_LIMITS.pricePerMilePenceMin, VEHICLE_LIMITS.pricePerMilePenceMax)
    || !Number.isInteger(v.pricePerMilePence)) return null;
  return {
    size: v.size, type: v.type, wheels: v.wheels, makeModel, photoUrl: v.photoUrl,
    licenceCategory: v.licenceCategory, services, seats: v.seats,
    ...(numIn(v.loadCapacityKg, 1, VEHICLE_LIMITS.loadKgMax) ? { loadCapacityKg: v.loadCapacityKg } : {}),
    ...(numIn(v.loadVolumeM3, 0.1, VEHICLE_LIMITS.loadM3Max) ? { loadVolumeM3: v.loadVolumeM3 } : {}),
    ...(isOneOf(HOUSE_SIZES, v.houseSize) ? { houseSize: v.houseSize } : {}),
    maxDistanceMiles: v.maxDistanceMiles, maxHours: v.maxHours,
    pricePerMilePence: v.pricePerMilePence,
    ...(detail ? { detail } : {}),
    ...(numIn(v.year, 1990, 2035) && Number.isInteger(v.year) ? { year: v.year } : {}),
  };
}

export function hasCompleteVehicle(profile: { vehicle?: unknown } | null | undefined): boolean {
  return parseVehicle(profile?.vehicle) !== null;
}

/** Why this form input cannot be saved yet, or null when it can. */
export function vehicleProblem(input: object): string | null {
  const v = input as Record<string, unknown>;
  if (!isOneOf(VEHICLE_SIZES, v.size)) return 'Choose your vehicle size: small, medium, large or extra large.';
  if (!isOneOf(VEHICLE_TYPES, v.type)) return 'Choose what kind of vehicle it is, for example car, van or tanker lorry.';
  if (!isOneOf(VEHICLE_WHEELS, v.wheels)) return 'Choose how many wheels it has, for example 4-wheeler or 6-wheeler.';
  if (!cleanText(v.makeModel, VEHICLE_MAKE_MODEL_MAX)) return "Tell us what's your vehicle: make and model, e.g. Ford Transit.";
  if (v.type === 'other' && !cleanText(v.detail, VEHICLE_DETAIL_MAX)) return 'Tell us what type of vehicle it is.';
  if (typeof v.photoUrl !== 'string' || !v.photoUrl) return 'Upload a photo of your vehicle.';
  if (!isOneOf(LICENCE_CATEGORIES, v.licenceCategory)) return 'Choose your UK licence category, e.g. B for a car or van.';
  if (!licenceCategoryOkForVehicle(v.type, v.licenceCategory)) {
    const needed = LICENCE_CATEGORIES_BY_TYPE[v.type as VehicleType].join(' or ');
    return `Licence category ${v.licenceCategory} does not cover a ${VEHICLE_TYPE_LABELS[v.type as VehicleType].toLowerCase()}. You need category ${needed}.`;
  }
  const services = Array.isArray(v.services) ? v.services : [];
  if (!services.length) return 'Choose your work: passenger rides, commercial, packers & movers (any that apply).';
  if (!numIn(v.seats, 0, VEHICLE_LIMITS.seatsMax) || !Number.isInteger(v.seats)) return 'How many people can it hold? Add passenger seats (0 if none).';
  if (services.includes('passenger') && (v.seats as number) < 1) return 'Passenger rides need at least 1 passenger seat.';
  if (services.includes('passenger') && (v.seats as number) > MAX_PASSENGER_SEATS) {
    return `Passenger rides are limited to ${MAX_PASSENGER_SEATS} passenger seats (the taxi/private hire limit), not counting you.`;
  }
  if (services.includes('commercial') || services.includes('packers_movers')) {
    if (!numIn(v.loadCapacityKg, 1, VEHICLE_LIMITS.loadKgMax)) return 'Add load capacity in kg for commercial / moving work.';
    if (!numIn(v.loadVolumeM3, 0.1, VEHICLE_LIMITS.loadM3Max)) return 'Add load volume in cubic metres (m³). Small van ≈3, Luton ≈18.';
  }
  if (services.includes('packers_movers') && !isOneOf(HOUSE_SIZES, v.houseSize)) {
    return 'For packers & movers, choose the biggest home you can move in one load.';
  }
  if (!numIn(v.maxDistanceMiles, 1, VEHICLE_LIMITS.maxDistanceMilesMax)) return 'How far can you go? Add your maximum distance in miles.';
  if (!numIn(v.maxHours, 0.5, VEHICLE_LIMITS.maxHoursMax)) return 'How long can you ride for one job? Add maximum hours.';
  if (!numIn(v.pricePerMilePence, VEHICLE_LIMITS.pricePerMilePenceMin, VEHICLE_LIMITS.pricePerMilePenceMax)) {
    return 'Add your charge per mile, e.g. £1.80.';
  }
  return null;
}

/** The exact map written to Firestore: trimmed, empty optionals omitted. */
export function cleanVehicle(input: VehicleProfile): VehicleProfile {
  const parsed = parseVehicle(input);
  if (!parsed) throw new Error('Vehicle is incomplete');
  return parsed;
}

export const formatPerMile = (pence: number) => `£${(pence / 100).toFixed(2)}/mile`;

/**
 * Customer price for one trip, from the driver's own per-mile charge.
 * This is the amount shown before booking/payment; the payment flow
 * (PR #123) charges fareEstimatePence, so integration is: set
 * fareEstimatePence = quoteForTrip(driverVehicle, miles, service).pence
 * when a driver-specific price is confirmed. See docs/VEHICLE_PROFILE.md.
 */
export function quoteForTrip(
  vehicle: VehicleProfile,
  miles: number,
  service: VehicleService = 'passenger',
): { pence: number; problem: string | null } {
  if (!vehicle.services.includes(service)) {
    return { pence: 0, problem: `This driver does not offer ${VEHICLE_SERVICE_LABELS[service].toLowerCase()}.` };
  }
  if (!Number.isFinite(miles) || miles <= 0) return { pence: 0, problem: 'We could not work out the distance.' };
  if (miles > vehicle.maxDistanceMiles) {
    return { pence: 0, problem: `This driver goes up to ${vehicle.maxDistanceMiles} miles; this trip is about ${Math.round(miles)} miles.` };
  }
  return { pence: Math.round(vehicle.pricePerMilePence * miles), problem: null };
}

/** One line a customer can read, e.g. "Ford Transit · Large van · 4-wheeler · 3 seats · £1.80/mile". */
export function vehicleSummary(vehicle: VehicleProfile): string {
  const typeLabel = vehicle.type === 'other' && vehicle.detail
    ? vehicle.detail
    : VEHICLE_TYPE_LABELS[vehicle.type].toLowerCase();
  const parts = [
    vehicle.makeModel,
    `${VEHICLE_SIZE_LABELS[vehicle.size]} ${typeLabel}`,
    VEHICLE_WHEEL_LABELS[vehicle.wheels],
    vehicle.seats > 0 ? `${vehicle.seats} passenger seat${vehicle.seats === 1 ? '' : 's'}` : undefined,
    vehicle.loadCapacityKg ? `${vehicle.loadCapacityKg}kg` : undefined,
    vehicle.loadVolumeM3 ? `${vehicle.loadVolumeM3}m³` : undefined,
    vehicle.houseSize ? `moves up to ${HOUSE_SIZE_LABELS[vehicle.houseSize]}` : undefined,
    formatPerMile(vehicle.pricePerMilePence),
  ].filter(Boolean);
  return parts.join(' · ');
}

export function vehicleServicesLine(vehicle: VehicleProfile): string {
  return vehicle.services.map((s) => VEHICLE_SERVICE_LABELS[s]).join(' · ');
}

/** Registration as stored: upper case, single spaces, or null when unusable. */
export function normaliseRegistration(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  return /^[A-Z0-9][A-Z0-9 -]{1,14}$/.test(cleaned) ? cleaned : null;
}

/** The most of a plate anyone sees in the app: "••• XYZ". */
export function maskRegistration(registration: string | null | undefined): string | null {
  if (!registration) return null;
  const compact = registration.replace(/[^A-Za-z0-9]/g, '');
  if (!compact) return null;
  return compact.length <= 3 ? '•••' : `••• ${compact.slice(-3).toUpperCase()}`;
}

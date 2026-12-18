import { describe, expect, it } from 'vitest';
import {
  cleanVehicle, hasCompleteVehicle, maskRegistration, normaliseRegistration,
  licenceCategoryOkForVehicle, parseVehicle, quoteForTrip, vehicleProblem, vehicleSummary,
  MAX_PASSENGER_SEATS, type VehicleProfile,
} from './model';

export const luton: VehicleProfile = {
  size: 'large', type: 'luton_van', wheels: '4', makeModel: 'Ford Transit Luton',
  photoUrl: 'https://example.com/van.jpg', licenceCategory: 'B',
  services: ['commercial', 'packers_movers'], seats: 2,
  loadCapacityKg: 1000, loadVolumeM3: 18, houseSize: 'two_bed',
  maxDistanceMiles: 100, maxHours: 8, pricePerMilePence: 180,
};
const tanker: VehicleProfile = {
  size: 'extra_large', type: 'tanker_lorry', wheels: '6', makeModel: 'Scania P280',
  photoUrl: 'https://example.com/tanker.jpg', licenceCategory: 'C',
  services: ['commercial'], seats: 1, loadCapacityKg: 12000, loadVolumeM3: 20,
  maxDistanceMiles: 200, maxHours: 10, pricePerMilePence: 350,
};

describe('parseVehicle', () => {
  it('accepts a complete commercial / packers & movers vehicle', () => {
    expect(parseVehicle(luton)).toEqual(luton);
    expect(parseVehicle(tanker)).toEqual(tanker);
    expect(hasCompleteVehicle({ vehicle: luton })).toBe(true);
  });

  it('treats legacy profiles without a vehicle as incomplete, not an error', () => {
    expect(parseVehicle(undefined)).toBeNull();
    expect(hasCompleteVehicle({})).toBe(false);
    expect(hasCompleteVehicle(null)).toBe(false);
    // The narrower first version (size/type/wheels only) is no longer complete.
    expect(parseVehicle({ size: 'large', type: 'tanker_lorry', wheels: '6' })).toBeNull();
  });

  it('requires photo, make/model, licence category, services and per-mile price', () => {
    for (const key of ['photoUrl', 'makeModel', 'licenceCategory', 'services', 'pricePerMilePence', 'maxDistanceMiles', 'maxHours', 'seats'] as const) {
      const bad = { ...luton } as Record<string, unknown>;
      delete bad[key];
      expect(parseVehicle(bad), key).toBeNull();
    }
    expect(parseVehicle({ ...luton, photoUrl: 'http://x/y.jpg' })).toBeNull();
    expect(parseVehicle({ ...luton, licenceCategory: 'Z' })).toBeNull();
    expect(parseVehicle({ ...luton, services: ['passenger', 'passenger'] })).toBeNull();
    expect(parseVehicle({ ...luton, pricePerMilePence: 5 })).toBeNull();
  });

  it('requires seats for passenger work and load/house-size for movers', () => {
    expect(parseVehicle({ ...luton, services: ['passenger'], seats: 0 })).toBeNull();
    const noLoad = { ...luton } as Record<string, unknown>;
    delete noLoad.loadCapacityKg;
    expect(parseVehicle(noLoad)).toBeNull();
    const noHouse = { ...luton } as Record<string, unknown>;
    delete noHouse.houseSize;
    expect(parseVehicle(noHouse)).toBeNull();
    // A passenger-only car needs no load figures.
    expect(parseVehicle({
      size: 'medium', type: 'car', wheels: '4', makeModel: 'Toyota Prius',
      photoUrl: 'https://example.com/car.jpg', licenceCategory: 'B',
      services: ['passenger'], seats: 4, maxDistanceMiles: 50, maxHours: 6, pricePerMilePence: 150,
    })).not.toBeNull();
  });

  it('never carries a registration plate in the public vehicle map', () => {
    const parsed = parseVehicle({ ...luton, registration: 'AB12 CDE' });
    expect(parsed).toEqual(luton);
    expect(parsed).not.toHaveProperty('registration');
  });
});

describe('passenger seats cap and licence-category sanity', () => {
  const car = {
    size: 'medium', type: 'car', wheels: '4', makeModel: 'Toyota Prius',
    photoUrl: 'https://example.com/car.jpg', licenceCategory: 'B',
    services: ['passenger'], seats: 4, maxDistanceMiles: 50, maxHours: 6, pricePerMilePence: 150,
  } as const;

  it('caps passenger work at 8 passenger seats', () => {
    expect(MAX_PASSENGER_SEATS).toBe(8);
    expect(parseVehicle({ ...car, seats: 8 })).not.toBeNull();
    expect(parseVehicle({ ...car, seats: 9 })).toBeNull();
    expect(vehicleProblem({ ...car, seats: 9 })).toMatch(/limited to 8 passenger seats/);
    // The cap is on passenger work; a commercial-only vehicle may record more crew seats.
    expect(parseVehicle({ ...luton, seats: 9 })).not.toBeNull();
  });

  it('requires the licence category to fit the vehicle kind', () => {
    // motorcycle AM/A only
    expect(licenceCategoryOkForVehicle('motorcycle', 'AM')).toBe(true);
    expect(licenceCategoryOkForVehicle('motorcycle', 'A')).toBe(true);
    expect(licenceCategoryOkForVehicle('motorcycle', 'B')).toBe(false);
    // car/van B or higher
    for (const t of ['car', 'van', 'luton_van', 'pickup'] as const) {
      expect(licenceCategoryOkForVehicle(t, 'B'), t).toBe(true);
      expect(licenceCategoryOkForVehicle(t, 'C'), t).toBe(true);
      expect(licenceCategoryOkForVehicle(t, 'A'), t).toBe(false);
      expect(licenceCategoryOkForVehicle(t, 'AM'), t).toBe(false);
    }
    // minibus D1/D, bus D, truck/tanker C1/C
    expect(licenceCategoryOkForVehicle('minibus', 'D1')).toBe(true);
    expect(licenceCategoryOkForVehicle('minibus', 'D')).toBe(true);
    expect(licenceCategoryOkForVehicle('minibus', 'B')).toBe(false);
    expect(licenceCategoryOkForVehicle('bus', 'D')).toBe(true);
    expect(licenceCategoryOkForVehicle('bus', 'D1')).toBe(false);
    for (const t of ['truck_lorry', 'tanker_lorry'] as const) {
      expect(licenceCategoryOkForVehicle(t, 'C1'), t).toBe(true);
      expect(licenceCategoryOkForVehicle(t, 'C'), t).toBe(true);
      expect(licenceCategoryOkForVehicle(t, 'B'), t).toBe(false);
    }
    expect(licenceCategoryOkForVehicle('other', 'B')).toBe(true);
    expect(licenceCategoryOkForVehicle('car', 'Z')).toBe(false);
  });

  it('rejects mismatched vehicles in parseVehicle and explains in vehicleProblem', () => {
    expect(parseVehicle({ ...car, licenceCategory: 'A' })).toBeNull();
    expect(parseVehicle({ ...tanker, licenceCategory: 'B' })).toBeNull();
    expect(parseVehicle({ ...luton, licenceCategory: 'A2' })).toBeNull();
    expect(vehicleProblem({ ...car, licenceCategory: 'A' })).toMatch(/does not cover a car.*category B or C1 or C or D1 or D/);
    expect(vehicleProblem({ ...tanker, licenceCategory: 'B' })).toMatch(/does not cover a tanker lorry.*category C1 or C/);
    expect(parseVehicle({
      ...car, type: 'minibus', licenceCategory: 'D1', seats: 8,
    })).not.toBeNull();
    expect(parseVehicle({
      ...car, type: 'motorcycle', wheels: '2', licenceCategory: 'A', seats: 1,
    })).not.toBeNull();
  });
});

describe('vehicleProblem / cleanVehicle', () => {
  it('asks for each missing piece in plain words', () => {
    expect(vehicleProblem({})).toMatch(/size/);
    expect(vehicleProblem({ size: 'large', type: 'van', wheels: '4' })).toMatch(/make and model/);
    expect(vehicleProblem({ ...luton, photoUrl: '' })).toMatch(/photo/);
    expect(vehicleProblem({ ...luton, services: [] })).toMatch(/passenger rides, commercial, packers/);
    expect(vehicleProblem({ ...luton, loadVolumeM3: undefined })).toMatch(/cubic metres/);
    expect(vehicleProblem(luton)).toBeNull();
  });
  it('round-trips a complete vehicle', () => {
    expect(cleanVehicle(luton)).toEqual(luton);
  });
});

describe('quoteForTrip: customer price from driver per-mile', () => {
  it('multiplies per-mile by miles, in whole pence', () => {
    expect(quoteForTrip(luton, 10, 'packers_movers')).toEqual({ pence: 1800, problem: null });
    expect(quoteForTrip(luton, 7.5, 'commercial').pence).toBe(1350);
  });
  it('refuses services the driver does not offer and trips beyond their range', () => {
    expect(quoteForTrip(luton, 10, 'passenger').problem).toMatch(/does not offer/);
    expect(quoteForTrip(luton, 101, 'commercial').problem).toMatch(/up to 100 miles/);
    expect(quoteForTrip(luton, 0, 'commercial').problem).toMatch(/distance/);
  });
});

describe('vehicleSummary', () => {
  it('reads as one line for the customer', () => {
    expect(vehicleSummary(luton)).toContain('Ford Transit Luton');
    expect(vehicleSummary(luton)).toContain('1000kg');
    expect(vehicleSummary(luton)).toContain('18m³');
    expect(vehicleSummary(luton)).toContain('£1.80/mile');
    expect(vehicleSummary(tanker)).toContain('6-wheeler');
  });
});

describe('registration plate privacy', () => {
  it('normalises and masks', () => {
    expect(normaliseRegistration(' ab12  cde ')).toBe('AB12 CDE');
    expect(normaliseRegistration('!!')).toBeNull();
    expect(maskRegistration('AB12 CDE')).toBe('••• CDE');
    expect(maskRegistration(undefined)).toBeNull();
  });
});

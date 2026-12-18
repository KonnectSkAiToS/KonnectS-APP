import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/firebase', () => ({ db: {} }));

const { parsePublicProfile, publicProfileFields, publicProfileIsStale } = await import('./publicProfile');

const ALLOWED = [
  'uid', 'username', 'fullName', 'avatarUrl', 'workerType', 'skills', 'hourlyRate',
  'availabilityStatus', 'bio', 'location', 'isWorker', 'isWorkerMode', 'rating', 'reviewCount',
  'verificationStatus', 'isPremiumWorker', 'featured', 'updatedAt', 'vehicle',
];

describe('publicProfileFields', () => {
  const base = { username: 'wanda', isWorker: true, rating: 4.8, reviewCount: 12, verificationStatus: 'verified' as const };

  it('only writes keys the public_profiles rule allows', () => {
    const fields = publicProfileFields('w1', { ...base, fullName: 'Wanda W', workerType: 'plumber' as never, hourlyRate: 45, photoURL: 'https://x/p.jpg' });
    for (const key of Object.keys(fields)) expect(ALLOWED).toContain(key);
    expect(fields).toMatchObject({ uid: 'w1', fullName: 'Wanda W', rating: 4.8, reviewCount: 12, verificationStatus: 'verified', avatarUrl: 'https://x/p.jpg', hourlyRate: 45 });
  });

  it('copies trust fields as they are, defaulting to empty values', () => {
    const fields = publicProfileFields('u1', { username: 'cora', isWorker: false });
    expect(fields).toMatchObject({ fullName: 'cora', rating: 0, reviewCount: 0, verificationStatus: '', isPremiumWorker: false, featured: false });
  });

  it('mirrors the public-safe vehicle and never a registration plate', () => {
    const vehicle = {
      size: 'large', type: 'luton_van', wheels: '4', makeModel: 'Ford Transit Luton',
      photoUrl: 'https://example.com/van.jpg', licenceCategory: 'B',
      services: ['packers_movers'], seats: 2, loadCapacityKg: 1000, loadVolumeM3: 18,
      houseSize: 'two_bed', maxDistanceMiles: 100, maxHours: 8, pricePerMilePence: 180,
    } as const;
    const fields = publicProfileFields('w1', { ...base, vehicle, vehicleRegistration: 'AB12 CDE' } as never);
    expect(fields.vehicle).toEqual(vehicle);
    expect(fields).not.toHaveProperty('vehicleRegistration');
    expect(publicProfileFields('w1', base)).not.toHaveProperty('vehicle');
    expect(parsePublicProfile('w1', { username: 'w', vehicle })).toMatchObject({ vehicle });
    expect(parsePublicProfile('w1', { username: 'w' })).toMatchObject({ vehicle: null });
    expect(publicProfileIsStale({ ...fields, vehicle: { size: 'small', type: 'car', wheels: '4' } }, fields)).toBe(true);
    expect(publicProfileIsStale({ ...fields }, fields)).toBe(false);
  });

  it('publishes an hourly rate only for workers with a real rate', () => {
    expect(publicProfileFields('u1', { username: 'c', isWorker: false, hourlyRate: 30 })).not.toHaveProperty('hourlyRate');
    expect(publicProfileFields('u1', { ...base, hourlyRate: 0 })).not.toHaveProperty('hourlyRate');
    expect(publicProfileFields('u1', { ...base, hourlyRate: Number.NaN })).not.toHaveProperty('hourlyRate');
  });
});

describe('parsePublicProfile', () => {
  it('reads the safe fields and derives verified', () => {
    expect(parsePublicProfile('w1', { username: 'wanda', fullName: ' Wanda ', verificationStatus: 'verified', rating: 4.5, reviewCount: 3, isWorker: true }))
      .toMatchObject({ fullName: 'Wanda', verified: true, rating: 4.5, reviewCount: 3, isWorker: true, avatarUrl: null, hourlyRate: null });
  });
  it('treats anything but "verified" as not verified and junk numbers as 0', () => {
    expect(parsePublicProfile('w1', { username: 'w', verificationStatus: 'pending', rating: 'x' })).toMatchObject({ verified: false, rating: 0 });
  });
  it('returns null without any name', () => {
    expect(parsePublicProfile('w1', {})).toBeNull();
    expect(parsePublicProfile('w1', null)).toBeNull();
  });
});

describe('publicProfileIsStale', () => {
  const fields = publicProfileFields('u1', { username: 'wanda', fullName: 'Wanda W', isWorker: true, hourlyRate: 30 });

  it('is stale when there is no mirror yet', () => {
    expect(publicProfileIsStale(null, fields)).toBe(true);
  });

  it('is fresh when every field matches, ignoring updatedAt', () => {
    expect(publicProfileIsStale({ ...fields, updatedAt: 'x' }, fields)).toBe(false);
  });

  it('is stale when a field changed', () => {
    expect(publicProfileIsStale({ ...fields, fullName: 'Old name' }, fields)).toBe(true);
  });

  it('is stale when the mirror still has a rate or photo the profile dropped', () => {
    const noRate = publicProfileFields('u1', { username: 'wanda', fullName: 'Wanda W', isWorker: true });
    expect(publicProfileIsStale({ ...noRate, hourlyRate: 30 }, noRate)).toBe(true);
    expect(publicProfileIsStale({ ...noRate, avatarUrl: 'https://x/y.png' }, noRate)).toBe(true);
  });
});

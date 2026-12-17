import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/firebase', () => ({ db: {} }));

const { parsePublicProfile, publicProfileFields } = await import('./publicProfile');

const ALLOWED = [
  'uid', 'username', 'fullName', 'avatarUrl', 'workerType', 'skills', 'hourlyRate',
  'availabilityStatus', 'bio', 'location', 'isWorker', 'isWorkerMode', 'rating', 'reviewCount',
  'verificationStatus', 'isPremiumWorker', 'featured', 'updatedAt',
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

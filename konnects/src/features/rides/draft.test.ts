import { describe, expect, it } from 'vitest';
import { EMPTY_DRAFT, parseDraft } from './draft';

describe('ride draft', () => {
  it('round-trips a saved draft', () => {
    const draft = {
      pickup: '12 High Street',
      destination: "King's Cross",
      pickupPlace: { lat: 51.53, lng: -0.14, label: '12 High Street, Camden' },
      destinationPlace: null,
      vehicleClass: 'xl' as const,
      serviceType: 'packers_movers' as const,
    };
    expect(parseDraft(JSON.stringify(draft))).toEqual(draft);
  });

  it('treats missing or broken data as empty', () => {
    expect(parseDraft(null)).toEqual(EMPTY_DRAFT);
    expect(parseDraft('{not json')).toEqual(EMPTY_DRAFT);
    expect(parseDraft('"text"')).toEqual(EMPTY_DRAFT);
  });

  it('drops bad fields and keeps the rest', () => {
    const parsed = parseDraft(JSON.stringify({
      pickup: 42,
      destination: 'Camden',
      pickupPlace: { lat: 200, lng: 0, label: 'Nowhere' },
      destinationPlace: { lat: '51', lng: 0 },
      vehicleClass: 'limo',
    }));
    expect(parsed).toEqual({ ...EMPTY_DRAFT, destination: 'Camden' });
  });
});

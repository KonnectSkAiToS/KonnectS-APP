import { describe, expect, it } from 'vitest';
import { addressLabel, shortPlaceName, toPlace } from './geocode';

describe('place names', () => {
  it('shortens long Nominatim names', () => {
    expect(shortPlaceName("King's Cross, London Borough of Camden, London, Greater London, England, N1C 4AX, United Kingdom"))
      .toBe("King's Cross, London Borough of Camden, London");
  });

  it('builds a street, area and postcode label', () => {
    expect(addressLabel({ house_number: '12', road: 'High Street', suburb: 'Camden', postcode: 'NW1 7JE' }))
      .toBe('12 High Street, Camden, NW1 7JE');
    expect(addressLabel({ road: 'Euston Road', city: 'London' })).toBe('Euston Road, London');
    expect(addressLabel({})).toBeNull();
    expect(addressLabel(undefined)).toBeNull();
  });

  it('reads a result into a place, preferring the structured address', () => {
    expect(toPlace({ lat: '51.53', lon: '-0.12', display_name: 'A, B, C, D', address: { road: 'Euston Road', postcode: 'NW1 2RT' } }))
      .toEqual({ lat: 51.53, lng: -0.12, label: 'Euston Road, NW1 2RT' });
    expect(toPlace({ lat: '51.53', lon: '-0.12', display_name: 'A, B, C, D' })?.label).toBe('A, B, C');
    expect(toPlace({ lat: '51.53', lon: '-0.12' })?.label).toBe('51.53000, -0.12000');
  });

  it('rejects results without coordinates', () => {
    expect(toPlace(undefined)).toBeNull();
    expect(toPlace({ lat: 'x', lon: '1' })).toBeNull();
    expect(toPlace('London')).toBeNull();
  });
});

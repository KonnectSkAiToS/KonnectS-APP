import { describe, expect, it } from 'vitest';
import { viewbox } from './stores';

describe('viewbox', () => {
  it('is left,top,right,bottom around the point', () => {
    expect(viewbox({ lat: 51.5, lng: -0.1 }, 0.05)).toBe('-0.15000,51.55000,-0.05000,51.45000');
  });
});

import { describe, expect, it } from 'vitest';
import { restrictedItemMatch, restrictedItemProblem } from './restrictedItems';

describe('restrictedItems', () => {
  it('catches age-restricted and prohibited goods', () => {
    expect(restrictedItemMatch('Bottle of wine, unopened')?.category).toBe('alcohol');
    expect(restrictedItemMatch('Lost Mary vapes x10')?.category).toBe('tobacco');
    expect(restrictedItemMatch('Kitchen knife set')?.category).toBe('weapons');
    expect(restrictedItemMatch('Air-rifle with scope')?.category).toBe('weapons');
    expect(restrictedItemMatch('', 'leftover codeine tablets')?.category).toBe('drugs');
    expect(restrictedItemMatch('Box of FIREWORKS')?.category).toBe('other');
  });

  it('leaves everyday items alone', () => {
    for (const ok of ['Ginger biscuits', 'Wine glasses x6', 'Glue gun', 'Weed killer', 'Bladeless fan', 'Pistachio nuts', 'Ginormous teddy']) {
      expect(restrictedItemMatch(ok), ok).toBeNull();
    }
    expect(restrictedItemProblem('Oak dining table')).toBeNull();
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { loadExperienceYears, loadServicesOffered, loadWorkHistory, portfolioKey, savePortfolio } from './portfolioStore';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
});

describe('portfolioStore', () => {
  it('starts a new worker empty, never with made-up entries', () => {
    expect(loadWorkHistory('priya', undefined)).toEqual([]);
    expect(loadServicesOffered('priya', [])).toEqual([]);
    expect(loadExperienceYears('priya')).toBe('0');
  });

  it("uses the profile's history and the given services until the worker edits them", () => {
    const entry = { title: 'Plumber', employer: 'Self-employed', duration: '5 years', details: '' };
    expect(loadWorkHistory('priya', [entry, { title: 1 }])).toEqual([entry]);
    expect(loadServicesOffered('priya', ['Plumber'])).toEqual(['Plumber']);
  });

  it('keeps each account separate on a shared device', () => {
    savePortfolio('services', 'priya', ['Plumber']);
    savePortfolio('years', 'priya', '7');
    expect(loadServicesOffered('priya', [])).toEqual(['Plumber']);
    expect(loadExperienceYears('priya')).toBe('7');
    expect(loadServicesOffered('tom', ['Electrician'])).toEqual(['Electrician']);
    expect(loadExperienceYears('tom')).toBe('0');
    expect(portfolioKey('services', 'tom')).not.toBe(portfolioKey('services', 'priya'));
  });
});

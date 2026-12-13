import { describe, expect, it } from 'vitest';
import { parseVoiceIntent, requiredRole } from './voiceIntents';

describe('parseVoiceIntent', () => {
  const cases: Array<[string, unknown]> = [
    ['book a ride to Camden Town', { kind: 'book_ride', destination: 'Camden Town' }],
    ['KonnectS get me a taxi to Kings Cross please', { kind: 'book_ride', destination: 'Kings Cross' }],
    ['take me to the British Museum', { kind: 'book_ride', destination: 'British Museum' }],
    ['I need a cab', { kind: 'book_ride', destination: '' }],
    ['book a plumber', { kind: 'book_service', term: 'plumber' }],
    ['can you find me a cleaner for tomorrow', { kind: 'book_service', term: 'cleaner' }],
    ['I need someone to fix my boiler', { kind: 'book_service', term: 'boiler' }],
    ['fix my washing machine', { kind: 'book_service', term: 'washing machine repair' }],
    ['hire a dog walker', { kind: 'book_service', term: 'dog walker' }],
    ['buy a sofa', { kind: 'buy', term: 'sofa' }],
    ["I'm looking for a second hand bike", { kind: 'buy', term: 'bike' }],
    ['sell my bike', { kind: 'sell', term: 'bike' }],
    ['create a listing', { kind: 'sell', term: '' }],
    ['offer my gardening services', { kind: 'offer_service', term: 'gardening' }],
    ['offer rides', { kind: 'offer_ride' }],
    ['post a reel', { kind: 'post' }],
    ['go to the marketplace', { kind: 'navigate', tab: 'marketplace' }],
    ['open my profile', { kind: 'navigate', tab: 'profile' }],
    ['home', { kind: 'navigate', tab: 'home' }],
    ['show my pending rides', { kind: 'my_rides' }],
    ['contact support', { kind: 'support' }],
    ['emergency', { kind: 'sos' }],
    ['cancel', { kind: 'stop' }],
    ['what can you do', { kind: 'help' }],
    ['', { kind: 'help' }],
  ];

  it.each(cases)('%s', (said, expected) => {
    expect(parseVoiceIntent(said)).toEqual(expected);
  });

  it('keeps unknown phrases so the UI can say what it heard', () => {
    expect(parseVoiceIntent('tell me a joke')).toEqual({ kind: 'unknown', text: 'tell me a joke' });
  });
});

describe('requiredRole', () => {
  it('lets anyone explore, users buy and book, and workers sell and offer', () => {
    expect(requiredRole({ kind: 'navigate', tab: 'home' })).toBe('anyone');
    expect(requiredRole({ kind: 'book_ride', destination: 'X' })).toBe('user');
    expect(requiredRole({ kind: 'buy', term: 'x' })).toBe('user');
    expect(requiredRole({ kind: 'sell', term: 'x' })).toBe('worker');
    expect(requiredRole({ kind: 'offer_ride' })).toBe('worker');
  });
});

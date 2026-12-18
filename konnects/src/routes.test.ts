import { describe, expect, it } from 'vitest';
import {
  adminPath,
  authPath,
  chatPath,
  isKnownPath,
  marketplacePath,
  parseMarketplacePath,
  type MarketplaceRoute,
  pathForTab,
  parseAdminPath,
  parseAuthPath,
  parseChatPath,
  parseProfilePath,
  profilePath,
  parseShowcasePath,
  servicesModeForPath,
  servicesPath,
  showcasePath,
  type ShowcaseRoute,
  tabForPath,
  APP_TABS,
  PROFILE_VIEWS,
  SETTINGS_SECTIONS,
} from './routes';

describe('tabs', () => {
  it('maps every tab to a path and back', () => {
    for (const tab of APP_TABS) expect(tabForPath(pathForTab(tab))).toBe(tab);
  });
  it('treats / as home, and /home as unknown', () => {
    expect(tabForPath('/')).toBe('home');
    expect(pathForTab('home')).toBe('/');
    expect(tabForPath('/home')).toBeNull();
  });
  it('ignores case and trailing slashes', () => {
    expect(tabForPath('/Marketplace/')).toBe('marketplace');
  });
  it('gives no tab to overlays and unknown paths', () => {
    expect(tabForPath('/chat')).toBeNull();
    expect(tabForPath('/admin')).toBeNull();
    expect(tabForPath('/nope')).toBeNull();
  });
  it('keeps profile sub-pages on the profile tab', () => {
    expect(tabForPath('/profile/saved')).toBe('profile');
  });
});

describe('services', () => {
  it('defaults to the portfolio and uses /services/browse for browsing', () => {
    expect(servicesModeForPath('/services')).toBe('portfolio');
    expect(servicesModeForPath('/services/browse')).toBe('book');
    expect(servicesPath('book')).toBe('/services/browse');
    expect(servicesPath('portfolio')).toBe('/services');
  });
});

describe('showcase', () => {
  const routes: ShowcaseRoute[] = [
    { view: 'browse' },
    { view: 'item', itemId: 'abc123' },
    { view: 'worker', workerId: 'Uid_0-9' },
    { view: 'mine' },
    { view: 'saved' },
    { view: 'requests' },
    { view: 'job-photos' },
  ];
  it('round-trips every screen and keeps the Showcase tab active', () => {
    for (const route of routes) {
      const path = showcasePath(route);
      expect(parseShowcasePath(path)).toEqual(route);
      expect(tabForPath(path)).toBe('showcase');
      expect(isKnownPath(path)).toBe(true);
    }
  });
  it('rejects unknown screens, missing or unsafe IDs and extra segments', () => {
    for (const path of ['/showcase/reels', '/showcase/item', '/showcase/item/a/b', '/showcase/worker/a.b', '/showcase/mine/x', '/showcase/item/%2F..']) {
      expect(parseShowcasePath(path)).toBeNull();
      expect(isKnownPath(path)).toBe(false);
    }
  });
  it('is not a Showcase path outside /showcase', () => {
    expect(parseShowcasePath('/marketplace')).toBeNull();
  });
  it('accepts case-insensitive screen names', () => {
    expect(parseShowcasePath('/Showcase/MINE/')).toEqual({ view: 'mine' });
  });
});

describe('marketplace', () => {
  it('round-trips every screen', () => {
    const routes: MarketplaceRoute[] = [
      { view: 'browse' }, { view: 'saved' }, { view: 'mine' }, { view: 'bag' }, { view: 'item', itemId: 'abc_123-X' },
    ];
    for (const route of routes) {
      expect(parseMarketplacePath(marketplacePath(route))).toEqual(route);
      expect(isKnownPath(marketplacePath(route))).toBe(true);
    }
  });
  it('rejects unknown screens and bad ids', () => {
    for (const path of ['/marketplace/x', '/marketplace/item', '/marketplace/item/a.b', '/marketplace/saved/x', '/marketplace/item/a/b']) {
      expect(parseMarketplacePath(path)).toBeNull();
      expect(isKnownPath(path)).toBe(false);
    }
  });
  it('keeps the id as written and the tab as marketplace', () => {
    expect(parseMarketplacePath('/Marketplace/ITEM/AbC')).toEqual({ view: 'item', itemId: 'AbC' });
    expect(tabForPath('/marketplace/item/abc')).toBe('marketplace');
    expect(parseMarketplacePath('/showcase')).toBeNull();
  });
});

describe('profile', () => {
  it('round-trips every profile view and settings section', () => {
    for (const view of PROFILE_VIEWS) {
      expect(parseProfilePath(profilePath(view)).view).toBe(view);
    }
    for (const section of SETTINGS_SECTIONS) {
      expect(parseProfilePath(profilePath('settings', section))).toEqual({ view: 'settings', section });
    }
  });
  it('uses hyphens in the address bar', () => {
    expect(profilePath('worker_setup')).toBe('/profile/worker-setup');
    expect(profilePath('settings', 'codebase_pdf')).toBe('/profile/settings/codebase-pdf');
  });
  it('falls back to the menu and the first settings section', () => {
    expect(parseProfilePath('/profile')).toEqual({ view: 'main', section: 'profile' });
    expect(parseProfilePath('/profile/bogus')).toEqual({ view: 'main', section: 'profile' });
    expect(parseProfilePath('/profile/settings/bogus').section).toBe('profile');
    expect(profilePath('settings')).toBe('/profile/settings');
  });
});

describe('chat', () => {
  it('parses inbox and conversation paths', () => {
    expect(parseChatPath('/chat')).toEqual({ recipientId: null });
    expect(parseChatPath('/chat/abc123')).toEqual({ recipientId: 'abc123' });
    expect(parseChatPath('/marketplace')).toBeNull();
  });
  it('builds paths and escapes ids', () => {
    expect(chatPath(null)).toBe('/chat');
    expect(chatPath('abc')).toBe('/chat/abc');
    expect(parseChatPath(chatPath('a/b c'))).toEqual({ recipientId: 'a/b c' });
  });
});

describe('admin', () => {
  it('parses and builds paths', () => {
    expect(parseAdminPath('/admin')).toEqual({ tab: null });
    expect(parseAdminPath('/admin/Users')).toEqual({ tab: 'users' });
    expect(parseAdminPath('/profile')).toBeNull();
    expect(adminPath('users')).toBe('/admin/users');
    expect(adminPath('overview')).toBe('/admin');
    expect(adminPath()).toBe('/admin');
  });
});

describe('auth overlay', () => {
  it('recognises /login and /signup only', () => {
    expect(parseAuthPath('/login')).toBe('login');
    expect(parseAuthPath('/signup/')).toBe('signup');
    expect(parseAuthPath('/login/extra')).toBeNull();
    expect(parseAuthPath('/')).toBeNull();
    expect(authPath('signup')).toBe('/signup');
  });
});

describe('isKnownPath', () => {
  it.each(['/', '/marketplace', '/services/browse', '/profile', '/profile/saved', '/profile/settings/security', '/chat', '/chat/u1', '/admin/users', '/login', '/signup'])(
    'accepts %s',
    (p) => expect(isKnownPath(p)).toBe(true),
  );
  it.each(['/home', '/nope', '/marketplace/x', '/services/other', '/profile/bogus', '/profile/saved/x', '/profile/settings/bogus', '/chat/a/b', '/login/x'])(
    'rejects %s',
    (p) => expect(isKnownPath(p)).toBe(false),
  );
});

describe('rides paths', () => {
  it('parses rides, Shop & Drop and one errand', async () => {
    const { parseRidesPath, ridesPath, isKnownPath } = await import('./routes');
    expect(parseRidesPath('/rides')).toEqual({ view: 'rides' });
    expect(parseRidesPath('/rides/shop')).toEqual({ view: 'shop' });
    expect(parseRidesPath('/rides/shop/abc_123')).toEqual({ view: 'errand', id: 'abc_123' });
    expect(parseRidesPath('/rides/other')).toBeNull();
    expect(parseRidesPath('/rides/shop/a/b')).toBeNull();
    expect(ridesPath({ view: 'errand', id: 'abc' })).toBe('/rides/shop/abc');
    expect(isKnownPath('/rides/shop/abc')).toBe(true);
    expect(isKnownPath('/rides/nope')).toBe(false);
  });
});

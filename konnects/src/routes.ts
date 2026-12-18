/**
 * URL map for the whole app. Pure functions only (no React), so they are easy to test.
 *
 *   /                         Home
 *   /rides /workspace
 *   /rides/shop               Shop & Drop errands, /rides/shop/<id> = one errand order
 *   /marketplace              Listings (?q=sofa searches), /marketplace/item/<id> = one listing
 *   /marketplace/saved        Saved listings, /marketplace/mine = the seller's own, /marketplace/bag = the bag
 *   /showcase                 Local work grid (?trade=plumbing filters by trade)
 *   /showcase/item/<id>       One piece of work, /showcase/worker/<uid> = a worker's portfolio
 *   /showcase/mine            The signed-in worker's own portfolio, /showcase/saved = saved workers
 *   /showcase/requests        The customer's quote requests
 *   /showcase/job-photos      Photos workers posted of the customer's jobs: approve, decline, remove
 *   /services                 Services (workers see "My portfolio"), /services/browse = browse pros
 *   /profile                  Profile menu
 *   /profile/<view>           A profile screen, e.g. /profile/saved, /profile/worker-setup
 *   /profile/settings/<part>  A settings section, e.g. /profile/settings/security
 *   /chat                     Inbox, /chat/<uid> = conversation with that person
 *   /admin, /admin/<tab>      Admin panel (admins only)
 *   /login, /signup           Sign-in overlay
 *
 * Anything else is "not found" and the app sends the visitor to Home.
 */
import { APP_TABS, type AppTab } from './features/auth/pendingIntent';

export { APP_TABS };
export type { AppTab };

export const PROFILE_VIEWS = [
  'main',
  'history',
  'receipts',
  'rewards',
  'verification',
  'settings',
  'invite',
  'edit',
  'saved',
  'worker_setup',
  'impact',
  'addresses',
  'appearance',
  'swap_dashboard',
  'financial',
  'systems_dashboard',
  'voice_logs',
] as const;
export type ProfileSubView = (typeof PROFILE_VIEWS)[number];

export const SETTINGS_SECTIONS = [
  'profile',
  'security',
  'notifs',
  'privacy',
  'appearance',
  'content',
  'support',
  'admin',
  'codebase_pdf',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export type AuthRouteMode = 'login' | 'signup';

/** Splits a path into lowercase segments, ignoring empty ones and trailing slashes. */
function segments(pathname: string): string[] {
  return pathname
    .split('/')
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
}

// Screen names use underscores in code and hyphens in the address bar.
const toSlug = (name: string) => name.replace(/_/g, '-');
const fromSlug = (slug: string) => slug.toLowerCase().replace(/-/g, '_');

function isTab(value: string): value is AppTab {
  return (APP_TABS as readonly string[]).includes(value);
}

/** The main tab a path belongs to, or null for overlays (chat, admin, login) and unknown paths. */
export function tabForPath(pathname: string): AppTab | null {
  const [first] = segments(pathname);
  if (first === undefined) return 'home';
  const tab = first.toLowerCase();
  return isTab(tab) && tab !== 'home' ? tab : null;
}

export function pathForTab(tab: AppTab): string {
  return tab === 'home' ? '/' : `/${tab}`;
}

/** Which Services screen a worker sees. Everyone else only has "browse". */
export function servicesModeForPath(pathname: string): 'book' | 'portfolio' {
  const [first, second] = segments(pathname);
  return first?.toLowerCase() === 'services' && second?.toLowerCase() === 'browse' ? 'book' : 'portfolio';
}

export function servicesPath(mode: 'book' | 'portfolio'): string {
  return mode === 'book' ? '/services/browse' : '/services';
}

export function parseProfilePath(pathname: string): { view: ProfileSubView; section: SettingsSection } {
  const [first, second, third] = segments(pathname);
  let view: ProfileSubView = 'main';
  let section: SettingsSection = 'profile';
  if (first?.toLowerCase() === 'profile' && second) {
    const candidate = fromSlug(second);
    if ((PROFILE_VIEWS as readonly string[]).includes(candidate)) view = candidate as ProfileSubView;
    if (view === 'settings' && third) {
      const part = fromSlug(third);
      if ((SETTINGS_SECTIONS as readonly string[]).includes(part)) section = part as SettingsSection;
    }
  }
  return { view, section };
}

export function profilePath(view: ProfileSubView, section?: SettingsSection): string {
  if (view === 'main') return '/profile';
  if (view === 'settings' && section && section !== 'profile') return `/profile/settings/${toSlug(section)}`;
  return `/profile/${toSlug(view)}`;
}

export type ShowcaseRoute =
  | { view: 'browse' }
  | { view: 'item'; itemId: string }
  | { view: 'worker'; workerId: string }
  | { view: 'mine' }
  | { view: 'saved' }
  | { view: 'requests' }
  | { view: 'job-photos' };

/** Firestore document IDs and Firebase UIDs: letters, digits, '_' and '-' only. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** The Showcase screen for a path, or null if the path is not a Showcase path. */
export function parseShowcasePath(pathname: string): ShowcaseRoute | null {
  const [first, second, third, ...rest] = segments(pathname);
  if (first?.toLowerCase() !== 'showcase' || rest.length > 0) return null;
  if (second === undefined) return { view: 'browse' };
  const kind = second.toLowerCase();
  if (third === undefined) {
    if (kind === 'mine') return { view: 'mine' };
    if (kind === 'saved') return { view: 'saved' };
    if (kind === 'requests') return { view: 'requests' };
    if (kind === 'job-photos') return { view: 'job-photos' };
    return null;
  }
  if (!ID_PATTERN.test(third)) return null;
  if (kind === 'item') return { view: 'item', itemId: third };
  if (kind === 'worker') return { view: 'worker', workerId: third };
  return null;
}

export function showcasePath(route: ShowcaseRoute): string {
  switch (route.view) {
    case 'browse': return '/showcase';
    case 'item': return `/showcase/item/${encodeURIComponent(route.itemId)}`;
    case 'worker': return `/showcase/worker/${encodeURIComponent(route.workerId)}`;
    case 'mine': return '/showcase/mine';
    case 'saved': return '/showcase/saved';
    case 'requests': return '/showcase/requests';
    case 'job-photos': return '/showcase/job-photos';
  }
}

export type MarketplaceRoute =
  | { view: 'browse' }
  | { view: 'saved' }
  | { view: 'mine' }
  | { view: 'bag' }
  | { view: 'item'; itemId: string };

/** The Marketplace screen for a path, or null if the path is not a Marketplace path. */
export function parseMarketplacePath(pathname: string): MarketplaceRoute | null {
  const [first, second, third, ...rest] = segments(pathname);
  if (first?.toLowerCase() !== 'marketplace' || rest.length > 0) return null;
  if (second === undefined) return { view: 'browse' };
  const kind = second.toLowerCase();
  if (third === undefined) {
    if (kind === 'saved' || kind === 'mine' || kind === 'bag') return { view: kind };
    return null;
  }
  if (kind === 'item' && ID_PATTERN.test(third)) return { view: 'item', itemId: third };
  return null;
}

export function marketplacePath(route: MarketplaceRoute): string {
  switch (route.view) {
    case 'browse': return '/marketplace';
    case 'item': return `/marketplace/item/${encodeURIComponent(route.itemId)}`;
    default: return `/marketplace/${route.view}`;
  }
}

/** `/chat` is the inbox (recipientId null), `/chat/<uid>` a direct conversation. */
export function parseChatPath(pathname: string): { recipientId: string | null } | null {
  const [first, second] = segments(pathname);
  if (first?.toLowerCase() !== 'chat') return null;
  return { recipientId: second || null };
}

export function chatPath(recipientId: string | null): string {
  return recipientId ? `/chat/${encodeURIComponent(recipientId)}` : '/chat';
}

/** `tab` is the raw segment; the admin panel checks it against its own tab list. */
export function parseAdminPath(pathname: string): { tab: string | null } | null {
  const [first, second] = segments(pathname);
  if (first?.toLowerCase() !== 'admin') return null;
  return { tab: second ? second.toLowerCase() : null };
}

export function adminPath(tab?: string | null): string {
  return tab && tab !== 'overview' ? `/admin/${encodeURIComponent(tab)}` : '/admin';
}

export function parseAuthPath(pathname: string): AuthRouteMode | null {
  const parts = segments(pathname);
  if (parts.length !== 1) return null;
  const first = parts[0].toLowerCase();
  return first === 'login' || first === 'signup' ? first : null;
}

export function authPath(mode: AuthRouteMode): string {
  return `/${mode}`;
}

/** True for every path the app knows how to show. */
export type RidesRoute = { view: 'rides' } | { view: 'shop' } | { view: 'errand'; id: string };

const ERRAND_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The Rides tab's screen, or null when the path is not under /rides or is malformed. */
export function parseRidesPath(pathname: string): RidesRoute | null {
  const parts = segments(pathname);
  if (parts[0]?.toLowerCase() !== 'rides') return null;
  if (parts.length === 1) return { view: 'rides' };
  if (parts[1].toLowerCase() !== 'shop') return null;
  if (parts.length === 2) return { view: 'shop' };
  if (parts.length === 3 && ERRAND_ID.test(parts[2])) return { view: 'errand', id: parts[2] };
  return null;
}

export function ridesPath(route: RidesRoute): string {
  if (route.view === 'rides') return '/rides';
  if (route.view === 'shop') return '/rides/shop';
  return `/rides/shop/${encodeURIComponent(route.id)}`;
}

export function isKnownPath(pathname: string): boolean {
  const parts = segments(pathname);
  if (parts.length === 0) return true;
  const first = parts[0].toLowerCase();
  if (parseAuthPath(pathname) || first === 'admin' || first === 'chat') return parts.length <= 2;
  if (first === 'showcase') return parseShowcasePath(pathname) !== null;
  if (first === 'marketplace') return parseMarketplacePath(pathname) !== null;
  if (first === 'rides') return parseRidesPath(pathname) !== null;
  if (first === 'services') return parts.length === 1 || (parts.length === 2 && parts[1].toLowerCase() === 'browse');
  if (first === 'profile') {
    if (parts.length === 1) return true;
    const view = fromSlug(parts[1]);
    if (!(PROFILE_VIEWS as readonly string[]).includes(view)) return false;
    if (parts.length === 2) return true;
    return view === 'settings' && parts.length === 3 && (SETTINGS_SECTIONS as readonly string[]).includes(fromSlug(parts[2]));
  }
  return isTab(first) && first !== 'home' && parts.length === 1;
}

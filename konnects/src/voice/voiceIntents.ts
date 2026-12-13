/**
 * Turns what someone said after "KonnectS" into one app action.
 *
 * This runs in the browser with no AI service: the live site is static
 * Firebase Hosting, so /api/gemini is not there. The parser is a small set of
 * patterns that pull out the important words ("a ride to Camden", "a plumber",
 * "a sofa") so the app can do the work instead of only switching tabs.
 */

export type VoiceTab = 'home' | 'marketplace' | 'services' | 'rides' | 'profile' | 'showcase';

export type VoiceIntent =
  | { kind: 'navigate'; tab: VoiceTab }
  | { kind: 'book_ride'; destination: string }
  | { kind: 'book_service'; term: string }
  | { kind: 'buy'; term: string }
  | { kind: 'sell'; term: string }
  | { kind: 'offer_service'; term: string }
  | { kind: 'offer_ride' }
  | { kind: 'post' }
  | { kind: 'my_rides' }
  | { kind: 'support' }
  | { kind: 'sos' }
  | { kind: 'help' }
  | { kind: 'stop' }
  | { kind: 'unknown'; text: string };

/** Who may do it. Guests can only explore; users buy and book; workers sell and offer. */
export type VoiceRole = 'anyone' | 'user' | 'worker';

export function requiredRole(intent: VoiceIntent): VoiceRole {
  switch (intent.kind) {
    case 'book_ride':
    case 'book_service':
    case 'buy':
      return 'user';
    case 'sell':
    case 'offer_service':
    case 'offer_ride':
    case 'post':
      return 'worker';
    default:
      return 'anyone';
  }
}

// Trades and services people ask for. Matched as whole words.
const SERVICE_WORDS = [
  'plumber', 'plumbing', 'electrician', 'electrical', 'cleaner', 'cleaning', 'gardener', 'gardening',
  'handyman', 'painter', 'decorator', 'decorating', 'carpenter', 'joiner', 'builder', 'roofer',
  'locksmith', 'mechanic', 'tutor', 'tutoring', 'babysitter', 'nanny', 'dog walker', 'dog walking',
  'pet sitter', 'mover', 'movers', 'removals', 'removal', 'courier', 'delivery', 'hairdresser', 'barber',
  'beautician', 'nail', 'massage', 'personal trainer', 'photographer', 'chef', 'cook', 'caterer',
  'tiler', 'plasterer', 'boiler', 'gas engineer', 'heating', 'repair', 'fix', 'install', 'assemble',
  'ironing', 'laundry', 'carer', 'care worker', 'it support', 'web designer', 'designer', 'driving instructor',
];

const RIDE_WORDS = /\b(ride|rides|cab|taxi|lift|car|uber|driver|journey|trip)\b/;

const TAB_WORDS: Array<[VoiceTab, RegExp]> = [
  ['marketplace', /\b(market ?place|market|shop|shopping|store)\b/],
  ['services', /\b(services?|trades?|jobs?)\b/],
  ['rides', /\b(rides?|cabs?|taxis?)\b/],
  ['profile', /\b(profile|account|settings|my details|about me)\b/],
  ['showcase', /\b(showcase|reels?|posts?|feed)\b/],
  ['home', /\b(home|dashboard|start)\b/],
];

const FILLER = /^(please |can you |could you |would you |will you |i want to |i'd like to |i would like to |i need to |help me |let me |just )+/;

function clean(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Drops leading articles and politeness, and trailing "please", "for me", "now"... */
function tidyObject(text: string): string {
  return text
    .replace(/^(me |us )/, '')
    .replace(/^(a |an |the |some |any |my |our |someone to |somebody to |someone for |a person to )+/, '')
    .replace(/\b(please|for me|for us|now|right now|today|asap|thanks|thank you|near me|nearby|on konnects?)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleCase(text: string): string {
  return text.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function findServiceWord(text: string): string | null {
  for (const word of SERVICE_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(text)) return word;
  }
  return null;
}

export function parseVoiceIntent(raw: string): VoiceIntent {
  const original = raw.trim();
  let text = clean(raw);
  text = text.replace(/^(hey |ok |okay |hi )?(konnects?|connects?|connect s)\b ?/, '');
  text = text.replace(FILLER, '').trim();

  if (!text) return { kind: 'help' };

  // Safety and stop words come first.
  if (/\b(sos|emergency|panic|help me|call (the )?police)\b/.test(text)) return { kind: 'sos' };
  if (/^(stop|cancel|never ?mind|close|go away|that's all|nothing)\b/.test(text)) return { kind: 'stop' };
  if (/\b(what can (you|i) (do|say)|help|commands)\b/.test(text) && text.split(' ').length <= 6) return { kind: 'help' };
  if (/\b(support|moderator|talk to (an )?(admin|human|person))\b/.test(text)) return { kind: 'support' };

  // "my rides", "pending rides", "where is my cab"
  if (/\b(my|pending|active|upcoming|scheduled) (rides?|cabs?|trips?|bookings?)\b|\bwhere is my (cab|ride|driver)\b/.test(text)) {
    return { kind: 'my_rides' };
  }

  // Worker actions: sell, list, post, offer.
  let m = text.match(/\b(?:sell|list|put up)\b (?:my |our |a |an |the |some )?(.+?)(?: for sale| on the market(?:place)?)?$/);
  if (m && !/^(on|in)\b/.test(m[1])) return { kind: 'sell', term: tidyObject(m[1]) };
  if (/\b(sell something|create (a )?listing|new listing|add (a )?listing)\b/.test(text)) return { kind: 'sell', term: '' };
  if (/\b(offer|give|drive) (a )?(rides?|lifts?)\b|\b(start|go) driving\b/.test(text)) return { kind: 'offer_ride' };
  m = text.match(/\boffer (?:my |a |an )?(.+?)(?: services?)?$/);
  if (m) return { kind: 'offer_service', term: tidyObject(m[1]) };
  if (/\b(post|upload) (a )?(reel|photo|picture|pic|video|post)\b|\bnew post\b/.test(text)) return { kind: 'post' };

  // Rides: "book a ride to camden", "get me a taxi to king's cross", "take me to the station".
  m = text.match(/\b(?:take me|drive me|get me|ride|cab|taxi|lift|uber|car|go|going|travel|trip|journey)\b.*?\b(?:to|towards) (.+)$/);
  if (m && (RIDE_WORDS.test(text) || /^(take|drive) me\b/.test(text))) {
    const destination = titleCase(tidyObject(m[1]));
    if (destination) return { kind: 'book_ride', destination };
  }
  if (/\b(book|get|order|call|need|want|find)\b.*\b(ride|cab|taxi|lift|uber)\b/.test(text)) {
    return { kind: 'book_ride', destination: '' };
  }

  // Navigation: "open the marketplace", "go to my profile".
  m = text.match(/^(?:go to|open|show(?: me)?|take me to|navigate to|switch to|back to)\b (?:the |my )?(.+)$/);
  if (m) {
    for (const [tab, re] of TAB_WORDS) {
      if (re.test(m[1])) return { kind: 'navigate', tab };
    }
  }
  for (const [tab, re] of TAB_WORDS) {
    if (re.test(text) && text.split(' ').length <= 2) return { kind: 'navigate', tab };
  }

  // Services: "book a plumber", "I need someone to fix my boiler", "find a cleaner for tomorrow".
  const service = findServiceWord(text);
  if (service) {
    const fixMatch = text.match(/\b(fix|repair|install|assemble|clean|paint|move)\b (?:my |our |the |a |an )?(.+)$/);
    const term = fixMatch && ['fix', 'repair', 'install', 'assemble'].includes(service)
      ? tidyObject(`${fixMatch[2]} ${fixMatch[1] === 'fix' ? 'repair' : fixMatch[1]}`).replace(/ for .*$/, '')
      : service;
    return { kind: 'book_service', term };
  }
  m = text.match(/\b(?:hire|book|need|get|find)\b (?:me |us )?(?:a |an |some )?(.+?)(?: for .+)?$/);
  if (m && /\b(hire|book)\b/.test(text)) {
    const term = tidyObject(m[1]);
    if (term) return { kind: 'book_service', term };
  }

  // Buying: "buy a sofa", "find me a second hand bike", "I'm looking for a desk".
  m = text.match(/\b(?:buy|purchase|shop for|looking for|look for|search for|find|get|want|need)\b (?:me |us )?(?:a |an |some |the |second hand |secondhand |used )*(.+?)(?: under .+| for (?:under|less than) .+| cheap)?$/);
  if (m) {
    const term = tidyObject(m[1]);
    if (term) return { kind: 'buy', term };
  }

  return { kind: 'unknown', text: original };
}

/** Short spoken/visible description of what the assistant is about to do. */
export function describeIntent(intent: VoiceIntent): string {
  switch (intent.kind) {
    case 'navigate': return `Opening ${intent.tab === 'showcase' ? 'Showcase' : titleCase(intent.tab)}`;
    case 'book_ride': return intent.destination ? `Finding a ride to ${intent.destination}` : 'Opening rides. Where would you like to go?';
    case 'book_service': return `Finding ${intent.term} pros near you`;
    case 'buy': return `Searching the marketplace for ${intent.term}`;
    case 'sell': return intent.term ? `Starting a listing for ${intent.term}` : 'Starting a new listing';
    case 'offer_service': return `Opening your services portfolio for ${intent.term}`;
    case 'offer_ride': return 'Opening rides so you can offer a lift';
    case 'post': return 'Opening Showcase to post';
    case 'my_rides': return 'Opening your rides';
    case 'support': return 'Opening a chat with support';
    case 'sos': return 'Opening emergency SOS';
    case 'help': return 'Try: book a ride to Camden, find a plumber, buy a sofa, or sell my bike';
    case 'stop': return 'Okay';
    case 'unknown': return `Sorry, I didn't catch how to help with "${intent.text}"`;
  }
}

/**
 * The mock workers, customers, Showcase items, reviews, bookings and saved
 * workers that scripts/seed-mock-data.mjs writes to the LOCAL emulators.
 * Everything here is invented. Places are postcode districts only (never a
 * street or full postcode), matching what Showcase is allowed to store.
 *
 * Coverage this data is meant to give you:
 * - every Showcase trade, including "other";
 * - items with a before/after pair, with a pair plus extra photos, with one
 *   photo and with several;
 * - nearby London districts plus one Manchester worker, to test the radius;
 * - verified and unverified workers, a featured and a premium worker, a 1.0
 *   to 5.0 spread of ratings, a worker with exactly 1 review and a new worker
 *   with no reviews and no portfolio (empty states);
 * - a worker currently in customer mode (isWorker true, isWorkerMode false);
 * - customers with saved workers and bookings in every status, and a new
 *   customer with nothing yet.
 */

/** Postcode district centres (approximate) and the label Showcase shows. */
export const AREAS = {
  SW11: { area: 'SW11, Wandsworth', name: 'Battersea', lat: 51.4640, lng: -0.1660 },
  SW4: { area: 'SW4, Lambeth', name: 'Clapham', lat: 51.4610, lng: -0.1390 },
  SW9: { area: 'SW9, Lambeth', name: 'Stockwell', lat: 51.4700, lng: -0.1130 },
  SW17: { area: 'SW17, Wandsworth', name: 'Tooting', lat: 51.4290, lng: -0.1640 },
  SE15: { area: 'SE15, Southwark', name: 'Peckham', lat: 51.4700, lng: -0.0660 },
  N1: { area: 'N1, Islington', name: 'Islington', lat: 51.5380, lng: -0.0920 },
  E8: { area: 'E8, Hackney', name: 'Hackney', lat: 51.5430, lng: -0.0640 },
  M14: { area: 'M14, Manchester', name: 'Fallowfield', lat: 53.4470, lng: -2.2210 },
};

/** Colour of each trade's placeholder photos, and the word printed on them. */
export const TRADE_STYLE = {
  plumbing: { color: [14, 116, 144], label: 'Plumbing' },
  electrical: { color: [37, 99, 235], label: 'Electrical' },
  carpentry: { color: [161, 98, 7], label: 'Carpentry' },
  painting: { color: [190, 24, 93], label: 'Painting' },
  cleaning: { color: [5, 150, 105], label: 'Cleaning' },
  handyman: { color: [234, 88, 12], label: 'Handyman' },
  hvac: { color: [220, 38, 38], label: 'Heating' },
  security: { color: [71, 85, 105], label: 'Locks' },
  other: { color: [124, 58, 237], label: 'Other' },
};

/**
 * Workers. `workerType` must be one of the app's WorkerType values
 * (konnects/src/types/index.ts); trades with no matching type use "other"
 * and say what they do in `skills`.
 */
export const WORKERS = [
  {
    key: 'priya', firstName: 'Priya', lastName: 'Shah', workerType: 'plumber', trade: 'plumbing', outcode: 'SW11',
    hourlyRate: 45, verificationStatus: 'verified', isPremiumWorker: true, availabilityStatus: 'Active', joinedDaysAgo: 420,
    skills: ['Bathroom fitting', 'Leak repairs', 'Radiators', 'Gas Safe registered'],
    bio: 'Plumber in Battersea for 12 years. Bathrooms, leaks and radiators. Tidy, on time, and I send photos when the job is done.',
  },
  {
    key: 'tom', firstName: 'Tom', lastName: 'Okafor', workerType: 'electrician', trade: 'electrical', outcode: 'SW4',
    hourlyRate: 50, verificationStatus: 'verified', availabilityStatus: 'Busy', joinedDaysAgo: 300,
    skills: ['Consumer units', 'Lighting', 'EICR certificates', 'NICEIC approved'],
    bio: 'NICEIC approved electrician. Fuse boards, lighting and safety certificates across south London.',
  },
  {
    key: 'megan', firstName: 'Megan', lastName: 'Price', workerType: 'cleaner', trade: 'cleaning', outcode: 'SW9',
    hourlyRate: 18, verificationStatus: 'verified', availabilityStatus: 'Active', joinedDaysAgo: 210,
    skills: ['End of tenancy', 'Oven cleaning', 'Carpet steam cleaning'],
    bio: 'Deep cleans and end of tenancy cleans. I bring my own eco products and equipment.',
  },
  {
    key: 'daniel', firstName: 'Daniel', lastName: 'Kowalski', workerType: 'other', trade: 'carpentry', outcode: 'SE15',
    hourlyRate: 40, verificationStatus: 'pending', availabilityStatus: 'Active', joinedDaysAgo: 95,
    skills: ['Carpentry', 'Alcove shelving', 'Decking', 'Fitted wardrobes'],
    bio: 'Carpenter and joiner. Made-to-measure shelving, wardrobes and garden decking.',
  },
  {
    key: 'aisha', firstName: 'Aisha', lastName: 'Rahman', workerType: 'other', trade: 'painting', outcode: 'N1',
    hourlyRate: 35, verificationStatus: 'verified', featured: true, availabilityStatus: 'Active', joinedDaysAgo: 365,
    skills: ['Painting & decorating', 'Wallpapering', 'Period properties'],
    bio: 'Painter and decorator specialising in Victorian and Georgian homes in north London.',
  },
  {
    // Currently wearing the customer hat: can work, but is browsing as a customer.
    key: 'liam', firstName: 'Liam', lastName: 'Byrne', workerType: 'other', trade: 'handyman', outcode: 'E8',
    isWorkerMode: false, hourlyRate: 30, verificationStatus: '', availabilityStatus: 'Busy', joinedDaysAgo: 60,
    skills: ['Handyman', 'Flat-pack assembly', 'TV mounting', 'Clearances'],
    bio: 'Odd jobs done properly. Flat-pack, shelves, TV mounting and small repairs.',
  },
  {
    key: 'sofia', firstName: 'Sofia', lastName: 'Marin', workerType: 'other', trade: 'hvac', outcode: 'M14',
    hourlyRate: 55, verificationStatus: 'verified', availabilityStatus: 'Active', joinedDaysAgo: 150,
    skills: ['Heating engineer', 'Boiler installs', 'Boiler servicing', 'Gas Safe registered'],
    bio: 'Gas Safe heating engineer in south Manchester. New boilers, servicing and repairs.',
  },
  {
    key: 'ravi', firstName: 'Ravi', lastName: 'Patel', workerType: 'security', trade: 'security', outcode: 'SW17',
    hourlyRate: 60, verificationStatus: 'verified', availabilityStatus: 'Active', joinedDaysAgo: 250,
    skills: ['Locksmith', 'British Standard locks', 'Window locks', 'Emergency lock-outs'],
    bio: 'Locksmith in Tooting. Insurance-approved British Standard locks and 24-hour lock-outs.',
  },
  {
    // New worker: no reviews, no portfolio, not verified (empty states).
    key: 'hannah', firstName: 'Hannah', lastName: 'Clarke', workerType: 'plumber', trade: 'plumbing', outcode: 'SW11',
    hourlyRate: 38, verificationStatus: '', availabilityStatus: 'Active', joinedDaysAgo: 3,
    skills: ['Plumbing'],
    bio: 'Newly qualified plumber, happy to take on small jobs.',
  },
];

export const CUSTOMERS = [
  { key: 'emma', firstName: 'Emma', lastName: 'Wilson', outcode: 'SW11', joinedDaysAgo: 400, rewardsPoints: 320 },
  { key: 'james', firstName: 'James', lastName: 'Carter', outcode: 'N1', joinedDaysAgo: 280, rewardsPoints: 150 },
  { key: 'grace', firstName: 'Grace', lastName: 'Adeyemi', outcode: 'SW9', joinedDaysAgo: 190, rewardsPoints: 90 },
  { key: 'mohammed', firstName: 'Mohammed', lastName: 'Ali', outcode: 'SW4', joinedDaysAgo: 120, rewardsPoints: 60 },
  { key: 'olivia', firstName: 'Olivia', lastName: 'Brown', outcode: 'M14', joinedDaysAgo: 80, rewardsPoints: 40 },
  // New customer: nothing saved, booked or reviewed (empty states).
  { key: 'noah', firstName: 'Noah', lastName: 'Taylor', outcode: 'SE15', joinedDaysAgo: 1, rewardsPoints: 0 },
];

/**
 * Showcase items per worker. `pair` adds a before/after pair; `photos` is the
 * number of extra photos (1-6 without a pair, 0-4 with one). `trade` defaults
 * to the worker's trade.
 */
export const PORTFOLIO = {
  priya: [
    { slug: 'bathroom-refit', title: 'Bathroom refit with walk-in shower', pair: true, photos: 2, daysAgo: 4, timeTaken: '3 days', priceRange: '£2,500–£3,000',
      caption: 'Took out an old bath and fitted a walk-in shower with a glass screen, new basin and concealed cistern. Tiled floor to ceiling.' },
    { slug: 'kitchen-tap', title: 'Leaking kitchen tap replaced', photos: 1, daysAgo: 18, timeTaken: '1 hour', priceRange: '£80–£120',
      caption: 'Dripping mixer tap swapped for a new monobloc tap. Isolation valves fitted so it is easy to service next time.' },
    { slug: 'radiator-valves', title: 'Radiator valves replaced throughout flat', photos: 3, daysAgo: 41, timeTaken: '5 hours', priceRange: '£300–£400',
      caption: 'Six radiators fitted with new thermostatic valves, system drained, refilled and balanced.' },
  ],
  tom: [
    { slug: 'consumer-unit', title: 'Consumer unit upgrade', pair: true, daysAgo: 7, timeTaken: '1 day', priceRange: '£450–£600',
      caption: 'Old fuse box replaced with a modern consumer unit with RCBO protection on every circuit. Certificate issued the same day.' },
    { slug: 'kitchen-leds', title: 'Under-cabinet LED lighting in kitchen', photos: 3, daysAgo: 22, timeTaken: '4 hours', priceRange: '£250–£350',
      caption: 'Warm white LED strips under the wall cabinets on a separate switch, with all cables hidden.' },
    { slug: 'garden-socket', title: 'Outdoor socket for the garden', photos: 1, daysAgo: 55, timeTaken: '2 hours', priceRange: '£120–£180',
      caption: 'Weatherproof double socket on the back wall, protected by its own RCD.' },
  ],
  megan: [
    { slug: 'end-of-tenancy', title: 'End of tenancy deep clean, 2-bed flat', pair: true, photos: 1, daysAgo: 2, timeTaken: '6 hours', priceRange: '£220–£280',
      caption: 'Full deep clean before handover: kitchen, bathroom, inside cupboards, windows and skirting. The tenant got the full deposit back.' },
    { slug: 'oven-clean', title: 'Oven deep clean', pair: true, daysAgo: 15, timeTaken: '2 hours', priceRange: '£60–£80',
      caption: 'Racks and trays soaked, glass door taken apart and cleaned between the panes.' },
    { slug: 'carpet-steam', title: 'Carpet steam clean, living room', photos: 2, daysAgo: 33, timeTaken: '3 hours', priceRange: '£90–£120',
      caption: 'Hot water extraction on a light carpet with coffee and pet stains.' },
  ],
  daniel: [
    { slug: 'alcove-shelving', title: 'Built-in alcove shelving and cupboards', pair: true, photos: 1, daysAgo: 9, timeTaken: '2 days', priceRange: '£700–£900',
      caption: 'Made-to-measure cupboards with oak shelves above, either side of the chimney breast. Painted to match the walls.' },
    { slug: 'floating-shelves', title: 'Oak floating shelves', photos: 2, daysAgo: 27, timeTaken: '3 hours', priceRange: '£150–£220',
      caption: 'Three solid oak shelves on hidden brackets, fixed into brick.' },
    { slug: 'garden-decking', title: 'Garden decking, 4m x 3m', photos: 4, daysAgo: 48, timeTaken: '3 days', priceRange: '£1,800–£2,400',
      caption: 'Composite decking on a treated timber frame, with a step down to the lawn.' },
  ],
  aisha: [
    { slug: 'victorian-hallway', title: 'Victorian hallway and stairs repainted', pair: true, photos: 2, daysAgo: 5, timeTaken: '4 days', priceRange: '£1,200–£1,600',
      caption: 'Cracks filled, cornicing restored, walls and woodwork painted, and the spindles sanded back to bare wood and repainted.' },
    { slug: 'feature-wall', title: 'Bedroom feature wall', photos: 1, daysAgo: 20, timeTaken: '1 day', priceRange: '£250–£350',
      caption: 'Deep green feature wall behind the bed with crisp cut-in edges.' },
    { slug: 'front-door', title: 'Front door restored and repainted', pair: true, daysAgo: 38, timeTaken: '2 days', priceRange: '£300–£450',
      caption: 'Old paint stripped, rot repaired with resin, then primed and finished in three coats of gloss.' },
  ],
  liam: [
    { slug: 'wardrobe-assembly', title: 'Flat-pack wardrobe assembly', photos: 2, daysAgo: 12, timeTaken: '3 hours', priceRange: '£60–£90',
      caption: 'Two double wardrobes built and anchored to the wall.' },
    { slug: 'tv-mount', title: 'TV wall mount with hidden cables', pair: true, daysAgo: 30, timeTaken: '2 hours', priceRange: '£80–£110',
      caption: '65 inch TV on a tilting bracket, with the cables run inside the wall.' },
    { slug: 'shed-clearance', title: 'Garden shed cleared and tidied', trade: 'other', photos: 1, daysAgo: 52, timeTaken: '4 hours', priceRange: '£100–£140',
      caption: 'Shed emptied, rubbish taken to the tip, new shelving put up.' },
  ],
  sofia: [
    { slug: 'combi-boiler', title: 'New combi boiler installation', pair: true, photos: 1, daysAgo: 6, timeTaken: '2 days', priceRange: '£2,200–£2,800',
      caption: 'Old back boiler and tanks removed and replaced with a combi boiler, with a 10-year warranty registered.' },
    { slug: 'boiler-service', title: 'Annual boiler service', photos: 1, daysAgo: 25, timeTaken: '1 hour', priceRange: '£70–£90',
      caption: 'Full service, flue gas analysis and Gas Safe record left with the customer.' },
  ],
  ravi: [
    { slug: 'door-lock', title: 'Front door lock upgraded to British Standard', pair: true, daysAgo: 10, timeTaken: '1 hour', priceRange: '£120–£160',
      caption: 'Old night latch replaced with a BS3621 mortice lock to meet the insurer’s requirements.' },
    { slug: 'window-locks', title: 'Window locks fitted throughout house', photos: 2, daysAgo: 36, timeTaken: '3 hours', priceRange: '£180–£240',
      caption: 'Keyed locks on all ground-floor windows, with spare keys labelled.' },
  ],
};

/** Reviews: [customer key, rating 1-5, comment, days ago]. Worker ratings are averaged from these. */
export const REVIEWS = {
  priya: [
    ['emma', 5, 'Fixed our dripping kitchen tap in under an hour and left the place spotless.', 40],
    ['grace', 5, 'Our new shower is amazing. Priya sent photos every day so we knew how it was going.', 70],
    ['mohammed', 5, 'Turned up on time, fair price, no mess.', 95],
    ['james', 4, 'Good work on the radiators. Had to rebook once but she let us know early.', 130],
  ],
  tom: [
    ['mohammed', 5, 'Very professional. Explained everything about the new fuse board.', 30],
    ['emma', 5, 'The kitchen lights look great and he hid every cable.', 65],
    ['grace', 4, 'Good job on the outdoor socket, took a bit longer than quoted.', 110],
  ],
  megan: [
    ['grace', 5, 'Got our whole deposit back. Thank you Megan!', 20],
    ['emma', 5, 'The oven looks brand new.', 45],
    ['james', 5, 'Thorough and friendly.', 80],
    ['mohammed', 4, 'Great clean, came half an hour late.', 140],
  ],
  daniel: [
    ['james', 5, 'The alcove cupboards are beautiful and fit perfectly.', 15],
    ['grace', 4, 'Nice shelves. Left a bit of sawdust behind.', 50],
  ],
  aisha: [
    ['james', 5, 'Our hallway looks like it did in 1890. Incredible attention to detail.', 12],
    ['emma', 5, 'Perfect lines on the feature wall.', 60],
    ['grace', 5, 'The front door is the best on the street now.', 100],
  ],
  liam: [
    ['emma', 4, 'Quick and cheerful. Wardrobes are solid.', 25],
    ['james', 3, 'Did the job but the TV bracket needed adjusting afterwards.', 58],
  ],
  sofia: [
    ['olivia', 5, 'New boiler fitted in two days and she explained how to use it. Recommended.', 8],
  ],
  ravi: [
    ['mohammed', 5, 'Came out at 11pm when I was locked out. Lifesaver.', 18],
    ['grace', 4, 'Good locks, a bit pricey.', 75],
    ['emma', 5, 'Insurance approved locks fitted quickly.', 120],
  ],
};

/**
 * Bookings in every status. `worker` is omitted for open jobs, which show on
 * the job board for workers.
 */
export const BOOKINGS = [
  { slug: 'emma-priya-tap', customer: 'emma', worker: 'priya', serviceType: 'Plumber', status: 'completed', price: 95, daysAgo: 40,
    description: 'Kitchen mixer tap dripping constantly. Need it replaced.' },
  { slug: 'grace-megan-eot', customer: 'grace', worker: 'megan', serviceType: 'End of tenancy clean', status: 'completed', price: 240, daysAgo: 20,
    description: '2-bed flat, moving out on Friday. Need a full deep clean for the inventory check.' },
  { slug: 'james-aisha-hallway', customer: 'james', worker: 'aisha', serviceType: 'Painter & decorator', status: 'accepted', suggestedPrice: 1400, daysAgo: 3,
    description: 'Repaint the hallway, stairs and landing. Victorian terrace with original cornicing.' },
  { slug: 'mohammed-tom-sockets', customer: 'mohammed', worker: 'tom', serviceType: 'Electrician', status: 'negotiating', suggestedPrice: 150, daysAgo: 1,
    description: 'Add two double sockets in the home office.' },
  { slug: 'olivia-sofia-service', customer: 'olivia', worker: 'sofia', serviceType: 'Boiler service', status: 'accepted', suggestedPrice: 80, daysAgo: 2,
    description: 'Annual service for a 4-year-old combi boiler.' },
  { slug: 'grace-ravi-lock', customer: 'grace', worker: 'ravi', serviceType: 'Locksmith', status: 'cancelled', suggestedPrice: 120, daysAgo: 12,
    description: 'Change the back door lock. Cancelled: landlord is sending their own locksmith.' },
  { slug: 'emma-open-clean', customer: 'emma', serviceType: 'Deep clean', status: 'pending', suggestedPrice: 80, daysAgo: 0,
    description: 'Deep clean of a 1-bed flat before family visit this weekend.' },
  { slug: 'james-open-handyman', customer: 'james', serviceType: 'Handyman', status: 'pending', suggestedPrice: 60, daysAgo: 0,
    description: 'Put up three shelves and a curtain pole.' },
];

/** Workers each customer has saved in Showcase. */
export const SAVED_WORKERS = {
  emma: ['priya', 'tom', 'megan'],
  james: ['aisha', 'daniel'],
  grace: ['megan'],
  olivia: ['sofia'],
};

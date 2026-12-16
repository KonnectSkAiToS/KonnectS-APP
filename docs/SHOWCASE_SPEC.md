# Showcase redesign: proof of work for customers hiring

Status: **phases 1 and 2 built** (2026-12-16). Phases 3 and 4 are not built. Limits agreed: 6 photos per item, default radius 10 miles.

## 1. Why

Showcase today is a reels/social feed that does not work and does not help anyone hire:

- Recorded video is saved as a `blob:` URL (`ShowcaseSpaceView.tsx`, around line 541), which only exists in the recorder's browser tab. Photos are saved as data URLs inside the Firestore doc, so real media hits the 1 MiB doc limit. `storage.rules` has no path for showcase media.
- Posts are written with `authorId`, but the `worker_posts` rule requires `workerId`. The write fails, the error is swallowed, and the post only lives in that device's localStorage.
- Trust labels are invented on the client: hard-coded `authorRating: 4.96`, a "Verified Pro" badge for anyone in worker mode, a 4.95 rating fallback in `WorkerReelsModule.tsx`. This contradicts how `public_profiles` protects trust fields.
- The only action is Chat. There is no path from a piece of work to a quote or booking.
- The feature exists twice: `ShowcaseSpaceView.tsx` (2,185 lines) and `WorkerReelsModule.tsx` (1,019 lines), plus `ReelViewerModal.tsx`.

## 2. Goal and decisions

Showcase becomes a **portfolio of real work that helps a customer choose and book a local worker**.

| Topic | Decision |
|---|---|
| Audience | Customers hiring. Not a social feed. |
| Browsing | Pick a trade, see a grid of nearby work. Verified jobs first. |
| Actions on an item | Request a quote, open worker profile, save worker, chat |
| Media | Photos and before/after pairs only, in Firebase Storage. No video. |
| Trust | Workers may self-post. Items linked to a completed KonnectS booking get a **Verified job** badge and can show that customer's review. |
| Quote | Direct request to that worker (accept, decline, counter). If declined, the customer can post it to the open job board. |
| Privacy | Customer approves before a verified-job item goes live. Area only, never an address. EXIF stripped. Customer can have it removed later. |
| Post Area | Trade tips and Q&A move to the Community board. |
| Moderation | Publish straight away, report button, admins hide from the Admin Panel. |
| Old data | Start fresh. Stop reading `worker_reels`, `worker_posts`, `work_photos` and lock them in the rules. |

Out of scope: video, likes/views counters, stories, comments on items.

## 3. Screens

**Showcase tab (`/showcase`)**
- Trade chips across the top (plumbing, electrical, carpentry, painting, cleaning, handyman, hvac, security, other) plus "All".
- Location line: "Near SW11 · change". Uses the profile's location, else the browser's location, else a typed postcode district. Guests can browse (see `docs/GUEST_BROWSING.md`).
- Grid of item cards: cover photo (or a before/after slider), title, trade, area, worker name and avatar, worker rating from `public_profiles`, **Verified job** badge where it applies.
- Order: verified jobs first, then distance band (< 5 mi, < 10 mi, < 25 mi), then newest.
- Empty state for a trade/area with nothing yet: "No work posted near you yet" plus a link to Services.

**Item detail (`/showcase/item/:id`)**
- Photos (swipe), before/after slider, caption, area, time taken and price range if the worker gave them.
- For verified jobs: the customer's review (stars and text, first name only).
- Worker card: name, avatar, verified status, rating and review count (all read from `public_profiles`), hourly rate.
- Buttons: **Request a quote** (primary), View profile, Save, Chat, plus Report in an overflow menu.

**Worker profile**: a "Portfolio" section with the worker's live items. On their own profile the worker sees **Manage portfolio** (add, edit, delete, see items awaiting customer approval).

**Add work (worker mode only)**: up to 6 photos *or* a before/after pair, trade, title, caption, optional time taken and price range, optional "This was a KonnectS job" picker listing the worker's completed bookings. The area is filled in from the worker's location as a postcode district or town, and the worker can make it less precise but not more precise.

**Customer approval**: when a worker links an item to a customer's booking, the customer sees a notification and a card in their bookings: preview, "Approve and publish" / "Don't publish". Later, from the same booking: "Remove photos of my job".

All new screens go into `src/routes.ts` first, with tests in `routes.test.ts`.

## 4. Data model

### `portfolio_items/{itemId}` (new)

| Field | Type | Notes |
|---|---|---|
| `workerId` | string | must equal the caller's uid |
| `trade` | string | one of the trade values above |
| `title` | string | 1 to 80 characters |
| `caption` | string | at most 500 characters |
| `photos` | list of `{ path, url }` | 0 to 6; `path` must start with `portfolio/{workerId}/{itemId}/` |
| `before`, `after` | `{ path, url }` | optional, together or not at all |
| `area` | string | display only, at most 40 characters, e.g. "SW11, London" |
| `geohash5` | string | 5-character geohash (about 5 km cell) of the district's centre. Never exact coordinates. |
| `geo4`, `geo3` | string | the first 4 and 3 characters of `geohash5`, used by nearby queries |
| `outcode` | string | the postcode district, e.g. `SW11` |
| `timeTaken`, `priceRange` | string | optional, at most 40 characters each |
| `bookingId` | string | optional; set only for "KonnectS job" items |
| `customerId` | string | present if and only if `bookingId` is; must equal that booking's `customerId` |
| `status` | string | `live`, `pending_consent`, `declined_by_customer`, `removed_by_customer`, `hidden` |
| `createdAt`, `updatedAt` | timestamp | `request.time` |

There is **no worker name, avatar, rating or badge on the item**. The client reads them from `public_profiles/{workerId}`, where the rules already force them to match the owner's real `users` doc. "Verified job" is derived: `bookingId` present and `status == 'live'`, which the rules only allow after the customer approved (below).

Indexes: `(status, trade, geohash5, createdAt desc)` and `(workerId, createdAt desc)`.

Nearby query (built, `features/showcase/geo.ts`): take the viewer's cell and its 8 neighbours at the finest precision whose cell is at least the radius across (`geo4` up to about 12 miles in the UK, else `geo3`), and run **one** query: `status == 'live'`, optional `trade == X`, `geoN in [9 cells]`, newest first, 60 per page. The client then drops items outside the radius (distance from the viewer to the centre of the item's `geohash5` cell) and sorts by distance band (5, 10, 25 mi), then newest. No extra package is needed.

Districts are turned into coordinates with postcodes.io (open UK government data). Only the district the user types is sent there. Device location and the profile address are used on the device only, and the remembered browse location is rounded to about 1 km.

### `users/{uid}/saved_workers/{workerId}` (new)

`{ createdAt }`. Owner only.

### `bookings` (changed, phase 2)

New optional fields: `requestedWorkerId`, `sourceItemId`, `requestExpiresAt`, `origin`, `trade`, `outcode`, `timing`, `declineReason`. New statuses: `requested`, `declined`.

### `reviews` (changed, phase 3)

New optional `bookingId`. When present, the rules check the booking is `completed`, the caller is its `customerId`, and `providerId` is its `workerId`. Section 9 asks whether to require this for every worker review.

### `content_reports/{id}` (new, phase 4)

`{ reporterId, targetType: 'portfolio_item', targetId, reason, note?, status: 'open', createdAt }`. Reasons: `not_their_work`, `inappropriate`, `private_info`, `spam`, `other`.

## 5. Rules

All in `firestore.rules`, each with tests in `tests/rules/`.

**`portfolio_items`**
- read: `status == 'live'` and `isSignedIn()`; or the owner; or the item's `customerId`; or admin.
- create: `isRealUser() && inWorkerMode() && notBlocked()`, `workerId == uid`, field types and sizes as above, photo paths under the caller's own folder. Without `bookingId`: `status == 'live'`. With `bookingId`: `get(bookings/bookingId)` has `workerId == uid`, `status == 'completed'` and `customerId == incoming().customerId`, and `status == 'pending_consent'`.
- update by the owner: content fields only. The owner can never change `workerId`, `bookingId`, `customerId` or `status`. To take an item down, they delete it.
- update by the item's customer: `status` only, `pending_consent` to `live` or `declined_by_customer`, and `live` to `removed_by_customer`.
- update by admin: `status` to or from `hidden`, written in the same batch as an `admin_audit` entry (the existing pattern in `adminService.ts`).
- delete: the owner.

**`worker_reels`, `worker_posts`, `work_photos`**: `allow read, write: if false;`

**`bookings` direct request**
- create: as today, plus when `requestedWorkerId` is set it must not be the caller and `status` must be `requested`.
- requested worker: `requested` to `accepted` (sets `workerId` to self), `negotiating` (sets `workerId` and `suggestedPrice`) or `declined`.
- customer: `declined` or expired `requested` to `pending` with `requestedWorkerId` removed, which puts it on the open job board.
- The existing claim rule already blocks other workers from claiming a `requested` booking (it only allows `pending` or `negotiating` with no `workerId`). Job board queries must filter `status == 'pending'`.

**`storage.rules`: `portfolio/{uid}/{itemId}/{file}`**
- read: signed in.
- create: `uid == request.auth.uid`, `image/jpeg` or `image/webp`, at most 2 MB.
- delete: owner.

## 6. Media handling

- On the client, every photo is resized to at most 1600 px on the long edge and re-encoded as JPEG (or WebP where supported) through a canvas. Re-encoding drops all EXIF data, including GPS. A unit test checks the output has no EXIF segment.
- Upload with `uploadBytes` to `portfolio/{uid}/{itemId}/{n}.jpg`, then store `{ path, url }`. Reuse the pattern and validation in `features/profile/profilePhoto.ts` and `validation.ts`.
- A failed upload shows an error and keeps the form. Nothing is written to localStorage as a fallback.

## 7. What gets removed or moved

- Delete `WorkerReelsModule.tsx`, `ReelViewerModal.tsx`, `utils/reelsData.ts`, `utils/postsAndPhotosData.ts`, `types/reels.ts`, and most of `ShowcaseSpaceView.tsx` (stories, camera recorder, likes, comments).
- `WorkerView.tsx`: the "Showcase Space" card becomes "Manage my portfolio".
- Post Area: tips and questions get a composer on the Community board, writing to the existing `discussions` collection (check that its rule fits a `trade` and `kind` field).
- Update the voice intents (`voice/voiceIntents.ts`), `HomeView` quick link text ("Reels and work photos" becomes "See local work") and `GuidedTour` copy.

## 8. Phases

### What phase 1 built

- `konnects/src/features/showcase/`: pure logic with tests (`geo`, `location`, `photo`, `model`), `portfolioService.ts` (Firestore and Storage), and the screens: Browse (`/showcase`, `?trade=` filter), Item (`/showcase/item/:id`), Worker (`/showcase/worker/:uid`), Saved (`/showcase/saved`), My portfolio (`/showcase/mine`, also the Portfolio tab of the worker dashboard).
- `features/profile/publicProfile.ts`: one helper to publish and read `public_profiles`. ChatView uses it, and posting work republishes it so every item shows a real name.
- Rules: `portfolio_items`, `users/{uid}/saved_workers`, old collections locked, `portfolio/` in `storage.rules`. Tests in `tests/rules/portfolio.rulestest.ts`. `npm run test:rules` now starts the Storage emulator too.
- Removed: `ShowcaseSpaceView`, `WorkerReelsModule`, `ReelViewerModal`, `reelsData`, `postsAndPhotosData`, `types/reels`, the reels carousel in Services, and the fake "new" dot on the Showcase tab.

### What phase 2 built

- **Request a quote** on an item page and a worker's page (main button). Needs an account in customer mode; a guest who signs up lands back in the form (intent `quote-request`). If a request to that worker is still waiting, the app shows it instead of sending another.
- The request is a `bookings` document: `status: 'requested'`, `requestedWorkerId`, `origin: 'showcase'`, `trade`, `description`, `outcode`, `timing`, optional `suggestedPrice` (budget) and `sourceItemId`, and `requestExpiresAt` 48 hours ahead. **Only the postcode district is shared**; the address goes in chat after the worker accepts.
- **Worker:** a "Quote requests for you" panel at the top of the worker dashboard's job requests (`features/quotes/IncomingQuotesPanel.tsx`): accept (optional "when"), offer a price, or decline with an optional reason. Accepting or offering a price needs worker mode; declining does not.
- **Customer:** `/showcase/requests` (`MyQuoteRequestsScreen.tsx`): cancel, accept or turn down a counter-offer, post a declined or unanswered request to the open job board, message the worker. Home's active requests link there.
- **Rules** (bookings): a request must be addressed to a real worker, never yourself; a linked item must belong to that worker; the expiry must be 48 hours (±1 hour clock tolerance); only that worker may accept, counter or decline, and only before expiry; the customer may only cancel or repost; reposting removes the worker. **Direct requests are hidden from other workers**, who could previously read every booking. Tests in `tests/rules/quotes.rulestest.ts`. New index: `bookings (requestedWorkerId, status, createdAt desc)`.

Known limits of phase 2:
- No push or email notification yet: a worker sees new requests in the dashboard only.
- Nothing closes expired requests on the server. The app derives "No reply in time" from `requestExpiresAt`, and the customer can repost or cancel.
- Rules cannot rate-limit how many requests a customer sends. The app allows one waiting request per worker; phase 4 reporting is the backstop.

Known limits of phase 1:
- The 50-items-per-worker limit is checked in the app only. Rules cannot count documents, so a modified client could post more. Phase 4 moderation is the backstop.
- Editing changes text only. To change photos, delete the item and post it again.
- The Storage emulator does not model overwrites (it treats one as a create), so the "never overwrite a file" rule is enforced in production but cannot be tested locally.
- The Post Area move to the Community board is not done. Old posts only ever lived on the device that wrote them.
- Before deploying: `firebase deploy --only firestore:rules,firestore:indexes,storage`. The nearby queries fail with `failed-precondition` until the indexes have finished building.


Each phase is one PR with rules tests, unit tests, and `npm run lint` and `npm test` green in `konnects/`.

1. **Portfolio and uploads.** `portfolio_items` collection, Storage path, Add work, Showcase grid by trade and area, item detail, worker profile Portfolio section, saved workers, Chat and View profile buttons. Lock the old collections and delete the old components. *Done when* a worker on one device posts a photo item and a customer on another device sees it in the right trade near them, with no client-made rating or badge anywhere.
2. **Direct quote request.** "Request a quote" creates a `requested` booking with `requestedWorkerId` and `sourceItemId`. Worker accept, decline or counter in Workspace. Customer can post a declined or expired request to the job board. Expiry is 48 hours.
3. **Verified jobs and customer consent.** "This was a KonnectS job" picker, `pending_consent` flow, customer approve/decline/remove, booking-linked reviews shown on the item, Verified job badge and ranking.
4. **Moderation.** Report button, `content_reports`, a Showcase section in the Admin Panel Reports tab with Hide and Restore, audited.

## 9. Open questions

1. ~~Limits~~: agreed, 6 photos per item, at most 50 live items per worker.
2. ~~Default radius~~: agreed, 10 miles, with 5, 10 or 25.
3. **Reviews**: should *every* worker review require a completed booking (closing today's "anyone can review anyone" gap), or only reviews shown on Showcase items?
4. **Files after customer removal**: the item becomes unreadable at once, but the worker owns the files. Delete them with a small Cloud Function (in the `support` codebase) when status becomes `removed_by_customer` or `hidden`, or accept that unlisted files remain until the worker deletes the item?
5. **Services search**: show a worker's top portfolio photos in Services results too (a later phase)?
6. **Who marks a booking completed**: today the assigned worker alone can. Customer approval in phase 3 acts as confirmation for Showcase. Is that enough, or should completion itself need the customer?

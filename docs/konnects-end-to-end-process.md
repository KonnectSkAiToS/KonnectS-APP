# KonnectS end-to-end process: rides, Shop & Drop, payments and tax

As of 18 December 2026, from `main` at commit `4c9b166` of KonnectSkAiToS/KonnectS-APP.

**How to read this.** Everything here was read from the repository: app code (`konnects/`), Cloud Functions (`payments/`), `firestore.rules`, `storage.rules`, the workflows and `docs/`. This session cannot read the live Firebase project `konnects-2f4a5`, its Firestore data, Google Cloud IAM, the Stripe dashboard or the AWS S3 bucket. Anything that depends on them is marked **PENDING_VERIFICATION**. Anything the code does not do yet is marked **NOT BUILT**.

| Setting | Value (source) |
| --- | --- |
| Firebase project | `konnects-2f4a5` (`.firebaserc`) |
| Firestore database | named `ai-studio-konnects-87071890-8411-47d0-a7f8-ca5231d684c3`, Enterprise edition (`firebase.json`) |
| Functions region | `europe-west2`, codebase `payments` (`payments/index.js`) |
| Hosting | app `konnects1`, support portal `konnects-2f4a5` |
| Card payments | Stripe Checkout on the KonnectS platform account; payouts by Stripe Connect Express |
| Tax archive | private S3 bucket from secret `AWS_S3_TAX_BUCKET`; pointers in Firestore `taxArchives/{id}` |

---

## 1. Roles and state machines

### 1.1 One account, two hats

- Every person has one Firebase Auth account and one `users/{uid}` doc. `users.isWorker` says they *can* work; `users.isWorkerMode` is the hat they wear now.
- **Customer mode:** books rides, posts Shop & Drop errands, buys. Rules: ride create needs `!inWorkerMode()` (`firestore.rules` `ride_requests`).
- **Worker mode:** sells, drives, shops. It can't book a ride or make an offer.
- Guests are Firebase anonymous users. They can read, but every write needs `isRealUser()`.

### 1.2 Onboarding and approval gates

A driver sees the ride queue and Shop & Drop listings only when `isVerifiedDriver()` is true (`firestore.rules`). That needs all three of these:

1. Worker mode is on.
2. `users.driverVerified == true`. Only staff set this, from the support portal or admin panel, with an audit id.
3. A complete vehicle profile (`hasCompleteVehicle`): type, size, wheels, a UK licence category that fits the type, services offered, seats or load, range, and a price per mile from 10p to £20.

The documents behind approval sit in `users/{uid}/verification_documents/{docType}` and Storage `verifications/{uid}/{docType}/…`. Only the owner and admins can read them. Staff review each one by hand (`docs/VEHICLE_PROFILE.md`).

| Document | Needed for | Checked how |
| --- | --- | --- |
| Identity (passport, photocard licence, EU ID, share code printout) | everyone who drives or sells | staff review; no ID-provider or liveness check (**NOT BUILT**) |
| Driving licence (DVLA) | all drivers | staff review; no DVLA check-code lookup (**NOT BUILT**) |
| Enhanced DBS certificate | all drivers | staff review; no DBS Update Service lookup (**NOT BUILT**) |
| Taxi or PHV *driver* licence (expiry and issuer required) | passenger rides only (Kamal, 18 Dec) | staff review; no TfL or council lookup (**NOT BUILT**) |
| Taxi or PHV *vehicle* licence | passenger rides | staff review |
| V5C logbook, MOT, hire-and-reward (or courier) insurance | all drivers | staff review |
| Right to work: share code plus date of birth, or British/Irish | all drivers and sellers | staff check on GOV.UK |

Sellers who withdraw money go through a second gate, `payments/compliance.js` `assertWithdrawalAllowed`. It needs `users/{uid}/compliance/verification` to be approved (ID, right to work, admin approval) and a Stripe payout account that can be paid. If that file is missing, withdrawals are refused.

**Gaps**

- Approval does not lapse when a document's expiry date passes. Expired insurance or a PHV licence leaves `driverVerified` true. **NOT BUILT**
- KonnectS needs a PHV operator licence (TfL in London, the council elsewhere) before it takes passenger bookings. This happens outside the code. **PENDING_VERIFICATION** (founder)

### 1.3 Ride states (`ride_requests/{rideId}`)

Statuses: `searching → accepted → driver_arriving → in_progress → completed`, or `cancelled`. Payment fields run beside the status and only the server writes them: `paymentStatus` is `unpaid`, `paid`, `refund_due` or `refunded`; `paymentSettled` is set when the driver is credited.

| Step | Who | Rule or function | Guard |
| --- | --- | --- | --- |
| Request (`searching`) | rider, customer mode | rules `isValidRideCreate` | fare 1p to £1,000; surge locked to 1; quote fields locked; `createdAt == request.time` |
| Match (`accepted`) | verified driver | rules claim branch | within 30 minutes of creation; not their own ride; service type offered; trip within the driver's range; `driverVehicle` must equal the driver's profile vehicle; `driverPerMilePence` must equal its price |
| Pay the minimum fare | rider | `createRideCheckoutSession`, then webhook `recordRidePayment` | amount read from the ride, never from the app; see 3.2 |
| Arriving (`driver_arriving`) | assigned driver | rules, one step at a time | — |
| Pickup PIN | driver enters the rider's 4-digit PIN | `verifyPickupPin` | only a hash is stored in `ride_requests/{id}/private/pickup` (rider-only); 5 tries at most |
| Active (`in_progress`) | assigned driver | rules | — |
| Completed (`completed`) | assigned driver | rules | — |
| Settled | rider or driver | `settleRidePayment` | moves the held fare to the driver's wallet once; the credit doc id is the guard |
| Diversion extra | driver asks after completion; rider accepts (pays in full) or rejects (pays half) | rules plus `createRideCheckoutSession` (kind extra) | at most the fare and at most £50; once per ride |
| Cancel | rider until the trip starts; driver can hand the ride back before payment | rules; `refundRidePayment` refunds a paid fare | refund idempotency key `konnects-ride-cancel-refund-{rideId}` |
| Expired | nobody accepts within 30 minutes | rules refuse a claim after 30 minutes; the app hides it (`REQUEST_TTL_MS`) | the status stays `searching` (no server job closes it) |

**Disputed:** rides have no `disputed` state. Card chargebacks on marketplace orders are recorded (3.4). Ride and errand chargebacks are not linked to the ride. **NOT BUILT**

GPS breadcrumbs go in `ride_requests/{id}/breadcrumbs/{pointId}`. Only the assigned driver writes them, and only the rider and driver read them. Deleting them after the dispute window is an operations task. **NOT BUILT, PENDING_VERIFICATION**

### 1.4 Shop & Drop states (`errand_orders/{orderId}`)

Statuses: `open → accepted → shopping → awaiting_payment → paid → delivered`, or `cancelled`.

| Step | Who | Guard (`firestore.rules` `errand_orders`, `errand_quotes`, `errand_listings`) |
| --- | --- | --- |
| `open` | customer posts the store, itemised list, notes and estimate | up to 40 items, £500 of shopping; restricted goods refused (`konnects/src/lib/restrictedItems.ts` in `itemProblem`, and again on the server in `errandCheckout`) |
| Quotes | approved drivers see an anonymised card (`errand_listings`, postcode district only) and send one quote each (`errand_quotes/{driverUid}`) | travel allowance up to £50; 30-minute block fee up to £50 a block, at most 8 blocks; driver commission from £0 to £50 |
| `accepted` | customer picks a quote with `status == 'offered'` | — |
| `shopping` | driver | — |
| `awaiting_payment` | driver uploads 1 to 5 receipts (Storage `errand_receipts/{uid}/{orderId}/…`, unguessable names, no listing) and types the real total | — |
| `paid` | server only: webhook `recordErrandPayment` | — |
| `delivered` | driver | — |
| `cancelled` | customer while `open` or `accepted`; driver while `accepted` | — |

### 1.5 Idempotency keys (Stripe)

| Action | Key | Where |
| --- | --- | --- |
| Connect account | `konnects-connect-account-v2-{mode}-{uid}` | `createPayoutOnboardingLink` |
| Marketplace bag checkout | `konnects-bag-{15-min bucket}-{uid}-{itemIds}-{method}-{total}` | `createCheckoutSession` |
| Errand checkout | `konnects-errand-{orderId}-{total}` | `createErrandCheckoutSession` |
| Ride checkout (base or extra) | `konnects-ride-{bucket}-{rideId}-{kind}-{amount}` | `createRideCheckoutSession` |
| Refund of an item that was already sold | `konnects-refund-unavailable-{sessionId}` | `refundUnavailableSale` |
| Ride refunds | `konnects-ride-refund-{sessionId}`, `konnects-ride-cancel-refund-{rideId}` | ride functions |
| Withdrawal transfer | `konnects-withdraw-{withdrawalId}` | `requestSellerWithdrawal` |

Firestore guards against double counting too. Each credit or audit doc has a fixed id, such as `sale_{sessionId}`, `ride_cash_{rideId}` or `taxhold_{sessionId}`, and is created inside the transaction that moves the money. A repeated webhook therefore finds the doc and stops.

---

## 2. Mode flows

### 2.1 Cars and PHV (pre-booked, upfront price)

1. The rider types a pickup and destination. Geocoding uses OpenStreetMap Nominatim (`features/rides/geocode.ts`). Road miles are taken as straight-line miles × 1.3.
2. Price: a generic estimate first (Standard £3.50 + £1.80 a mile; XL £5.00 + £2.60 a mile). At accept, the minimum fare becomes the driver's price per mile × trip miles (`minimumFarePence`, `quoteForTrip`). Surge is fixed at 1.
3. Dispatch: drivers see only requests for services they offer and trips within their range. A 30-second accept timer is a client helper. The 30-minute expiry is enforced in the rules.
4. Pickup PIN, then the trip, then completion, settlement and a receipt (quoted vs actual, tip, tolls).

### 2.2 Bike taxis

The vehicle model has a `motorcycle` type (licence AM, A1, A2 or A), and it can offer the `passenger` service. Rides carry no separate bike-taxi product, fare table or extra checks. UK passenger motorcycles need PHV licensing and hire-and-reward cover like cars. The app relies on staff review for that. Product, pricing and legal position: **PENDING_VERIFICATION**.

### 2.3 Traditional metered or zone cabs

**NOT BUILT.** No meter, zone tariff or street hail exists. Licensed London taxis charge TfL meter fares, which KonnectS does not offer (`docs/UK_FLOW_MAP.md`). Every ride is pre-booked at an upfront price.

### 2.4 Commercial and packers & movers

These run on the same `ride_requests` flow with `serviceType` `commercial` or `packers_movers`. The vehicle carries load (kg, m³) and house size. A taxi or PHV driver licence is not needed for these services (Kamal, 18 Dec).

### 2.5 Shop & Drop errands

1. The customer chooses a store: quick picks (Tesco, Sainsbury's, Asda, Morrisons, Aldi, Lidl, Co-op, Waitrose, Iceland, M&S Food) or any shop by name or address.
2. The customer writes an itemised list (name, quantity, note) and a rough total.
3. Drivers quote: travel allowance + 30-minute blocks × block fee + their own commission (which may be £0).
4. The customer accepts a quote. The driver shops, uploads the receipt and enters the real total.
5. The customer pays the whole breakdown by Stripe Checkout (`createErrandCheckoutSession`). Every price is recomputed on the server (`payments/lib.js errandCheckout`).
6. KonnectS keeps 5% of the driver's service charge (travel + time + commission), rounded half up, never of the shopping. The driver receives the shopping total plus their service charge in their wallet.

---

## 3. Payment and tax rails

### 3.1 How card money moves

- **No card pre-authorisation and capture.** Every card payment is a full Stripe Checkout charge to the KonnectS platform account ("separate charges and transfers"). KonnectS holds the money and later transfers it to the seller's or driver's Connect account when they withdraw. **NOT BUILT:** pre-auth with manual capture.
- Bag and ride checkouts are card only (`allowed_payment_method_types: ['card']`), with 3D Secure set to `automatic` for UK strong customer authentication (`payments/lib.js checkoutPaymentConfig`, PR 135). Apple Pay and Google Pay appear inside Checkout once they are turned on in the Stripe Dashboard and the konnects.uk domain is verified for Apple Pay: **PENDING_VERIFICATION**.
- Bag checkout sessions expire after 30 to 45 minutes. If a payment arrives for an item that is already sold or was taken down, it is refunded in full and never credited (`recordSale`).

### 3.2 Rides

- **Card:** the rider pays the minimum fare after a driver accepts. The webhook marks the ride paid. `settleRidePayment` credits the driver's wallet after completion. A diversion extra is charged the same way.
- **Cash:** the driver confirms receipt (`confirmCashRidePayment`). The ride is marked paid and settled. KonnectS's commission is debited from the driver's wallet: available balance first, then pending. Any shortfall is carried as `commissionDueBalance`. The guard doc is `ride_cash_{rideId}`.
- **Commission:** 0% for the first two months from `LAUNCH_START_DATE`, which defaults to 2026-12-17 (so through 2027-02-16), then 5% (`payments/lib.js commissionRateAt`). Kamal must confirm the start date: **PENDING_VERIFICATION**. Tips go 100% to the driver.
- **Audit:** `ride_audit/{id}` gets one append-only doc per money event (payment, cash confirmation, extra, tip, settlement), written in the same transaction. Only admins can read it.

### 3.3 Splits and where each figure lives

| Figure | Marketplace sale | Ride | Shop & Drop |
| --- | --- | --- | --- |
| `grossAmount` | `orders/{sessionId}` | `ride_audit` and the receipt split | Checkout total |
| `platformFee` | `orders` plus `company_tax_ledger/{yyyy-mm}` (live mode only) | commission in `ride_audit`; **not** added to `company_tax_ledger` (**NOT BUILT**) | 5% of service; **not** added to `company_tax_ledger` (**NOT BUILT**) |
| `estimatedTaxHold` | held in `wallets/{uid}.taxReserveBalance`, ledger doc `taxhold_{sessionId}` | shown on the receipt only (`taxReserveEstimatePence`); **not held** in the wallet | none |
| `netWithdrawableAmount` | `sale_{sessionId}` credit, pending for `SALE_HOLD_DAYS` (default 7) days, then available | credited on settlement | credited on payment |

**Wallet** (`wallets/{uid}`; only the server writes it, the owner reads it): `pendingBalance`, `availableBalance`, `taxReserveBalance`, `totalEarned`, `totalWithdrawn`, `withdrawalInProgress`, `taxYear`, `taxYearGross`, `taxYearFees`, `livemode`, in whole pence. The ledger is `wallets/{uid}/transactions/{id}`: `sale_credit`, `tax_reserve_hold`, `tax_reserve_release`, `sale_refund`, withdrawals.

**Tax Reserve release (Option A):** `releaseTaxReserve` needs `{confirm: true}`. It is refused while a withdrawal is in progress and moves the whole reserve to available. The app first shows a warning dialog ("Yes, release it" or "Keep it aside") in `PayoutSetupCard.tsx`.

**Refunds and chargebacks (marketplace orders):** `charge.refunded` takes a held credit and its tax hold back out of the wallet. Partial refunds, and refunds of money the seller can already withdraw, set `needsReview`. `charge.dispute.*` freezes the held credit. The Stripe webhook must be subscribed to those events: **PENDING_VERIFICATION**.

### 3.4 HMRC (England, Wales and Northern Ireland, 2026/27)

`payments/taxCalculator.js`, tested in `payments/tax.test.js`:

- Personal allowance £12,570, reduced by £1 for every £2 over £100,000.
- Basic rate 20% on the next £37,700; higher rate 40%; additional rate 45% over £125,140.
- Class 4 National Insurance: 6% from £12,570 to £50,270, then 2%.
- Trading allowance £1,000 (£3,000 from 2027/28, in table `2027-28`).
- The reserve is an **estimate** only. Sellers and drivers file and pay HMRC themselves. Scottish rates and other income are not modelled.

**Platform reporting** (`platformReportingStatus`, calendar year): goods sellers are reportable at 30 sales or more, or €2,000 (stored as £1,700) or more. Services, rides and rentals are always reportable. `platformReport` exports, per seller:

- Legal name, date of birth, address, tax identifier and company number.
- `missingForHmrc`.
- Goods sales and consideration, platform fees, service jobs and rides.

**NOT BUILT:**

- The app never asks for a NINO, UTR or company number, so reportable rows show them as missing.
- Totals are yearly, not per quarter.
- Shop & Drop errands are not counted.

**VAT:** `vatThresholdStatus` warns at 80% of £90,000 rolling turnover. Whether KonnectS or the drivers owe VAT needs an accountant: **PENDING_VERIFICATION**.

**Payroll:** `recordPayrollPeriod` (admins only) records `employee_payroll_ledger/{employeeId}/periods/{yyyy-mm}`: gross pay, PAYE, employee and employer NI, pension and net pay. Net pay must equal gross minus PAYE, employee NI and pension. PAYE itself comes from the payroll provider and is not calculated here.

### 3.5 S3 tax archive

`exportTaxArchive` (admins only) builds a filing of kind `seller_annual_statement`, `hmrc_platform_report`, `company_tax_summary` or `employee_payroll`. It uploads a CSV and a JSON copy:

- Key: `filings/{kind}/{period}/{subjectId}/{timestamp}-{sha256 first 12}.{csv|json}`.
- Upload settings: `ChecksumSHA256`, `IfNoneMatch: '*'` (S3 refuses an existing key), and server-side encryption AES256.
- Pointer doc: `taxArchives/{id}` with bucket, keys, full SHA-256 hashes, byte sizes, row count, summary, `createdBy` and time. Only admins can read it; nobody can write it from the app.
- Formula injection guard: CSV cells starting with `= + - @` are escaped.

**PENDING_VERIFICATION:**

- The bucket's existence and Region.
- Block Public Access, versioning and Object Lock (compliance mode is needed to make filings undeletable).
- A PutObject-only IAM key.
- That the four Firebase secrets (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_S3_TAX_BUCKET`) are set.
- That `payments` was deployed after they were set.
- Whether any `taxArchives` docs exist.

---

## 4. Cloud and security controls

### 4.1 Firestore rules (summary)

- `users/{uid}`: the owner and admins only. Everyone else reads `public_profiles/{uid}`, which holds safe fields only. Trust fields (rating, verified, premium, featured, vehicle) must match the owner's real doc.
- `mobileNumber` can only be written when it equals the SMS-verified `phone_number` claim. `login_index` holds `{uid, username}` only.
- Nothing in the app can write money or tax data: `wallets/**`, `orders`, `ride_audit`, `company_tax_ledger`, `employee_payroll_ledger/**` and `taxArchives` are all `write: if false`. Wallets are readable by their owner; the rest by admins only (orders also by their buyer and seller).
- `ride_requests`: the rider, the assigned driver, and verified drivers while it is `searching` and of a service they offer. One status step at a time (1.3). The app cannot change payment fields.
- `errand_orders`: the buyer, the assigned driver and admins. `errand_listings`: approved drivers while open. `errand_quotes`: one per driver.
- `sos_alerts`: the owner, admins and support. `support_tickets`: the owner and support.
- Admins are users with the `admin: true` claim or an `admins/{uid}` doc (created by hand). Support agents have a `support_agents/{uid}` doc.
- Tests: `tests/rules/*.rulestest.ts` run in the emulator on every PR (`npm run test:rules`).

### 4.2 Storage rules (summary)

| Path | Read | Write |
| --- | --- | --- |
| `listings/{uid}/…` | signed in | owner, real account, JPEG/PNG/WebP, under 5 MB |
| `profile_pictures/{uid}` | signed in | owner, JPEG/PNG/WebP, 5 MB or less |
| `verifications/{uid}/{docType}/…` | owner, or the `admin` claim | owner, real account, create only, 10 MB or less, image or PDF |
| `errand_receipts/{uid}/{orderId}/…` | anyone signed in with the exact path; no listing | the driver, create only |
| `portfolio/{uid}/{itemId}/…` | signed in | owner, JPEG/WebP, 2 MB or less, create only |
| `vehicle_photos/{uid}/…` | signed in | owner (`docs/VEHICLE_PROFILE.md`) |

**Deploy gap:** `.github/workflows/deploy-firestore.yml` does not deploy `storage.rules`. Merged Storage rules are live only after `firebase deploy --only storage --project konnects-2f4a5`, or once a repo owner adds the workflow in `docs/STORAGE_RULES_DEPLOY.md`. **PENDING_VERIFICATION**

### 4.3 CI/CD and IAM

| Workflow | Runs on | Does |
| --- | --- | --- |
| Repo guards | every PR and push to `main` | layout check; app, portal and payments type check, tests and `npm audit --audit-level=high`; rules lint and emulator tests |
| Guard against hidden code | every PR | fails on 40 or more spaces between characters |
| Deploy to Firebase Hosting on merge | push to `main` | builds and deploys the app and the portal |
| Deploy Firestore rules and indexes | push to `main` touching rules, indexes or `firebase.json` | lints and tests the rules, then deploys them to the named database |
| Deploy to Firebase Hosting on PR | PRs | preview channels only |

The service account is in GitHub secret `FIREBASE_SERVICE_ACCOUNT_KONNECTS_2F4A5`. It needs these roles (`docs/LAUNCH_DEPLOY_IAM.md`):

- Firebase Rules Admin
- Cloud Datastore Index Admin
- Service Usage Consumer
- Firebase Hosting Admin
- Firebase Storage Admin, if a Storage deploy asks for it

The first three were added by Kamal on 17 December and the Firestore deploy then went green. The current IAM policy itself: **PENDING_VERIFICATION**.

Cloud Functions (`payments`) are deployed by hand: `firebase deploy --only functions:payments`. Whether the deployed functions match `main`: **PENDING_VERIFICATION**.

Secrets (Firebase Secret Manager), names only:

- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Live keys are refused unless `ALLOW_LIVE_PAYMENTS=true`.
- `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` and `AWS_S3_TAX_BUCKET`.

### 4.4 Maps

- **Tiles:** Leaflet (`features/map/AppMap.tsx`) with OpenStreetMap raster tiles, or PMTiles through `VITE_MAP_TILE_URL` or `VITE_MAP_PMTILES_URL`. The OSM attribution is always kept (`features/map/mapConfig.ts`).
- **Geocoding:** Nominatim (`features/rides/geocode.ts`, `features/errands/stores.ts`).
- **Google Maps:** no API, SDK or tile use anywhere in `konnects/` or `support-portal/` (searched for `maps.googleapis`, `google.com/maps`, `@react-google`).
- OSM's public tile server and Nominatim are not meant for production traffic. A paid provider or self-hosted tiles must be chosen before launch: **PENDING_VERIFICATION**.

### 4.5 Open pre-launch items

From the pre-launch audit (18 Dec, `https://claude.ai/artifact/1f3Y7dHeTDPtpH1tLKHz9H`), still open:

1. Private vs business seller disclosure and trader details on listings. **NOT BUILT**
2. Solicitor-checked Terms, Privacy and Refund pages. The current terms modal is placeholder text. **PENDING_VERIFICATION** (founder)
3. A PHV operator licence before passenger rides. Expiry dates should revoke driver approval. **NOT BUILT / PENDING_VERIFICATION**
4. A tax details step (NINO, UTR, company number) before a first payout, and quarterly report totals. **NOT BUILT**
5. Ride and errand commission in `company_tax_ledger`, and a tax reserve hold on ride and errand earnings. **NOT BUILT**
6. Stripe webhook events `charge.refunded`, `charge.dispute.created` and `charge.dispute.closed`. **PENDING_VERIFICATION**
7. S3 Object Lock, the AWS secrets set, and payments deployed. **PENDING_VERIFICATION**
8. A Storage rules deploy, by hand or by workflow. **PENDING_VERIFICATION**
9. A production map tile and geocoding provider. **PENDING_VERIFICATION**
10. An end-to-end Stripe test-mode run of a sale, ride, errand, refund and dispute. **PENDING_VERIFICATION**
11. Remaining sample data screens: `WorkspaceHub.tsx`, `ExpenseInsight.tsx`, and the default town in `CommunitySafety.tsx`.
12. Safe-area padding for iPhone home-screen installs, and per-tab error boundaries.

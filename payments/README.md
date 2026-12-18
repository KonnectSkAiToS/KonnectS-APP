# KonnectS payment server (Stripe Connect)

Firebase Cloud Functions, codebase `payments`, region `europe-west2` (London).
This is steps 1 and 2 of the payments plan: workers connect a bank account through Stripe, and a
small server keeps their payout status in Firestore. Checkout is included: buyers pay KonnectS by card (separate charges and transfers), even if the seller has not linked a bank yet. The seller's share (items + delivery, minus commission on the items: 0% in the launch window, 5% after — see Commission below) goes into their in-app wallet, and they withdraw it to their bank once payouts are on and their seller verification is approved. Refunds come next.

## What it does

| Function | Called by | What it does |
| --- | --- | --- |
| `createPayoutOnboardingLink` | the app (worker, "Set up payouts") | Creates the worker's Stripe account once (Accounts v2: recipient with Express dashboard), returns a link to Stripe's own sign-up page |
| `refreshPayoutStatus` | the app, when the worker comes back | Reads the account from Stripe and updates `payout_accounts/{uid}` |
| `createPayoutDashboardLink` | the app ("Payout history") | Short-lived link to the worker's Stripe Express dashboard |
| `createCheckoutSession` | the app (buyer, shopping bag "Pay") | Stripe Checkout for a bag from one seller: item prices from Firestore, delivery set by the server (£4.99 standard, £3.50 group). The charge is on the KonnectS account, with a `transfer_group`; no seller account needed |
| `stripeWebhook` | Stripe | Syncs `payout_accounts/{uid}`; on `checkout.session.completed` / `async_payment_succeeded` writes `orders/{sessionId}` (with `grossAmount`, `deliveryFee`, `platformFee`, `sellerNetAmount`, `payoutStatus`), marks the items sold and credits the seller's wallet, once per session |
| `createRideCheckoutSession` | the app (rider, ride "Pay") | Stripe Checkout for a ride: base = minimum fare shown at accept, held until completion then credited to the driver's wallet; diversion extra after arrival paid in full on accept or half on reject (50/50). Amounts from the ride doc; commission 0% in the launch window, 5% after |
| `settleRidePayment` / `refundRidePayment` | the app | Settle: completed + paid ride credits driver wallet once. Refund: paid ride cancelled before completion |
| `syncSellerWallet` | the app (payout card opens) | Moves sales past their hold from pending to available |
| `requestSellerWithdrawal` | the app (seller, "Withdraw to bank") | Checks the seller verification gate (`compliance.js`), then transfers the whole available balance to the seller's Stripe account |

`payout_accounts/{uid}` holds only the Stripe account id and on/off flags, never bank or ID details.
Firestore rules let a worker read their own doc and let nobody write it from the app.

## Seller wallet

- `wallets/{uid}`: `pendingBalance`, `availableBalance`, `totalEarned`, `totalWithdrawn` (pence), `livemode`, and `withdrawalInProgress` while a transfer is being made.
- `wallets/{uid}/transactions/{id}`: `sale_credit` (one per paid order, id `sale_<sessionId>`, status `held_no_bank` or `held`) and `payout_transfer` (`processing`, then `paid` or `failed`).
- Only this server writes them. The seller can read their own (firestore.rules).
- A sale becomes withdrawable `SALE_HOLD_DAYS` days after payment (parameter, default `7`; `0` = straight away). This stands in for "item received" until the app has that step.
- Withdrawals: a transaction locks the wallet and takes the balance, then the Stripe transfer is made with an idempotency key. If Stripe refuses, the balance goes back. If Stripe does not answer, the lock stays and the next tap checks Stripe (by `transfer_group`) before trying again, so a seller is never paid twice.
- Test-mode balances never count in live mode.
- Transfers come out of the KonnectS Stripe **available** balance. Card money takes a few days to become available, so an early withdrawal is refused with "still clearing" and nothing is lost. In test mode, pay with card `4000 0000 0000 0077` to make funds available straight away.
- With this model KonnectS is the merchant of record and pays Stripe fees, refunds and disputes from its own balance.

## Stripe Accounts v2

New worker accounts are created with Stripe's Accounts v2 API (`POST /v2/core/accounts`), because Stripe
no longer lets new platforms create v1 accounts. Each worker is a **recipient**: KonnectS takes the card
payment and Stripe transfers the worker's share (destination charge), with the Express dashboard for payout
history. KonnectS carries Stripe fees and negative balances, as Stripe recommends for destination charges.

Everything else still uses the v1 endpoints, which Stripe supports for v2 accounts: status reads
(`/v1/accounts/{id}`), the Express dashboard link and the `account.updated` webhook. So the webhook set up
below does not change, and the **Accounts v1 support** switch in Stripe is not needed. Accounts created
before this change keep working and keep using v1 onboarding links.

## Commission: 0% for the first two months, then 5%

Advertised launch offer, implemented as dated config (not 0% forever, and
not 5% from day one):

- `LAUNCH_START_DATE` parameter (this codebase) and `VITE_LAUNCH_START_DATE`
  (app build) hold the launch start date, `YYYY-MM-DD`. Both must match.
- Commission is **0%** until start + 2 calendar months (exclusive, UTC),
  then the standard **5%** — on marketplace items (not delivery) and on
  ride fares/extras. Service bookings have no in-app payment capture yet;
  when they do, they must use the same `commissionRateAt` in `lib.js`.
- Safe default for both values is the advertised launch date,
  **2026-12-17**: 0% through 2027-02-16, 5% from 2027-02-17. An
  unset/invalid value falls back to that default.
- **Kamal must confirm the exact start date before merge/deploy.** If the
  real launch slips, set both values to the real start date first, or the
  0% window will end two months after 2026-12-17 regardless.
- The fee is fixed at Checkout time and carried in Stripe metadata, so a
  sale/ride paid inside the window is never re-charged by a late webhook.
- There is no premium subscription: the old Worker "15% to 5% premium"
  upgrade (a timer, no payment) has been removed from the app.

## Safety switch

The server only accepts **test** keys (`sk_test_…` / `rk_test_…`). A live key is refused until you set
the `ALLOW_LIVE_PAYMENTS` parameter to `true`. That way a live key pasted by mistake cannot move money.

## One-time setup (Stripe test mode)

1. In the Stripe dashboard, switch on **Test mode**, then go to **Connect → Get started** and choose
   **Platform or marketplace** with **Express** accounts. Fill in the platform profile.
2. Copy the test secret key (**Developers → API keys**, starts `sk_test_`). Never commit it. Store it:
   ```
   firebase functions:secrets:set STRIPE_SECRET_KEY
   ```
3. Deploy the functions:
   ```
   cd payments && npm ci && cd ..
   firebase deploy --only functions:payments
   ```
   The first deploy may ask for `STRIPE_WEBHOOK_SECRET`; enter `whsec_placeholder` and replace it in step 5.
4. In Stripe, **Developers → Webhooks**, add **two** event destinations, both pointing at
   `https://europe-west2-konnects-2f4a5.cloudfunctions.net/stripeWebhook`
   (Stripe sends each kind of event from a different place, and each destination has its own secret):
   - **Events from: Connected accounts**, event `account.updated` (workers' payout status)
   - **Events from: Your account**, events `checkout.session.completed` and `checkout.session.async_payment_succeeded` (a buyer paid: marks the order paid, the items sold, and credits the seller's wallet)
5. Copy **both** signing secrets (each starts `whsec_`) into `whsec.txt`, one per line, then:
   ```
   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET --data-file whsec.txt
   firebase deploy --only functions:payments
   ```
   The server accepts an event signed with either secret.
6. Deploy the Firestore rules (`firebase deploy --only firestore:rules`) and the app as usual.

## Try it

Sign in as a worker, open **HMRC & Tax**, tap **Set up payouts**. On Stripe's test page use the test
phone number, `000000` as the SMS code, and the test bank account Stripe offers. The card in the app
should switch to "Payouts are on" within a few seconds.

## Other settings

- `APP_ORIGINS` (default `https://konnects1.web.app,https://konnects1.firebaseapp.com`): the only sites
  Stripe may send the worker back to. `http://localhost:3000` is added automatically in test mode.

## Tax: HMRC estimates, payroll ledger and the S3 filing archive

- `taxCalculator.js`: Income Tax for England, Wales and Northern Ireland (2026/27 bands, personal
  allowance taper over £100,000), Class 4 NI, the trading allowance (£1,000, or £3,000 from 6 April
  2027), HMRC digital platform reporting flags (calendar year: goods sellers from 30 sales or £1,700,
  anyone paid for services, rides or rentals) and the £90,000 VAT warning. All amounts are pence.
  Add a new tax year to `TAX_YEARS` when HMRC publishes its figures. These are estimates only.
- `taxArchive.js`: builds CSV + JSON filings, uploads both to S3 with a SHA-256 checksum that S3
  verifies, never overwrites an object, and stores a pointer in `taxArchives/{archiveId}`.
- Callables in `index.js`:
  - `getTaxEstimate({ taxYear? })`: the signed-in seller's own estimate from their paid orders.
  - `recordPayrollPeriod({ employeeId, period: '2026-04', payDate, taxCode, niCategory, grossPayPence,
    payePence, employeeNiPence, employerNiPence, pensionPence?, netPayPence })`: admins only. Stores the
    figures from your payroll provider in `employee_payroll_ledger/{employeeId}/periods/{period}`.
  - `exportTaxArchive({ kind, period, subjectId? })`: admins only. `kind` is one of
    `seller_annual_statement` (period `2026-27`, subjectId = seller uid), `hmrc_platform_report`
    (period `2026`), `company_tax_summary` (period `2026-27`) or `employee_payroll` (period `2026-04`).

Firestore rules: `transactions`, `taxStatements`, `company_tax_ledger`, `employee_payroll_ledger` and
`taxArchives` are written only by this server. Sellers read their own statements and transactions;
the rest is admins only.

### AWS setup (once)

1. Check your AWS Region in AWS Settings (View all projects, Overview, Additional info, Region) and
   create the bucket there. Keep **Block all public access** on and turn on **Bucket Versioning**.
2. Give the archive its own access key, allowed only `s3:PutObject` on
   `arn:aws:s3:::<your bucket>/filings/*`. Never commit the keys.
3. Store the four secrets (each command asks for the value):
   ```
   firebase functions:secrets:set AWS_ACCESS_KEY_ID
   firebase functions:secrets:set AWS_SECRET_ACCESS_KEY
   firebase functions:secrets:set AWS_REGION
   firebase functions:secrets:set AWS_S3_TAX_BUCKET
   ```
4. Deploy:
   ```
   cd payments && npm ci && cd ..
   firebase deploy --only functions:payments,firestore:rules
   ```
   Firestore rules also deploy on their own when a change to `firestore.rules` is merged to `main`.

## Tests

`npm test` covers the test-key guard, the payout status mapping, the return-URL check, and the tax
calculator and archive (`tax.test.js`, with a fake S3 so nothing is uploaded).

## Seller withdrawal gate

Buyers never need verification. A seller's earnings stay in their KonnectS balance until `requestSellerWithdrawal`
passes `assertWithdrawalAllowed` (`compliance.js`), which reads `users/{uid}/compliance/verification` and
`payout_accounts/{uid}` and refuses with `failed-precondition` (and `details.missing`) unless all four hold:
Stripe payouts and charges enabled (`stripeAccountLinked`, mirrored by `stripeWebhook` on `account.updated`),
ID proof verified, right to work share code verified, and `status == 'approved'` (admins only, in the app's
admin panel, Seller payouts tab). `getSellerVerificationFileUrl` gives admins a 5-minute link to the seller's ID
in `seller_verifications/{uid}/`; the functions service account needs "Service Account Token Creator" to sign it.


## Ride payments

Rider pays the minimum fare shown in the app as soon as a driver accepts, so
payment is linked before the trip (still payable during/after the trip if
unpaid). The webhook marks the ride paid; the fare is held by KonnectS and
credited to the driver's wallet (`ride_credit`, same hold as sales) when the
trip completes. After arrival the driver may request extra for a diversion,
capped at the fare and at £50, once only: rider accepts and pays in full, or
rejects and pays half (driver absorbs the other half). Rejecting an extra
never refunds the base fare; a paid ride cancelled before completion is
refunded with `refundRidePayment`. Duplicate/extra payments for an already
paid ride are refunded by the webhook. Ride commission follows the same dated launch window as the marketplace (below).
No new Stripe webhook events are needed (same `checkout.session.*`).

## Cash rides, tips, tolls, receipts and the ride audit archive

- **Cash** (`confirmCashRidePayment`, driver only): the rider pays the minimum
  fare shown at accept in cash and the assigned driver confirms receipt. The
  ride is marked `paymentStatus: 'paid'`, `paymentMethod: 'cash'`,
  `paymentSettled: true` (the driver already has the money, so there is no
  wallet credit and `settleRidePayment` cannot double-pay it). KonnectS's
  commission for the dated window (0% first two months, then 5%) is debited
  from the driver's wallet — available balance first, then pending; any
  shortfall is carried as `wallets/{uid}.commissionDueBalance`, cleared from
  the next ride credits and blocking withdrawal until cleared. At 0% nothing
  is debited. Idempotent via the `ride_cash_<rideId>` wallet transaction doc.
  A diversion/tolls extra or a tip can still be paid by card after a cash
  fare. Note: the callable reads the Stripe mode for wallet consistency, so
  a valid (test) Stripe key must be configured even for cash.
- **Tips** (`createRideCheckoutSession` with `kind: 'tip'`,
  `tipAmountPence` 30p–£50): after a completed, paid ride, once per ride.
  The driver keeps 100% (no commission on tips); credited to the wallet like
  an extra. Sets `tipStatus/tipPaidAmountPence` on the ride.
- **Tolls extras**: if the driver's `extraReason` reads as tolls / congestion
  / ULEZ / parking / Dartford / bridge or road charge (`classifyExtraReason`
  in `lib.js`), the extra is treated as a pass-through cost and no commission
  is taken; diversion/other extras keep the normal commission. The accept-in-
  full / reject-pays-half rule still applies to the amount. Both decisions
  (no commission on tips/tolls) need Kamal's confirmation.
- **Receipt split** (`rideReceiptSplit` in `lib.js`): gross, commission,
  HMRC tax-reserve estimate (extra tax this payment adds to the driver's tax
  year so far, via `taxCalculator.reserveForSale`; 0 when the tax year has no
  configured figures), driver net and net-after-reserve. Estimate only — no
  reserve is actually held on ride credits today (unlike marketplace sales),
  and the YTD basis stored in the audit is the wallet's marketplace tax-year
  totals, so it understates ride-only earnings until ride YTD is tracked.
- **Audit archive** (`ride_audit/{id}`): one server-written, append-only doc
  per ride money event — `ride_payment`, `ride_cash_payment`, `ride_extra_*`,
  `ride_tip`, `ride_settlement` — created in the same transaction as the
  money move, with the receipt-split snapshot, method, session/intent ids and
  extra reason. Firestore rules: admins read, nobody writes from the app.
- **Checkout payment methods**: sessions set `payment_method_types: ['card']`
  with `request_three_d_secure: 'automatic'` (Stripe requests 3DS when UK
  SCA/issuer rules require it). Apple Pay and Google Pay are wallet
  presentations of card inside Stripe Checkout, not separate
  `payment_method_types` values: they appear automatically on supported
  devices/browsers once enabled in the Stripe Dashboard (Settings >
  Payments; Apple Pay also needs domain verification for konnects.uk). Until
  that dashboard step is done, only card entry is guaranteed — do not
  advertise Apple/Google Pay before verifying in test mode.
- **Connect payout state** (already existing, verified): `payoutStatusFromAccount`
  maps v1 Express and v2 recipient accounts (`transfers` capability) to
  onboarding/pending_verification/restricted/active in `payout_accounts/{uid}`,
  kept in sync by `refreshPayoutStatus` and the `account.updated` webhook;
  `sellerCanWithdraw` gates withdrawals. Covered by `lib.test.js`.

# KonnectS payment server (Stripe Connect)

Firebase Cloud Functions, codebase `payments`, region `europe-west2` (London).
This is steps 1 and 2 of the payments plan: workers connect a bank account through Stripe, and a
small server keeps their payout status in Firestore. Checkout is included: buyers pay KonnectS by card (separate charges and transfers), even if the seller has not linked a bank yet. The seller's share (items + delivery, minus KonnectS's 5% commission on the items) goes into their in-app wallet, and they withdraw it to their bank once payouts are on and their seller verification is approved. Refunds come next.

## What it does

| Function | Called by | What it does |
| --- | --- | --- |
| `createPayoutOnboardingLink` | the app (worker, "Set up payouts") | Creates the worker's Stripe account once (Accounts v2: recipient with Express dashboard), returns a link to Stripe's own sign-up page |
| `refreshPayoutStatus` | the app, when the worker comes back | Reads the account from Stripe and updates `payout_accounts/{uid}` |
| `createPayoutDashboardLink` | the app ("Payout history") | Short-lived link to the worker's Stripe Express dashboard |
| `createCheckoutSession` | the app (buyer, shopping bag "Pay") | Stripe Checkout for a bag from one seller: item prices from Firestore, delivery set by the server (£4.99 standard, £3.50 group). The charge is on the KonnectS account, with a `transfer_group`; no seller account needed |
| `stripeWebhook` | Stripe | Syncs `payout_accounts/{uid}`; on `checkout.session.completed` / `async_payment_succeeded` writes `orders/{sessionId}` (with `grossAmount`, `deliveryFee`, `platformFee`, `sellerNetAmount`, `payoutStatus`), marks the items sold and credits the seller's wallet, once per session |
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

## Tests

`npm test` covers the test-key guard, the payout status mapping and the return-URL check.

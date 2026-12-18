# KonnectS ride flow — UK rules (not India)
Map adapted to UK government rules. Official sources:
- TfL PHV driver licence: https://tfl.gov.uk/info-for/taxis-and-private-hire/licensing/private-hire-driver-licence
  (21+, DVLA licence 3+ years, right to work, enhanced DBS + Update Service, English, topographical, SERU, HMRC tax check; must work for licensed PHV operator)
- TfL PHV abstract of laws: https://content.tfl.gov.uk/phv-driver-abstract-of-laws.pdf
  (Private Hire Vehicles (London) Act 1998; operator takes booking; PHV cannot ply for hire / street pickup)
- GOV.UK right to work: https://www.gov.uk/check-job-applicant-right-to-work
- GOV.UK DBS: https://www.gov.uk/dbs-check-applicant-criminal-record
- GOV.UK vehicle tax/MOT/insurance: https://www.gov.uk/check-vehicle-tax https://www.gov.uk/getting-an-mot
- HMRC self-employment / records: https://www.gov.uk/working-for-yourself https://www.gov.uk/self-employed-records
- ICO location data / UK GDPR: https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/
- FCA SCA: https://www.fca.org.uk/consumers/strong-customer-authentication

## UK adaptation per map step
1. Onboarding/KYC: Firebase User ID, ID, DVLA driving licence, right-to-work share code (or British/Irish passport), enhanced DBS certificate, TfL/council PHV driver licence + PHV vehicle licence (separate), V5C, hire-and-reward insurance, MOT. Manual staff review gate; no driver available until verified + vehicle complete. KonnectS itself needs TfL PHV operator licence for London (and council operator licences elsewhere) before accepting PHV bookings — EXTERNAL, not in code.
2. Quote/fare lock: PHV = pre-booked upfront fare, quote ID = ride ID, tariff version, base+per-mile, distance/time estimate, no surge (multiplier locked 1), tolls pass-through if agreed. Licensed London taxis are metered (TfL max fares) — not offered unless licensed taxi drivers onboarded.
3. Dispatch: Cars/PHV, motorcycle (courier/commercial; passenger bike-taxi only if licensed/ insured for hire), traditional cab = licensed taxi only, commercial/packers. Proximity sort, ETA estimate, 30s acceptance timer helper, 30-min request expiry enforced in rules.
4. Pickup: 4-digit PIN (hash only stored), driver arrival states, minimum fare paid at accept via Stripe Checkout and held until completion (not a card pre-auth hold — labelled honestly).
5. In-trip: GPS breadcrumbs subcollection (driver writes, rider+driver read only), detour helper, SOS safety_alerts (support read), live sharing = participant-only. Retention: delete breadcrumbs after dispute window (ops task, document in privacy notice). Emergency = 999.
6. Completion/receipt: quoted vs actual, itemised receipt lines, diversion extra accept-full/reject-half, tip (driver 100%), tolls pass-through.
7. Payment rails: Stripe Checkout card + Apple Pay/Google Pay presentations, 3DS/SCA automatic; cash settlement callable — driver confirms, commission debited from wallet (0% first 2 months).
8. Split/tax/payout: gross, commission, estimated HMRC tax reserve (ESTIMATE only, driver pays HMRC), driver net, wallet credit on completion, Stripe Connect payout setup existing, audit archive records server-written. VAT: platform/driver VAT depends on turnover/structure — accountant advice required, not assumed.

Kamal decision 2026-12-18: taxi/PHV driver licence only for passenger rides. Packers & movers / commercial-only drivers do not need it; they still need identity, driving licence, DBS, V5C, insurance, MOT, operator/goods licence and right to work.

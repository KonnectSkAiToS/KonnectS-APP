# Vehicle profile: passenger, commercial, packers & movers

Kamal (2026-12-18): a driver/worker uploads a vehicle photo and every proof
of vehicle, says what vehicle it is (model/kind/size, 4-wheeler/6-wheeler),
how many people it can hold, load capacity for movers, how far/long they can
ride, and their charge per mile. Only after all of that is complete do
customers get a price: **driver charge per mile × trip miles**, shown before
booking/payment.

## What the driver must complete (`users/{uid}.vehicle`, public-safe)

| Field | Values |
|---|---|
| Photo | `photoUrl` (upload to Storage `vehicle_photos/{uid}/…`, public to signed-in customers) |
| What's your vehicle | `makeModel` (required), `detail`, `year` |
| Size | `small` / `medium` / `large` / `extra_large` |
| Kind | `motorcycle` (2-wheeler), `car`, `van`, `luton_van`, `pickup`, `truck_lorry`, `tanker_lorry`, `minibus`, `bus`, `other` (+ detail) |
| Wheels | `4`, `6` (prominent), `2`, `3`, `8+`, `other` |
| UK licence category | `AM A1 A2 A B C1 C D1 D`, must fit the kind: motorcycle AM/A, car/van B+, minibus D1/D, truck/tanker C1/C, bus D (model + rules) |
| Work offered | any of `passenger`, `commercial`, `packers_movers` |
| Seats | passenger seats, not counting driver (1–8 for passenger work — taxi/PHV cap, model + rules) |
| Load (commercial/movers) | `loadCapacityKg` + `loadVolumeM3` |
| House size (movers) | `studio` / `one_bed` / `two_bed` / `three_bed` / `four_bed_plus` |
| Range | `maxDistanceMiles`, `maxHours` per job |
| Price | `pricePerMilePence` (10p–£20/mile sanity cap) |

Incomplete/legacy profile ⇒ no ride queue, no accepting (app prompt +
`firestore.rules` `isVerifiedDriver()`), existing drivers are prompted to
complete it. The vehicle is mirrored to `public_profiles` (rules force it to
equal the owner's real one) and copied onto the ride at accept
(`driverVehicle`, rules force equality), so the customer sees photo, model,
size, seats, load and per-mile price before pickup. Requests carry
`serviceType` + `tripDistanceMiles`; drivers only see/accept services they offer and
trips within their max distance.

## Private proof (never public)

Uploaded through the existing verification flow
(`users/{uid}/verification_documents/{docType}`, Storage `verifications/…`),
readable by owner + admin/support only: identity, driving licence, **DBS
certificate**, **taxi/PHV driver licence** (the person, separate from the
vehicle licence), V5C logbook, motor insurance, MOT certificate, **taxi/PHV
vehicle licence** and right to work — 9 items, manual review only (no
ID-provider/liveness, DBS Update Service or TfL/council lookup; DBS/TfL/
council issue those documents externally). Expiry date + issuing authority
are captured where the document has them (required for PHV driver licence
expiry+issuer and DBS issuer; optional elsewhere so legacy records without
metadata stay valid). The full registration plate stays in private
`users/{uid}.vehicleRegistration` and is only shown masked (`••• XYZ`).

## UK research behind the categories (checked 2026-12-18)

- Licence categories: AM mopeds, A1/A2/A motorcycles, **B cars/vans up to
  3,500kg MAM and 8 passenger seats**, C1 3,500–7,500kg, C large goods over
  3,500kg, D1 minibuses up to 16 passenger seats, D buses over 8 seats.
  RAC summary of GOV.UK/DVLA categories:
  https://www.rac.co.uk/drive/advice/legal/driving-licence-codes-and-categories-explained/
- Taxi/private-hire: vehicle licensed by local council (TfL in London), **no
  more than 8 passenger seats**, PHV must be pre-booked, hire-and-reward
  insurance. GOV.UK: https://www.gov.uk:443/taxi-vehicle-licence and
  https://www.gov.uk/operator-licence-private-hire-vehicle
- Van/removal sizes: small van ≈3m³ (500–700kg), medium panel van ≈6m³
  (900–1,200kg), large panel van 10–15m³, 3.5t Luton 17–19m³ (800–1,200kg,
  about a 2-bed home), 7.5t lorry ≈32m³ (about a 3-bed house; needs C1).
  http://removaldude.co.uk/removal-van-size-guide/ and
  https://thevanhirereview.com/van-sizes

These are guidance for the form's hints, not legal advice: staff still manually
check licence/DBS/insurance/PHV documents before `driverVerified` is set.

## Price + payment integration (PR #123)

`quoteForTrip(vehicle, miles, service)` in
`konnects/src/features/vehicle/model.ts` returns whole pence
(`pricePerMilePence × miles`), refusing services not offered and trips beyond
the driver's max distance. The per-mile price is public on the driver card
before booking, and the accepted ride carries the vehicle snapshot.

Exact integration point with the ride-payment PR (#123,
`fix/payment-ride-pay-flow`), which charges `ride.fareEstimatePence` as the
minimum paid at accept: when a driver-specific price is confirmed, set

```
fareEstimatePence = quoteForTrip(driverVehicle, ride.tripDistanceMiles, ride.serviceType).pence
```

#123 already implements that seam (`minimumFarePence` in rides/model.ts and
the payments server): when both fields are set, the minimum paid at accept is
driver per-mile x distance, else the generic estimate. This change sets both
fields (tripDistanceMiles at booking, driverPerMilePence at accept, rules
force it to equal the vehicle's price), so no payment-code edit is needed.
Kamal asked for a single PR: this work is consolidated into #123
(`fix/payment-ride-pay-flow`), not a separate PR.

## Merge/deploy order

Single PR #123. Storage: this adds a `vehicle_photos/` block + two proof doc
types to `storage.rules`; the pre-existing duplicated portfolio block/extra
braces are P0-4 (#124) — consolidator must merge that fix's storage.rules
first/within #123 and keep these additions.
Deploy Firestore rules + Storage rules, then app; smoke-test a driver
completing the profile and a customer seeing photo/price before booking.

Kamal decision 2026-12-18: taxi/PHV driver licence only for passenger rides. Packers & movers / commercial-only drivers do not need it; they still need identity, driving licence, DBS, V5C, insurance, MOT, operator/goods licence and right to work.

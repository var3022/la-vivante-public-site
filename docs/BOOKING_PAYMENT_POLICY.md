# Direct-booking payment policy (disabled engineering foundation)

**Not live.** This branch adds a pure policy and state-transition module and synthetic
tests only. The published website still offers enquiry only. This does not provision
a cloud booking service, accept a UPI payment, expose the local PMS or enable an
instant confirmation UI. Nothing in this branch should be configured to use live
guest records, bank details, merchant QR, payment credentials or OTA inventory yet.

## Owner rules

- An enquiry is unconfirmed and does not claim rooms.
- For check-ins on the current Asia/Kolkata calendar date, tomorrow, or the day
  after tomorrow, offer only enquiry or full payment.
- For check-in more than two IST calendar days away, offer enquiry, advance
  (only after the owner approves a positive amount below half), 50% or full
  payment. The advance amount is not yet configured. Money is represented in
  integer paise; a half-paise rounds upward.
- Use the exact total from the authoritative server tariff (room-night,
  occupancy, package, applicable taxes); public-site promotional rates are
  not trusted final prices. Client totals are ignored.
- Default payment configuration is disabled, and no live entry point calls it.

## Future integration contract (not implemented by the policy module)

1. Establish a single authoritative ONLINE inventory transaction within an
   approved allocation. With Ops on the owner's offline laptop and OTA connections
   not live, instant direct bookings are not safe against the shared nine-room
   pool. To use a cloud website-only allocation, the owner must first explicitly
   select the room-nights and check all existing bookings, verify withdrawal
   from OTA allotments, and hard-block that physical capacity from local
   walk-in/OTA allocation. Do not create a second database selling the same rooms.
2. Quote from an approved and versioned server price source. Persist quote expiry
   and stay/occupancy details on the server. Before presenting payment instructions,
   atomically hold every requested room-night. Bind merchant UPI instructions to
   an internal order for the exact amount/mode and unique booking/hold references.
   The owner must approve how long an unpaid hold lasts; no duration is assumed.
3. Payment verification is private, authenticated and **owner-only**, including
   while the laptop is off. The server must enforce owner authorization independently
   of the local UI and use MFA/secure sessions. An owner records a payment only
   after matching an actual received credit in the merchant bank/UPI account,
   observing the correct amount, beneficiary, credit reference and order. A
   screenshot, guest-entered UTR, browser callback or QR exposure is never proof.
   The server constructs `VerifiedReceipt`; no public request can create one.
4. Persist guest requests, quotes, holds, payment orders, receipts, and audit
   events. Use immutable unique (merchant, bank-credit reference) and unique
   event identities across all booking records, not just inside one checkout.
   Public request idempotency key + request fingerprint, transactional event
   inbox and replay protection are required. Never double-collect or apply one
   received bank transfer to two reservations; retain any additional verified
   payments as separate exceptions for reconciliation and refund decisions.
5. Exact owner-verified funds change state only to `PAYMENT_VERIFIED`. They do
   not confirm inventory. In the authoritative transaction, check the still-active
   hold and current eligibility, claim the room-nights and unique receipt,
   persist the booking and amount received, write an outbox event, commit the
   transaction, then reflect its trusted `InventoryCommit` proof in
   `confirmFromInventoryCommit`. No confirmed booking number/receipt is shown
   before that commit. The balance is the agreed quote minus received amount.
6. Expire unpaid holds transactionally. If a bank credit arrives or is verified
   too late, the amount differs, the room is no longer held, the configuration
   changed or the IST policy tightened, mark a manual exception without
   auto-confirming. Owner can reconcile/rebook/refund after checking actual
   availability; never automatically refund or silently discard received money.
7. Keep public data minimal: contact/stay information only; no government ID,
   card details or finance history in the website. Do not place public guest
   details in query strings, Git, or application logs. Provide a genuine
   receipt only once confirmation is persisted; unexpected network failures
   must be recoverable by idempotent status lookup, not another charge.
8. Local Ops imports confirmed cloud bookings/receipt events idempotently by
   external booking/credit IDs when online, uses the reserved allotment,
   records the verified provisional collection in the appropriate accounting
   workflow, and reconciles cancellations/changes without releasing exclusive
   capacity until the owner-approved handoff. Protect the import with
   authentication, durable retries, backup/restore and audit history.

The pure module cannot itself authenticate an owner, enforce database uniqueness,
reserve real rooms, inspect a bank statement, send a payment, or commit an
inventory transaction. The future server must satisfy those boundaries. Advance,
hold duration, allocation, verified merchant bank terms, always-available owner
review and guest confirmation workflow are activation gates, alongside end-to-end
concurrent booking, expiry, replay, outage, pricing and restoration tests.

## Test

```sh
node --experimental-strip-types --test scripts/booking-payment-policy.test.mjs
npm run test:sync
```

The synthetic tests cover date/IST boundaries, feature gating, missing advance,
authoritative price and order mismatch, hold expiry, owner receipt validation,
unknown or wrong payments, duplicate bank-credit notifications, manual exception
and confirmed inventory-commit transitions. Production integration requires
separate database concurrency, authentication, payment, notification and Ops import
verification; pure unit tests are not proof those external capabilities exist.

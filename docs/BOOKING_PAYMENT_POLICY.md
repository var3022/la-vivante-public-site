# Direct-booking payment policy (disabled engineering foundation)

**Not live.** This branch adds a pure policy and state-transition module and synthetic
tests only. The published website still offers enquiry only. This does not provision
a cloud booking service, accept a UPI or Razorpay payment, expose the local PMS or enable an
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
   atomically hold every requested room-night. Bind a Razorpay order to the exact amount/mode and unique booking/hold references.
   The optional manually verified merchant UPI path is not selected or activated.
   The owner must approve how long an unpaid hold lasts; no duration is assumed.
3. Payment verification is private, authenticated and server-controlled, including
   while the laptop is off. Selected future rail: Razorpay. Verify the raw signed
   webhook and independently fetch the exact payment and order using the server's
   approved account. Require captured payment, paid order, correct INR amount,
   merchant/order/payment IDs, permitted method and no refund. A capture is not
   merchant bank settlement. Optional manual merchant UPI verification, if ever
   separately enabled, requires authenticated owner/MFA and independent observation
   of actual merchant bank credit. A screenshot, guest-entered UTR, browser callback
   or QR exposure is never proof. Only a trusted server adapter creates a
   `VerifiedReceipt`; no public request can create one.
4. Persist guest requests, quotes, holds, payment orders, receipts, and audit
   events. Use immutable unique (provider, merchant, payment/credit reference) and unique
   event identities across all booking records, not just inside one checkout.
   Public request idempotency key + request fingerprint, transactional event
   inbox and replay protection are required. Never double-collect or apply one
   received bank transfer to two reservations; retain any additional verified
   payments as separate exceptions for reconciliation and refund decisions.
5. Exact server-verified capture or separately owner-verified manual funds change state only to `PAYMENT_VERIFIED`. They do
   not confirm inventory. In the authoritative transaction, check the still-active
   hold and current eligibility, claim the room-nights and unique receipt,
   persist the booking and amount received, write an outbox event, commit the
   transaction, then reflect its trusted `InventoryCommit` proof in
   `confirmFromInventoryCommit`. No confirmed booking number/receipt is shown
   before that commit. The balance is the agreed quote minus received amount.
6. Expire unpaid holds transactionally. If a captured payment/bank credit arrives or is verified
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
reserve real rooms, inspect a bank statement, charge real money, or commit an
inventory transaction. The future server must satisfy those boundaries. Advance,
hold duration, allocation, verified Razorpay commercial/fee-bearer terms, always-available secure owner
review and guest confirmation workflow are activation gates, alongside end-to-end
concurrent booking, expiry, replay, outage, pricing and restoration tests.

## Test

```sh
node --experimental-strip-types --test scripts/booking-payment-policy.test.mjs scripts/razorpay-booking-test-adapter.test.mjs
npm run test:sync
```

The synthetic tests cover date/IST boundaries, feature gating, missing advance,
authoritative price and order mismatch, hold expiry, owner receipt validation,
unknown or wrong payments, duplicate bank-credit notifications, manual exception
and confirmed inventory-commit transitions. Production integration requires
separate database concurrency, authentication, payment, notification and Ops import
verification; pure unit tests are not proof those external capabilities exist.

## Razorpay test-only adapter (added after owner selected automated verification)

`src/lib/razorpayBookingTestAdapter.ts` uses an injected synthetic transport.
There is no SDK/network integration, no credentials, no public API, no payment
UI and no live mode. A separate default-disabled config gates the test adapter.
It creates one exact server-calculated Razorpay order per approved installment,
using a stable opaque receipt of at most 40 characters and `partial_payment: false`.
If order creation times out, reconcile the same receipt; do not blindly create
another payment order. Bind the validated order response to the actual hold.

Authenticate each event using raw request bytes and HMAC-SHA256 with the webhook
secret, constant-time digest comparison, merchant account matching, event ID and
body fingerprint. Checkout callback signature validation is only authentication;
it is not proof of captured payment. Independently fetch the expected payment
and order and verify both identifiers, amount in paise, INR, captured/paid states,
approved method and absence of refunds. Payment creation time is not capture
time: the synthetic adapter conservatively uses trusted time after both API
fetches to evaluate hold expiry. If fetch fails or status is unknown, retry the
same event without fulfillment. A refund event or observed payment refund must
never create a new capture. Late capture, mismatch or refund routes to manual
reconciliation; a refund alert does not silently cancel an already confirmed stay.

Persist and deduplicate event IDs by provider/account in a durable inbox,
detect same-ID conflicting body fingerprints, and independently de-duplicate
provider/account/payment IDs (different webhook IDs may report one payment).
Persist completed event status and financial/inventory effects atomically.
No in-memory event tracking is adequate in production. Webhook deliveries may
be retried/out of order. A duplicate cannot produce another reservation or
increase collected amount. Refund decisions and settlement reports remain
separate from captured-payment booking confirmation.

### Fee recovery: activation blocked

Razorpay publishes standard platform fees even when bank UPI MDR is zero; no
free or guaranteed fee recovery is assumed. Customer Fee Bearer/Convenience Fees
is an account feature, available only for certain business cases and payment
instruments following Razorpay approval. The current documentation says that
changes to the fee-bearer model in **Test Mode also apply to Live Mode**. Do not
toggle it in Test Mode or Live Mode without explicit owner authorization and
written provider confirmation for this homestay. In particular, use of UPI,
cards or customer-chosen instruments may have distinct eligibility/fees and
tax constraints.

A transparent owner-approved all-in published tariff (if permitted) is a
separate option: provider order uses exactly the approved tariff-derived
installment, with no extra surcharge supplied by the client or adapter. The
merchant would still pay the contracted provider fee from receipts; recovering
that cost economically is not the same as a free gateway.

The synthetic adapter currently permits only synthetic approved-inclusive-tariff
fixtures. The provider Customer Fee Bearer branch is deliberately blocked until
the merchant agreement, authorized settings, allowed instruments and actual
Test Mode payload/fee/settlement/refund semantics are established. This avoids
assuming which captured amount includes a provider-added convenience fee.
Once confirmed, build a separate server-authoritative fee breakdown and verify
the exact booking installment and total collected/fee fields against official
account data. Do not infer a payment amount from an untrusted client total.

Before activation obtain:
- Official merchant account/KYC approval, authorized standard INR payment
  methods, fee-bearer eligibility for hospitality and provider-approved rates
  (including GST, instrument restrictions, other charges and refund treatment).
- Owner-approved tariff or permitted provider fee recovery and guest display
  disclosures; configured advance amount, hold duration and booking allocation.
- Approved online authoritative inventory, secure webhook endpoint, Test Mode
  credentials kept on the server, verified account ID, webhook secret and
  test/live separation. API keys and webhook secrets are distinct and never in Git.
- Durable order/hold/event/payment tracking, capture/settlement/refund
  reconciliation, secure owner review and Ops import; integration tests from
  Test Mode only, then explicit controlled release approval.

Official technical references:
- https://razorpay.com/docs/api/orders/create
- https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps
- https://razorpay.com/docs/webhooks/validate-test
- https://razorpay.com/docs/api/payments/fetch-with-id
- https://razorpay.com/docs/webhooks/orders
- https://razorpay.com/docs/webhooks/refunds
- https://razorpay.com/docs/payments/dashboard/account-settings/configuration/convenience-fees
- https://razorpay.com/pricing

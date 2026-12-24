# Local synthetic booking gateway prototype

This is an **isolated, local-only test**. It is not the La Vivante live booking
engine, does not use real rooms, tariffs, money, customer details or merchant
credentials, and is not connected to the public website or Ops. There is no
Cloudflare account, deployment configuration, or remote D1 database in this
branch. The published Next.js website remains enquiry-only.

## Run the interactive prototype (no additional subscription)

Use the repository's Node 24 runtime, on this development branch:

```sh
npm run booking:sandbox
```

Open **http://127.0.0.1:8787**. Stop with Ctrl+C; all synthetic state is erased.
The runner uses Node's in-memory SQLite, binds loopback only, and uses the same
Worker-shaped request handler, SQL schema and atomic batch interface exercised by
tests. Existing website routes, API and assets are not used. No external payment
or Cloudflare service is contacted, and no dependency or account is added.

The UI demonstrates:
- A synthetic Deluxe category: two fictitious rooms, sample prices, 1–7 nights,
  a 30-day date window and 1–3 synthetic guests. **Not your actual tariffs.**
- Enquiry with a durable synthetic reference; no room hold or confirmation.
- Real server-side calculation of a sample total and payment options based on
  IST calendar dates. The ₹350 advance and 15-minute hold are demonstration
  fixtures only, not an agreed owner setting.
- An atomic claim of every requested room-night before creating a mock Razorpay
  order, then mock captured/failed/authorized/underpaid/outage/refund scenarios.
- A synthetic confirmation only after exact, independently mock-verified capture
  and atomic hold commitment. Booking status lookup uses its opaque request key.
- Read-only operator review for manual exceptions and the export-only outbox.

The Worker-shaped entrypoint is `booking-gateway/src/worker.ts` and the D1
migration is `booking-gateway/schema.sql`. It returns 404 unless explicitly
enabled with the synthetic-only flag AND called on a loopback hostname; it also
requires the synthetic database sentinel. It cannot serve a production host.
The handler has no live payment provider or Cloudflare credentials and does not
accept personal information. A Cloudflare local-runtime D1 rehearsal is still a
separate test gate; the tests here execute compatible SQLite SQL, not remote D1.

## Inventory and payment invariants proved by the prototype

- `demo_slots` lists exclusive room/night capacity. Composite PK/FK in
  `demo_claims` prevents two bookings from claiming the same slot and prevents
  holding nights not allocated. Checkout is exclusive. The reservation plus
  all room-night claims is one atomic transaction. A failed claim rolls back
  the complete hold. A concurrent loser retries with current available capacity.
- A stable request key and fingerprint avoids duplicate holds and rejects a key
  reused for different stay/mode. A deterministic mock Razorpay receipt avoids
  a second mock payment order. Real order initiation needs a durable outbox and
  provider reconciliation, not an automatic blind retry.
- Hold expiry releases its unconfirmed claimed slots; confirmed holds are never
  released by expiry. Transaction-time SQL checks the expiry against database
  time, exact number of held nights and expected version before setting
  CONFIRMED. The confirmation transaction includes the accepted event,
  unique payment identity, guarded inventory commit, booking state and export
  outbox together. A constraint or outage aborts all its writes.
- Captured funds arriving too late, wrong amounts, refunds, missing hold claims
  or transport/storage failures cannot silently confirm a room. Manual payment
  exceptions and later refunds do not silently cancel a confirmed stay. No
  refund API exists; no mock receipt represents money.
- The test-only Razorpay adapter independently verifies the synthetic signed
  raw webhook and fetch responses. Production authority requires actual
  authenticated provider responses, separate secrets and resilient durable
  event inbox processing, not this synthetic transport.
- No PII is accepted: exact input-field allowlists reject unknown values such
  as names, contact details, client amounts or a purported payment proof.

## Owner review / reconciliation and future activation

Read-only `/api/demo-review` displays synthetic exception reasons and outbox
records on localhost. It is not owner authentication. Production needs a
separate online authenticated owner review endpoint/UI with MFA, authorization,
immutable audit and an exceptions workflow that shows captured funds,
settlement/refund details, the remaining inventory and explicit owner
resolution. Never treat review as payment approval or delete financial records.

The outbox record is versioned and contains synthetic external booking/payment
identities, room/date selection and received amount. A future authenticated
local Ops importer must process each confirmed event once against the approved
exclusive room-night allocation, preserve real finance journals and verify
payment identity, then acknowledge import with durable retry/reconciliation.
No import connection exists yet. Do not merge this prototype into production
inventory or treat its fabricated room counts, advance, amount, hold or
references as valid La Vivante business information.

Before actual activation:
1. Owner approval of room/date allotment; withdraw those nights from every OTA,
   protect them from walk-in/other Ops allocations, reconcile current bookings.
   Alternatively centralize authoritative inventory + approved OTA integrations.
2. Owner-approved tariff, advance and hold duration, cancellation/refund terms,
   privacy and guest communication. No duplicate live inventory across Ops and
   public site.
3. Verify Razorpay merchant account terms, Customer Fee Bearer eligibility,
   payment instruments, actual fee/report semantics and refund/settlement
   treatment. No client-added fee or hidden surcharge. Current adapter blocks
   Customer Fee Bearer even in tests until evidence and approval.
4. A separate approved Cloudflare test project, test D1 database and HTTPS
   webhook endpoint; actual D1 atomicity/concurrency, remote test-mode capture
   and refunds, privacy, rate limiting, security, backups, alerts, quota and
   failure tests. Free-tier quota exhaustion must fail closed.
5. Secure owner review, confirmed-receipt delivery and robust Ops import.
   Only then consider a public route or public confirmed booking claims.

The current public site is unchanged; there is no deploy instruction for the
prototype. Production deployment requires a separate explicit approval.

## Tests

```sh
node --experimental-strip-types --test scripts/booking-gateway.test.mjs
npm run test:sync
```

The synthetic gateway tests execute real transactional SQLite constraints and
API requests: last-room race, replay, late capture, expiry, missing claim,
database failure, refund review, independent enquiry, tampered amount/PII,
unconfigured/public-host fail closed, opaque status key and review/outbox.

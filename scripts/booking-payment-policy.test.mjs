import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_BOOKING_PAYMENT_CONFIG,
  daysUntilCheckIn,
  buildAuthoritativeQuote,
  paymentOptions,
  createEnquiry,
  planCheckout,
  bindPaymentOrder,
  applyPaymentEvidence,
  expireCheckout,
  confirmFromInventoryCommit,
} from "../src/lib/bookingPaymentPolicy.ts";

const now = Date.parse("2026-12-24T05:30:00Z");
const enabled = { enabled: true, advancePaise: 30000 };
const baseSelection = {
  checkIn: "2026-12-27", checkOut: "2026-12-29",
  roomTypeId: "test-deluxe", ratePlanId: "test-basic", rooms: 1, guests: 2,
};

function quote(selection = baseSelection, nightly = [149000, 149001], time = now) {
  const start = Date.parse(selection.checkIn + "T00:00:00Z");
  return buildAuthoritativeQuote(selection, {
    quoteId: "quote-test", rateVersion: "test-tariff-v1",
    currency: "INR", selection,
    nights: nightly.map((totalPaise, i) => ({
      date: new Date(start + i * 86400000).toISOString().slice(0, 10),
      totalPaise,
    })),
  }, time);
}

function forArrival(checkIn, time = now) {
  const out = new Date(Date.parse(checkIn + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  return quote({ ...baseSelection, checkIn, checkOut: out }, [149000], time);
}
const getModes = (q, time = now, config = enabled) => paymentOptions(q, time, config).map(x => x.mode);

function hold(q = quote(), overrides = {}) {
  return {
    status: "HELD", id: "hold-test", quoteId: q.id, bookingId: "booking-test",
    selection: q.selection, heldAtMs: now - 1000, expiresAtMs: now + 900000, ...overrides,
  };
}
function order(plan, overrides = {}) {
  return {
    provider: "MERCHANT_UPI", merchantAccountId: "merchant-test", orderId: "order-test",
    holdId: plan.hold.id, bookingId: plan.hold.bookingId, currency: "INR",
    amountPaise: plan.duePaise, ...overrides,
  };
}
function pending(mode = "HALF", overrides = {}) {
  const q = quote();
  const plan = planCheckout(q, mode, hold(q), now, enabled);
  return bindPaymentOrder(plan, order(plan, overrides), now, enabled);
}
function receipt(state, overrides = {}) {
  return {
    status: "FUNDS_RECEIVED", verificationMethod: "OWNER_VERIFIED_MERCHANT_UPI",
    verifiedByOwnerId: "test-owner", provider: state.order.provider,
    merchantAccountId: state.order.merchantAccountId, orderId: state.order.orderId,
    paymentId: "payment-test", eventId: "event-test", currency: "INR",
    amountPaise: state.plan.duePaise, receivedAtMs: now + 1000, ...overrides,
  };
}
const verify = (state, overrides = {}, time = now + 2000, config = enabled) =>
  applyPaymentEvidence(state, receipt(state, overrides), time, config);
function commit(state, overrides = {}) {
  return {
    status: "COMMITTED", commitId: "commit-test", holdId: state.plan.hold.id,
    bookingId: state.plan.hold.bookingId, quoteId: state.plan.quote.id,
    provider: state.receipt.provider, merchantAccountId: state.receipt.merchantAccountId,
    orderId: state.receipt.orderId, paymentId: state.receipt.paymentId,
    committedAtMs: now + 3000, ...overrides,
  };
}

test("feature flags disabled by default; enquiry can never be a confirmed reservation", () => {
  assert.equal(DEFAULT_BOOKING_PAYMENT_CONFIG.enabled, false);
  assert.deepEqual(paymentOptions(quote(), now), [{ mode: "ENQUIRY", duePaise: 0 }]);
  assert.deepEqual(createEnquiry(quote()), { status: "ENQUIRY", quoteId: "quote-test", receivedPaise: 0 });
  assert.throws(() => planCheckout(quote(), "FULL", hold(), now), /not enabled/);
});

test("use IST calendar days, not visitor timezone or elapsed hours", () => {
  const beforeMidnight = Date.parse("2026-12-24T18:29:59.999Z");
  const afterMidnight = Date.parse("2026-12-24T18:30:00.000Z");
  assert.equal(daysUntilCheckIn("2026-12-27", beforeMidnight), 3);
  assert.equal(daysUntilCheckIn("2026-12-27", afterMidnight), 2);
  assert.deepEqual(getModes(forArrival("2026-12-27", beforeMidnight), beforeMidnight), ["ENQUIRY", "ADVANCE", "HALF", "FULL"]);
  assert.deepEqual(getModes(forArrival("2026-12-27", afterMidnight), afterMidnight), ["ENQUIRY", "FULL"]);
});

test("same day, tomorrow and exactly two days: only enquiry or full", () => {
  for (const day of ["2026-12-24", "2026-12-25", "2026-12-26"]) {
    assert.deepEqual(getModes(forArrival(day)), ["ENQUIRY", "FULL"]);
    assert.throws(() => planCheckout(forArrival(day), "HALF", hold(forArrival(day)), now, enabled), /not enabled/);
    assert.throws(() => planCheckout(forArrival(day), "ADVANCE", hold(forArrival(day)), now, enabled), /not enabled/);
  }
  assert.deepEqual(getModes(forArrival("2026-12-27")), ["ENQUIRY", "ADVANCE", "HALF", "FULL"]);
});

test("reject invalid calendar days, past arrivals and nonpositive stays", () => {
  for (const day of ["2026-02-30", "2026-12-23", "2026-12-2", "garbage"]) {
    assert.throws(() => daysUntilCheckIn(day, now));
  }
  assert.throws(() => quote({ ...baseSelection, checkOut: baseSelection.checkIn }, []), /Invalid stay/);
  assert.throws(() => daysUntilCheckIn("2026-12-27", NaN));
});

test("missing owner advance config hides advance only; no hard-coded fallback", () => {
  assert.deepEqual(getModes(quote(), now, { enabled: true }), ["ENQUIRY", "HALF", "FULL"]);
  for (const invalid of [0, -1, 1.2, 149001, 298001, Infinity]) {
    assert.deepEqual(getModes(quote(), now, { enabled: true, advancePaise: invalid }), ["ENQUIRY", "HALF", "FULL"]);
  }
  assert.throws(() => planCheckout(quote(), "ADVANCE", hold(), now, { enabled: true }), /not enabled/);
});

test("use trusted server nightly tariff in integer paise; half rounds up one paise", () => {
  const q = quote({ ...baseSelection, totalPaise: 1 });
  assert.equal(q.totalPaise, 298001);
  assert.deepEqual(paymentOptions(q, now, enabled), [
    { mode: "ENQUIRY", duePaise: 0 },
    { mode: "ADVANCE", duePaise: 30000 },
    { mode: "HALF", duePaise: 149001 },
    { mode: "FULL", duePaise: 298001 },
  ]);
});

test("reject missing/bad prices, duplicate date, mismatched selection", () => {
  const rates = {
    currency: "INR", rateVersion: "v1", quoteId: "q1",
    selection: baseSelection,
    nights: [{ date: "2026-12-27", totalPaise: 200 }, { date: "2026-12-28", totalPaise: 200 }],
  };
  assert.throws(() => buildAuthoritativeQuote(baseSelection, { ...rates, nights: rates.nights.slice(1) }, now));
  assert.throws(() => buildAuthoritativeQuote(baseSelection, { ...rates, nights: [rates.nights[0], rates.nights[0]] }, now));
  assert.throws(() => buildAuthoritativeQuote({ ...baseSelection, guests: 3 }, rates, now));
  for (const invalid of [-1, 0, 0.1, NaN, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => quote(baseSelection, [invalid, 1000]));
  }
});

test("payment plan requires matching active authoritative room-night hold", () => {
  const q = quote();
  for (const patch of [
    { status: "UNHELD" }, { quoteId: "other" }, { bookingId: "" }, { id: "" },
    { heldAtMs: now + 1 }, { expiresAtMs: now }, { expiresAtMs: now - 1 },
    { selection: { ...baseSelection, rooms: 2 } },
  ]) {
    assert.throws(() => planCheckout(q, "FULL", hold(q, patch), now, enabled), /active inventory hold/);
  }
});

test("payment order must match amount, currency, hold and booking", () => {
  const q = quote();
  const plan = planCheckout(q, "FULL", hold(q), now, enabled);
  for (const patch of [
    { amountPaise: 10 }, { currency: "USD" }, { bookingId: "other" }, { holdId: "other" },
    { provider: "" }, { merchantAccountId: "" }, { orderId: "" },
  ]) {
    assert.throws(() => bindPaymentOrder(plan, order(plan, patch), now, enabled), /does not match/);
  }
  assert.throws(() => bindPaymentOrder(plan, order(plan), plan.hold.expiresAtMs, enabled), /active inventory hold/);
  assert.throws(() => bindPaymentOrder(plan, order(plan), now), /not enabled/);
});

test("payment callback pending, failure, authorization and unknown do not confirm", () => {
  const state = pending();
  for (const status of ["UNKNOWN", "PENDING", "FAILED", "AUTHORIZED_ONLY"]) {
    assert.equal(applyPaymentEvidence(state, { status }, now + 2000, enabled), state);
  }
  assert.throws(() => confirmFromInventoryCommit(state, {}, now + 3000, enabled), /Verified funds/);
});

test("verified exact advance, half, or full only moves to PAYMENT_VERIFIED before atomic commit", () => {
  for (const mode of ["ADVANCE", "HALF", "FULL"]) {
    const p = pending(mode);
    const v = verify(p);
    assert.equal(v.status, "PAYMENT_VERIFIED");
    assert.equal(v.receipt.amountPaise, p.plan.duePaise);
    const c = confirmFromInventoryCommit(v, commit(v), now + 3000, enabled);
    assert.equal(c.status, "CONFIRMED");
    assert.equal(c.receivedPaise, p.plan.duePaise);
    assert.equal(c.remainingPaise, p.plan.quote.totalPaise - c.receivedPaise);
  }
});

test("wrong provider, account, order are never applied to this reservation", () => {
  const p = pending();
  for (const patch of [{ provider: "other" }, { orderId: "other" }, { merchantAccountId: "other" }]) {
    assert.equal(verify(p, patch), p);
  }
});

test("receipt amount must be exact; wrong amount, currency, timing or identifiers require review", () => {
  const p = pending();
  for (const patch of [
    { amountPaise: p.plan.duePaise - 1 }, { amountPaise: p.plan.duePaise + 1 },
    { currency: "USD" }, { receivedAtMs: now - 1 }, { receivedAtMs: now + 5000 },
    { paymentId: "" }, { eventId: "" }, { verificationMethod: "GUEST_SCREENSHOT" }, { verifiedByOwnerId: "" },
  ]) {
    const r = verify(p, patch);
    assert.equal(r.status, "MANUAL_REVIEW");
    assert.equal(r.reason, "PAYMENT_MISMATCH");
  }
});

test("duplicate notifications and repeated same receipt never confirm again or count twice", () => {
  const p = pending();
  const v = verify(p);
  assert.equal(verify(v), v);
  assert.equal(verify(v, { eventId: "event-retry" }), v);
  const c = confirmFromInventoryCommit(v, commit(v), now + 3000, enabled);
  assert.equal(verify(c, { eventId: "event-retry-again" }, now + 5000), c);
  assert.equal(confirmFromInventoryCommit(c, commit(v), now + 5000, enabled), c);
});

test("distinct receipt after verification needs manual duplicate-payment review", () => {
  const v = verify(pending());
  const r = verify(v, { eventId: "other-event", paymentId: "other-payment" });
  assert.equal(r.status, "MANUAL_REVIEW");
  assert.equal(r.reason, "DUPLICATE_OR_CONFLICTING_PAYMENT");
  assert.equal(r.receipt.paymentId, v.receipt.paymentId);
  assert.equal(r.additionalReceipt.paymentId, "other-payment");
});

test("additional payment after confirmation is flagged without unconfirming or double-crediting", () => {
  const v = verify(pending());
  const c = confirmFromInventoryCommit(v, commit(v), now + 3000, enabled);
  const r = verify(c, { paymentId: "different-payment", eventId: "different-event" }, now + 5000);
  assert.equal(r.status, "CONFIRMED");
  assert.equal(r.receivedPaise, c.receivedPaise);
  assert.equal(r.review.reason, "DUPLICATE_OR_CONFLICTING_PAYMENT");
});

test("hold expires precisely at deadline; delayed receipt requires review even if funds arrived earlier", () => {
  const p = pending();
  assert.equal(expireCheckout(p, p.plan.hold.expiresAtMs - 1), p);
  const expired = expireCheckout(p, p.plan.hold.expiresAtMs);
  assert.equal(expired.status, "HOLD_EXPIRED");
  const late = verify(expired, {}, p.plan.hold.expiresAtMs + 1000);
  assert.equal(late.status, "MANUAL_REVIEW");
  assert.equal(late.reason, "LATE_PAYMENT");
  assert.throws(() => confirmFromInventoryCommit(late, {}, p.plan.hold.expiresAtMs + 1001, enabled), /Verified funds/);
});

test("verified funds but expired hold never automatically confirm", () => {
  const v = verify(pending());
  const r = expireCheckout(v, v.plan.hold.expiresAtMs);
  assert.equal(r.status, "MANUAL_REVIEW");
  assert.equal(r.reason, "HOLD_EXPIRED_AFTER_PAYMENT");
});

test("confirmation requires exact authoritative committed inventory and same payment", () => {
  const v = verify(pending());
  for (const patch of [
    { status: "FAILED" }, { commitId: "" }, { holdId: "other" }, { bookingId: "other" },
    { quoteId: "other" }, { provider: "other" }, { merchantAccountId: "other" },
    { orderId: "other" }, { paymentId: "other" }, { committedAtMs: v.verifiedAtMs - 1 },
    { committedAtMs: v.plan.hold.expiresAtMs },
  ]) {
    const r = confirmFromInventoryCommit(v, commit(v, patch), v.plan.hold.expiresAtMs + 1, enabled);
    assert.equal(r.status, "MANUAL_REVIEW");
    assert.equal(r.reason, "INVENTORY_COMMIT_MISMATCH");
  }
});

test("receipt or confirmation while payment policy disabled cannot auto-confirm", () => {
  const p = pending();
  const r = verify(p, {}, now + 2000, DEFAULT_BOOKING_PAYMENT_CONFIG);
  assert.equal(r.status, "MANUAL_REVIEW");
  assert.equal(r.reason, "PAYMENT_POLICY_CHANGED");
  const v = verify(p);
  assert.equal(confirmFromInventoryCommit(v, commit(v), now + 3000).status, "MANUAL_REVIEW");
});

test("midnight IST tightening during payment leaves partial payment for owner reconciliation", () => {
  const before = Date.parse("2026-12-24T18:29:59.000Z");
  const after = Date.parse("2026-12-24T18:30:01.000Z");
  const q = forArrival("2026-12-27", before);
  const h = hold(q, { heldAtMs: before - 100, expiresAtMs: after + 5000 });
  const plan = planCheckout(q, "HALF", h, before, enabled);
  const p = bindPaymentOrder(plan, order(plan), before, enabled);
  const v = applyPaymentEvidence(p, receipt(p, { receivedAtMs: after }), after + 1, enabled);
  assert.equal(v.status, "MANUAL_REVIEW");
  assert.equal(v.reason, "PAYMENT_POLICY_CHANGED");
});

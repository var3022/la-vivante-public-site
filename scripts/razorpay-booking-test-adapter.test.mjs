import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import {
  buildAuthoritativeQuote, planCheckout, confirmFromInventoryCommit,
  DEFAULT_BOOKING_PAYMENT_CONFIG,
} from "../src/lib/bookingPaymentPolicy.ts";
import {
  DEFAULT_RAZORPAY_TEST_CONFIG, createRazorpayTestOrderRequest, createRazorpayTestCheckout,
  verifyRazorpayCheckoutSignature, verifyRazorpayWebhookSignature, verifyRazorpayTestWebhook,
} from "../src/lib/razorpayBookingTestAdapter.ts";

const now = Date.parse("2026-12-24T05:30:00Z");
const bookingConfig = { enabled: true, advancePaise: 35000 };
const account = "acc_SyntheticTest";
const orderId = "order_SyntheticTest";
const paymentId = "pay_SyntheticTest";
const webhookSecret = "synthetic-fixture-webhook-secret";
const apiSecret = "synthetic-fixture-api-secret";
const config = {
  enabled: true, environment: "TEST", merchantAccountId: account,
  feeApproval: { kind: "APPROVED_INCLUSIVE_TARIFF", tariffVersion: "synthetic-tariff-v1", approvalRef: "synthetic-approval-only" },
  approvedPaymentMethods: ["upi", "card"],
};
const sha = (body, secret = webhookSecret) => createHmac("sha256", secret).update(body).digest("hex");
const encode = body => Buffer.from(JSON.stringify(body), "utf8");

function makePlan(mode = "FULL", checkIn = "2026-12-27") {
  const checkOut = new Date(Date.parse(checkIn + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  const selection = { checkIn, checkOut, roomTypeId: "synthetic-deluxe", ratePlanId: "synthetic-basic", rooms: 1, guests: 2 };
  const quote = buildAuthoritativeQuote(selection, {
    quoteId: "synthetic-quote", rateVersion: "synthetic-tariff-v1",
    currency: "INR", selection, nights: [{ date: checkIn, totalPaise: 199001 }],
  }, now);
  const hold = { status: "HELD", id: "synthetic-hold", quoteId: quote.id, bookingId: "synthetic-booking",
    selection, heldAtMs: now - 1, expiresAtMs: now + 900000 };
  return planCheckout(quote, mode, hold, now, bookingConfig);
}

function mockTransport(plan, overrides = {}) {
  let request;
  const counters = { create: 0, order: 0, payment: 0 };
  const merchantAccountId = overrides.merchantAccountId ?? account;
  const transport = {
    environment: overrides.environment ?? "TEST", merchantAccountId,
    async createOrder(input) {
      counters.create++;
      request = input;
      if (overrides.orderCreationError) throw new Error("synthetic timeout");
      return {
        id: orderId, entity: "order", currency: input.currency, amount: input.amount,
        amount_paid: 0, amount_due: input.amount, receipt: input.receipt,
        status: "created", ...overrides.createdOrder,
      };
    },
    async fetchOrder() {
      counters.order++;
      if (overrides.fetchError) throw new Error("synthetic transport unavailable");
      return {
        id: orderId, entity: "order", currency: "INR", amount: plan.duePaise,
        amount_paid: plan.duePaise, amount_due: 0, receipt: request?.receipt,
        status: "paid", ...overrides.fetchedOrder,
      };
    },
    async fetchPayment() {
      counters.payment++;
      if (overrides.fetchError) throw new Error("synthetic transport unavailable");
      return {
        id: paymentId, entity: "payment", order_id: orderId, amount: plan.duePaise,
        currency: "INR", status: "captured", captured: true, amount_refunded: 0,
        refund_status: null, method: "upi", international: false, ...overrides.fetchedPayment,
      };
    },
    counters,
  };
  return transport;
}

function webhook(plan, options = {}) {
  const event = options.event ?? "payment.captured";
  return encode({
    entity: "event", account_id: options.account ?? account, event,
    payload: { payment: { entity: {
      id: paymentId, entity: "payment", order_id: orderId, amount: plan.duePaise,
      currency: "INR", status: "captured", captured: true, method: "upi",
      ...options.payment,
    } } },
    created_at: Math.floor((now + 1000) / 1000),
  });
}

async function fixture(mode = "FULL", overrides = {}) {
  const plan = makePlan(mode);
  const transport = mockTransport(plan, overrides);
  const state = await createRazorpayTestCheckout(plan, () => now, bookingConfig, config, transport);
  return { plan, transport, state, body: webhook(plan) };
}
const verify = (f, options = {}) => {
  const body = options.body ?? f.body;
  return verifyRazorpayTestWebhook(
    options.state ?? f.state, body, options.signature ?? sha(body),
    options.eventId ?? "event_fixture", webhookSecret, options.clock ?? (() => now + 2000),
    options.bookingConfig ?? bookingConfig, options.config ?? config, f.transport, options.completed,
  );
};
const commit = verified => ({
  status: "COMMITTED", commitId: "commit-fixture", holdId: verified.plan.hold.id,
  bookingId: verified.plan.hold.bookingId, quoteId: verified.plan.quote.id,
  provider: verified.receipt.provider, merchantAccountId: verified.receipt.merchantAccountId,
  orderId: verified.receipt.orderId, paymentId: verified.receipt.paymentId,
  committedAtMs: now + 3000,
});

test("Razorpay adapter is disabled by default and rejects production transport/mode", async () => {
  const plan = makePlan();
  assert.throws(() => createRazorpayTestOrderRequest(plan, now, bookingConfig), /non-test/);
  assert.throws(() => createRazorpayTestOrderRequest(plan, now, bookingConfig, { ...config, environment: "LIVE" }), /non-test/);
  assert.throws(() => createRazorpayTestOrderRequest(plan, now, DEFAULT_BOOKING_PAYMENT_CONFIG, config), /not enabled/);
  assert.equal(DEFAULT_RAZORPAY_TEST_CONFIG.enabled, false);
  const t = mockTransport(plan, { environment: "LIVE" });
  await assert.rejects(() => createRazorpayTestCheckout(plan, () => now, bookingConfig, config, t), /non-test/);
  assert.equal(t.counters.create, 0);
});

test("no unapproved fee recovery, mismatched tariff, or unsupported Customer Fee Bearer order", () => {
  const p = makePlan();
  for (const feeApproval of [
    { kind: "UNAPPROVED" },
    { kind: "APPROVED_INCLUSIVE_TARIFF", tariffVersion: "other", approvalRef: "test" },
    { kind: "APPROVED_INCLUSIVE_TARIFF", tariffVersion: p.quote.rateVersion, approvalRef: "" },
    { kind: "PROVIDER_CUSTOMER_FEE_BEARER", supportApprovalRef: "fixture", ownerApprovalRef: "fixture" },
  ]) {
    assert.throws(() => createRazorpayTestOrderRequest(p, now, bookingConfig, { ...config, feeApproval }), /checkout disabled/);
  }
});

test("advance/half/full use exact authoritative order amount; no surcharge or provider partial payment", () => {
  for (const [mode, expected] of [["ADVANCE",35000],["HALF",99501],["FULL",199001]]) {
    const plan = makePlan(mode);
    const request = createRazorpayTestOrderRequest(plan, now, bookingConfig, config);
    assert.equal(request.amount, expected);
    assert.equal(request.partial_payment, false);
    assert.equal(request.currency, "INR");
    assert.match(request.receipt, /^lv_[a-f0-9]{36}$/);
    assert.deepEqual(Object.keys(request).sort(), ["amount","currency","partial_payment","receipt"]);
    assert.equal(createRazorpayTestOrderRequest(plan, now+1, bookingConfig, config).receipt, request.receipt);
  }
  assert.notEqual(createRazorpayTestOrderRequest(makePlan("HALF"),now,bookingConfig,config).receipt,
    createRazorpayTestOrderRequest(makePlan("FULL"),now,bookingConfig,config).receipt);
});

test("Razorpay order revalidates cutoff and expiring hold", () => {
  assert.throws(() => makePlan("HALF", "2026-12-26"), /not enabled/);
  assert.throws(() => makePlan("ADVANCE", "2026-12-26"), /not enabled/);
  const plan = makePlan("FULL", "2026-12-26");
  assert.equal(createRazorpayTestOrderRequest(plan, now, bookingConfig, config).amount, plan.duePaise);
  assert.throws(() => createRazorpayTestOrderRequest(plan, plan.hold.expiresAtMs, bookingConfig, config), /active inventory hold/);
});

test("order create rejects cross-receipt, malformed, paid and amount-tampered responses", async () => {
  const plan = makePlan();
  for (const createdOrder of [
    { receipt: "other-receipt" }, { currency: "USD" }, { amount: 1 },
    { id: "pay_notOrder" }, { status: "paid" }, { amount_paid: 1 }, { partial_payment: true },
  ]) {
    await assert.rejects(() => createRazorpayTestCheckout(plan, () => now, bookingConfig, config,
      mockTransport(plan, { createdOrder })), /does not match/);
  }
});

test("ambiguous order timeout is not blindly retried, and order completed after hold expiry is not exposed", async () => {
  const plan = makePlan();
  const t = mockTransport(plan, { orderCreationError: true });
  await assert.rejects(() => createRazorpayTestCheckout(plan, () => now, bookingConfig, config, t), /timeout/);
  assert.equal(t.counters.create, 1);
  let calls = 0;
  await assert.rejects(() => createRazorpayTestCheckout(plan,
    () => calls++ === 0 ? now : plan.hold.expiresAtMs, bookingConfig, config, mockTransport(plan)), /active inventory hold/);
});

test("constant-time HMAC predicate accepts exact raw bytes, rejects modified JSON, malformed or swapped secrets", () => {
  const raw = Buffer.from(' { "event":"payment.captured", "note":"தமிழ்" }');
  const signature = sha(raw);
  assert.equal(verifyRazorpayWebhookSignature(raw, signature, webhookSecret), true);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.from(JSON.stringify(JSON.parse(raw.toString()))), signature, webhookSecret), false);
  for (const bad of [null, "zz".repeat(32), "a".repeat(63), "a".repeat(65), "a".repeat(64)]) {
    assert.equal(verifyRazorpayWebhookSignature(raw, bad, webhookSecret), false);
  }
  assert.equal(verifyRazorpayWebhookSignature(raw, signature, "different-secret"), false);
  assert.equal(verifyRazorpayWebhookSignature(raw, signature, apiSecret), false);
  const checkoutHash = sha(orderId+"|"+paymentId,apiSecret);
  assert.equal(verifyRazorpayCheckoutSignature(orderId,paymentId,checkoutHash,apiSecret),true);
  assert.equal(verifyRazorpayCheckoutSignature("order_Other",paymentId,checkoutHash,apiSecret),false);
  assert.equal(verifyRazorpayWebhookSignature(raw, checkoutHash, webhookSecret),false);
});

test("invalid webhook signature, malformed JSON and missing event ID make no verification calls", async () => {
  const f = await fixture();
  const bad = Buffer.from("not JSON");
  assert.equal((await verify(f, { signature: "0".repeat(64) })).kind, "REJECTED");
  assert.equal((await verify(f, { body: bad })).kind, "REJECTED");
  assert.equal((await verify(f, { eventId: "" })).kind, "REJECTED");
  assert.equal(f.transport.counters.order, 0);
  assert.equal(f.transport.counters.payment, 0);
});

test("signed events from different merchant or order never mutate booking or query payment", async () => {
  const f = await fixture();
  const f1 = await verify(f, { body: webhook(f.plan, { account: "acc_Other" }) });
  const f2 = await verify(f, { body: webhook(f.plan, { payment: { order_id: "order_Other" } }) });
  assert.equal(f1.kind, "UNMATCHED");
  assert.equal(f2.kind, "UNMATCHED");
  assert.equal(f1.state, f.state);
  assert.equal(f.transport.counters.payment, 0);
});

test("authorized, failed and pending notifications never confirm", async () => {
  const f = await fixture();
  for (const event of ["payment.authorized","payment.failed","payment.pending"]) {
    const r = await verify(f,{body:webhook(f.plan,{event})});
    assert.equal(r.kind,"VERIFIED");
    assert.equal(r.state.status,"PAYMENT_PENDING");
  }
  assert.equal(f.transport.counters.payment,0);
});

test("captured exact advance/half/full requires independent payment and paid order then inventory commit", async () => {
  for (const mode of ["ADVANCE","HALF","FULL"]) {
    const f = await fixture(mode);
    const v = await verify(f);
    assert.equal(v.kind,"VERIFIED");
    assert.equal(v.evidence.status,"CAPTURE_VERIFIED");
    assert.equal(v.state.status,"PAYMENT_VERIFIED");
    assert.equal(v.evidence.amountPaise,f.plan.duePaise);
    assert.equal(f.transport.counters.payment,1);
    assert.equal(f.transport.counters.order,1);
    const c = confirmFromInventoryCommit(v.state,commit(v.state),now+3000,bookingConfig);
    assert.equal(c.status,"CONFIRMED");
    assert.equal(c.receivedPaise,f.plan.duePaise);
    assert.equal(c.remainingPaise,f.plan.quote.totalPaise-f.plan.duePaise);
  }
});

test("API authorized/uncaptured/unpaid or transport unknown fails closed even with signed capture", async () => {
  for (const overrides of [
    { fetchedPayment: { status: "authorized", captured: false } },
    { fetchedPayment: { captured: false } }, { fetchedOrder: { status: "attempted" } },
    { fetchError: true },
  ]) {
    const f = await fixture("FULL",overrides);
    const r = await verify(f);
    assert.equal(r.kind,"RETRY_REQUIRED");
    assert.equal(r.state.status,"PAYMENT_PENDING");
  }
});

test("cross-order API response and captured but mismatched amount/currency/order economics go to review", async () => {
  for (const [overrides, reason] of [
    [{ fetchedPayment: { order_id: "order_Other" } },"PROVIDER_ORDER_MISMATCH"],
    [{ fetchedOrder: { receipt: "other" } },"PROVIDER_ORDER_MISMATCH"],
    [{ fetchedPayment: { amount: 1 } },"PAYMENT_MISMATCH"],
    [{ fetchedPayment: { currency: "USD" } },"PAYMENT_MISMATCH"],
    [{ fetchedOrder: { amount_paid: 1 } },"PAYMENT_MISMATCH"],
    [{ fetchedOrder: { amount_due: 1 } },"PAYMENT_MISMATCH"],
    [{ fetchedPayment: { method: "emi" } },"PAYMENT_MISMATCH"],
    [{ fetchedPayment: { international: true } },"PAYMENT_MISMATCH"],
  ]) {
    const f = await fixture("HALF",overrides);
    const r = await verify(f);
    assert.equal(r.state.status,"MANUAL_REVIEW");
    assert.equal(r.state.reason,reason);
    assert.equal(r.evidence.status,"REVIEW_REQUIRED");
  }
  const f = await fixture();
  const r = await verify(f,{body:webhook(f.plan,{payment:{amount:1}})});
  assert.equal(r.state.status,"MANUAL_REVIEW");
});

test("completed event replays are deduped after HMAC; conflicting payload for same event ID is blocked", async () => {
  const f = await fixture();
  const v = await verify(f);
  const duplicate = await verify(f,{completed:v.identity,state:v.state});
  assert.equal(duplicate.kind,"DUPLICATE");
  assert.equal(duplicate.state,v.state);
  assert.equal(f.transport.counters.payment,1);
  const conflict = await verify(f,{completed:v.identity,state:v.state,body:webhook(f.plan,{payment:{amount:12}})});
  assert.equal(conflict.kind,"EVENT_CONFLICT");
  assert.equal(conflict.state,v.state);
  assert.equal(f.transport.counters.payment,1);
  const spoof = await verify(f,{completed:v.identity,signature:"0".repeat(64)});
  assert.equal(spoof.kind,"REJECTED");
});

test("different event IDs for same capture never double-credit or auto-confirm again", async () => {
  const f = await fixture();
  const v = await verify(f);
  const another = await verify(f,{state:v.state,eventId:"event_order_paid",body:webhook(f.plan,{event:"order.paid"})});
  assert.equal(another.state,v.state);
  const c = confirmFromInventoryCommit(v.state,commit(v.state),now+3000,bookingConfig);
  const replay = await verify(f,{state:c,eventId:"event_retry"});
  assert.equal(replay.state,c);
  assert.equal(replay.state.receivedPaise,f.plan.duePaise);
});

test("late capture at/after hold expiration and slow fetch crossing expiry become manual review", async () => {
  const f = await fixture();
  const late = await verify(f,{clock:()=>f.plan.hold.expiresAtMs});
  assert.equal(late.state.status,"MANUAL_REVIEW");
  assert.equal(late.state.reason,"LATE_PAYMENT");
  let calls=0;
  const slow = await verify(f,{clock:()=>calls++===0 ? f.plan.hold.expiresAtMs-1 : f.plan.hold.expiresAtMs+1});
  assert.equal(slow.state.status,"MANUAL_REVIEW");
  assert.equal(slow.state.reason,"LATE_PAYMENT");
});

test("refund state is review only and never cancels a confirmed room or creates another payment", async () => {
  const f = await fixture("FULL",{fetchedPayment:{amount_refunded:1,refund_status:"partial"}});
  const r = await verify(f);
  assert.equal(r.state.status,"MANUAL_REVIEW");
  assert.equal(r.state.reason,"PAYMENT_REFUNDED");
  const original = await fixture();
  const v = await verify(original);
  const c = confirmFromInventoryCommit(v.state,commit(v.state),now+3000,bookingConfig);
  const refunded = await verify(f,{state:c,body:webhook(f.plan,{event:"refund.processed"}),eventId:"event_refund",clock:()=>now+5000});
  assert.equal(refunded.state.status,"CONFIRMED");
  assert.equal(refunded.state.review.reason,"PAYMENT_REFUNDED");
  assert.equal(refunded.state.receivedPaise,c.receivedPaise);
});

test("signed refund arriving before API refund state becomes visible cannot create a capture", async () => {
  const f = await fixture();
  const r = await verify(f,{body:webhook(f.plan,{event:"refund.created"}),eventId:"event_refund_pending"});
  assert.equal(r.kind,"RETRY_REQUIRED");
  assert.equal(r.state.status,"PAYMENT_PENDING");
});

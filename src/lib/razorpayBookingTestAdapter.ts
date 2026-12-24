/**
 * TEST-ONLY Razorpay adapter. No real HTTP client, SDK, route, credentials, or
 * checkout UI. Transport is injected by synthetic tests; production must use
 * a separately approved authenticated server integration.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  applyPaymentEvidence, bindPaymentOrder, planCheckout,
  DEFAULT_BOOKING_PAYMENT_CONFIG,
} from "./bookingPaymentPolicy.ts";
import type {
  BookingPaymentConfig, Checkout, CheckoutPlan, PaymentEvidence,
  PendingCheckout, ProviderReviewEvidence,
} from "./bookingPaymentPolicy.ts";

type PaymentMethod = "upi" | "card" | "netbanking" | "wallet";
type FeeApproval =
  | Readonly<{ kind: "UNAPPROVED" }>
  | Readonly<{ kind: "APPROVED_INCLUSIVE_TARIFF"; tariffVersion: string; approvalRef: string }>
  | Readonly<{ kind: "PROVIDER_CUSTOMER_FEE_BEARER"; supportApprovalRef: string; ownerApprovalRef: string }>;

export type RazorpayTestConfig = Readonly<{
  enabled: boolean;
  environment: "TEST";
  merchantAccountId: string;
  feeApproval: FeeApproval;
  approvedPaymentMethods: readonly PaymentMethod[];
}>;

export const DEFAULT_RAZORPAY_TEST_CONFIG: RazorpayTestConfig = Object.freeze({
  enabled: false,
  environment: "TEST",
  merchantAccountId: "",
  feeApproval: Object.freeze({ kind: "UNAPPROVED" }),
  approvedPaymentMethods: Object.freeze([]),
});

export type OrderRequest = Readonly<{
  amount: number;
  currency: "INR";
  receipt: string;
  partial_payment: false;
}>;

/** Injected fake transport only. The adapter never creates a network transport,
 * accepts credentials, initiates a capture/refund, or calls a live account.
 */
export type RazorpayTestTransport = Readonly<{
  environment: "TEST";
  merchantAccountId: string;
  createOrder(request: OrderRequest): Promise<unknown>;
  fetchOrder(orderId: string): Promise<unknown>;
  fetchPayment(paymentId: string): Promise<unknown>;
}>;

type JsonRecord = Record<string, unknown>;
const MAX_BODY_BYTES = 256 * 1024;
const validId = (value: unknown, prefix: string): value is string =>
  typeof value === "string" && new RegExp("^" + prefix + "_[A-Za-z0-9]+$").test(value) && value.length <= 100;
const nonempty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 200;
const obj = (value: unknown): JsonRecord | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonRecord : null;
const valueAt = (record: JsonRecord | null, key: string) => obj(record?.[key]);

function requireTest(config: RazorpayTestConfig, transport?: RazorpayTestTransport): void {
  if (config.enabled !== true || config.environment !== "TEST" ||
      !validId(config.merchantAccountId, "acc") ||
      (transport && (transport.environment !== "TEST" ||
        transport.merchantAccountId !== config.merchantAccountId))) {
    throw new Error("Unconfigured or non-test Razorpay integration");
  }
}

function requireFeeApproval(plan: CheckoutPlan, config: RazorpayTestConfig): void {
  // Razorpay's Customer Fee Bearer model can change the amount reported by APIs.
  // No such contract is assumed until eligibility, pricing and report semantics
  // are independently approved and tested. Do not add our own surcharge.
  if (config.feeApproval.kind !== "APPROVED_INCLUSIVE_TARIFF" ||
      !nonempty(config.feeApproval.approvalRef) ||
      config.feeApproval.tariffVersion !== plan.quote.rateVersion ||
      config.approvedPaymentMethods.length === 0) {
    throw new Error("No supported approved fee-recovery tariff; checkout disabled");
  }
}

function receiptFor(plan: CheckoutPlan, merchantAccountId: string): string {
  // Stable, opaque, <=40 ASCII characters. Persist before creating the order;
  // on an ambiguous creation response, reconcile the existing receipt, not a new order.
  const identity = JSON.stringify([
    merchantAccountId, plan.hold.id, plan.hold.bookingId, plan.quote.id,
    plan.quote.rateVersion, plan.mode, plan.duePaise, plan.quote.currency,
  ]);
  return "lv_" + createHash("sha256").update(identity).digest("hex").slice(0, 36);
}

export function createRazorpayTestOrderRequest(
  plan: CheckoutPlan, nowMs: number,
  bookingConfig: BookingPaymentConfig = DEFAULT_BOOKING_PAYMENT_CONFIG,
  config: RazorpayTestConfig = DEFAULT_RAZORPAY_TEST_CONFIG,
): OrderRequest {
  requireTest(config);
  requireFeeApproval(plan, config);
  const current = planCheckout(plan.quote, plan.mode, plan.hold, nowMs, bookingConfig);
  if (current.duePaise !== plan.duePaise || current.duePaise < 100 ||
      current.quote.currency !== "INR") throw new Error("Invalid Razorpay order amount");
  // Advance/half/full is chosen at our server, then each order charges that exact
  // amount. Razorpay's partial_payment is deliberately false.
  return Object.freeze({
    amount: current.duePaise,
    currency: "INR",
    receipt: receiptFor(current, config.merchantAccountId),
    partial_payment: false,
  });
}

export async function createRazorpayTestCheckout(
  plan: CheckoutPlan, clock: () => number,
  bookingConfig: BookingPaymentConfig,
  config: RazorpayTestConfig,
  transport: RazorpayTestTransport,
): Promise<PendingCheckout> {
  requireTest(config, transport);
  const requestedAtMs = clock();
  const request = createRazorpayTestOrderRequest(plan, requestedAtMs, bookingConfig, config);
  const result = obj(await transport.createOrder(request));
  if (!result || result.entity !== "order" || !validId(result.id, "order") ||
      result.receipt !== request.receipt || result.currency !== request.currency ||
      result.amount !== request.amount || result.amount_due !== request.amount ||
      result.amount_paid !== 0 || result.status !== "created" ||
      (result.partial_payment !== undefined && result.partial_payment !== false)) {
    throw new Error("Razorpay order response does not match the approved booking");
  }
  const boundAtMs = clock();
  if (boundAtMs < requestedAtMs) throw new Error("Invalid trusted clock");
  return bindPaymentOrder(plan, {
    provider: "RAZORPAY",
    merchantAccountId: config.merchantAccountId,
    orderId: result.id,
    holdId: plan.hold.id,
    bookingId: plan.hold.bookingId,
    currency: request.currency,
    amountPaise: request.amount,
  }, boundAtMs, bookingConfig);
}

/** Raw HTTP bytes, never parsed/reformatted JSON. Strict hex parsing followed
 * by a constant-time comparison of equal-length digests.
 */
export function verifyRazorpayWebhookSignature(
  rawBody: Uint8Array, signature: string | null, webhookSecret: string,
): boolean {
  if (!(rawBody instanceof Uint8Array) || rawBody.byteLength === 0 ||
      rawBody.byteLength > MAX_BODY_BYTES || !signature ||
      !/^[0-9a-f]{64}$/i.test(signature) || !nonempty(webhookSecret)) return false;
  const expected = createHmac("sha256", webhookSecret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

/** Checkout signatures authenticate a browser callback, not captured funds.
 * Never use this boolean to confirm a booking or construct payment evidence.
 * The order ID must come from the stored order, NOT from the client response.
 */
export function verifyRazorpayCheckoutSignature(
  storedOrderId: string, paymentId: string, signature: string | null, keySecret: string,
): boolean {
  if (!validId(storedOrderId, "order") || !validId(paymentId, "pay") ||
      !signature || !/^[0-9a-f]{64}$/i.test(signature) || !nonempty(keySecret)) return false;
  const expected = createHmac("sha256", keySecret).update(storedOrderId + "|" + paymentId).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export type EventIdentity = Readonly<{
  merchantAccountId: string;
  eventId: string;
  bodySha256: string;
  orderId: string;
  paymentId: string;
}>;
export type VerificationResult =
  | Readonly<{ kind: "REJECTED" | "UNMATCHED" | "IGNORED"; state: Checkout }>
  | Readonly<{ kind: "DUPLICATE" | "EVENT_CONFLICT" | "RETRY_REQUIRED"; state: Checkout; identity: EventIdentity }>
  | Readonly<{ kind: "VERIFIED"; state: Checkout; identity: EventIdentity; evidence: PaymentEvidence }>;

const eventTypes = ["payment.captured", "order.paid", "payment.authorized", "payment.failed",
  "payment.pending", "refund.created", "refund.processed", "refund.failed"];

function sameIdentity(left: EventIdentity, right: EventIdentity): boolean {
  return left.merchantAccountId === right.merchantAccountId && left.eventId === right.eventId &&
    left.bodySha256 === right.bodySha256 && left.orderId === right.orderId && left.paymentId === right.paymentId;
}

/** Verify the HMAC before parsing. Fetch authoritative payment AND order data
 * through the trusted test-account transport for every capture/refund event.
 * This returns a proposed state only: the authoritative store must persist it,
 * dedupe unique account/event and account/payment IDs transactionally, and
 * then commit inventory before a booking is confirmed.
 *
 * knownCompletedEvent must come from an authenticated persistent inbox (not
 * the browser). It must represent processing completed atomically, not an
 * incomplete attempt. Retry after transport failure with the same event.
 */
export async function verifyRazorpayTestWebhook(
  state: Checkout,
  rawBody: Uint8Array,
  signature: string | null,
  eventId: string | null,
  webhookSecret: string,
  clock: () => number,
  bookingConfig: BookingPaymentConfig,
  config: RazorpayTestConfig,
  transport: RazorpayTestTransport,
  knownCompletedEvent?: EventIdentity,
): Promise<VerificationResult> {
  requireTest(config, transport);
  const arrivedAtMs = clock();
  let checkedAtMs = arrivedAtMs;
  if (!Number.isSafeInteger(arrivedAtMs) || !Number.isFinite(new Date(arrivedAtMs).getTime()) ||
      !eventId || !/^[A-Za-z0-9_-]{1,150}$/.test(eventId) ||
      !verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
    return { kind: "REJECTED", state };
  }
  let body: JsonRecord | null;
  try {
    body = obj(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawBody)));
  } catch {
    return { kind: "REJECTED", state };
  }
  if (!body || body.entity !== "event" || !nonempty(body.event)) {
    return { kind: "REJECTED", state };
  }
  if (body.account_id !== config.merchantAccountId || state.order.provider !== "RAZORPAY" ||
      state.order.merchantAccountId !== config.merchantAccountId) {
    return { kind: "UNMATCHED", state };
  }
  if (!eventTypes.includes(body.event)) return { kind: "IGNORED", state };
  const paymentSnapshot = valueAt(valueAt(valueAt(body, "payload"), "payment"), "entity");
  if (!paymentSnapshot || paymentSnapshot.entity !== "payment" ||
      !validId(paymentSnapshot.id, "pay") || !validId(paymentSnapshot.order_id, "order")) {
    return { kind: "REJECTED", state };
  }
  if (paymentSnapshot.order_id !== state.order.orderId) return { kind: "UNMATCHED", state };
  const identity: EventIdentity = Object.freeze({
    merchantAccountId: config.merchantAccountId, eventId,
    bodySha256: createHash("sha256").update(rawBody).digest("hex"),
    orderId: paymentSnapshot.order_id, paymentId: paymentSnapshot.id,
  });
  if (knownCompletedEvent) {
    if (knownCompletedEvent.eventId === eventId &&
        knownCompletedEvent.merchantAccountId === config.merchantAccountId) {
      return { kind: sameIdentity(knownCompletedEvent, identity) ? "DUPLICATE" : "EVENT_CONFLICT", state, identity };
    }
    // A caller passed evidence belonging to a different event as a completed match.
    return { kind: "EVENT_CONFLICT", state, identity };
  }
  const accepted = (evidence: PaymentEvidence): VerificationResult => ({
    kind: "VERIFIED", identity, evidence,
    state: applyPaymentEvidence(state, evidence, checkedAtMs, bookingConfig),
  });
  const review = (reason: ProviderReviewEvidence["reason"]): VerificationResult =>
    accepted({
      status: "REVIEW_REQUIRED", verificationMethod: "RAZORPAY_SIGNED_WEBHOOK_AND_API",
      provider: "RAZORPAY", merchantAccountId: identity.merchantAccountId,
      orderId: identity.orderId, paymentId: identity.paymentId, eventId: identity.eventId, reason,
    });

  if (body.event === "payment.authorized") return accepted({ status: "AUTHORIZED_ONLY" });
  if (body.event === "payment.failed") return accepted({ status: "FAILED" });
  if (body.event === "payment.pending") return accepted({ status: "PENDING" });

  let payment: JsonRecord | null;
  let order: JsonRecord | null;
  try {
    const results = await Promise.all([
      transport.fetchPayment(identity.paymentId),
      transport.fetchOrder(identity.orderId),
    ]);
    payment = obj(results[0]);
    order = obj(results[1]);
  } catch {
    return { kind: "RETRY_REQUIRED", state, identity };
  }
  checkedAtMs = clock();
  if (!Number.isSafeInteger(checkedAtMs) || !Number.isFinite(new Date(checkedAtMs).getTime()) || checkedAtMs < arrivedAtMs) {
    return { kind: "RETRY_REQUIRED", state, identity };
  }
  if (!payment || !order || payment.entity !== "payment" || order.entity !== "order" ||
      payment.id !== identity.paymentId || payment.order_id !== identity.orderId ||
      order.id !== identity.orderId ||
      order.receipt !== receiptFor(state.plan, config.merchantAccountId)) {
    return review("PROVIDER_ORDER_MISMATCH");
  }
  if (payment.status === "refunded" ||
      (typeof payment.amount_refunded === "number" && payment.amount_refunded > 0) ||
      (typeof payment.refund_status === "string" && payment.refund_status !== "")) {
    return review("PAYMENT_REFUNDED");
  }
  // Do not turn a refund event into a new capture even if a provider's fetch is
  // delayed. Reconcile actual refund status separately through an owner review.
  if (body.event.startsWith("refund.")) {
    return { kind: "RETRY_REQUIRED", state, identity };
  }
  if (payment.status !== "captured" || payment.captured !== true ||
      paymentSnapshot.status !== "captured" || paymentSnapshot.captured !== true ||
      order.status !== "paid") {
    return { kind: "RETRY_REQUIRED", state, identity };
  }
  const exact = state.order.amountPaise;
  if (payment.amount_refunded !== 0 || payment.refund_status !== null ||
      payment.currency !== "INR" || order.currency !== "INR" ||
      paymentSnapshot.currency !== "INR" || payment.international !== false ||
      payment.amount !== exact || paymentSnapshot.amount !== exact ||
      order.amount !== exact || order.amount_paid !== exact || order.amount_due !== 0 ||
      (order.partial_payment !== undefined && order.partial_payment !== false) ||
      !nonempty(payment.method) || payment.method !== paymentSnapshot.method ||
      !config.approvedPaymentMethods.some(method => method === payment.method)) {
    return review("PAYMENT_MISMATCH");
  }
  // Even capture events in an unexpectedly changed commercial configuration
  // are recorded for manual reconciliation rather than satisfying a new quote.
  try {
    requireFeeApproval(state.plan, config);
  } catch {
    return review("PAYMENT_MISMATCH");
  }

  return accepted({
    status: "CAPTURE_VERIFIED", verificationMethod: "RAZORPAY_SIGNED_WEBHOOK_AND_API",
    provider: "RAZORPAY", merchantAccountId: identity.merchantAccountId,
    orderId: identity.orderId, paymentId: identity.paymentId, eventId: identity.eventId,
    currency: "INR", amountPaise: exact, captured: true, orderPaid: true,
    // created_at is not the capture timestamp. Observe the exact verified
    // capture now, never backdate it or treat capture as bank settlement.
    receivedAtMs: checkedAtMs,
  });
}

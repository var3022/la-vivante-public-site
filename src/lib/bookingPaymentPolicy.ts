/** Pure booking policy for a future trusted server/Worker.
 * No route, external account, secret, database, or customer data is configured here.
 * Only trusted server verification may attest a captured Razorpay payment, or an authenticated owner may attest funds received in the merchant bank account. Never build a proof from a browser callback, screenshot, or guest-claimed UTR.
 */

export type PaymentMode = "ENQUIRY" | "ADVANCE" | "HALF" | "FULL";
type PaidMode = Exclude<PaymentMode, "ENQUIRY">;

export interface BookingPaymentConfig {
  readonly enabled: boolean;
  /** Owner-approved fixed advance in paise; absent means ADVANCE is not offered. */
  readonly advancePaise?: number;
}

export const DEFAULT_BOOKING_PAYMENT_CONFIG: BookingPaymentConfig =
  Object.freeze({ enabled: false });

export type BookingSelection = Readonly<{
  checkIn: string;
  checkOut: string;
  roomTypeId: string;
  ratePlanId: string;
  rooms: number;
  guests: number;
}>;

/** All nightly amounts come from the approved, server-side pricing service.
 * They include all applicable room, occupancy, package and tax amounts.
 * This is not a public request payload or the website's indicative tariff.
 */
export type TrustedRateSnapshot = Readonly<{
  quoteId: string;
  rateVersion: string;
  currency: "INR";
  selection: BookingSelection;
  nights: readonly Readonly<{ date: string; totalPaise: number }>[];
}>;

export type AuthoritativeQuote = Readonly<{
  id: string;
  rateVersion: string;
  currency: "INR";
  selection: BookingSelection;
  totalPaise: number;
}>;

export type PaymentOption = Readonly<{ mode: PaymentMode; duePaise: number }>;

const DAY_MS = 86_400_000;
const propertyDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function identity(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 200;
}

function dateOrdinal(date: string): number {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Invalid calendar date");
  }
  const timestamp = Date.parse(date + "T00:00:00.000Z");
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
    throw new Error("Invalid calendar date");
  }
  return timestamp / DAY_MS;
}

function validTime(time: number): boolean {
  return Number.isSafeInteger(time) && Number.isFinite(new Date(time).getTime());
}

/** Compare calendar days, never fractional 48-hour intervals or visitor local time. */
export function daysUntilCheckIn(checkIn: string, nowMs: number): number {
  if (!validTime(nowMs)) throw new Error("Invalid trusted current time");
  const parts = propertyDateFormatter.formatToParts(nowMs);
  const read = (kind: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === kind)?.value;
  const today = [read("year"), read("month"), read("day")].join("-");
  const days = dateOrdinal(checkIn) - dateOrdinal(today);
  if (days < 0) throw new Error("Check-in cannot be in the past");
  return days;
}

function sameSelection(a: BookingSelection, b: BookingSelection): boolean {
  return a.checkIn === b.checkIn && a.checkOut === b.checkOut &&
    a.roomTypeId === b.roomTypeId && a.ratePlanId === b.ratePlanId &&
    a.rooms === b.rooms && a.guests === b.guests;
}

/** Sum trusted nightly price rows and reject a mismatched, missing or duplicate night. */
export function buildAuthoritativeQuote(
  selection: BookingSelection,
  rates: TrustedRateSnapshot,
  nowMs: number,
): AuthoritativeQuote {
  daysUntilCheckIn(selection.checkIn, nowMs);
  const first = dateOrdinal(selection.checkIn);
  const last = dateOrdinal(selection.checkOut);
  if (last <= first || !identity(selection.roomTypeId) || !identity(selection.ratePlanId) ||
      !positiveInteger(selection.rooms) || !positiveInteger(selection.guests)) {
    throw new Error("Invalid stay selection");
  }
  if (rates.currency !== "INR" || !identity(rates.quoteId) || !identity(rates.rateVersion) ||
      !sameSelection(selection, rates.selection) || rates.nights.length !== last - first) {
    throw new Error("Missing or mismatched authoritative tariff");
  }
  const seen = new Set<number>();
  let total = 0;
  for (const night of rates.nights) {
    const day = dateOrdinal(night.date);
    if (day < first || day >= last || seen.has(day) || !positiveInteger(night.totalPaise)) {
      throw new Error("Invalid authoritative nightly tariff");
    }
    seen.add(day);
    total += night.totalPaise;
    if (!positiveInteger(total)) throw new Error("Invalid authoritative price");
  }
  return Object.freeze({
    id: rates.quoteId,
    rateVersion: rates.rateVersion,
    currency: "INR",
    selection: Object.freeze({ ...selection }),
    totalPaise: total,
  });
}

/** Enquiry is always unconfirmed. On or within two IST calendar days of
 * check-in, full payment is the only paid option. Half rounds upward to paise.
 * Advance remains unavailable until approved and configured; no default amount.
 */
export function paymentOptions(
  quote: AuthoritativeQuote,
  nowMs: number,
  config: BookingPaymentConfig = DEFAULT_BOOKING_PAYMENT_CONFIG,
): readonly PaymentOption[] {
  const days = daysUntilCheckIn(quote.selection.checkIn, nowMs);
  if (!positiveInteger(quote.totalPaise) || quote.currency !== "INR") throw new Error("Invalid quote");
  const options: PaymentOption[] = [{ mode: "ENQUIRY", duePaise: 0 }];
  if (config.enabled !== true) return options;
  const half = Math.ceil(quote.totalPaise / 2);
  if (days > 2 && half < quote.totalPaise) {
    if (config.advancePaise !== undefined && positiveInteger(config.advancePaise) &&
        config.advancePaise < half) {
      options.push({ mode: "ADVANCE", duePaise: config.advancePaise });
    }
    options.push({ mode: "HALF", duePaise: half });
  }
  options.push({ mode: "FULL", duePaise: quote.totalPaise });
  return options;
}

export type Enquiry = Readonly<{
  status: "ENQUIRY";
  quoteId: string;
  receivedPaise: 0;
}>;

export function createEnquiry(quote: AuthoritativeQuote): Enquiry {
  return { status: "ENQUIRY", quoteId: quote.id, receivedPaise: 0 };
}

/** Proof supplied only after the authoritative store atomically reserves ALL
 * requested room-nights. Do not expose payment until this operation succeeds.
 */
export type InventoryHold = Readonly<{
  status: "HELD";
  id: string;
  quoteId: string;
  bookingId: string;
  selection: BookingSelection;
  heldAtMs: number;
  expiresAtMs: number;
}>;

export type PaymentRail = "MERCHANT_UPI" | "RAZORPAY";

export type PaymentOrder = Readonly<{
  /** Persist the exact approved payment rail and merchant account. */
  provider: PaymentRail;
  merchantAccountId: string;
  orderId: string;
  holdId: string;
  bookingId: string;
  currency: "INR";
  amountPaise: number;
}>;

export type CheckoutPlan = Readonly<{
  quote: AuthoritativeQuote;
  hold: InventoryHold;
  mode: PaidMode;
  duePaise: number;
}>;

/** Validate at the server before requesting any provider payment order.
 * Re-evaluate at confirmation because time may have crossed the IST cutoff.
 */
export function planCheckout(
  quote: AuthoritativeQuote,
  mode: PaidMode,
  hold: InventoryHold,
  nowMs: number,
  config: BookingPaymentConfig = DEFAULT_BOOKING_PAYMENT_CONFIG,
): CheckoutPlan {
  const option = paymentOptions(quote, nowMs, config).find((x) => x.mode === mode && x.duePaise > 0);
  if (!option) throw new Error("Payment mode is not enabled for this stay");
  if (hold.status !== "HELD" || !identity(hold.id) || !identity(hold.bookingId) ||
      hold.quoteId !== quote.id || !sameSelection(hold.selection, quote.selection) ||
      !validTime(hold.heldAtMs) || !validTime(hold.expiresAtMs) ||
      hold.heldAtMs > nowMs || nowMs >= hold.expiresAtMs) {
    throw new Error("A matching active inventory hold is required");
  }
  return Object.freeze({
    quote,
    hold: Object.freeze({ ...hold, selection: Object.freeze({ ...hold.selection }) }),
    mode,
    duePaise: option.duePaise,
  });
}

type CheckoutBase = Readonly<{
  plan: CheckoutPlan;
  order: PaymentOrder;
  startedAtMs: number;
}>;

type VerifiedReceiptBase = Readonly<{
  merchantAccountId: string;
  orderId: string;
  /** Durable unique identity of the captured provider payment or observed bank credit. */
  paymentId: string;
  eventId: string;
  currency: "INR";
  amountPaise: number;
  /** For Razorpay, server observation of the verified capture; not bank settlement. */
  receivedAtMs: number;
}>;

/** Only authenticated server adapters may construct these verified proofs. */
export type VerifiedManualReceipt = VerifiedReceiptBase & Readonly<{
  status: "FUNDS_RECEIVED";
  verificationMethod: "OWNER_VERIFIED_MERCHANT_UPI";
  verifiedByOwnerId: string;
  provider: "MERCHANT_UPI";
}>;
export type VerifiedRazorpayReceipt = VerifiedReceiptBase & Readonly<{
  status: "CAPTURE_VERIFIED";
  verificationMethod: "RAZORPAY_SIGNED_WEBHOOK_AND_API";
  provider: "RAZORPAY";
  captured: true;
  orderPaid: true;
}>;

export type VerifiedReceipt = VerifiedManualReceipt | VerifiedRazorpayReceipt;

export type ProviderReviewEvidence = Readonly<{
  status: "REVIEW_REQUIRED";
  verificationMethod: "RAZORPAY_SIGNED_WEBHOOK_AND_API";
  provider: "RAZORPAY";
  merchantAccountId: string;
  orderId: string;
  paymentId: string;
  eventId: string;
  reason: "PAYMENT_MISMATCH" | "PAYMENT_REFUNDED" | "PROVIDER_ORDER_MISMATCH";
}>;

export type PaymentEvidence =
  | VerifiedReceipt
  | ProviderReviewEvidence
  | Readonly<{ status: "UNKNOWN" | "PENDING" | "FAILED" | "AUTHORIZED_ONLY" }>;

export type ReviewReason = "LATE_PAYMENT" | "PAYMENT_MISMATCH" |
  "DUPLICATE_OR_CONFLICTING_PAYMENT" | "HOLD_EXPIRED_AFTER_PAYMENT" |
  "PAYMENT_POLICY_CHANGED" | "INVENTORY_COMMIT_MISMATCH" |
  "PAYMENT_REFUNDED" | "PROVIDER_ORDER_MISMATCH";

export type InventoryCommit = Readonly<{
  status: "COMMITTED";
  commitId: string;
  holdId: string;
  bookingId: string;
  quoteId: string;
  provider: string;
  merchantAccountId: string;
  orderId: string;
  paymentId: string;
  committedAtMs: number;
}>;

export type PendingCheckout = CheckoutBase & Readonly<{ status: "PAYMENT_PENDING" }>;
export type ExpiredCheckout = CheckoutBase & Readonly<{ status: "HOLD_EXPIRED" }>;
export type VerifiedCheckout = CheckoutBase & Readonly<{
  status: "PAYMENT_VERIFIED";
  receipt: VerifiedReceipt;
  verifiedAtMs: number;
}>;
export type ReviewCheckout = CheckoutBase & Readonly<{
  status: "MANUAL_REVIEW";
  reason: ReviewReason;
  receipt?: VerifiedReceipt;
  additionalReceipt?: VerifiedReceipt;
  providerReview?: ProviderReviewEvidence;
}>;
export type ConfirmedCheckout = CheckoutBase & Readonly<{
  status: "CONFIRMED";
  receipt: VerifiedReceipt;
  commit: InventoryCommit;
  receivedPaise: number;
  remainingPaise: number;
  review?: Readonly<{ reason: ReviewReason; receipt?: VerifiedReceipt; providerReview?: ProviderReviewEvidence }>;
}>;

export type Checkout = PendingCheckout | ExpiredCheckout | VerifiedCheckout | ReviewCheckout | ConfirmedCheckout;

export function bindPaymentOrder(
  plan: CheckoutPlan,
  order: PaymentOrder,
  nowMs: number,
  config: BookingPaymentConfig = DEFAULT_BOOKING_PAYMENT_CONFIG,
): PendingCheckout {
  // Rebuild the plan from trusted data: an expired hold or changed policy must fail.
  const current = planCheckout(plan.quote, plan.mode, plan.hold, nowMs, config);
  if (current.duePaise !== plan.duePaise || order.amountPaise !== current.duePaise ||
      order.currency !== current.quote.currency || order.holdId !== current.hold.id ||
      order.bookingId !== current.hold.bookingId ||
      !["MERCHANT_UPI", "RAZORPAY"].includes(order.provider) || !identity(order.merchantAccountId) || !identity(order.orderId)) {
    throw new Error("Payment order does not match the held booking");
  }
  return { status: "PAYMENT_PENDING", plan: current, order: Object.freeze({ ...order }), startedAtMs: nowMs };
}

function matchOrder(state: Checkout, receipt: VerifiedReceipt | ProviderReviewEvidence): boolean {
  return receipt.provider === state.order.provider &&
    receipt.merchantAccountId === state.order.merchantAccountId &&
    receipt.orderId === state.order.orderId;
}

function receiptMatches(a: VerifiedReceipt, b: VerifiedReceipt): boolean {
  return a.provider === b.provider && a.merchantAccountId === b.merchantAccountId &&
    a.orderId === b.orderId && a.paymentId === b.paymentId &&
    a.amountPaise === b.amountPaise && a.currency === b.currency;
}

function review(state: Checkout, reason: ReviewReason, receipt: VerifiedReceipt): Checkout {
  // A subsequent additional payment must never unconfirm a fulfilled reservation.
  if (state.status === "CONFIRMED") return { ...state, review: { reason, receipt } };
  if (state.status === "PAYMENT_VERIFIED") {
    return { ...state, status: "MANUAL_REVIEW", reason, additionalReceipt: receipt };
  }
  if (state.status === "MANUAL_REVIEW") {
    if ((state.receipt && receiptMatches(state.receipt, receipt)) ||
        (state.additionalReceipt && receiptMatches(state.additionalReceipt, receipt))) return state;
    return state.receipt ? { ...state, additionalReceipt: receipt } : { ...state, receipt };
  }
  return { ...state, status: "MANUAL_REVIEW", reason, receipt };
}

/** Expiry prevents auto-confirmation. The authoritative store must release the
 * room-night hold atomically only when it is uncommitted and eligible for expiry.
 */
export function expireCheckout(state: Checkout, nowMs: number): Checkout {
  if (!validTime(nowMs)) throw new Error("Invalid trusted current time");
  if (nowMs < state.plan.hold.expiresAtMs) return state;
  if (state.status === "PAYMENT_PENDING") return { ...state, status: "HOLD_EXPIRED" };
  if (state.status === "PAYMENT_VERIFIED") {
    return { ...state, status: "MANUAL_REVIEW", reason: "HOLD_EXPIRED_AFTER_PAYMENT" };
  }
  return state;
}

/** A verified exact receipt is NOT yet a booking confirmation.
 * Persist events and payments using unique provider/merchant/event & payment IDs;
 * owner authorization/manual bank reconciliation or provider server verification, and global payment uniqueness occur outside.
 */
export function applyPaymentEvidence(
  original: Checkout,
  evidence: PaymentEvidence,
  nowMs: number,
  config: BookingPaymentConfig = DEFAULT_BOOKING_PAYMENT_CONFIG,
): Checkout {
  if (!validTime(nowMs)) throw new Error("Invalid trusted current time");
  const state = expireCheckout(original, nowMs);
  if (evidence.status === "REVIEW_REQUIRED") {
    if (!matchOrder(state, evidence) || evidence.verificationMethod !== "RAZORPAY_SIGNED_WEBHOOK_AND_API" ||
        !identity(evidence.paymentId) || !identity(evidence.eventId)) return state;
    const providerReview = Object.freeze({ ...evidence });
    if (state.status === "CONFIRMED") {
      return { ...state, review: { reason: providerReview.reason, providerReview } };
    }
    if (state.status === "MANUAL_REVIEW") return { ...state, providerReview };
    return { ...state, status: "MANUAL_REVIEW", reason: providerReview.reason, providerReview };
  }
  if (evidence.status !== "FUNDS_RECEIVED" && evidence.status !== "CAPTURE_VERIFIED") return state;

  // Wrong-order/merchant evidence belongs in an unmatched-payment inbox, never here.
  if (!matchOrder(state, evidence)) return state;
  const receipt = Object.freeze({ ...evidence });
  const validProof = receipt.status === "FUNDS_RECEIVED"
    ? receipt.provider === "MERCHANT_UPI" &&
      receipt.verificationMethod === "OWNER_VERIFIED_MERCHANT_UPI" && identity(receipt.verifiedByOwnerId)
    : receipt.provider === "RAZORPAY" &&
      receipt.verificationMethod === "RAZORPAY_SIGNED_WEBHOOK_AND_API" &&
      receipt.captured === true && receipt.orderPaid === true;
  if (!validProof || !identity(receipt.paymentId) || !identity(receipt.eventId) ||
      !validTime(receipt.receivedAtMs) || receipt.receivedAtMs < state.startedAtMs ||
      receipt.receivedAtMs > nowMs || receipt.currency !== state.order.currency ||
      receipt.amountPaise !== state.plan.duePaise || !positiveInteger(receipt.amountPaise)) {
    return review(state, "PAYMENT_MISMATCH", receipt);
  }
  if (state.status === "CONFIRMED" || state.status === "PAYMENT_VERIFIED") {
    return receiptMatches(state.receipt, receipt) ? state :
      review(state, "DUPLICATE_OR_CONFLICTING_PAYMENT", receipt);
  }
  if (state.status === "MANUAL_REVIEW") return review(state, state.reason, receipt);
  if (state.status === "HOLD_EXPIRED" || receipt.receivedAtMs >= state.plan.hold.expiresAtMs ||
      nowMs >= state.plan.hold.expiresAtMs) return review(state, "LATE_PAYMENT", receipt);
  // If midnight IST tightened partial-payment eligibility after checkout began,
  // require owner reconciliation rather than silently honor an invalid option.
  try {
    const option = paymentOptions(state.plan.quote, nowMs, config)
      .find((x) => x.mode === state.plan.mode && x.duePaise === state.plan.duePaise);
    if (!option) return review(state, "PAYMENT_POLICY_CHANGED", receipt);
  } catch {
    return review(state, "PAYMENT_POLICY_CHANGED", receipt);
  }
  return { ...state, status: "PAYMENT_VERIFIED", receipt, verifiedAtMs: nowMs };
}

/** Reflect ONLY the authoritative transaction's committed reservation. That
 * transaction must revalidate the payment policy, match/claim the active
 * room-night hold & unique bank-credit ID, write the confirmed booking/collected
 * amount/event, and commit atomically. Supply the commit-time configuration.
 */
export function confirmFromInventoryCommit(
  state: Checkout,
  commit: InventoryCommit,
  nowMs: number,
  config: BookingPaymentConfig = DEFAULT_BOOKING_PAYMENT_CONFIG,
): Checkout {
  if (!validTime(nowMs)) throw new Error("Invalid trusted current time");
  if (state.status === "CONFIRMED") return state;
  if (state.status !== "PAYMENT_VERIFIED") throw new Error("Verified funds are required");
  if (commit.status !== "COMMITTED" || !identity(commit.commitId) ||
      commit.holdId !== state.plan.hold.id || commit.bookingId !== state.plan.hold.bookingId ||
      commit.quoteId !== state.plan.quote.id || commit.provider !== state.receipt.provider ||
      commit.merchantAccountId !== state.receipt.merchantAccountId ||
      commit.orderId !== state.receipt.orderId || commit.paymentId !== state.receipt.paymentId ||
      !validTime(commit.committedAtMs) || commit.committedAtMs < state.verifiedAtMs ||
      commit.committedAtMs > nowMs || commit.committedAtMs >= state.plan.hold.expiresAtMs) {
    return { ...state, status: "MANUAL_REVIEW", reason: "INVENTORY_COMMIT_MISMATCH" };
  }
  try {
    const option = paymentOptions(state.plan.quote, commit.committedAtMs, config)
      .find((x) => x.mode === state.plan.mode && x.duePaise === state.plan.duePaise);
    if (!option) return { ...state, status: "MANUAL_REVIEW", reason: "PAYMENT_POLICY_CHANGED" };
  } catch {
    return { ...state, status: "MANUAL_REVIEW", reason: "PAYMENT_POLICY_CHANGED" };
  }
  return {
    ...state,
    status: "CONFIRMED",
    commit: Object.freeze({ ...commit }),
    receivedPaise: state.receipt.amountPaise,
    remainingPaise: state.plan.quote.totalPaise - state.receipt.amountPaise,
  };
}

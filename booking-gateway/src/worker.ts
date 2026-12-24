import { createHash, createHmac, randomUUID } from "node:crypto";
import {
  applyPaymentEvidence, buildAuthoritativeQuote, confirmFromInventoryCommit,
  daysUntilCheckIn, paymentOptions, planCheckout,
} from "../../src/lib/bookingPaymentPolicy.ts";
import type {
  AuthoritativeQuote, BookingSelection, Checkout, CheckoutPlan, InventoryHold, PaymentMode,
  PaymentEvidence,
} from "../../src/lib/bookingPaymentPolicy.ts";
import {
  createRazorpayTestCheckout, createRazorpayTestOrderRequest, verifyRazorpayTestWebhook,
} from "../../src/lib/razorpayBookingTestAdapter.ts";
import type {
  EventIdentity, OrderRequest, RazorpayTestConfig, RazorpayTestTransport,
} from "../../src/lib/razorpayBookingTestAdapter.ts";
import { SANDBOX_UI } from "./sandboxUi.ts";

type SqlValue = string | number | null;
export interface SandboxStatement {
  bind(...values: SqlValue[]): SandboxStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
}
export interface SandboxDb {
  prepare(sql: string): SandboxStatement;
  batch(statements: SandboxStatement[]): Promise<unknown>;
}
export type SandboxEnv = Readonly<{ BOOKING_SANDBOX_ENABLED?: string; DB?: SandboxDb }>;

const DAY = 86_400_000;
const DEMO_CONFIG = Object.freeze({ enabled: true, advancePaise: 35000 });
const RAZORPAY_CONFIG: RazorpayTestConfig = Object.freeze({
  enabled: true, environment: "TEST", merchantAccountId: "acc_DemoOnly",
  feeApproval: Object.freeze({
    kind: "APPROVED_INCLUSIVE_TARIFF", tariffVersion: "synthetic-tariff-v1",
    approvalRef: "synthetic-fixture-not-owner-approval",
  }),
  approvedPaymentMethods: Object.freeze(["upi"] as const),
});
const MOCK_SECRET = "fixture-only-not-a-real-provider-secret";
const HOLD_MS = 15 * 60 * 1000; // synthetic demo only, not approved business policy
const DB_NOW = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
});
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const demoId = (prefix: string) => prefix + "_" + randomUUID().replaceAll("-", "");
const dbs = (db: SandboxDb, sql: string, ...args: SqlValue[]) => db.prepare(sql).bind(...args);
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

function today(now: number): string {
  const parts = fmt.formatToParts(now);
  const get = (k: string) => parts.find(p => p.type === k)?.value;
  return [get("year"), get("month"), get("day")].join("-");
}
function addDays(date: string, days: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);
}
function nights(start: string, end: string): string[] {
  const count = (Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / DAY;
  if (!Number.isInteger(count) || count < 1 || count > 7) throw new ApiError(400, "Demo stay must be one to seven nights");
  if (addDays(start, 0) !== start || addDays(end, 0) !== end) throw new ApiError(400, "Invalid stay date");
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}
function requireFields(value: unknown, allowed: readonly string[]): Json {
  if (!isObj(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new ApiError(400, "Unexpected demo input; no personal information is accepted");
  }
  return value;
}
function requestKey(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(value)) throw new ApiError(400, "Missing synthetic request key");
  return value;
}
function makeQuote(input: Json, now: number): AuthoritativeQuote {
  if (typeof input.checkIn !== "string" || typeof input.checkOut !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(input.checkOut) ||
      typeof input.guests !== "number" || !Number.isInteger(input.guests) || input.guests < 1 || input.guests > 3) {
    throw new ApiError(400, "Choose demo dates and one to three synthetic guests");
  }
  try {
    if (daysUntilCheckIn(input.checkIn, now) > 29 ||
        daysUntilCheckIn(input.checkOut, now) > 30) throw new ApiError(400, "Outside synthetic 30-day window");
    const dates = nights(input.checkIn, input.checkOut);
    const selection: BookingSelection = {
      checkIn: input.checkIn, checkOut: input.checkOut, roomTypeId: "DEMO_DELUXE",
      ratePlanId: "DEMO_ROOM_ONLY", rooms: 1, guests: input.guests,
    };
    // Invented test tariff: ₹1,990 + ₹500 third guest/night. Not a real offer.
    const each = 199000 + Math.max(0, input.guests - 2) * 50000;
    return buildAuthoritativeQuote(selection, {
      currency: "INR", rateVersion: "synthetic-tariff-v1",
      quoteId: "demoquote_" + sha(JSON.stringify(selection)).slice(0, 32),
      selection, nights: dates.map(date => ({ date, totalPaise: each })),
    }, now);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(400, "Invalid demo stay dates");
  }
}

async function verifyDb(db: SandboxDb): Promise<void> {
  const row = await dbs(db, "SELECT value FROM demo_meta WHERE key='role'").first<{value:string}>();
  if (row?.value !== "synthetic-booking-sandbox-v1") throw new ApiError(503, "Synthetic database not configured");
}
async function seedDemo(db: SandboxDb, now: number): Promise<void> {
  const row = await dbs(db, "SELECT COUNT(*) AS n FROM demo_slots").first<{n:number}>();
  if (row?.n !== 0) return;
  const seed: SandboxStatement[] = [];
  for (const room of ["DEMO-A","DEMO-B"]) {
    for (let i=0;i<30;i++) seed.push(dbs(db,
      "INSERT OR IGNORE INTO demo_slots(room_id,night,room_type) VALUES(?,?,'DEMO_DELUXE')",
      room, addDays(today(now), i)));
  }
  await db.batch(seed);
}
export async function expireDemoHolds(db: SandboxDb, now: number): Promise<void> {
  await db.batch([
    dbs(db, `UPDATE demo_bookings SET status='HOLD_EXPIRED', version=version+1,
      state_json=CASE WHEN state_json IS NULL THEN NULL ELSE json_set(state_json,'$.status','HOLD_EXPIRED') END
      WHERE status IN ('HELD','PAYMENT_PENDING') AND expires_ms <= MAX(?,${DB_NOW})`, now),
    dbs(db, `DELETE FROM demo_claims WHERE booking_id IN
      (SELECT id FROM demo_bookings WHERE status='HOLD_EXPIRED'
        OR (status='MANUAL_REVIEW' AND expires_ms <= MAX(?,${DB_NOW})))`, now),
  ]);
}
async function candidates(db: SandboxDb, quote: AuthoritativeQuote): Promise<string[]> {
  const s=quote.selection, count=nights(s.checkIn,s.checkOut).length;
  const rows=await dbs(db,`SELECT a.room_id FROM demo_slots a
    LEFT JOIN demo_claims c ON c.room_id=a.room_id AND c.night=a.night
    WHERE a.room_type=? AND a.night>=? AND a.night<? AND c.booking_id IS NULL
    GROUP BY a.room_id HAVING COUNT(*)=? ORDER BY a.room_id`,
    s.roomTypeId,s.checkIn,s.checkOut,count).all<{room_id:string}>();
  return rows.results.map(r=>r.room_id);
}

type BookingRow = {
  id:string; request_key:string; fingerprint:string; quote_json:string; hold_json:string;
  chosen_mode:Exclude<PaymentMode,"ENQUIRY">; room_id:string; status:string; state_json:string|null;
  expires_ms:number; version:number;
};
const byRequest = (db: SandboxDb,key:string) =>
  dbs(db,"SELECT * FROM demo_bookings WHERE request_key=?",key).first<BookingRow>();
const byId = (db: SandboxDb,id:string) =>
  dbs(db,"SELECT * FROM demo_bookings WHERE id=?",id).first<BookingRow>();
const parseState = (row:BookingRow): Checkout|null => row.state_json ? JSON.parse(row.state_json) as Checkout : null;
const parseQuote = (row:BookingRow): AuthoritativeQuote => JSON.parse(row.quote_json) as AuthoritativeQuote;
const parseHold = (row:BookingRow): InventoryHold => JSON.parse(row.hold_json) as InventoryHold;
function publicBooking(row:BookingRow):Json {
  const s=parseState(row); const q=parseQuote(row);
  const due=s?.plan.duePaise ?? null;
  return {
    synthetic:true, bookingId:row.id, status:row.status, room:row.room_id,
    checkIn:q.selection.checkIn, checkOut:q.selection.checkOut,
    totalPaise:q.totalPaise, duePaise:due, expiresAtMs:row.expires_ms,
    receivedPaise:s?.status==="CONFIRMED"?s.receivedPaise:0,
    verifiedCapturePaise:s?.status==="CONFIRMED"?s.receivedPaise:s?.status==="PAYMENT_VERIFIED"||s?.status==="MANUAL_REVIEW"?s.receipt?.amountPaise??null:null,
    remainingPaise:s?.status==="CONFIRMED"?s.remainingPaise:null,
    review:s?.status==="MANUAL_REVIEW"?s.reason:s?.status==="CONFIRMED"?s.review?.reason??null:null,
    confirmationReference:row.status==="CONFIRMED"?"DEMO-CONFIRMED-"+row.id.slice(-10):null,
  };
}
function sameIntent(row:BookingRow,fp:string):void {
  if(row.fingerprint!==fp) throw new ApiError(409,"Request key already belongs to a different demo selection");
}

function fakeTransport(plan:CheckoutPlan, outcome:string):RazorpayTestTransport {
  const request=createRazorpayTestOrderRequest(plan,plan.hold.heldAtMs,DEMO_CONFIG,RAZORPAY_CONFIG);
  const orderId="order_"+sha(request.receipt).slice(0,25);
  const paymentId="pay_"+sha(orderId).slice(0,25);
  const exact=plan.duePaise, paid=outcome==="UNDERPAYMENT"?exact-1:exact;
  return {
    environment:"TEST",merchantAccountId:RAZORPAY_CONFIG.merchantAccountId,
    async createOrder(input:OrderRequest) {
      if(input.receipt!==request.receipt||input.amount!==exact) throw new Error("Synthetic order mismatch");
      return {id:orderId,entity:"order",currency:"INR",receipt:input.receipt,amount:exact,
        amount_due:exact,amount_paid:0,status:"created"};
    },
    async fetchOrder() {
      if(outcome==="OUTAGE") throw new Error("Synthetic provider outage");
      return {id:orderId,entity:"order",currency:"INR",receipt:request.receipt,amount:exact,
        amount_due:0,amount_paid:paid,status:"paid"};
    },
    async fetchPayment() {
      if(outcome==="OUTAGE") throw new Error("Synthetic provider outage");
      return {id:paymentId,entity:"payment",order_id:orderId,currency:"INR",amount:paid,
        status:"captured",captured:true,method:"upi",international:false,
        amount_refunded:outcome==="REFUND"?1:0,refund_status:outcome==="REFUND"?"partial":null};
    },
  };
}

async function resumeOrder(db:SandboxDb,row:BookingRow,clock:()=>number):Promise<BookingRow> {
  if(row.status!=="HELD") return row;
  const q=parseQuote(row),h=parseHold(row);
  if(clock()>=h.expiresAtMs) {await expireDemoHolds(db,clock());return (await byId(db,row.id))!;}
  const plan=planCheckout(q,row.chosen_mode,h,clock(),DEMO_CONFIG);
  // Synthetic deterministic receipt/order ID. Real provider initiation must use a durable outbox.
  const pending=await createRazorpayTestCheckout(plan,clock,DEMO_CONFIG,RAZORPAY_CONFIG,fakeTransport(plan,"CAPTURED"));
  await db.batch([dbs(db,`UPDATE demo_bookings SET status='PAYMENT_PENDING',state_json=?,version=version+1
    WHERE id=? AND status='HELD' AND expires_ms > MAX(?,${DB_NOW})`,JSON.stringify(pending),row.id,clock())]);
  await expireDemoHolds(db,clock());
  return (await byId(db,row.id))!;
}

async function checkout(db:SandboxDb,input:Json,clock:()=>number):Promise<Json>{
  const key=requestKey(input.requestKey),mode=input.mode;
  if(mode!=="ADVANCE"&&mode!=="HALF"&&mode!=="FULL") throw new ApiError(400,"Choose a permitted synthetic payment option");
  const q=makeQuote(input,clock()),fp=sha(JSON.stringify([q.selection,mode,q.rateVersion]));
  await expireDemoHolds(db,clock());
  let existing=await byRequest(db,key);
  if(existing){sameIntent(existing,fp);return publicBooking(await resumeOrder(db,existing,clock));}
  if(!paymentOptions(q,clock(),DEMO_CONFIG).some(x=>x.mode===mode&&x.duePaise>0))throw new ApiError(400,"Payment option unavailable for these IST dates");
  for(let attempt=0;attempt<4;attempt++){
    const room=(await candidates(db,q))[0];
    if(!room)throw new ApiError(409,"No demo room available for the entire stay");
    const now=clock(),id=demoId("demoBooking");
    const h:InventoryHold={status:"HELD",id:demoId("demoHold"),quoteId:q.id,bookingId:id,selection:q.selection,heldAtMs:now,expiresAtMs:now+HOLD_MS};
    // Verify policy before persistence; never begin a paid action without real hold rows.
    planCheckout(q,mode,h,now,DEMO_CONFIG);
    const batch=[dbs(db,`INSERT INTO demo_bookings(id,request_key,fingerprint,quote_json,hold_json,chosen_mode,room_id,status,expires_ms)
      VALUES(?,?,?,?,?,?,?,'HELD',?)`,id,key,fp,JSON.stringify(q),JSON.stringify(h),mode,room,h.expiresAtMs)];
    for(const night of nights(q.selection.checkIn,q.selection.checkOut)) batch.push(dbs(db,
      "INSERT INTO demo_claims(room_id,night,booking_id) VALUES(?,?,?)",room,night,id));
    try {await db.batch(batch);}catch{
      // On unique collision the ENTIRE D1 batch rolled back. Resolve same request
      // or recompute availability after competing booking; never return partial hold.
      existing=await byRequest(db,key);
      if(existing){sameIntent(existing,fp);return publicBooking(await resumeOrder(db,existing,clock));}
      continue;
    }
    const held=await byId(db,id);
    if(!held)throw new ApiError(503,"Hold outcome unavailable; retry same request key");
    return publicBooking(await resumeOrder(db,held,clock));
  }
  throw new ApiError(503,"Could not establish demo hold; retry same request key");
}

async function enquiry(db:SandboxDb,input:Json,now:number):Promise<Json>{
  const key=requestKey(input.requestKey),q=makeQuote(input,now),fp=sha(JSON.stringify(q.selection));
  const id=demoId("demoEnquiry");
  await db.batch([dbs(db,`INSERT INTO demo_enquiries(id,request_key,fingerprint,quote_json,created_ms)
    VALUES(?,?,?,?,?) ON CONFLICT(request_key) DO NOTHING`,id,key,fp,JSON.stringify(q),now)]);
  const row=await dbs(db,"SELECT id,fingerprint FROM demo_enquiries WHERE request_key=?",key).first<{id:string;fingerprint:string}>();
  if(!row||row.fingerprint!==fp)throw new ApiError(409,"Enquiry request key is already used");
  return {synthetic:true,reference:row.id,status:"ENQUIRY",reserved:false,confirmed:false};
}

async function authorizedBooking(db:SandboxDb,input:Json):Promise<BookingRow>{
  if(typeof input.bookingId!=="string"||!/^demoBooking_[a-f0-9]{32}$/.test(input.bookingId))throw new ApiError(404,"Demo checkout not found");
  const key=requestKey(input.requestKey),row=await byId(db,input.bookingId);
  if(!row||row.request_key!==key)throw new ApiError(404,"Demo checkout not found");
  return row;
}
const eventInsert=(db:SandboxDb,row:BookingRow,i:EventIdentity,e:PaymentEvidence)=>dbs(db,`INSERT INTO demo_events
  (event_id,booking_id,identity_json,evidence_json) VALUES(?,?,?,?)`,i.eventId,row.id,JSON.stringify(i),JSON.stringify(e));

async function persistNonConfirm(db:SandboxDb,row:BookingRow,i:EventIdentity,e:PaymentEvidence,state:Checkout):Promise<void>{
  const statements=[eventInsert(db,row,i,e),dbs(db,`INSERT INTO demo_transition_guards(event_id,allowed)
    VALUES(?,(SELECT COUNT(*) FROM demo_bookings WHERE id=? AND version=?))`,i.eventId,row.id,row.version)];
  if(e.status==="CAPTURE_VERIFIED"){
    // Durable global payment uniqueness. Same payment may be reviewed again,
    // but cannot be associated with another booking or inserted twice.
    const prior=await dbs(db,"SELECT booking_id FROM demo_payments WHERE payment_id=?",e.paymentId).first<{booking_id:string}>();
    if(prior&&prior.booking_id!==row.id)throw new ApiError(409,"Conflicting synthetic payment identity");
    if(!prior)statements.push(dbs(db,"INSERT INTO demo_payments(payment_id,booking_id,amount_paise,evidence_json) VALUES(?,?,?,?)",
      e.paymentId,row.id,e.amountPaise,JSON.stringify(e)));
  }
  statements.push(dbs(db,`UPDATE demo_bookings SET state_json=?,status=?,version=version+1 WHERE id=? AND version=?`,
    JSON.stringify(state),state.status,row.id,row.version));
  await db.batch(statements);
}

async function simulate(db:SandboxDb,input:Json,clock:()=>number):Promise<Json>{
  const outcome=input.outcome;
  if(typeof outcome!=="string"||!["CAPTURED","FAILED","AUTHORIZED","OUTAGE","UNDERPAYMENT","REFUND"].includes(outcome))throw new ApiError(400,"Unknown synthetic outcome");
  await expireDemoHolds(db,clock());
  let row=await authorizedBooking(db,input),state=parseState(row);
  if(!state)throw new ApiError(409,"No bound synthetic order; no payment possible");
  const paymentId="pay_"+sha(state.order.orderId).slice(0,25);
  const paid=outcome==="UNDERPAYMENT"?state.plan.duePaise-1:state.plan.duePaise;
  const event=outcome==="FAILED"?"payment.failed":outcome==="AUTHORIZED"?"payment.authorized":outcome==="REFUND"?"refund.processed":"payment.captured";
  const eventId="event_"+sha(row.id+"|"+outcome).slice(0,30);
  // Same synthetic outcome always yields identical raw bytes/event ID.
  const body=new TextEncoder().encode(JSON.stringify({
    entity:"event",account_id:RAZORPAY_CONFIG.merchantAccountId,event,
    payload:{payment:{entity:{id:paymentId,entity:"payment",order_id:state.order.orderId,
      amount:paid,currency:"INR",status:outcome==="FAILED"?"failed":outcome==="AUTHORIZED"?"authorized":"captured",
      captured:outcome!=="FAILED"&&outcome!=="AUTHORIZED",method:"upi"}}},
  }));
  const prior=await dbs(db,"SELECT identity_json FROM demo_events WHERE event_id=?",eventId).first<{identity_json:string}>();
  const signed=createHmac("sha256",MOCK_SECRET).update(body).digest("hex");
  const result=await verifyRazorpayTestWebhook(state,body,signed,eventId,MOCK_SECRET,clock,DEMO_CONFIG,
    RAZORPAY_CONFIG,fakeTransport(state.plan,outcome),prior?JSON.parse(prior.identity_json) as EventIdentity:undefined);
  if(result.kind==="DUPLICATE")return publicBooking(row);
  if(result.kind==="RETRY_REQUIRED")throw new ApiError(503,"Synthetic provider unavailable; no booking confirmed. Retry same request.");
  if(result.kind!=="VERIFIED")throw new ApiError(409,"Synthetic payment event requires review");
  let next=result.state;
  if(next.status==="PAYMENT_VERIFIED"){
    const commitId=demoId("demoCommit"),commitAt=clock(),e=next.receipt;
    const proof={status:"COMMITTED" as const,commitId,holdId:next.plan.hold.id,
      bookingId:row.id,quoteId:next.plan.quote.id,provider:e.provider,merchantAccountId:e.merchantAccountId,
      orderId:e.orderId,paymentId:e.paymentId,committedAtMs:commitAt};
    const proposed=confirmFromInventoryCommit(next,proof,commitAt,DEMO_CONFIG);
    if(proposed.status==="CONFIRMED"){
      try{
        await db.batch([
          eventInsert(db,row,result.identity,result.evidence),
          dbs(db,"INSERT INTO demo_payments(payment_id,booking_id,amount_paise,evidence_json) VALUES(?,?,?,?)",e.paymentId,row.id,e.amountPaise,JSON.stringify(e)),
          dbs(db,`INSERT INTO demo_commits(booking_id,payment_id,commit_id,allowed)
            VALUES(?,?,?,(SELECT COUNT(*) FROM demo_bookings b WHERE b.id=? AND b.version=? AND b.status='PAYMENT_PENDING'
              AND b.expires_ms > MAX(?,${DB_NOW}) AND (SELECT COUNT(*) FROM demo_claims c WHERE c.booking_id=b.id)=?))`,
            row.id,e.paymentId,commitId,row.id,row.version,commitAt,nights(next.plan.quote.selection.checkIn,next.plan.quote.selection.checkOut).length),
          dbs(db,"UPDATE demo_bookings SET status='CONFIRMED',state_json=?,version=version+1 WHERE id=? AND version=?",JSON.stringify(proposed),row.id,row.version),
          dbs(db,"INSERT INTO demo_outbox(booking_id,payload_json) VALUES(?,?)",row.id,JSON.stringify({
            synthetic:true,version:1,externalBookingId:row.id,externalPaymentId:e.paymentId,
            room:row.room_id,selection:next.plan.quote.selection,totalPaise:next.plan.quote.totalPaise,receivedPaise:e.amountPaise,
          })),
        ]);
        return publicBooking((await byId(db,row.id))!);
      }catch{
        // A concurrent winner/replay returns its persisted receipt. If the
        // hold lapsed/claims vanished, retain payment for manual reconciliation.
        await expireDemoHolds(db,clock());row=(await byId(db,row.id))!;state=parseState(row)!;
        if(state.status==="CONFIRMED"&&state.receipt.paymentId===e.paymentId)return publicBooking(row);
        if(state.status==="HOLD_EXPIRED")next=applyPaymentEvidence(state,result.evidence,clock(),DEMO_CONFIG);
        else{
          const count=await dbs(db,"SELECT COUNT(*) AS n FROM demo_claims WHERE booking_id=?",row.id).first<{n:number}>();
          if(count?.n===nights(next.plan.quote.selection.checkIn,next.plan.quote.selection.checkOut).length)
            throw new ApiError(503,"Synthetic commit outcome unavailable; retry same request");
          next={...next,status:"MANUAL_REVIEW",reason:"INVENTORY_COMMIT_MISMATCH"};
        }
      }
    }else{next=proposed;}
  }
  try{await persistNonConfirm(db,row,result.identity,result.evidence,next);}
  catch{
    const repeated=await dbs(db,"SELECT event_id FROM demo_events WHERE event_id=?",eventId).first<{event_id:string}>();
    if(!repeated)throw new ApiError(503,"Synthetic event persistence unavailable; retry same request");
  }
  return publicBooking((await byId(db,row.id))!);
}
async function readBody(req:Request):Promise<Json>{
  const text=await req.text();
  if(text.length>8192)throw new ApiError(413,"Synthetic request too large");
  try{const v=JSON.parse(text);if(!isObj(v))throw new Error();return v;}
  catch{throw new ApiError(400,"Invalid synthetic JSON");}
}
const response=(data:unknown,status=200)=>new Response(JSON.stringify(data),{
  status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"},
});

export async function handleSandbox(request:Request,env:SandboxEnv,clock:()=>number=Date.now):Promise<Response>{
  const url=new URL(request.url);
  // Prototype route cannot be enabled on a real hostname or on a non-demo DB.
  if(env.BOOKING_SANDBOX_ENABLED!=="synthetic-local-only"||!["127.0.0.1","localhost","[::1]"].includes(url.hostname)||!env.DB)
    return response({error:"Not found"},404);
  try{
    const db=env.DB;
    await verifyDb(db);
    const now=clock();
    if(!Number.isSafeInteger(now))throw new ApiError(503,"Synthetic clock unavailable");
    await seedDemo(db,now);
    if(request.method==="GET"&&url.pathname==="/")return new Response(SANDBOX_UI,{
      headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-robots-tag":"noindex, nofollow"},
    });
    if(request.method==="GET"&&url.pathname==="/api/catalog")return response({
      synthetic:true,stayFrom:today(now),stayUntil:addDays(today(now),30),
      roomType:"DEMO Deluxe",maxGuests:3,notice:"Synthetic test only. No real reservations or payments.",
    });
    if(request.method==="GET"&&url.pathname==="/api/demo-review"){
      // Read-only operator preview, available solely behind the localhost/demo
      // gate. Production needs a separate authenticated owner review service.
      const reviews=await dbs(db,`SELECT id,status,state_json FROM demo_bookings
        WHERE status='MANUAL_REVIEW' OR (status='CONFIRMED' AND json_extract(state_json,'$.review.reason') IS NOT NULL)
        ORDER BY id LIMIT 50`).all<{id:string;status:string;state_json:string|null}>();
      const outbox=await dbs(db,"SELECT payload_json FROM demo_outbox ORDER BY booking_id LIMIT 50").all<{payload_json:string}>();
      return response({synthetic:true,
        reviews:reviews.results.map(r=>{
          const s=r.state_json?JSON.parse(r.state_json) as Checkout:null;
          return {bookingId:r.id,status:r.status,reason:s?.status==="MANUAL_REVIEW"?s.reason:s?.status==="CONFIRMED"?s.review?.reason:null};
        }),
        outbox:outbox.results.map(r=>JSON.parse(r.payload_json)),
        notice:"Synthetic read-only review. No refund, import, or owner authorization is executed.",
      });
    }
    if(request.method!=="POST")return response({error:"Not found"},404);
    const body=await readBody(request);
    switch(url.pathname){
      case "/api/quote":{
        const q=makeQuote(requireFields(body,["checkIn","checkOut","guests"]),now);
        await expireDemoHolds(db,now);
        return response({synthetic:true,totalPaise:q.totalPaise,roomsAvailable:(await candidates(db,q)).length,options:paymentOptions(q,now,DEMO_CONFIG)});
      }
      case "/api/enquiry":return response(await enquiry(db,requireFields(body,["checkIn","checkOut","guests","requestKey"]),now),201);
      case "/api/checkout":return response(await checkout(db,requireFields(body,["checkIn","checkOut","guests","requestKey","mode"]),clock),201);
      case "/api/status":{
        await expireDemoHolds(db,now);
        return response(publicBooking(await authorizedBooking(db,requireFields(body,["bookingId","requestKey"]))));
      }
      case "/api/mock-payment":return response(await simulate(db,requireFields(body,["bookingId","requestKey","outcome"]),clock));
      default:return response({error:"Not found"},404);
    }
  }catch(e){
    if(e instanceof ApiError)return response({synthetic:true,error:e.message},e.status);
    // No raw exceptions, PII, tokens or SQL details returned.
    return response({synthetic:true,error:"Synthetic service unavailable; no confirmation issued. Retry same request."},503);
  }
}

export default {fetch(request:Request,env:SandboxEnv){return handleSandbox(request,env,Date.now);}};

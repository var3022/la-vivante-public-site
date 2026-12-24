import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { handleSandbox } from "../booking-gateway/src/worker.ts";
import { openSandboxDb } from "./booking-gateway-sqlite.mjs";

const schema=readFileSync(new URL("../booking-gateway/schema.sql",import.meta.url),"utf8");
const local="http://127.0.0.1:8787";
const day=86400000;
const base=Date.now();
const f=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"});
function today(){const p=f.formatToParts(base);return ["year","month","day"].map(k=>p.find(x=>x.type===k).value).join("-");}
const plus=(s,n)=>new Date(Date.parse(s+"T00:00:00Z")+n*day).toISOString().slice(0,10);
const stay={checkIn:plus(today(),3),checkOut:plus(today(),5),guests:2};
const key=n=>"synthetic-request-"+n.toString().padStart(6,"0");
function fixture(t,rooms=["DEMO-A","DEMO-B"]){
 const sql=openSandboxDb(schema);t.after(()=>sql.close());
 for(const room of rooms)for(let i=0;i<30;i++)sql.raw.prepare("INSERT INTO demo_slots VALUES(?,?,'DEMO_DELUXE')").run(room,plus(today(),i));
 let at=base;
 const env={BOOKING_SANDBOX_ENABLED:"synthetic-local-only",DB:sql.db};
 const call=async(path,data,override={})=>{
   const request=new Request((override.origin??local)+path,data===undefined?undefined:{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)});
   const r=await handleSandbox(request,override.env??env,override.clock??(()=>at));
   return {status:r.status,headers:r.headers,body:r.headers.get("content-type")?.startsWith("application/json")?await r.json():await r.text()};
 };
 return {sql,env,call,time(ms){at=ms;}};
}
const count=(db,table)=>db.raw.prepare("SELECT COUNT(*) n FROM "+table).get().n;
const checkoutInput=(n,mode="FULL",changes={})=>({...stay,requestKey:key(n),mode,...changes});
const pay=(booking,n,outcome)=>({bookingId:booking.bookingId,requestKey:key(n),outcome});
const status=(booking,n)=>({bookingId:booking.bookingId,requestKey:key(n)});

test("local-only flag and sentinel reject default/public routes or any non-synthetic database",async t=>{
 const x=fixture(t);
 assert.equal((await x.call("/",undefined,{env:{DB:x.sql.db}})).status,404);
 assert.equal((await x.call("/",undefined,{origin:"https://lavivantegroups.com"})).status,404);
 x.sql.raw.prepare("UPDATE demo_meta SET value='different-db' WHERE key='role'").run();
 assert.equal((await x.call("/")).status,503);
});
test("identifiable local preview page exposes only mock controls, not a real checkout",async t=>{
 const x=fixture(t),r=await x.call("/");
 assert.equal(r.status,200);assert.match(r.body,/LOCAL SYNTHETIC DEMO/);assert.match(r.body,/No guest information, real bookings, or money/);
 assert.match(r.body,/Simulate result/);assert.match(r.headers.get("x-robots-tag"),/noindex/);
 assert.doesNotMatch(r.body,/razorpay\.com\/v1|checkout\.razorpay\.com|name="email"/i);
});
test("server computes exact quote and options; rejects unknown fields/PII and guest amount override",async t=>{
 const x=fixture(t),r=await x.call("/api/quote",stay);
 assert.equal(r.status,200);assert.equal(r.body.totalPaise,398000);assert.equal(r.body.roomsAvailable,2);
 assert.deepEqual(r.body.options.map(o=>o.mode),["ENQUIRY","ADVANCE","HALF","FULL"]);
 assert.equal(count(x.sql,"demo_claims"),0);
 const close=await x.call("/api/quote",{checkIn:plus(today(),2),checkOut:plus(today(),3),guests:3});
 assert.equal(close.body.totalPaise,249000);assert.deepEqual(close.body.options.map(o=>o.mode),["ENQUIRY","FULL"]);
 assert.equal((await x.call("/api/quote",{...stay,guestName:"not allowed"})).status,400);
 assert.equal((await x.call("/api/quote",{...stay,totalPaise:1})).status,400);
 assert.equal((await x.call("/api/checkout",checkoutInput(1,"HALF",{checkIn:plus(today(),2),checkOut:plus(today(),3)}))).status,400);
});
test("enquiry persists independently, idempotent, unconfirmed and no room holds",async t=>{
 const x=fixture(t),input={...stay,requestKey:key(1)};
 const a=await x.call("/api/enquiry",input),b=await x.call("/api/enquiry",input);
 assert.equal(a.status,201);assert.equal(a.body.status,"ENQUIRY");assert.equal(a.body.confirmed,false);
 assert.equal(a.body.reserved,false);assert.equal(a.body.reference,b.body.reference);
 assert.equal(count(x.sql,"demo_enquiries"),1);assert.equal(count(x.sql,"demo_claims"),0);assert.equal(count(x.sql,"demo_bookings"),0);
 assert.equal((await x.call("/api/enquiry",{...input,guests:3})).status,409);
});
test("checkout first holds complete room-night set, binds exact installment, no confirmation before capture",async t=>{
 const x=fixture(t);
 for(const [n,mode,amount] of [[1,"ADVANCE",35000],[2,"HALF",199000]]){
  const r=await x.call("/api/checkout",checkoutInput(n,mode));
  assert.equal(r.status,201);assert.equal(r.body.status,"PAYMENT_PENDING");assert.equal(r.body.duePaise,amount);
  assert.equal(r.body.confirmationReference,null);
 }
 assert.equal(count(x.sql,"demo_bookings"),2);assert.equal(count(x.sql,"demo_claims"),4);
 assert.equal(count(x.sql,"demo_payments"),0);assert.equal(count(x.sql,"demo_outbox"),0);
 const r=await x.call("/api/checkout",checkoutInput(3));assert.equal(r.status,409);
});
test("simultaneous same last-room checkouts commit exactly one complete hold, not partial or double",async t=>{
 const x=fixture(t,["DEMO-A"]);
 const out=await Promise.all([x.call("/api/checkout",checkoutInput(1)),x.call("/api/checkout",checkoutInput(2))]);
 assert.deepEqual(out.map(r=>r.status).sort(),[201,409]);
 assert.equal(count(x.sql,"demo_bookings"),1);assert.equal(count(x.sql,"demo_claims"),2);
 const rows=x.sql.raw.prepare("SELECT night FROM demo_claims ORDER BY night").all();
 assert.deepEqual(rows.map(r=>r.night),[stay.checkIn,plus(stay.checkIn,1)]);
});
test("idempotent request replay keeps original hold; new selection with same key is rejected",async t=>{
 const x=fixture(t,["DEMO-A"]);
 const [a,b]=await Promise.all([x.call("/api/checkout",checkoutInput(1)),x.call("/api/checkout",checkoutInput(1))]);
 assert.equal(a.status,201);assert.equal(b.status,201);assert.equal(a.body.bookingId,b.body.bookingId);
 assert.equal(count(x.sql,"demo_bookings"),1);assert.equal(count(x.sql,"demo_claims"),2);
 assert.equal((await x.call("/api/checkout",checkoutInput(1,"HALF"))).status,409);
 assert.equal((await x.call("/api/status",{bookingId:a.body.bookingId,requestKey:key(99)})).status,404);
});
test("check-out is exclusive: overlapping night rejected but adjacent stay accepted",async t=>{
 const x=fixture(t,["DEMO-A"]);
 assert.equal((await x.call("/api/checkout",checkoutInput(1))).status,201);
 assert.equal((await x.call("/api/checkout",checkoutInput(2,"FULL",{checkIn:plus(stay.checkIn,1),checkOut:plus(stay.checkOut,1)}))).status,409);
 assert.equal((await x.call("/api/checkout",checkoutInput(3,"FULL",{checkIn:stay.checkOut,checkOut:plus(stay.checkOut,1)}))).status,201);
 assert.equal(count(x.sql,"demo_claims"),3);
});
test("failed/authorized/outage do not confirm or credit; retry verified capture commits payment and room/outbox atomically",async t=>{
 const x=fixture(t,["DEMO-A"]);
 const pending=(await x.call("/api/checkout",checkoutInput(1,"HALF"))).body;
 for(const outcome of ["AUTHORIZED","FAILED"]){
  const r=await x.call("/api/mock-payment",pay(pending,1,outcome));assert.equal(r.body.status,"PAYMENT_PENDING");
 }
 assert.equal((await x.call("/api/mock-payment",pay(pending,1,"OUTAGE"))).status,503);
 assert.equal(count(x.sql,"demo_payments"),0);assert.equal(count(x.sql,"demo_outbox"),0);
 const c=await x.call("/api/mock-payment",pay(pending,1,"CAPTURED"));
 assert.equal(c.status,200);assert.equal(c.body.status,"CONFIRMED");
 assert.match(c.body.confirmationReference,/DEMO-CONFIRMED/);assert.equal(c.body.receivedPaise,199000);assert.equal(c.body.remainingPaise,199000);
 assert.equal(count(x.sql,"demo_payments"),1);assert.equal(count(x.sql,"demo_commits"),1);assert.equal(count(x.sql,"demo_outbox"),1);
 assert.equal(count(x.sql,"demo_claims"),2);
 const event=JSON.parse(x.sql.raw.prepare("SELECT payload_json FROM demo_outbox").get().payload_json);
 assert.equal(event.synthetic,true);assert.equal(event.externalBookingId,pending.bookingId);assert.equal(event.receivedPaise,199000);
 assert.equal((await x.call("/api/status",status(pending,1))).body.status,"CONFIRMED");
});
test("concurrent and subsequent payment replay cannot double-credit or duplicate confirmation/outbox",async t=>{
 const x=fixture(t,["DEMO-A"]);
 const p=(await x.call("/api/checkout",checkoutInput(1))).body;
 const payload=pay(p,1,"CAPTURED");
 const results=await Promise.all([x.call("/api/mock-payment",payload),x.call("/api/mock-payment",payload)]);
 assert.ok(results.every(r=>r.status===200&&r.body.status==="CONFIRMED"));
 const replay=await x.call("/api/mock-payment",payload);assert.equal(replay.body.confirmationReference,results[0].body.confirmationReference);
 assert.equal(count(x.sql,"demo_events"),1);assert.equal(count(x.sql,"demo_payments"),1);assert.equal(count(x.sql,"demo_outbox"),1);
});
test("expired hold releases all claimed nights, another checkout can hold them, late capture is manual review",async t=>{
 const x=fixture(t,["DEMO-A"]);
 const a=(await x.call("/api/checkout",checkoutInput(1))).body;
 x.time(a.expiresAtMs+1);
 assert.equal((await x.call("/api/status",status(a,1))).body.status,"HOLD_EXPIRED");
 assert.equal(count(x.sql,"demo_claims"),0);
 const b=await x.call("/api/checkout",checkoutInput(2));assert.equal(b.status,201);
 const late=await x.call("/api/mock-payment",pay(a,1,"CAPTURED"));
 assert.equal(late.body.status,"MANUAL_REVIEW");assert.equal(late.body.review,"LATE_PAYMENT");assert.equal(late.body.confirmationReference,null);
 assert.equal(late.body.verifiedCapturePaise,398000);assert.equal(count(x.sql,"demo_commits"),0);assert.equal(count(x.sql,"demo_payments"),1);
 assert.equal(x.sql.raw.prepare("SELECT COUNT(*) n FROM demo_claims WHERE booking_id=?").get(b.body.bookingId).n,2);
});
test("underpayment is exception and refund alert never creates confirmation or cancels existing stay",async t=>{
 const x=fixture(t,["DEMO-A","DEMO-B"]);
 const a=(await x.call("/api/checkout",checkoutInput(1))).body;
 const mismatch=await x.call("/api/mock-payment",pay(a,1,"UNDERPAYMENT"));
 assert.equal(mismatch.body.status,"MANUAL_REVIEW");assert.equal(mismatch.body.review,"PAYMENT_MISMATCH");
 assert.equal(mismatch.body.confirmationReference,null);assert.equal(count(x.sql,"demo_outbox"),0);
 const b=(await x.call("/api/checkout",checkoutInput(2))).body;
 const c=await x.call("/api/mock-payment",pay(b,2,"CAPTURED"));assert.equal(c.body.status,"CONFIRMED");
 const refund=await x.call("/api/mock-payment",pay(b,2,"REFUND"));
 assert.equal(refund.body.status,"CONFIRMED");assert.equal(refund.body.review,"PAYMENT_REFUNDED");
 assert.equal(count(x.sql,"demo_payments"),1);assert.equal(count(x.sql,"demo_commits"),1);assert.equal(count(x.sql,"demo_outbox"),1);
});
test("storage failure during atomic commit leaves hold/payment/events/outbox unchanged; retry safely completes",async t=>{
 const x=fixture(t,["DEMO-A"]);
 const p=(await x.call("/api/checkout",checkoutInput(1))).body;
 const db={prepare:x.sql.db.prepare,async batch(statements){
   if(statements.some(s=>s.sql.includes("INSERT INTO demo_commits")))throw new Error("synthetic database outage");
   return x.sql.db.batch(statements);
 }};
 const r=await x.call("/api/mock-payment",pay(p,1,"CAPTURED"),{env:{...x.env,DB:db}});
 assert.equal(r.status,503);assert.equal(count(x.sql,"demo_payments"),0);
 assert.equal(count(x.sql,"demo_commits"),0);assert.equal(count(x.sql,"demo_events"),0);assert.equal(count(x.sql,"demo_outbox"),0);
 assert.equal((await x.call("/api/status",status(p,1))).body.status,"PAYMENT_PENDING");
 assert.equal((await x.call("/api/mock-payment",pay(p,1,"CAPTURED"))).body.status,"CONFIRMED");
});
test("DB foreign-key/unique constraints roll back entire attempted multi-night partial hold",async t=>{
 const x=fixture(t,["DEMO-A"]);
 const s=x.sql.db.prepare;
 await assert.rejects(()=>x.sql.db.batch([
  s("INSERT INTO demo_bookings(id,request_key,fingerprint,quote_json,hold_json,chosen_mode,room_id,status,expires_ms) VALUES('X','X','X','{}','{}','FULL','DEMO-A','HELD',?)").bind(base+60000),
  s("INSERT INTO demo_claims VALUES('DEMO-A',?,'X')").bind(stay.checkIn),
  s("INSERT INTO demo_claims VALUES('MISSING-ROOM',?,'X')").bind(plus(stay.checkIn,1)),
 ]));
 assert.equal(count(x.sql,"demo_bookings"),0);assert.equal(count(x.sql,"demo_claims"),0);
});
test("inventory hold tampering/missing claim cannot produce confirmation even for exact capture",async t=>{
 const x=fixture(t,["DEMO-A"]);
 const p=(await x.call("/api/checkout",checkoutInput(1))).body;
 x.sql.raw.prepare("DELETE FROM demo_claims WHERE booking_id=? AND night=?").run(p.bookingId,stay.checkIn);
 const r=await x.call("/api/mock-payment",pay(p,1,"CAPTURED"));
 assert.equal(r.status,200);assert.equal(r.body.status,"MANUAL_REVIEW");assert.equal(r.body.review,"INVENTORY_COMMIT_MISMATCH");
 assert.equal(count(x.sql,"demo_commits"),0);assert.equal(count(x.sql,"demo_outbox"),0);
 assert.equal(count(x.sql,"demo_payments"),1);
});

test("local synthetic review exposes exceptions and the export-only Ops outbox without mutating anything",async t=>{
 const x=fixture(t,["DEMO-A","DEMO-B"]);
 const a=(await x.call("/api/checkout",checkoutInput(1))).body;
 await x.call("/api/mock-payment",pay(a,1,"UNDERPAYMENT"));
 const b=(await x.call("/api/checkout",checkoutInput(2))).body;
 await x.call("/api/mock-payment",pay(b,2,"CAPTURED"));
 const before=count(x.sql,"demo_bookings");
 const r=await x.call("/api/demo-review");
 assert.equal(r.status,200);assert.equal(r.body.synthetic,true);
 assert.equal(r.body.reviews[0].reason,"PAYMENT_MISMATCH");
 assert.equal(r.body.outbox[0].externalBookingId,b.bookingId);
 assert.equal(count(x.sql,"demo_bookings"),before);
 assert.equal((await x.call("/api/demo-review",undefined,{origin:"https://lavivantegroups.com"})).status,404);
});

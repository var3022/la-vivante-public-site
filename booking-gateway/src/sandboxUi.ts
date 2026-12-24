// Static local-only demo document. Never served by the public Next.js app.
export const SANDBOX_UI = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>La Vivante | Synthetic booking sandbox</title>
<style>
:root{font-family:system-ui,sans-serif;color:#1f372a;background:#faf8f4;line-height:1.5}
*{box-sizing:border-box}body{margin:0}header{padding:1rem clamp(1rem,5vw,3rem);background:#294b3b;color:white;display:flex;justify-content:space-between;gap:1rem}
header strong{font-family:Georgia,serif;font-size:1.25rem}header span{font-size:.82rem;align-self:center}
main{max-width:960px;margin:2rem auto;padding:0 1rem 3rem}h1,h2{font-family:Georgia,serif;line-height:1.15}
.notice{border:1px solid #c6b37d;background:#fff9e8;padding:1rem;border-radius:.75rem}
.grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:1rem;margin-top:1rem}
.card{border:1px solid #ded6c7;background:white;border-radius:1rem;padding:1.2rem}
.fields{display:grid;grid-template-columns:1fr 1fr;gap:.8rem}label{font-weight:600;font-size:.86rem}
input,select,button{font:inherit;border-radius:.5rem;border:1px solid #c9c5b9;padding:.65rem;background:white;color:inherit}
input,select{width:100%;margin-top:.25rem;min-width:0}button{cursor:pointer;font-weight:600}button.primary{background:#294b3b;color:white;border-color:#294b3b}
button:disabled{opacity:.5;cursor:not-allowed}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #c6b37d}
.actions{display:flex;gap:.55rem;flex-wrap:wrap;margin:.85rem 0}small{color:#5d685e}
.data{font-size:.92rem;padding:.8rem;background:#f6f3eb;border-radius:.6rem;overflow-wrap:anywhere}
.status{background:#f0f5ef;padding:.7rem;border-radius:.5rem;overflow-wrap:anywhere}
#error{color:#8e2d21;font-weight:600}#review{color:#8b4d0b;font-weight:600}
@media(max-width:700px){.grid{grid-template-columns:1fr}.fields{grid-template-columns:1fr}header{align-items:center}h1{font-size:2rem}}
</style></head><body>
<header><strong>La Vivante Homestay</strong><span>LOCAL SYNTHETIC DEMO</span></header>
<main><h1>A booking journey to test.</h1><p class="notice"><strong>Test only.</strong> Fictitious room inventory, sample rates, synthetic advance and simulated Razorpay responses. No guest information, real bookings, or money. The actual website is still enquiry-only.</p>
<div class="grid"><section class="card" aria-labelledby="stay-title">
<h2 id="stay-title">1. Choose a demo stay</h2>
<p><strong>DEMO Deluxe room</strong> · Room only · max 3 simulated guests.</p>
<div class="fields"><label>Check-in <input id="check-in" type="date" required></label><label>Check-out <input id="check-out" type="date" required></label>
<label>Guest count <select id="guests"><option>1</option><option selected>2</option><option>3</option></select></label></div>
<div class="actions"><button id="quote" class="primary" type="button">Check demo inventory &amp; quote</button><button id="enquiry" type="button">Submit demo enquiry</button></div>
<div id="quote-result" class="data" aria-live="polite">Select your dates to get a synthetic quote.</div>
<p><small>An enquiry is unconfirmed and never holds a room. Starting paid checkout holds a demo room for a synthetic 15-minute window.</small></p>
<label>Payment option <select id="mode" disabled><option>Get quote first</option></select></label>
<div class="actions"><button id="checkout" class="primary" type="button" disabled>Hold demo room</button></div></section>
<section class="card" aria-labelledby="payment-title"><h2 id="payment-title">2. Simulate payment</h2>
<p>There is no Razorpay account or actual payment page in this sandbox.</p>
<label>Mock result <select id="outcome"><option value="CAPTURED">Synthetic captured payment</option>
<option value="AUTHORIZED">Authorized only</option><option value="FAILED">Failed payment</option>
<option value="UNDERPAYMENT">Underpayment</option><option value="OUTAGE">Provider outage</option>
<option value="REFUND">Refund exception</option></select></label>
<div class="actions"><button id="pay" class="primary" disabled>Simulate result</button><button id="refresh" disabled>Refresh status</button></div>
<div class="status" id="booking-status" role="status">No held demo room yet.</div>
<p id="review" aria-live="polite"></p><p><small>Only a verified synthetic capture and a committed room hold can display a confirmation.</small></p>
</section></div>
<section class="card" style="margin-top:1rem" aria-labelledby="review-title">
<h2 id="review-title">3. Local operator review (read-only)</h2>
<p>Inspect synthetic manual exceptions and confirmed booking outbox records. Nothing is sent to the real PMS.</p>
<button id="inspect" type="button">Inspect synthetic review &amp; outbox</button>
<pre id="operator" class="data" style="white-space:pre-wrap" aria-live="polite">No data loaded.</pre></section>
<p id="error" role="alert"></p>
</main><script>
const el=id=>document.getElementById(id);
const fmt=paise=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(paise/100);
let active=null, requestKey=null, fingerprint=null, enquiryKey=null, enquiryFingerprint=null, busy=false;
const selection=()=>({checkIn:el('check-in').value,checkOut:el('check-out').value,guests:Number(el('guests').value)});
function controls(){el('pay').disabled=busy||!active;el('refresh').disabled=busy||!active;el('quote').disabled=busy;el('enquiry').disabled=busy;el('checkout').disabled=busy||el('mode').disabled;}
async function api(path,data){
 const r=await fetch('/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
 const out=await r.json();if(!r.ok)throw new Error(out.error||'Demo failed');return out;
}
async function run(fn){if(busy)return;busy=true;controls();el('error').textContent='';try{await fn();}catch(e){el('error').textContent=''+e.message;}finally{busy=false;controls();}}
function showBooking(b){
  active={bookingId:b.bookingId,requestKey:active?.requestKey||requestKey};
  el('booking-status').textContent='Status: '+b.status+' | Booking fixture '+b.bookingId+' | '+b.room+
   (b.duePaise===null?'':' | Due '+fmt(b.duePaise))+
   (b.confirmationReference?' | '+b.confirmationReference+' | Booking credit '+fmt(b.receivedPaise)+' | Balance '+fmt(b.remainingPaise):'');
  el('review').textContent=b.review?'Manual review: '+b.review+'. Do not confirm or refund automatically.':'';
}
async function getQuote(){
 const q=await api('quote',selection());
 el('quote-result').textContent='Synthetic total '+fmt(q.totalPaise)+' · '+q.roomsAvailable+' demo room(s) available for the full stay.';
 const names={ADVANCE:'Synthetic advance',HALF:'50% of quote',FULL:'Full quote'};
 el('mode').replaceChildren();
 for(const option of q.options.filter(o=>o.mode!=='ENQUIRY')){
   const elOption=document.createElement('option');elOption.value=option.mode;elOption.textContent=names[option.mode]+' · '+fmt(option.duePaise);el('mode').appendChild(elOption);
 }
 el('mode').disabled=q.roomsAvailable===0;controls();
}
el('quote').onclick=()=>run(getQuote);
for(const id of ['check-in','check-out','guests'])el(id).addEventListener('change',()=>{el('mode').disabled=true;el('quote-result').textContent='Selection changed; check a new demo quote.';controls();});
el('enquiry').onclick=()=>run(async()=>{
 const s=selection(),key=JSON.stringify(s);if(enquiryFingerprint!==key){enquiryFingerprint=key;enquiryKey=crypto.randomUUID();}
 const r=await api('enquiry',{...s,requestKey:enquiryKey});
 el('quote-result').textContent='Enquiry received: '+r.reference+' · UNCONFIRMED · No room held.';
});
el('checkout').onclick=()=>run(async()=>{
 const s=selection(),mode=el('mode').value,key=JSON.stringify([s,mode]);
 if(fingerprint!==key){fingerprint=key;requestKey=crypto.randomUUID();}
 const r=await api('checkout',{...s,mode,requestKey});active={bookingId:r.bookingId,requestKey};showBooking(r);
});
el('pay').onclick=()=>run(async()=>showBooking(await api('mock-payment',{...active,outcome:el('outcome').value})));
el('refresh').onclick=()=>run(async()=>showBooking(await api('status',active)));
el('inspect').onclick=()=>run(async()=>{const r=await fetch('/api/demo-review'),v=await r.json();if(!r.ok)throw new Error(v.error);el('operator').textContent=JSON.stringify(v,null,2);});
(async()=>{
 try{const r=await fetch('/api/catalog'),v=await r.json();if(!r.ok)throw new Error(v.error);
 const plus=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
 el('check-in').min=v.stayFrom;el('check-in').max=plus(v.stayUntil,-1);el('check-out').min=plus(v.stayFrom,1);el('check-out').max=v.stayUntil;
 el('check-in').value=plus(v.stayFrom,3);el('check-out').value=plus(v.stayFrom,4);
 }catch(e){el('error').textContent='Synthetic server unavailable.';}controls();
})();
</script></body></html>`;

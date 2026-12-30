import test from 'node:test';
import assert from 'node:assert/strict';
import {ROOM_CATEGORIES,PACKAGES,calculateStayEstimate} from '../src/app/pricingData.ts';
import {buildPublicContentSnapshot} from '../src/lib/cms/publicContentSnapshot.ts';
import {immutableBlobPublicationStore,initialBaselineAllowed,signPublication,makePublicationBody} from '../src/lib/cms/publicContentRuntime.ts';
import {publicContentHttp} from '../src/lib/cms/publicContentHttp.ts';
import {publicCatalog} from '../src/lib/cms/contentCatalog.ts';
import {storeNamespace} from '../netlify/functions/public-content.ts';

const property='fixture-property', key=Buffer.alloc(32,23), now=1770000000000;
function snapshot(revision,price=8123){
 const packages=structuredClone(PACKAGES);
 packages[0].prices.standard={original:9000,discounted:price};
 return buildPublicContentSnapshot({
 brand:{announcement:'Synthetic fixture'},contact:{email:'fixture@example.com'},policies:{checkInTime:'14:00',checkOutTime:'12:00',houseRules:['Test only']},
 roomCategories:ROOM_CATEGORIES,packages,defaultPackageId:packages[0].id,
 sectionVisibility:Object.fromEntries(['hero','bookingBar','experience','gallery','rooms','guestVoices','offers','faqs','location','contact'].map(k=>[k,true])),
 offers:[{id:'o',title:'Synthetic offer',active:true}],faqs:[{id:'f',question:'Fixture?',answer:'Yes.'}],
 privateGuest:{name:'DO NOT STORE'},media:[{url:'private'}]
 },revision);
}
function fixture(){
 let n=0;const entries=new Map();
 const blob={
 async getWithMetadata(k,o){assert.equal(o.consistency,'strong');return entries.get(k)||null;},
 async setJSON(k,data,o){const prior=entries.get(k);if(o.onlyIfNew?prior:prior?.etag!==o.onlyIfMatch)return {modified:false};entries.set(k,{data:structuredClone(data),etag:String(++n)});return {modified:true};}
 };
 const store=immutableBlobPublicationStore(blob,property),cfg={enabled:true,property,key,store,now:()=>now};
 const endpoint='https://synthetic.invalid/.netlify/functions/public-content';
 const post=async(s,expected=null,override={})=>{
 const body=makePublicationBody(override.property??property,expected,s,override.now??now);
 return publicContentHttp(new Request(endpoint,{method:'POST',body:override.body??body,headers:{'content-type':'application/json','x-lavivante-publication-signature':override.signature??signPublication(body,key)}}),cfg);
 };
 const get=()=>publicContentHttp(new Request(endpoint),cfg);
 return {post,get,entries,cfg,blob};
}
test('signed publication -> public GET -> catalog and exact enquiry rate',async()=>{
 const f=fixture();assert.equal((await f.get()).status,404);
 const s=snapshot('a');assert.equal((await f.post(s)).status,200);
 const r=await f.get();assert.equal(r.headers.get('cache-control'),'no-store');
 const publicData=await r.json();assert.deepEqual(publicData,s);assert.equal('privateGuest' in publicData,false);assert.equal('media' in publicData,false);
 const c=publicCatalog({status:'published',snapshot:publicData});assert.equal(c.ratesReady,true);assert.equal(c.packages[0].prices.standard.discounted,8123);
 const quote=calculateStayEstimate({catalogRoom:c.roomCategories[0],catalogPackage:c.packages[0],guestsCount:2,checkIn:'2027-01-01',checkOut:'2027-01-03'});
 assert.equal(quote.estimatedTotal,16246);
 assert.equal(publicCatalog({status:'unavailable',snapshot:publicData}).ratesReady,false);
});
test('bad signature, tamper, wrong property, expired timestamp rejected',async()=>{
 const f=fixture(),s=snapshot('a');for(const options of [{signature:'0'.repeat(64)},{body:'{}'},{property:'elsewhere'},{now:now-300001}])assert.equal((await f.post(s,null,options)).status,401);
 assert.equal((await f.get()).status,404);
});
test('conditional race, idempotence, and rollback with a fresh ID',async()=>{
 const f=fixture(),a=snapshot('a');assert.equal((await f.post(a)).status,200);
 assert.equal((await (await f.post(a)).json()).status,'unchanged');
 const rs=await Promise.all([f.post(snapshot('b',7000),'a'),f.post(snapshot('c',6000),'a')]);assert.deepEqual(rs.map(r=>r.status).sort(),[200,409]);
 const winner=(await (await f.get()).json()).revision;
 assert.equal((await f.post(a,winner)).status,409);
 assert.equal((await f.post({...a,revision:'rollback'},winner)).status,200);
 assert.equal((await (await f.get()).json()).packages[0].prices.standard.discounted,8123);
});
test('preview namespaces isolated and production must be published',()=>{
 const prod={context:'production',published:true,id:'x'};
 assert.equal(storeNamespace('production',prod),'lavivante-cms-production-v1');
 assert.equal(storeNamespace('production',{...prod,published:false}),null);
 assert.equal(storeNamespace('production',{...prod,context:'deploy-preview'}),null);
 assert.equal(storeNamespace('preview',{...prod,context:'branch-deploy'}),'lavivante-cms-preview-x');
 assert.equal(storeNamespace('preview',prod),null);
});
test('store failure never reports success and malformed snapshots fail',async()=>{
 const f=fixture();f.cfg.store.read=async()=>{throw new Error('offline')};
 assert.equal((await f.post(snapshot('a'))).status,503);assert.equal((await f.get()).status,503);
 assert.throws(()=>snapshot('bad',10000));
});

test('bundled baseline is permitted only before first authenticated publication attempt',async()=>{
 const f=fixture();
 assert.equal(await initialBaselineAllowed(f.blob,property),true);
 assert.equal((await f.post(snapshot('invalid'),null,{signature:'0'.repeat(64)})).status,401);
 assert.equal(await initialBaselineAllowed(f.blob,property),true);
 assert.equal((await f.post(snapshot('a'))).status,200);
 assert.equal(await initialBaselineAllowed(f.blob,property),false);
 // Simulate missing active pointer; receiver never automatically reverts to old tariffs.
 f.entries.delete('public-content-v1/'+property+'/active');
 assert.equal((await f.get()).status,404);
 assert.equal(await initialBaselineAllowed(f.blob,property),false);
});

test("curated public reviews support existing snapshots, exact ratings, owner approval and original links",async()=>{
 const base=snapshot("legacy");
 assert.equal(base.curatedReviews,undefined);
 const row={id:"test-review",source:"Google",name:"Synthetic reviewer",quote:"Test excerpt",rating:4,date:"",url:"https://maps.app.goo.gl/FixtureOnly",excerpt:true,approved:true,secret:"private"};
 const s=buildPublicContentSnapshot({...base,curatedReviews:[row]},"reviews");
 assert.equal(s.curatedReviews[0].rating,4);
 assert.equal(s.curatedReviews[0].secret,undefined);
 const f=fixture();assert.equal((await f.post(s)).status,200);
 const actual=await(await f.get()).json();assert.deepEqual(actual.curatedReviews,s.curatedReviews);
 assert.throws(()=>buildPublicContentSnapshot({...base,curatedReviews:[{...row,approved:false}]},"invalid"));
 assert.throws(()=>buildPublicContentSnapshot({...base,curatedReviews:[{...row,url:"https://evil.invalid/review"}]},"invalid"));
 assert.throws(()=>buildPublicContentSnapshot({...base,curatedReviews:[{...row,rating:0}]},"invalid"));
});


test("Penthouse is optional for old snapshots, and a published sixth category requires all four explicit rates",async()=>{
 const old=snapshot("old-five"); assert.equal(publicCatalog({status:"published",snapshot:old}).roomCategories.length,5);
 const raw=structuredClone(old);
 raw.roomCategories.push({...raw.roomCategories.find(r=>r.id==="deluxe"),id:"penthouse",name:"Penthouse Style Room",totalUnits:2});
 for(const pkg of raw.packages){pkg.prices.penthouse={original:pkg.prices.deluxe.original+300,discounted:pkg.prices.deluxe.discounted+300};}
 const expanded=buildPublicContentSnapshot(raw,"six");
 const f=fixture();assert.equal((await f.post(expanded)).status,200);
 const live=await(await f.get()).json();const catalog=publicCatalog({status:"published",snapshot:live});
 assert.deepEqual(catalog.roomCategories.map(r=>r.id),["standard","deluxe","penthouse","premier","premier-balcony","family"]);
 assert.deepEqual(catalog.roomCategories.map(r=>r.number),["01","02","03","04","05","06"]);
 const room=catalog.roomCategories.find(r=>r.id==="penthouse");assert.equal(room.name,"Penthouse Style Room");assert.equal(room.totalUnits,2);assert.equal(room.gallery.length,0);
 for(const pkg of catalog.packages)assert.equal(pkg.prices.penthouse.discounted,pkg.prices.deluxe.discounted+300);
 const quote=calculateStayEstimate({catalogRoom:room,catalogPackage:catalog.packages[0],guestsCount:2,checkIn:"2027-01-01",checkOut:"2027-01-03"});
 assert.equal(quote.estimatedTotal,2*catalog.packages[0].prices.penthouse.discounted);
 delete raw.packages[0].prices.penthouse;assert.throws(()=>buildPublicContentSnapshot(raw,"missing-rate"));
});

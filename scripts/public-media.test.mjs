import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {mediaStore,publicMediaHttp,signMedia,validWebp} from "../src/lib/cms/publicMediaRuntime.ts";
import {validateMediaManifest,mediaUrls} from "../src/lib/cms/publicMediaManifest.ts";
import {publicCatalog} from "../src/lib/cms/contentCatalog.ts";
import {ROOM_CATEGORIES,PROPERTY_GALLERY_ITEMS} from "../src/app/pricingData.ts";
const green=Buffer.from("UklGRj4AAABXRUJQVlA4IDIAAADwAgCdASogABgAPm00lkekIyIhKAgAgA2JZQAAQnjkAAD+794j//wrX8rX8rVvgAAAAA==","base64");
const gold=Buffer.from("UklGRk4AAABXRUJQVlA4IEIAAACQAwCdASogABgAPm00lkekIyIhKAgAgA2JZQC7LoB+AABCLFIAAP7wkKP/uQD2QD2QD+E//8s+fw2d3EVcAsWAAAA=","base64");
const sha=b=>createHash("sha256").update(b).digest("hex");
const key=Buffer.alloc(32,17),property="synthetic-property",now=1798500000000,endpoint="https://synthetic.invalid/.netlify/functions/public-media";
function fixture(){
 let counter=0;const entries=new Map();const data=new Map();
 const blob={
  async getWithMetadata(k,o){assert.equal(o.consistency,"strong");return entries.get(k)||null},
  async setJSON(k,v,o){const old=entries.get(k);if(o.onlyIfNew?old:old?.etag!==o.onlyIfMatch)return {modified:false};entries.set(k,{data:structuredClone(v),etag:String(++counter)});return {modified:true}},
  async get(k,o){assert.equal(o.consistency,"strong");return data.get(k)||null},
  async set(k,v,o){assert.equal(o.onlyIfNew,true);if(data.has(k))return {modified:false};data.set(k,v.slice(0));return {modified:true}}
 };
 const cfg={property,key,now:()=>now,store:mediaStore(blob,property)};
 const post=(body,signature=signMedia(body,key))=>publicMediaHttp(new Request(endpoint,{method:"POST",body,headers:{"content-type":"application/json","X-LaVivante-Media-Signature":signature}}),cfg);
 const stage=(bytes,overrides={})=>{
  const envelope=JSON.stringify({action:"stage",property,timestamp:now,digest:sha(bytes),size:bytes.length,...overrides});
  return publicMediaHttp(new Request(endpoint,{method:"POST",body:bytes,headers:{"content-type":"image/webp","X-LaVivante-Media-Envelope":envelope,"X-LaVivante-Media-Signature":signMedia(envelope,key)}}),cfg);
 };
 const publish=(revision,expectedRevision,group,images)=>post(JSON.stringify({action:"publish",property,timestamp:now,revision,expectedRevision,group,images}));
 const get=(revision,digest)=>publicMediaHttp(new Request(endpoint+(revision?"?revision="+revision+"&digest="+digest:"")),cfg);
 return {blob,stage,publish,get,post,entries,data};
}
const uploaded=(bytes)=>({kind:"uploaded",source:sha(bytes),alt:"Synthetic test photo",caption:"Synthetic"});
const bundled=(photo)=>({kind:"bundled",source:photo.url,alt:photo.alt,caption:photo.caption});
test("signed staging is inaccessible until a committed manifest references bytes",async()=>{
 const f=fixture();assert.equal(validWebp(green),true);
 assert.equal((await f.stage(green)).status,200);assert.equal((await f.get("r1",sha(green))).status,404);
 assert.equal((await f.publish("r1",null,"property",[bundled(PROPERTY_GALLERY_ITEMS[0]),uploaded(green)])).status,200);
 const manifest=await(await f.get()).json();assert.equal(manifest.revision,"r1");assert.equal(manifest.groups.property.length,2);
 const photo=await f.get("r1",sha(green));assert.equal(photo.status,200);assert.equal(photo.headers.get("content-type"),"image/webp");assert.deepEqual(Buffer.from(await photo.arrayBuffer()),green);
 assert.equal((await f.get("r1",sha(gold))).status,404);
});
test("replace gallery with immutable new photo, retain old committed revision/other groups, rollback",async()=>{
 const f=fixture();await f.stage(green);await f.stage(gold);
 await f.publish("r1",null,"standard",[uploaded(green)]);
 await f.publish("r2","r1","property",[bundled(PROPERTY_GALLERY_ITEMS[0])]);
 await f.publish("r3","r2","standard",[uploaded(gold)]);
 const data=await(await f.get()).json();assert.equal(data.groups.standard[0].source,sha(gold));assert.equal(data.groups.property.length,1);
 assert.deepEqual(Buffer.from(await (await f.get("r1",sha(green))).arrayBuffer()),green);
 assert.equal((await f.publish("rollback","r3","standard",[uploaded(green)])).status,200);
 assert.equal((await(await f.get()).json()).groups.standard[0].source,sha(green));
});
test("concurrent CAS writers cannot leak losing staged manifest",async()=>{
 const f=fixture();await f.stage(green);await f.stage(gold);
 const results=await Promise.all([f.publish("r1",null,"standard",[uploaded(green)]),f.publish("r2",null,"standard",[uploaded(gold)])]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const winner=(await(await f.get()).json()).revision;
 assert.equal((await f.get(winner==="r1"?"r2":"r1",winner==="r1"?sha(gold):sha(green))).status,404);
});
test("invalid authentication, digest, media format, cross-group bundled path rejected",async()=>{
 const f=fixture();assert.equal((await f.stage(green,{property:"other"})).status,401);
 assert.equal((await f.stage(green,{timestamp:now-300001})).status,401);
 assert.equal((await f.stage(green,{digest:sha(gold)})).status,400);
 assert.equal((await f.stage(Buffer.from("not WebP"))).status,400);
 assert.equal((await f.publish("r1",null,"standard",[bundled(PROPERTY_GALLERY_ITEMS[0])])).status,400);
 assert.equal((await f.publish("r1",null,"standard",[{kind:"bundled",source:"https://bad.invalid/photo.webp",alt:"",caption:""}])).status,400);
 assert.equal((await f.publish("r1",null,"standard",[uploaded(green)])).status,503);
 assert.equal((await f.get()).status,404);
});
test("visitor catalog preserves untouched real gallery and explicitly replaces selected image group",()=>{
 const m=validateMediaManifest({schemaVersion:1,revision:"r1",groups:{standard:[uploaded(green)]}});
 const c=publicCatalog({status:"bundled",snapshot:null},m);
 assert.equal(c.roomCategories[0].gallery.length,1);
 assert.equal(c.roomCategories[0].gallery[0].url,mediaUrls(uploaded(green),"r1").url);
 assert.deepEqual(c.roomCategories[1].gallery,ROOM_CATEGORIES[1].gallery);
 const empty=publicCatalog({status:"bundled",snapshot:null},validateMediaManifest({schemaVersion:1,revision:"r2",groups:{standard:[]}}));
 assert.equal(empty.roomCategories[0].gallery.length,0);
});

test("initialized missing pointer never reverts to baseline",async()=>{
 const f=fixture();await f.stage(green);await f.publish("r1",null,"property",[uploaded(green)]);
 f.entries.delete("public-media-v1/"+property+"/active");
 assert.equal((await f.get()).status,503);
});

test("larger galleries publish all entries, share identical bytes and render unique card IDs",async()=>{
 const f=fixture();await f.stage(green);
 const photos=Array.from({length:59},(_,i)=>({...uploaded(green),alt:"Deluxe photo "+i,caption:"Deluxe photo "+i}));
 assert.equal((await f.publish("large",null,"deluxe",photos)).status,200);
 const m=await(await f.get()).json();
 assert.deepEqual(m.groups.deluxe,photos);
 const catalog=publicCatalog({status:"bundled",snapshot:null},m);
 const gallery=catalog.roomCategories.find(r=>r.id==="deluxe").gallery;
 assert.equal(gallery.length,59);assert.equal(new Set(gallery.map(p=>p.id)).size,59);
 assert.equal((await f.get("large",sha(green))).status,200);
 const max=Array.from({length:120},(_,i)=>({...uploaded(green),alt:"Reception photo "+i}));
 assert.equal((await f.publish("max","large","property",max)).status,200);
 assert.equal((await(await f.get()).json()).groups.property.length,120);
 assert.equal((await f.publish("over","max","property",[...max,max[0]])).status,400);
 assert.equal((await f.publish("hero","max","hero",photos.slice(0,9))).status,400);
});

test("all 152 selected gallery entries publish in seven approved groups, including all 59 different Deluxe images",async()=>{
 const f=fixture();
 const photos=JSON.parse(readFileSync(new URL("./synthetic-gallery-webp.json",import.meta.url),"utf8")).map(s=>Buffer.from(s,"base64"));
 for(const photo of photos){assert.equal(validWebp(photo),true);assert.equal((await f.stage(photo)).status,200);}
 const propertyPhotos=photos.slice(0,31);
 const groups={hero:propertyPhotos.slice(0,8),property:[...propertyPhotos,propertyPhotos[30]],standard:photos.slice(31,41),deluxe:photos.slice(41,100),premier:photos.slice(100,122),"premier-balcony":photos.slice(122,138),family:photos.slice(138,151)};
 let revision=null;
 for(const [group,images] of Object.entries(groups)){
  const next="all-"+group;
  assert.equal((await f.publish(next,revision,group,images.map(uploaded))).status,200);
  revision=next;
 }
 const manifest=await(await f.get()).json();
 assert.equal(Object.entries(manifest.groups).filter(([group])=>group!=="hero").reduce((sum,[,images])=>sum+images.length,0),152);
 assert.equal(new Set(manifest.groups.deluxe.map(i=>i.source)).size,59);
 for(const image of manifest.groups.deluxe)assert.equal((await f.get(revision,image.source)).status,200);
});


test("Penthouse gallery can be staged and committed independently of the earlier five categories",async()=>{
 const f=fixture();await f.stage(green);await f.stage(gold);
 assert.equal((await f.publish("older",null,"deluxe",[uploaded(green)])).status,200);
 assert.equal((await f.publish("penthouse-added","older","penthouse",[uploaded(gold)])).status,200);
 const manifest=await(await f.get()).json();assert.equal(manifest.groups.deluxe.length,1);assert.equal(manifest.groups.penthouse.length,1);
 assert.equal((await f.get("penthouse-added",sha(gold))).status,200);
});

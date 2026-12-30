import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {isMediaGroup,validDigest,validMediaRevision,validateMediaImages,validateMediaManifest,MAX_IMAGE_BYTES,MAX_GROUP_BYTES,type MediaGroup,type MediaImage} from "./publicMediaManifest.ts";
export type MediaBlobStore={
 getWithMetadata(key:string,options:{type:"json";consistency:"strong"}):Promise<{data:unknown;etag:string}|null>;
 setJSON(key:string,value:unknown,options:{onlyIfNew:true}|{onlyIfMatch:string}):Promise<{modified:boolean}>;
 get(key:string,options:{type:"arrayBuffer";consistency:"strong"}):Promise<ArrayBuffer|null>;
 set(key:string,value:ArrayBuffer,options:{onlyIfNew:true}):Promise<{modified:boolean}>;
};
const sha=(value:Uint8Array)=>createHash("sha256").update(value).digest("hex");
export function signMedia(body:string,key:Uint8Array){return createHmac("sha256",key).update("la-vivante-media-v1\n").update(body).digest("hex");}
function verified(body:string,signature:string,key:Uint8Array){return key.length===32&&validDigest(signature)&&timingSafeEqual(Buffer.from(signature,"hex"),Buffer.from(signMedia(body,key),"hex"));}
/** Strict bounded single-frame WebP only; reject EXIF/XMP/ICC metadata, animation,
 * unknown chunks and oversized dimensions. Actual decoding supplied by browser,
 * source encoder is the existing Ops ImageVariantProcessor. */
export function validWebp(bytes:Uint8Array):boolean{
 if(bytes.length<26||bytes.length>MAX_IMAGE_BYTES)return false;
 const b=Buffer.from(bytes);if(b.toString("ascii",0,4)!=="RIFF"||b.toString("ascii",8,12)!=="WEBP"||b.readUInt32LE(4)+8!==b.length)return false;
 let offset=12,frames=0,extended=false,width=0,height=0;
 while(offset+8<=b.length){
  const tag=b.toString("ascii",offset,offset+4),n=b.readUInt32LE(offset+4),p=offset+8,end=p+n;
  if(end>b.length||end+(n%2)>b.length)return false;
  if(tag==="VP8X"){
   if(extended||offset!==12||n!==10||b[p]&~0x10||b[p+1]||b[p+2]||b[p+3])return false;
   extended=true;width=1+b.readUIntLE(p+4,3);height=1+b.readUIntLE(p+7,3);
  }else if(tag==="ALPH"){
   if(!extended||frames!==0||n<2)return false;
  }else if(tag==="VP8 "){
   if(n<10||b[p+3]!==0x9d||b[p+4]!==1||b[p+5]!==0x2a)return false;
   const w=b.readUInt16LE(p+6)&0x3fff,h=b.readUInt16LE(p+8)&0x3fff;
   if(extended&&(w!==width||h!==height))return false;width=w;height=h;frames++;
  }else if(tag==="VP8L"){
   if(n<5||b[p]!==0x2f)return false;
   const bits=b.readUInt32LE(p+1),w=(bits&0x3fff)+1,h=((bits>>>14)&0x3fff)+1;
   if(bits>>>29||extended&&(w!==width||h!==height))return false;width=w;height=h;frames++;
  }else return false;
  if(frames>1)return false;
  offset=end+(n%2);
 }
 return offset===b.length&&frames===1&&width>0&&height>0&&width<=2200&&height<=2200&&width*height<=4_840_000;
}
export function mediaStore(blob:MediaBlobStore,property:string){
 if(!validMediaRevision(property))throw Error("Invalid property");
 const prefix="public-media-v1/"+property+"/";
 const marker=prefix+"initialized",pointer=prefix+"active",revKey=(id:string)=>prefix+"revision/"+id,commitKey=(id:string)=>prefix+"committed/"+id,bytesKey=(digest:string)=>prefix+"bytes/"+digest;
 async function read(){const p=await blob.getWithMetadata(pointer,{type:"json",consistency:"strong"});if(!p)return null;
  const id=(p.data as {revision?:unknown})?.revision;if(!validMediaRevision(id)||!p.etag)throw Error("Invalid media pointer");
  const r=await blob.getWithMetadata(revKey(id),{type:"json",consistency:"strong"});
  const manifest=validateMediaManifest(r?.data);if(manifest.revision!==id)throw Error("Invalid media revision");return {etag:p.etag,manifest};
 }
 async function initialized(){return !!(await blob.getWithMetadata(marker,{type:"json",consistency:"strong"}));}
 async function stage(digest:string,bytes:Uint8Array){
  if(!validDigest(digest)||sha(bytes)!==digest||!validWebp(bytes))throw Error("Invalid WebP");
  const copy=Uint8Array.from(bytes).buffer;
  const result=await blob.set(bytesKey(digest),copy,{onlyIfNew:true});
  if(!result.modified){const prior=await blob.get(bytesKey(digest),{type:"arrayBuffer",consistency:"strong"});
    if(!prior||sha(new Uint8Array(prior))!==digest)throw Error("Invalid prior image");}
 }
 async function compareAndSet(expectedRevision:string|null,revision:string,group:MediaGroup,images:MediaImage[]){
  const current=await read();
  if(current?.manifest.revision===revision)return JSON.stringify(current.manifest.groups[group])===JSON.stringify(images)?"unchanged":"conflict";
  if((current?.manifest.revision??null)!==expectedRevision)return "conflict";
  let total=0;
  const uploaded=images.filter(image=>image.kind==="uploaded");
  const counts=new Map<string,number>();
  for(const image of uploaded)counts.set(image.source,(counts.get(image.source)??0)+1);
  const entries=[...counts.entries()];
  // Bound concurrency to avoid serial storage reads timing out on larger galleries.
  for(let i=0;i<entries.length;i+=6){
   const sizes=await Promise.all(entries.slice(i,i+6).map(async ([digest,count])=>{
    const bytes=await blob.get(bytesKey(digest),{type:"arrayBuffer",consistency:"strong"});
    if(!bytes||sha(new Uint8Array(bytes))!==digest||!validWebp(new Uint8Array(bytes)))throw Error("Missing approved bytes");
    return bytes.byteLength*count;
   }));
   total+=sizes.reduce((sum,size)=>sum+size,0);
   if(total>MAX_GROUP_BYTES)throw Error("Gallery exceeds byte limit");
  }
  const manifest=validateMediaManifest({schemaVersion:1,revision,groups:{...current?.manifest.groups,[group]:images}});
  // A revision is marked committed only after it was visible in the active pointer.
  // Ensure the current revision is permanently marked before advancing.
  if(current)await blob.setJSON(commitKey(current.manifest.revision),{revision:current.manifest.revision},{onlyIfNew:true});
  await blob.setJSON(marker,{initialized:true},{onlyIfNew:true});
  if(!(await blob.setJSON(revKey(revision),manifest,{onlyIfNew:true})).modified)return "conflict";
  if(!(await blob.setJSON(pointer,{revision},current?{onlyIfMatch:current.etag}:{onlyIfNew:true})).modified)return "conflict";
  // A failed marker write cannot falsely unpublish; reads also check active pointer.
  try{await blob.setJSON(commitKey(revision),{revision},{onlyIfNew:true});}catch{/* active pointer remains authoritative */}
  return "published";
 }
 async function publishedBytes(revision:string,digest:string){
  if(!validMediaRevision(revision)||!validDigest(digest))return null;
  const marked=await blob.getWithMetadata(commitKey(revision),{type:"json",consistency:"strong"});
  if(!marked&&(await read())?.manifest.revision!==revision)return null;
  if(marked&&(marked.data as {revision?:unknown})?.revision!==revision)return null;
  const r=await blob.getWithMetadata(revKey(revision),{type:"json",consistency:"strong"});
  const manifest=validateMediaManifest(r?.data);
  if(manifest.revision!==revision||!Object.values(manifest.groups).flat().some(i=>i.kind==="uploaded"&&i.source===digest))return null;
  const bytes=await blob.get(bytesKey(digest),{type:"arrayBuffer",consistency:"strong"});
  if(!bytes||sha(new Uint8Array(bytes))!==digest||!validWebp(new Uint8Array(bytes)))return null;
  return bytes;
 }
 return {read,initialized,stage,compareAndSet,publishedBytes};
}
type Config={property:string,key:Uint8Array,store:ReturnType<typeof mediaStore>,now?:()=>number};
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const json=(status:number,data:unknown)=>Response.json(data,{status,headers});
async function bounded(request:Request,max:number){
 if(!request.body)throw Error("Missing body");const reader=request.body.getReader(),parts:Uint8Array[]=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max)throw Error("Too large");parts.push(value);}
  const out=new Uint8Array(total);let offset=0;for(const part of parts){out.set(part,offset);offset+=part.byteLength;}return out;
 }catch(e){await reader.cancel().catch(()=>undefined);throw e;}finally{reader.releaseLock();}
}
function authenticated(body:string,signature:string,config:Config){if(!verified(body,signature,config.key))return null;
 try{const x=JSON.parse(body);if(x.property!==config.property||!Number.isSafeInteger(x.timestamp)||Math.abs((config.now?.()??Date.now())-x.timestamp)>300000)return null;return x;}catch{return null;}}
export async function publicMediaHttp(request:Request,config:Config):Promise<Response>{
 const url=new URL(request.url);
 try{
  if(request.method==="GET"){
   if(url.searchParams.has("digest")||url.searchParams.has("revision")){
    const revision=url.searchParams.get("revision"),digest=url.searchParams.get("digest");
    if(!validMediaRevision(revision)||!validDigest(digest))return json(404,{status:"not-found"});
    const bytes=await config.store.publishedBytes(revision,digest);
    return bytes?new Response(bytes,{headers:{"Content-Type":"image/webp","Cache-Control":"public, max-age=86400, immutable","X-Content-Type-Options":"nosniff","ETag":'"'+digest+'"'}}):json(404,{status:"not-found"});
   }
   const current=await config.store.read();return current?json(200,current.manifest):await config.store.initialized()?json(503,{status:"unavailable"}):json(404,{status:"unpublished"});
  }
  if(request.method!=="POST")return json(405,{status:"invalid"});
  const signature=request.headers.get("X-LaVivante-Media-Signature")??"";
  if(!validDigest(signature))return json(401,{status:"unauthorized"});
  if(request.headers.get("content-type")==="image/webp"){
   const envelope=request.headers.get("X-LaVivante-Media-Envelope")??"";
   const x=authenticated(envelope,signature,config);
   if(!x||x.action!=="stage"||!validDigest(x.digest)||!Number.isSafeInteger(x.size)||x.size<1||x.size>MAX_IMAGE_BYTES)return json(401,{status:"unauthorized"});
   let bytes:Uint8Array;try{bytes=await bounded(request,MAX_IMAGE_BYTES);}catch{return json(400,{status:"invalid"});}
   if(bytes.length!==x.size||sha(bytes)!==x.digest||!validWebp(bytes))return json(400,{status:"invalid"});
   await config.store.stage(x.digest,bytes);return json(200,{status:"staged",digest:x.digest});
  }
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")??""))return json(415,{status:"invalid"});
  let body:string;try{body=new TextDecoder("utf-8",{fatal:true}).decode(await bounded(request,512*1024));}catch{return json(400,{status:"invalid"});}
  const x=authenticated(body,signature,config);
  if(!x||x.action!=="publish")return json(401,{status:"unauthorized"});
  if(!isMediaGroup(x.group)||!validMediaRevision(x.revision)||!(x.expectedRevision===null||validMediaRevision(x.expectedRevision)))return json(400,{status:"invalid"});
  let images:MediaImage[];try{images=validateMediaImages(x.group,x.images);}catch{return json(400,{status:"invalid"});}
  const status=await config.store.compareAndSet(x.expectedRevision,x.revision,x.group,images);
  return json(status==="conflict"?409:200,{status,revision:x.revision});
 }catch{return json(503,{status:"unavailable"});}
}

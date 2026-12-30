import {ROOM_CATEGORIES,PROPERTY_GALLERY_ITEMS} from "../../app/pricingData.ts";
export const MEDIA_GROUPS=["hero","property","standard","deluxe","premier","premier-balcony","family","penthouse"] as const;
export type MediaGroup=typeof MEDIA_GROUPS[number];
export const MAX_IMAGE_BYTES=768*1024;
export const MAX_GROUP_IMAGES=120;
export const MAX_GROUP_BYTES=12*1024*1024;
export type MediaImage={kind:"bundled"|"uploaded",source:string,alt:string,caption:string};
export type MediaManifest={schemaVersion:1,revision:string,groups:Partial<Record<MediaGroup,MediaImage[]>>};
const bundled=new Map<string,{url:string,heroUrl:string,thumbUrl:string,group:MediaGroup}>();
for(const room of ROOM_CATEGORIES)for(const photo of room.gallery)
 for(const path of [photo.url,photo.heroUrl,photo.thumbUrl])bundled.set(path,{...photo,group:room.id});
for(const photo of PROPERTY_GALLERY_ITEMS)
 for(const path of [photo.url,photo.heroUrl,photo.thumbUrl])bundled.set(path,{...photo,group:"property"});
export const isMediaGroup=(v:unknown):v is MediaGroup=>MEDIA_GROUPS.includes(v as MediaGroup);
export const validMediaRevision=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
export const validDigest=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
function text(v:unknown){if(typeof v!=="string"||v.length>240)throw Error("Invalid image caption");return v;}
export function validateMediaImages(group:MediaGroup,value:unknown):MediaImage[]{
 if(!Array.isArray(value)||value.length>MAX_GROUP_IMAGES||(group==="hero"&&(value.length===0||value.length>8)))throw Error("Invalid gallery size");
 const images:MediaImage[]=value.map(v=>{
   if(!v||typeof v!=="object")throw Error("Invalid image reference");
   const x=v as Record<string,unknown>;
   if(x.kind==="bundled"){
     const entry=typeof x.source==="string"?bundled.get(x.source):undefined;
     if(!entry||entry.group!==(group==="hero"?"property":group))throw Error("Unsupported bundled photo");
   }else if(x.kind!=="uploaded"||!validDigest(x.source))throw Error("Invalid uploaded digest");
   return {kind:x.kind as MediaImage["kind"],source:x.source as string,alt:text(x.alt),caption:text(x.caption)};
 });
 // Uploaded references may reuse identical bytes without dropping selected photo records.
 const bundledImages=images.filter(i=>i.kind==="bundled");
 const unique=new Set(bundledImages.map(i=>bundled.get(i.source)?.url));
 if(unique.size!==bundledImages.length)throw Error("Duplicate bundled image");
 return images;
}
export function validateMediaManifest(value:unknown):MediaManifest{
 if(!value||typeof value!=="object")throw Error("Invalid manifest");
 const x=value as Record<string,unknown>;
 if(x.schemaVersion!==1||!validMediaRevision(x.revision)||!x.groups||typeof x.groups!=="object"||Array.isArray(x.groups))throw Error("Invalid manifest");
 const groups:MediaManifest["groups"]={};
 for(const [key,items] of Object.entries(x.groups)){if(!isMediaGroup(key))throw Error("Invalid group");groups[key]=validateMediaImages(key,items);}
 return {schemaVersion:1,revision:x.revision,groups};
}
export function mediaUrls(image:MediaImage,revision:string){
 if(image.kind==="bundled"){
   const known=bundled.get(image.source);if(!known)throw Error("Unknown image");
   return {url:known.url,heroUrl:known.heroUrl,thumbUrl:known.thumbUrl};
 }
 if(!validDigest(image.source)||!validMediaRevision(revision))throw Error("Invalid media reference");
 const url="/.netlify/functions/public-media?revision="+encodeURIComponent(revision)+"&digest="+image.source;
 return {url,heroUrl:url,thumbUrl:url};
}
export function isPublishedMediaUrl(url:string){return url.startsWith("/.netlify/functions/public-media?revision=");}

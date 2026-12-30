import { buildPublicContentSnapshot } from "./publicContentSnapshot.ts";
import { ROOM_CATEGORIES, PACKAGES, DEFAULT_PACKAGE_ID, type RoomCategory, type PackageOption, type PackageId } from "../../app/pricingData.ts";

import {mediaUrls,type MediaManifest} from "./publicMediaManifest.ts";
export type Published = ReturnType<typeof buildPublicContentSnapshot>;
export type ContentState = { status: "loading"|"bundled"; snapshot: null } |
  { status: "published"; snapshot: Published } | {status:"unavailable"; snapshot:Published|null};

export function parseSnapshot(data: unknown): Published {
  if (!data || typeof data!=="object" || !("schemaVersion" in data) || data.schemaVersion!==1 ||
      !("revision" in data) || typeof data.revision!=="string") throw new Error("Unrecognized content version");
  return buildPublicContentSnapshot(data,data.revision);
}

export function publicCatalog(state: ContentState,media:MediaManifest|null=null,mediaUnavailable=false) {
  const snapshot=state.snapshot;
  const penthouse:RoomCategory={id:"penthouse",number:"06",name:"Penthouse Style Room",categoryTag:"",
    totalUnits:0,baseGuests:2,maxGuests:2,description:"",features:"",bedConfig:"",image:"",imageAlt:"",gallery:[]};
  const templates=snapshot?.roomCategories.some(room=>room.id==="penthouse")?[...ROOM_CATEGORIES,penthouse]:ROOM_CATEGORIES;
  const roomCategories: RoomCategory[] = templates.map(room => {
    const change=snapshot?.roomCategories.find(r=>r.id===room.id);
    const merged=change?{...room,...change,id:room.id}:room;
    if(mediaUnavailable)return {...merged,gallery:[],image:"",imageAlt:""};
    const group=media?.groups[room.id];
    if(!media||group===undefined)return merged;
    const gallery=group.map((photo,index)=>({id:photo.kind+":"+photo.source+":"+index, ...mediaUrls(photo,media.revision),caption:photo.caption,alt:photo.alt,roomTag:merged.name,index}));
    return {...merged,gallery,image:gallery[0]?.url??"",imageAlt:gallery[0]?.alt??""};
  });
  const packages: PackageOption[]=PACKAGES.map(pkg=>{
    const change=snapshot?.packages.find(p=>p.id===pkg.id);
    return change?{...pkg,...change,id:pkg.id,prices:change.prices as PackageOption["prices"]}:pkg;
  });
  return {
    roomCategories,packages,defaultPackageId:(snapshot?.defaultPackageId??DEFAULT_PACKAGE_ID) as PackageId,
    ratesReady:state.status==="published"||state.status==="bundled",
  };
}

import { buildPublicContentSnapshot } from "./publicContentSnapshot.ts";
import { ROOM_CATEGORIES, PACKAGES, DEFAULT_PACKAGE_ID, type RoomCategory, type PackageOption, type PackageId } from "../../app/pricingData.ts";

export type Published = ReturnType<typeof buildPublicContentSnapshot>;
export type ContentState = { status: "loading"|"bundled"; snapshot: null } |
  { status: "published"; snapshot: Published } | {status:"unavailable"; snapshot:Published|null};

export function parseSnapshot(data: unknown): Published {
  if (!data || typeof data!=="object" || !("schemaVersion" in data) || data.schemaVersion!==1 ||
      !("revision" in data) || typeof data.revision!=="string") throw new Error("Unrecognized content version");
  return buildPublicContentSnapshot(data,data.revision);
}

export function publicCatalog(state: ContentState) {
  const snapshot=state.snapshot;
  const roomCategories: RoomCategory[] = ROOM_CATEGORIES.map(room => {
    const change=snapshot?.roomCategories.find(r=>r.id===room.id);
    return change?{...room,...change,id:room.id}:room;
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

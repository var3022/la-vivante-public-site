/** Server-only runtime publication protocol prototype.
 * Do not import into a browser bundle or expose a write route until the owner
 * authorization, approved production target and site-store isolation are wired.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { buildPublicContentSnapshot } from "./publicContentSnapshot.ts";

export type Snapshot = ReturnType<typeof buildPublicContentSnapshot>;
type Current = { etag: string; snapshot: Snapshot };
export type PublicationStore = {
  read(): Promise<Current | null>;
  compareAndSet(expectedEtag: string | null, snapshot: Snapshot): Promise<boolean>;
};
type Auth = { property: string; timestamp: number; expectedRevision: string | null; snapshot: Snapshot };
type Result = { status: "published" | "unchanged"; revision: string }
  | { status: "unauthorized" | "invalid" | "conflict" };

const MAX_BYTES = 128 * 1024;
const WINDOW_MS = 5 * 60 * 1000;
const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;

/** The signing key stays in the two server environments, never persisted in a
 * snapshot or returned to a browser. Sign the exact request body. */
export function signPublication(body: string, key: Uint8Array): string {
  if (key.byteLength < 32) throw new Error("Publication key is not configured");
  return createHmac("sha256", key).update("la-vivante-public-content-v1\n").update(body).digest("hex");
}
function validSignature(body: string, signature: string, key: Uint8Array): boolean {
  if (key.byteLength < 32 || !/^[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(signPublication(body, key), "hex"));
}

export function makePublicationBody(property: string, expectedRevision: string | null,
  snapshot: Snapshot, timestamp: number): string {
  return JSON.stringify({ property, timestamp, expectedRevision, snapshot } satisfies Auth);
}

/** Receiving-side validation; storage must implement an atomic ETag/absence CAS.
 * This intentionally has no network call and never stores original request bytes.
 * Same revision with identical content is an idempotent retry. Stale expected
 * revisions cannot overwrite current content.
 */
export async function acceptPublication(input: {
  body: string; signature: string; key: Uint8Array; expectedProperty: string;
  now: number; store: PublicationStore;
}): Promise<Result> {
  if (Buffer.byteLength(input.body, "utf8") > MAX_BYTES) return { status: "invalid" };
  if (!validSignature(input.body, input.signature, input.key)) return { status: "unauthorized" };
  let snapshot: Snapshot;
  let auth: Auth;
  try {
    auth = JSON.parse(input.body) as Auth;
    if (!auth || typeof auth !== "object" || !idPattern.test(input.expectedProperty)
      || auth.property !== input.expectedProperty) return { status: "unauthorized" };
    if (!Number.isSafeInteger(auth.timestamp) || !Number.isSafeInteger(input.now)
      || Math.abs(input.now - auth.timestamp) > WINDOW_MS) return { status: "unauthorized" };
    if (!(auth.expectedRevision === null || typeof auth.expectedRevision === "string" && idPattern.test(auth.expectedRevision))) return { status: "invalid" };
    if (auth.snapshot?.schemaVersion !== 1 || typeof auth.snapshot.revision !== "string") return { status: "invalid" };
    snapshot = buildPublicContentSnapshot(auth.snapshot, auth.snapshot.revision);
  } catch { return { status: "invalid" }; }

  const current = await input.store.read();
  if (current?.snapshot.revision === snapshot.revision) {
    return JSON.stringify(current.snapshot) === JSON.stringify(snapshot)
      ? { status: "unchanged", revision: snapshot.revision }
      : { status: "conflict" };
  }
  if ((current?.snapshot.revision ?? null) !== auth.expectedRevision) return { status: "conflict" };
  if (!(await input.store.compareAndSet(current?.etag ?? null, snapshot))) return { status: "conflict" };
  return { status: "published", revision: snapshot.revision };
}

/** Read only the stored current publication, independent of the Ops laptop.
 * The caller decides how to handle a missing snapshot vs store failure; after
 * initialization it must not silently show obsolete bundled prices. */
export async function readPublishedContent(store: PublicationStore): Promise<Snapshot | null> {
  const current = await store.read();
  if (!current) return null;
  return buildPublicContentSnapshot(current.snapshot, current.snapshot.revision);
}

// Adapter matches the documented Netlify Blobs conditional write API without
// taking a provider dependency in the private Ops application. The host must
// supply a site-wide, isolated store and enforce the publisher's property scope.
export type BlobStoreLike = {
  getWithMetadata(key: string, options: { type: "json"; consistency: "strong" }): Promise<{ data: unknown; etag: string } | null>;
  setJSON(key: string, data: unknown, options: { onlyIfNew: true } | { onlyIfMatch: string }): Promise<{ modified: boolean }>;
};

export function blobPublicationStore(blob: BlobStoreLike, property: string): PublicationStore {
  if (!idPattern.test(property)) throw new Error("Invalid property identifier");
  const currentKey = "public-content-v1/" + property + "/current";
  return {
    async read() {
      const entry = await blob.getWithMetadata(currentKey, { type: "json", consistency: "strong" });
      if (!entry) return null;
      const raw = entry.data as Snapshot;
      if (raw?.schemaVersion !== 1 || typeof raw.revision !== "string" || !entry.etag)
        throw new Error("Stored publication is invalid");
      return { etag: entry.etag, snapshot: buildPublicContentSnapshot(raw, raw.revision) };
    },
    async compareAndSet(expectedEtag, snapshot) {
      const options = expectedEtag === null ? { onlyIfNew: true as const } : { onlyIfMatch: expectedEtag };
      const result = await blob.setJSON(currentKey, snapshot, options);
      return result.modified === true;
    },
  };
}

/** Persist immutable revisions, then atomically switch an independent pointer.
 * Rollback is an explicit republish of earlier allowlisted content under a NEW
 * revision ID. A stale writer cannot move the pointer; unused staging objects
 * never become public and revision IDs cannot be reused. */
export function immutableBlobPublicationStore(blob: BlobStoreLike, property: string): PublicationStore {
  if (!idPattern.test(property)) throw new Error("Invalid property identifier");
  const prefix="public-content-v1/"+property+"/";
  const pointer=prefix+"active";
  const marker=prefix+"initialized";
  const revKey=(id:string)=>prefix+"revision/"+id;
  return {
    async read() {
      const entry=await blob.getWithMetadata(pointer,{type:"json",consistency:"strong"});
      if(!entry) return null;
      const raw=entry.data as {revision?:unknown};
      if(!entry.etag || typeof raw?.revision!=="string" || !idPattern.test(raw.revision)) throw new Error("Invalid pointer");
      const revision=await blob.getWithMetadata(revKey(raw.revision),{type:"json",consistency:"strong"});
      const snapshot=revision?.data as Snapshot;
      if(!snapshot || snapshot.revision!==raw.revision || snapshot.schemaVersion!==1) throw new Error("Missing revision");
      return {etag:entry.etag,snapshot:buildPublicContentSnapshot(snapshot,snapshot.revision)};
    },
    async compareAndSet(expectedEtag,snapshot) {
      // Once any publication is attempted, never mistake a missing pointer for initial bundled baseline.
      await blob.setJSON(marker,{initialized:true},{onlyIfNew:true});
      const staged=await blob.setJSON(revKey(snapshot.revision),snapshot,{onlyIfNew:true});
      if(!staged.modified) return false;
      return (await blob.setJSON(pointer,{revision:snapshot.revision},
          expectedEtag===null?{onlyIfNew:true}:{onlyIfMatch:expectedEtag})).modified===true;
    },
  };
}

/** Only the never-initialized production store may use explicitly approved bundled content. */
export async function initialBaselineAllowed(blob:BlobStoreLike,property:string):Promise<boolean>{
 if(!idPattern.test(property))return false;
 const prefix="public-content-v1/"+property+"/";
 const initialized=await blob.getWithMetadata(prefix+"initialized",{type:"json",consistency:"strong"});
 return !initialized;
}

import { parseSnapshot, type ContentState } from "./contentCatalog.ts";
import { validateMediaManifest, type MediaManifest } from "./publicMediaManifest.ts";

export type MediaState = { manifest: MediaManifest | null; unavailable: boolean };
export type InitialPublicContent = { content: ContentState; media: MediaState; fetchedAt: number; productionExpected: boolean };
export const EMPTY_PUBLIC_CONTENT: InitialPublicContent = {
  content: { status: "loading", snapshot: null },
  media: { manifest: null, unavailable: false },
  fetchedAt: 0,
  productionExpected: false,
};

export const PUBLIC_CONTENT_PATH = "/.netlify/functions/public-content";
const PUBLIC_ORIGIN = "https://lavivantegroups.com";

/** Use the same allowlisted, validated public content contract on the server and browser.
 * Never expose auth keys, accept a request-supplied URL, or read from private Ops. */
export async function readInitialPublicContent(
  mode: string | undefined,
  requestHost: string | null,
  fetcher: typeof fetch = fetch,
): Promise<InitialPublicContent> {
  // Preview, local, and unknown hosts use their own browser-relative endpoint.
  // A Host header cannot choose a destination or authorize any store operation.
  if (mode !== "production" || requestHost !== "lavivantegroups.com") return EMPTY_PUBLIC_CONTENT;
  try {
    const res = await fetcher(PUBLIC_ORIGIN + PUBLIC_CONTENT_PATH, {
      method: "GET", cache: "no-store", redirect: "error", credentials: "omit",
      signal: AbortSignal.timeout(4500),
    });
    const data: unknown = await res.json();
    if (res.ok) {
      const snapshot = parseSnapshot(data);
      let media: MediaState = { manifest: null, unavailable: false };
      if (data && typeof data === "object" && "mediaStatus" in data) {
        if (data.mediaStatus === "published" && "mediaManifest" in data) {
          try { media = { manifest: validateMediaManifest(data.mediaManifest), unavailable: false }; }
          catch { media.unavailable = true; }
        } else if (data.mediaStatus === "unavailable") media.unavailable = true;
      }
      return { content: { status: "published", snapshot }, media, fetchedAt: Date.now(), productionExpected: true };
    }
    if (data && typeof data === "object" && "status" in data &&
      res.status === 404 && data.status === "baseline") {
      return { ...EMPTY_PUBLIC_CONTENT, content: { status: "bundled", snapshot: null }, fetchedAt: Date.now(), productionExpected: true };
    }
  } catch { /* Fail closed: never show stale bundled tariffs after a store failure. */ }
  return { ...EMPTY_PUBLIC_CONTENT, content: { status: "unavailable", snapshot: null }, productionExpected: true };
}

import type { PackageOption, RoomCategory } from "@/app/pricingData";

export interface PublishedPublicSiteData {
  roomCategories?: RoomCategory[];
  packages?: PackageOption[];
  defaultPackageId?: string;
}

export function resolvePublicMediaUrl(url: string): string {
  if (!url) return url;
  if (url.startsWith("/api/v1/public/media/")) {
    const base = (process.env.NEXT_PUBLIC_PMS_API_BASE_URL ?? "").replace(/\/+$/, "");
    return base ? `${base}${url}` : url;
  }
  return url;
}

export async function fetchPublishedPublicSiteClient(): Promise<PublishedPublicSiteData | null> {
  const endpoint =
    process.env.NEXT_PUBLIC_PMS_PUBLIC_SITE_URL?.trim() ||
    (process.env.NEXT_PUBLIC_PMS_API_BASE_URL
      ? `${process.env.NEXT_PUBLIC_PMS_API_BASE_URL.replace(/\/+$/, "")}/api/v1/public/site`
      : "");
  if (!endpoint) return null;
  try {
    const res = await fetch(endpoint, { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as PublishedPublicSiteData;
    if (Array.isArray(data.roomCategories)) {
      data.roomCategories = data.roomCategories.map((rc) => ({
        ...rc,
        image: resolvePublicMediaUrl(rc.image),
        gallery: (rc.gallery ?? []).map((g) => ({
          ...g,
          url: resolvePublicMediaUrl(g.url),
          heroUrl: resolvePublicMediaUrl(g.heroUrl),
          thumbUrl: resolvePublicMediaUrl(g.thumbUrl),
        })),
      }));
    }
    return data;
  } catch {
    return null;
  }
}

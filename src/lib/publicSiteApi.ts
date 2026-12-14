import { useEffect, useState } from "react";
import type { PackageOption, RoomCategory } from "@/app/pricingData";

export interface MediaVariantSet {
  default?: string;
  hero?: string;
  card?: string;
  thumb?: string;
}

export interface PublishedPropertyImage {
  id: string;
  roomNumber?: string | null;
  categoryProvisional?: string | null;
  area?: string | null;
  caption?: string | null;
  altText?: string | null;
  sortOrder?: number;
  mediaId?: string;
  variants?: MediaVariantSet;
  images?: MediaVariantSet;
}

export interface PublishedPublicSiteData {
  brand?: {
    propertyName?: string;
    tagline?: string;
    announcement?: string;
    logoUrl?: string;
    philosophyEyebrow?: string;
    philosophyTitle?: string;
    philosophyBody?: string;
  };
  contact?: {
    fullAddress?: string;
    phone?: string;
    whatsappNumber?: string;
    whatsappUrl?: string;
    email?: string;
    coordinates?: string;
    googleMapsEmbedUrl?: string;
    googleMapsDirectionsUrl?: string;
    instagramUrl?: string;
    facebookUrl?: string;
  };
  policies?: {
    checkInTime?: string;
    checkOutTime?: string;
    houseRules?: string[];
    cancellationPolicy?: string;
    childPolicy?: string;
  };
  offers?: Array<{ id: string; title: string; subtitle: string; badge: string; active: boolean }>;
  faqs?: Array<{ id: string; question: string; answer: string }>;
  sectionVisibility?: Record<string, boolean>;
  roomCategories?: RoomCategory[];
  packages?: PackageOption[];
  defaultPackageId?: string;
  propertyImages?: PublishedPropertyImage[];
}

export function resolvePublicMediaUrl(url: string | undefined): string {
  if (!url) return "";
  if (url.startsWith("/api/v1/public/media/")) {
    const base = (process.env.NEXT_PUBLIC_PMS_API_BASE_URL ?? "").replace(/\/+$/, "");
    return base ? `${base}${url}` : url;
  }
  return url;
}

function normalizeVariantSet(v?: MediaVariantSet): MediaVariantSet | undefined {
  if (!v) return undefined;
  return {
    default: resolvePublicMediaUrl(v.default),
    hero: resolvePublicMediaUrl(v.hero),
    card: resolvePublicMediaUrl(v.card),
    thumb: resolvePublicMediaUrl(v.thumb),
  };
}

let cachedSitePromise: Promise<PublishedPublicSiteData | null> | null = null;

export async function fetchPublishedPublicSiteClient(): Promise<PublishedPublicSiteData | null> {
  if (cachedSitePromise) return cachedSitePromise;
  const endpoint =
    process.env.NEXT_PUBLIC_PMS_PUBLIC_SITE_URL?.trim() ||
    (process.env.NEXT_PUBLIC_PMS_API_BASE_URL
      ? `${process.env.NEXT_PUBLIC_PMS_API_BASE_URL.replace(/\/+$/, "")}/api/v1/public/site`
      : "");
  if (!endpoint) return null;
  cachedSitePromise = fetch(endpoint, { cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) {
        cachedSitePromise = null;
        return null;
      }
      const data = (await res.json()) as PublishedPublicSiteData;
      if (data.brand?.logoUrl) {
        data.brand.logoUrl = resolvePublicMediaUrl(data.brand.logoUrl);
      }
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
      if (Array.isArray(data.propertyImages)) {
        data.propertyImages = data.propertyImages.map((img) => ({
          ...img,
          variants: normalizeVariantSet(img.variants ?? img.images),
          images: normalizeVariantSet(img.images ?? img.variants),
        }));
      }
      return data;
    })
    .catch(() => {
      cachedSitePromise = null;
      return null;
    });
  return cachedSitePromise;
}

export function usePublishedPublicSite(): PublishedPublicSiteData | null {
  const [site, setSite] = useState<PublishedPublicSiteData | null>(null);
  useEffect(() => {
    let active = true;
    void fetchPublishedPublicSiteClient().then((data) => {
      if (active && data) {
        setSite(data);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  return site;
}

"use client";

import { usePublishedPublicSite } from "@/lib/publicSiteApi";

export default function PublicAnnouncement() {
  const site = usePublishedPublicSite();
  const text = site?.brand?.announcement?.trim() || "A place to pause, settle in and feel at home.";
  return <div className="announcement">{text}</div>;
}

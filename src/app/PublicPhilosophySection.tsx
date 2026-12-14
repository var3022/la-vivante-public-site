"use client";

import Image from "next/image";
import { usePublishedPublicSite } from "@/lib/publicSiteApi";

export default function PublicPhilosophySection() {
  const site = usePublishedPublicSite();
  if (site?.sectionVisibility?.philosophy === false) return null;

  const eyebrow = site?.brand?.philosophyEyebrow?.trim() || "MORE THAN A ROOM";
  const body =
    site?.brand?.philosophyBody?.trim() ||
    "We believe the best stays are the ones that let you be yourself. No fuss, no formality—just welcoming spaces, considered comforts and room for your own kind of journey.";

  return (
    <section className="intro-section" id="experience">
      <div className="intro-label">
        <span className="section-index">01 / THE PHILOSOPHY</span>
        <span className="small-line" />
      </div>
      <div className="intro-copy">
        <p className="eyebrow">{eyebrow}</p>
        <h2>
          {site?.brand?.philosophyTitle?.trim() || (
            <>
              Some places give you
              <br />
              a bed. <em>Some give you a feeling.</em>
            </>
          )}
        </h2>
        <p className="intro-description">{body}</p>
        <a className="text-link" href="#stay">
          Get to know the stay <span aria-hidden="true">↗</span>
        </a>
      </div>
      <div className="intro-stamp" aria-hidden="true">
        <Image
          src="/images/lavivante-logo 1.png"
          alt={site?.brand?.propertyName || "La Vivante Homestay"}
          width={100}
          height={98}
          priority
          className="h-20 w-auto object-contain"
        />
      </div>
    </section>
  );
}

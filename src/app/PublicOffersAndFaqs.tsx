"use client";

import { usePublishedPublicSite } from "@/lib/publicSiteApi";

export default function PublicOffersAndFaqs() {
  const site = usePublishedPublicSite();
  const activeOffers = (site?.offers ?? []).filter((o) => o.active);
  const faqs = site?.faqs ?? [];
  const showOffers = site?.sectionVisibility?.offers !== false && activeOffers.length > 0;
  const showFaqs = site?.sectionVisibility?.faqs !== false && faqs.length > 0;
  const checkIn = site?.policies?.checkInTime || "14:00";
  const checkOut = site?.policies?.checkOutTime || "11:00";
  const houseRules = site?.policies?.houseRules ?? [];

  if (!showOffers && !showFaqs && houseRules.length === 0) {
    return null;
  }

  return (
    <section className="mx-auto max-w-7xl px-4 sm:px-6 pb-14 space-y-8">
      {showOffers && (
        <div className="rounded-2xl border border-[#ded7c8] bg-[#f8f6f0] p-6">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#9b8050]">STAY OFFERS</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {activeOffers.map((offer) => (
              <div key={offer.id} className="rounded-xl border border-[#e3ddd0] bg-white p-4">
                {offer.badge && (
                  <span className="inline-block rounded-full bg-[#294b3b] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
                    {offer.badge}
                  </span>
                )}
                <h3 className="mt-2 font-serif text-lg text-[#1f372a]">{offer.title}</h3>
                {offer.subtitle && <p className="mt-1 text-xs text-[#68746b]">{offer.subtitle}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {(showFaqs || houseRules.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {houseRules.length > 0 && (
            <div className="rounded-2xl border border-[#ded7c8] bg-white p-6">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#9b8050]">HOUSE POLICIES</p>
              <p className="mt-1 text-xs text-[#68746b]">Check-in: {checkIn} · Check-out: {checkOut}</p>
              <ul className="mt-3 space-y-1.5 text-xs text-[#2c3d34] list-disc pl-4">
                {houseRules.map((rule, idx) => (
                  <li key={idx}>{rule}</li>
                ))}
              </ul>
            </div>
          )}
          {showFaqs && (
            <div className="rounded-2xl border border-[#ded7c8] bg-white p-6">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#9b8050]">FREQUENTLY ASKED QUESTIONS</p>
              <div className="mt-3 space-y-3">
                {faqs.map((faq) => (
                  <div key={faq.id} className="border-b border-[#efeae0] pb-2.5 last:border-none last:pb-0">
                    <h4 className="text-xs font-semibold text-[#1f372a]">{faq.question}</h4>
                    <p className="mt-1 text-xs text-[#68746b]">{faq.answer}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

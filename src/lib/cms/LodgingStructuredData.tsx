import { type Published } from "./contentCatalog";
import { publicContact } from "./publicContact";

/** Describe the same publicly visible business, without unsupported star/price claims. */
export function lodgingStructuredData(snapshot: Published | null) {
  const c = publicContact(snapshot);
  const phone = c.phone.replace(/[^\d]/g, "");
  const telephone = phone.length === 10 ? "+91" + phone : "+" + phone;
  const coords = snapshot?.contact.coordinates?.split(",").map(Number);
  const validCoords = coords?.length === 2 && coords.every(Number.isFinite)
    && Math.abs(coords[0]) <= 90 && Math.abs(coords[1]) <= 180;
  return {
    "@context": "https://schema.org",
    "@type": "LodgingBusiness",
    "@id": "https://lavivantegroups.com/#lodging",
    name: c.name,
    url: "https://lavivantegroups.com/",
    telephone,
    email: c.email,
    address: {
      "@type": "PostalAddress",
      streetAddress: c.address,
      addressLocality: "Coimbatore",
      addressRegion: "Tamil Nadu",
      postalCode: "641045",
      addressCountry: "IN",
    },
    ...(validCoords ? { geo: { "@type": "GeoCoordinates", latitude: coords[0], longitude: coords[1] } } : {}),
    sameAs: [c.instagram, c.facebook],
    ...(snapshot ? { checkinTime: snapshot.policies.checkInTime, checkoutTime: snapshot.policies.checkOutTime } : {}),
  };
}
export function LodgingStructuredData({ snapshot }: { snapshot: Published | null }) {
  const json = JSON.stringify(lodgingStructuredData(snapshot)).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

/** Synthetic content snapshots for offline tests only. No real customer data. */
import { ROOM_CATEGORIES, PACKAGES } from "../src/app/pricingData.ts";
import { buildPublicContentSnapshot } from "../src/lib/cms/publicContentSnapshot.ts";
export function seoFixture(revision, price) {
  const packages=structuredClone(PACKAGES);
  for (const pkg of packages) pkg.prices.penthouse = {original: 9900, discounted: price};
  const roomCategories = [
    ...ROOM_CATEGORIES,
    {id:"penthouse", name:"Penthouse Style Room", number:"06", categoryTag:"Synthetic fixture",
      description:"Synthetic Room " + revision, features:"Fixture", bedConfig:"Queen bed", baseGuests:2, maxGuests:4, totalUnits:2},
  ];
  return buildPublicContentSnapshot({
    brand:{propertyName:"La Vivante Homestay",tagline:"Synthetic fixture "+revision},
    contact:{email:"fixture@example.com",phone:"6369137468",coordinates:"10.99,76.98"},
    policies:{checkInTime:"12:00",checkOutTime:"11:00",houseRules:[]},
    roomCategories,packages,defaultPackageId:packages[0].id,
    sectionVisibility:Object.fromEntries(["hero","bookingBar","experience","gallery","rooms","guestVoices","offers","faqs","location","contact"].map(k=>[k,true])),
    offers:[],faqs:[],curatedReviews:[],
  },revision);
}

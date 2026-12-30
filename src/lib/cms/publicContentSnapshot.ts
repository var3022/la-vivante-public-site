/**
 * Phase 1 transport contract for an offline Ops owner to publish public content
 * to an always-available website store. No transport, credential or network call
 * lives here. Media bytes/URLs are intentionally not part of this version:
 * the website keeps its current approved photos until a versioned media
 * publication mechanism passes the same isolation checks.
 */
const ROOM_IDS = ["standard", "deluxe", "premier", "premier-balcony", "family"] as const;
const PACKAGE_IDS = ["non-ac-no-breakfast", "non-ac-breakfast", "ac-no-breakfast", "ac-breakfast"] as const;
const SECTIONS = ["hero", "bookingBar", "experience", "gallery", "rooms", "guestVoices", "offers", "faqs", "location", "contact"] as const;
type Obj = Record<string, unknown>;

function object(value: unknown, name: string): Obj {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid " + name);
  return value as Obj;
}
function str(value: unknown, name: string, max = 2000): string {
  if (typeof value !== "string" || value.length > max) throw new Error("Invalid " + name);
  return value;
}
function textFields<K extends string>(data: unknown, names: readonly K[], name: string): Partial<Record<K,string>> {
  const input = object(data, name);
  return Object.fromEntries(names.filter(key => input[key] !== undefined)
    .map(key => [key, str(input[key], name + "." + key)])) as Partial<Record<K,string>>;
}
function bool(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new Error("Invalid " + name);
  return value;
}
function int(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new Error("Invalid " + name);
  return value;
}
function array(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error("Invalid " + name);
  return value;
}
function keyedRows(value: unknown, keys: readonly string[], name: string) {
  const rows = array(value, name, keys.length).map(x => object(x, name));
  if (rows.length !== keys.length || keys.some(key => rows.filter(row => row.id === key).length !== 1))
    throw new Error("Invalid " + name + " identities");
  return keys.map(key => rows.find(row => row.id === key)!);
}
function httpsLink(value: unknown, hosts: string[], name: string): string {
  const raw = str(value, name);
  if (raw === "") return raw;
  const u = new URL(raw);
  if (u.protocol !== "https:" || u.username || u.password || u.port || !hosts.includes(u.hostname))
    throw new Error("Invalid " + name + " host");
  return raw;
}

/** Only call with the explicit owner-reviewed publication payload, never a guest,
 * finance or reservation record. Reject inconsistent catalog identities/amounts.
 * All strings remain text; the website must render them without raw HTML. */
export function buildPublicContentSnapshot(published: unknown, revision: string) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(revision)) throw new Error("Invalid revision");
  const source = object(published, "published content");
  const contactInput = object(source.contact, "contact");
  const contact = textFields(contactInput, ["fullAddress", "phone", "whatsappNumber", "email", "coordinates"], "contact");
  for (const field of ["phone", "whatsappNumber"]) {
    if ((contact as Record<string,string>)[field] && !/^\+?[0-9 ()-]{7,25}$/.test((contact as Record<string,string>)[field])) throw new Error("Invalid contact number");
  }
  if (contact.email && !/^[a-zA-Z0-9._+%-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(contact.email)) throw new Error("Invalid contact email");
  const urlHosts: Record<string, string[]> = {
    whatsappUrl: ["wa.me", "api.whatsapp.com"],
    googleMapsEmbedUrl: ["maps.google.com", "www.google.com"],
    googleMapsDirectionsUrl: ["maps.google.com", "www.google.com", "maps.app.goo.gl"],
    instagramUrl: ["www.instagram.com", "instagram.com"],
    facebookUrl: ["www.facebook.com", "facebook.com"],
  };
  for (const [key, hosts] of Object.entries(urlHosts))
    if (contactInput[key] !== undefined) (contact as Record<string,string>)[key] = httpsLink(contactInput[key], hosts, key);
  const policiesInput = object(source.policies, "policies");
  const policies = textFields(policiesInput, ["checkInTime", "checkOutTime", "cancellationPolicy", "childPolicy", "paymentPolicy", "refundPolicy"], "policies");
  for (const key of ["checkInTime", "checkOutTime"])
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test((policies as Record<string,string>)[key] ?? "")) throw new Error("Invalid " + key);
  const houseRules = array(policiesInput.houseRules, "house rules", 50).map(rule => str(rule, "house rule").trim()).filter(Boolean);
  // Keep existing five-category payloads readable; the sixth category is
  // activated only by an explicit, valid owner-published catalog.
  const hasPenthouse=Array.isArray(source.roomCategories)&&source.roomCategories.some(value=>
    value!==null&&typeof value==="object"&&(value as Obj).id==="penthouse");
  const roomIds=hasPenthouse?[...ROOM_IDS,"penthouse"]:ROOM_IDS;
  const roomCategories = keyedRows(source.roomCategories, roomIds, "room categories").map(row => {
    const baseGuests = int(row.baseGuests, "base guests", 1, 30);
    const maxGuests = int(row.maxGuests, "max guests", baseGuests, 30);
    return {
      id: row.id as string, ...textFields(row, ["number", "name", "categoryTag", "description", "features", "bedConfig"], "room"),
      baseGuests, maxGuests, totalUnits: int(row.totalUnits, "room units", 0, 500),
    };
  });
  const packages = keyedRows(source.packages, PACKAGE_IDS, "packages").map(row => {
    const prices = object(row.prices, "prices");
    const id = row.id as string;
    if (row.hasAc !== id.startsWith("ac-") || row.hasBreakfast !== !id.endsWith("no-breakfast"))
      throw new Error("Package identity conflicts with AC or breakfast flags");
    return {
      id: row.id as string,
      ...textFields(row, ["name", "shortLabel", "description"], "package"),
      hasAc: bool(row.hasAc, "has AC"), hasBreakfast: bool(row.hasBreakfast, "has breakfast"),
      extraPersonCharge: int(row.extraPersonCharge, "extra person charge", 0, 10000000),
      prices: Object.fromEntries(roomIds.map(id => {
        const pair = object(prices[id], "room price");
        const original = int(pair.original, "original price", 1, 10000000);
        return [id, { original, discounted: int(pair.discounted, "discounted price", 1, original) }];
      })),
    };
  });
  if (!PACKAGE_IDS.includes(source.defaultPackageId as typeof PACKAGE_IDS[number])) throw new Error("Invalid default package");
  // Optional for backwards compatibility: missing means keep previously bundled reviews.
  const curatedReviews = source.curatedReviews === undefined ? undefined :
    array(source.curatedReviews, "curated reviews", 100).map(entry => {
      const row=object(entry,"review");
      const id=str(row.id,"review identifier",80);
      const name=str(row.name,"reviewer name",100).trim();
      const quote=str(row.quote,"review text",2000).trim();
      const date=str(row.date,"review date",40).trim();
      const rating=int(row.rating,"review rating",1,5);
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || !name || row.approved !== true)
        throw new Error("Each curated review must have a reviewer name and owner confirmation");
      if(row.source!=="Google" && row.source!=="La Vivante") throw new Error("Invalid review source");
      const url=str(row.url,"original review link",1200).trim();
      if(row.source==="Google"){
        const u=new URL(url);
        const validHost=u.hostname==="maps.app.goo.gl" ||
          (["google.com","www.google.com","google.co.in","www.google.co.in","maps.google.com"].includes(u.hostname)&&u.pathname.startsWith("/maps/"));
        if(u.protocol!=="https:"||u.username||u.password||u.port||!validHost||u.pathname==="/")
          throw new Error("Use the original Google Maps review share link");
      } else if(url!=="") throw new Error("Website feedback has no Google review link");
      return {id,name,quote,date,rating,source:row.source as "Google"|"La Vivante",url,approved:true as const,excerpt:bool(row.excerpt,"review excerpt")};
    });
  if(curatedReviews && new Set(curatedReviews.map(row=>row.id)).size!==curatedReviews.length) throw new Error("Duplicate review identifier");
  if(curatedReviews){
    const links=curatedReviews.filter(row=>row.source==="Google").map(row=>row.url);
    if(new Set(links).size!==links.length) throw new Error("Duplicate Google review link");
  }
  const sections = object(source.sectionVisibility, "section visibility");
  return {
    schemaVersion: 1 as const, revision,
    brand: textFields(source.brand, ["propertyName", "tagline", "announcement", "philosophyEyebrow", "philosophyTitle", "philosophyBody"], "brand"),
    contact, policies: { ...policies, houseRules },
    offers: bool(sections.offers, "offers") ? array(source.offers, "offers", 50).flatMap(entry => {
      const row = object(entry, "offer");
      const active = bool(row.active, "offer active");
      if (!active) return [];
      const fields = textFields(row, ["id", "title", "subtitle", "badge"], "offer");
      if (!fields.id?.trim() || !fields.title?.trim()) throw new Error("Active offers require an ID and title");
      return [{ ...fields, active }];
    }) : [],
    faqs: bool(sections.faqs, "faqs") ? array(source.faqs, "faqs", 100).map(row => {
      const fields = textFields(row, ["id", "question", "answer"], "FAQ");
      if (!fields.id?.trim() || !fields.question?.trim() || !fields.answer?.trim()) throw new Error("FAQs require an ID, question and answer");
      return fields;
    }) : [],
    ...(curatedReviews === undefined ? {} : {curatedReviews}),
    sectionVisibility: Object.fromEntries(SECTIONS.map(key => [key, bool(sections[key], key)])),
    roomCategories, packages, defaultPackageId: source.defaultPackageId as typeof PACKAGE_IDS[number],
  };
}

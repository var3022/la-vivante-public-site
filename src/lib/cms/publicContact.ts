import type {Published} from "./contentCatalog";
const DEFAULT_ADDRESS="Old No. 15C-1, Srinagar 1st Street West Extension, Rupa Nagar, Ramanathapuram, Coimbatore – 641045, Tamil Nadu, India.";
const DEFAULT_COORDS="10.991159,76.988070";
const COUNTRY_PHONE="916369137468";
export function publicContact(site:Published|null){
 const c=site?.contact;
 const phone=c?.phone||"6369137468";
 const phoneDigits=phone.replace(/[^\d+]/g,"");
 const links=c as Record<string,string>|undefined;
 let urlNumber="";
 if(links?.whatsappUrl){
   try{const u=new URL(links.whatsappUrl);
     const n=u.hostname==="wa.me"?u.pathname.slice(1):u.searchParams.get("phone")??"";
     if(/^\d{7,15}$/.test(n))urlNumber=n;
   }catch{/* Snapshot parser already validates URL; use approved default if absent. */}
 }
 const whatsappSource=c?.whatsappNumber||urlNumber||COUNTRY_PHONE;
 let whatsappNumber=whatsappSource.replace(/[^\d]/g,"");
 if(whatsappNumber.length===10)whatsappNumber="91"+whatsappNumber;
 const coords=c?.coordinates?.trim()||DEFAULT_COORDS;
 const parts=coords.split(",").map(Number);
 const safeCoords=parts.length===2&&parts.every(Number.isFinite)&&Math.abs(parts[0])<=90&&Math.abs(parts[1])<=180?parts.join(","):DEFAULT_COORDS;
 return {
   name:site?.brand.propertyName||"La Vivante Homestay",phone,phoneHref:"tel:"+phoneDigits,
   whatsappNumber,whatsappHref:"https://wa.me/"+whatsappNumber,
   whatsappLabel:c?.whatsappNumber||"6369137468",email:c?.email||"stay@lavivantegroups.com",
   address:c?.fullAddress||DEFAULT_ADDRESS,
   mapsEmbed:links?.googleMapsEmbedUrl||`https://maps.google.com/maps?q=${safeCoords}&hl=en&z=17&t=&ie=UTF8&iwloc=&output=embed`,
   directions:links?.googleMapsDirectionsUrl||`https://www.google.com/maps/dir/?api=1&destination=${safeCoords}`,
   instagram:links?.instagramUrl||"https://www.instagram.com/la.vivante.homestay?obrf=OHZ0eHg4MG5tazE5",
   facebook:links?.facebookUrl||"https://www.facebook.com/profile.php?id=61595689151411"
 };
}

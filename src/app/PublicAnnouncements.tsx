"use client";
import {usePublishedPublicSite} from "../lib/cms/PublicContentProvider";
export default function PublicAnnouncements(){
 const site=usePublishedPublicSite();
 return <div className="announcement">{site?.brand.announcement||"A place to pause, settle in and feel at home."}</div>;
}
export function PublicPoliciesAndOffers(){
 const site=usePublishedPublicSite();
 if(!site)return null;
 return <section className="mx-auto max-w-7xl px-4 py-8">
 {site.sectionVisibility.offers&&site.offers.length>0&&<div className="grid gap-4 mb-8"><h2 className="font-serif text-3xl">Current offers</h2>{site.offers.map(o=><article key={o.id} className="border rounded-xl p-4"><strong>{o.title}</strong><p>{o.subtitle}</p><small>{o.badge}</small></article>)}</div>}
 <div className="grid gap-3"><h2 className="font-serif text-3xl">Stay information</h2>
 <p>Check-in: {site.policies.checkInTime} • Check-out: {site.policies.checkOutTime} (IST)</p>
 {([["Cancellation",site.policies.cancellationPolicy],["Child policy",site.policies.childPolicy],["Payment",site.policies.paymentPolicy],["Refunds",site.policies.refundPolicy]] as const).filter(([,text])=>text).map(([label,text])=><p key={label}><strong>{label}: </strong>{text}</p>)}
 {site.policies.houseRules.length>0&&<><h3 className="font-semibold">House rules</h3><ul className="list-disc pl-6">{site.policies.houseRules.map((rule,i)=><li key={i}>{rule}</li>)}</ul></>}</div>
 </section>;
}

export function PublicPhilosophy(){
 const site=usePublishedPublicSite();
 return <>
 <p className="eyebrow">{site?.brand.philosophyEyebrow||"MORE THAN A ROOM"}</p>
 <h2>{site?.brand.philosophyTitle||<>Some places give you<br/>a bed. <em>Some give you a feeling.</em></>}</h2>
 <p className="intro-description">{site?.brand.philosophyBody||"We believe the best stays are the ones that let you be yourself. No fuss, no formality—just welcoming spaces, considered comforts and room for your own kind of journey."}</p>
 </>;
}

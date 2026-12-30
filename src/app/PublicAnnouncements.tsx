"use client";
import {usePublishedPublicSite} from "../lib/cms/PublicContentProvider";
export default function PublicAnnouncements(){
 const site=usePublishedPublicSite();
 return <div className="announcement">{site?.brand.announcement||"A place to pause, settle in and feel at home."}</div>;
}
export function PublicPoliciesAndOffers(){
 const site=usePublishedPublicSite();
 if(!site)return null;
 const {policies,offers,sectionVisibility}=site;
 const details=([
  ["Cancellation",policies.cancellationPolicy],
  ["Children",policies.childPolicy],
  ["Payment",policies.paymentPolicy],
  ["Refunds",policies.refundPolicy],
 ] as const).filter(([,text])=>text);
 return <section className="stay-guide" aria-labelledby="stay-guide-title">
  <div className="stay-guide-inner">
   <div className="stay-guide-heading">
    <p className="eyebrow">GOOD TO KNOW</p>
    <h2 id="stay-guide-title">Before you <em>arrive.</em></h2>
   </div>
   {sectionVisibility.offers&&offers.length>0&&<div className="stay-guide-offers" aria-label="Current offers">
    {offers.map(offer=><article key={offer.id} className="stay-guide-offer">
     <div className="stay-guide-offer-copy">
      <p className="stay-guide-kicker">STAY OFFERS</p>
      <h3>{offer.title}</h3>
      {offer.subtitle&&<p>{offer.subtitle}</p>}
     </div>
     {offer.badge&&<span className="stay-guide-badge">{offer.badge==="DIRECT"?"Direct":offer.badge}</span>}
    </article>)}
   </div>}
   <div className="stay-guide-grid">
    <article className="stay-guide-times" aria-label="Arrival and departure">
     <p className="stay-guide-kicker">ARRIVAL &amp; DEPARTURE</p>
     <h3>Make yourself<br/><em>at home.</em></h3>
     <dl>
      <div><dt>Check-in</dt><dd>{policies.checkInTime}</dd></div>
      <div><dt>Check-out</dt><dd>{policies.checkOutTime}</dd></div>
     </dl>
     <p className="stay-guide-timezone">All times local (IST)</p>
    </article>
    <div className="stay-guide-details">
     {details.length>0&&<dl className="stay-guide-policy-list">
      {details.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
     </dl>}
     {policies.houseRules.length>0&&<div className="stay-guide-rules">
      <h3>House rules</h3>
      <ul>{policies.houseRules.map((rule,i)=><li key={i}>{rule}</li>)}</ul>
     </div>}
    </div>
   </div>
  </div>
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

# Local search SEO candidate (private, not deployed)

Base: 622a5a930cc6067496cc5b667cb5c9667ad1c789.

## Changes
- Homepage, rooms and contact render the validated owner-published public snapshot on canonical production requests. Rates, room facts and gallery manifests are supplied to the existing React provider before browser hydration. No datastore or private Ops API is accessed by this renderer.
- The server only GETs the fixed canonical public endpoint in production mode on the canonical host. Previews/local keep their browser-relative endpoint. No redirects, user-selected origin, signing key, or additional API are needed.
- The provider avoids an immediate duplicate GET for a fresh seed and retains its on-focus refresh; disabled or unavailable production content never shows bundled rates except an explicitly authorized never-initialized baseline.
- Improved relevant local titles, headings, descriptions, clear /contact navigation, accurate dynamic room-category count, and LodgingBusiness structured metadata (no self-serving ratings, booking or price claims).
- Kept the current photo workflow, CMS control, enquiry-only behavior, canonical URLs and the robots/sitemap paths. No changes to Ops or homestay-pms.

## Local verification
- 17 CMS/media tests + 4 staff gateway tests + 5 SEO tests: passed, public/Ops boundary verified.
- TypeScript and production Next build: passed. ESLint: no errors; five pre-existing GuestVoices warnings.
- Built once; local offline synthetic server fixture changed from alpha to beta. Raw visible HTML and hydrated mobile pages displayed both published Penthouse descriptions and matching prices; simulated unavailable store showed neither stale tariff. Ten raw/browser assertions passed including mobile overflow and no unhandled page errors.
- Read-only captured production public snapshot also tested against the local server: six categories, four packages, Penthouse ₹2,290, Family 4 included/6 maximum, all seven existing photo groups preserved. Homepage, rooms and contact returned 200. No publication was performed.
- This does not establish live Netlify SSR/adapter behavior or Google's future rendered index until an approved deployment is independently checked.

## Release gate
- User approval required before any remote push (including branch deploy) or production release. Check Netlify free plan/current credits. A successful production deployment costs 15 credits, and request-time rendering consumes variable function compute; the existing public GET takes place on the server instead of twice per normal fresh load (speculative internal-link prefetch disabled). Do not promise zero runtime-credit impact. At 1 GB memory and 1-second average new SSR processing, 1000 page renders would add about 2.8 compute credits before traffic and bandwidth; actual runtime will vary.
- Verify deployed public HTML contains current published content without JavaScript, actual public galleries and enquiry behavior unchanged, preview isolation and no cache leakage, correct canonical, and stable response performance. Compare Netlify usage before/after. Request Google crawl only for the verified public URL, not preview URLs.
- Owner CMS text needs separate factual corrections (no code redeploy required): FAQ check-in 12 PM, checkout 11 AM IST; child policy Family Room includes 4, maximum 6. Laundry staff-handled subject to availability and paid; lift accommodates wheelchairs but the property is not generally wheelchair-accessible. No broad accessibility claim is introduced.

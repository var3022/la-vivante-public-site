# Public website ↔ Ops integration boundary (19 Dec 2026)

The public website is the authoritative, internet-facing presentation at
`lavivantegroups.com`; the separate `la-vivante-ops` repository operates
the private staff PMS. The original `homestay-pms` is a third, independently
versioned development application.

## Verified shared public behavior

- The website and Ops public pages share the five published room categories,
  enquiry-first booking experience, 12:00 IST checkout FAQ, real-property
  imagery, and review presentation.
- Public guest-review submissions are **not** available unless the public
  `/api/public/guest-reviews` response explicitly reports
  `submissionsEnabled: true`. The public website already enforces this guard;
  Ops now mirrors it in its public-facing guest-review component.
- The internet-facing website is not allowed to proxy guest, staff,
  reservation, finance, or channel-manager endpoints from Ops. It must not
  access `localhost:8443` or the owner's computer.
- The website retains its own Next.js dependency versions, Netlify/Vercel
  configuration, robots/sitemap, original 113-property-photo collection,
  pricing table, and verified public review sources.
- OTA/channel manager Phase 1 remains **private, read-only and disabled for
  OTA publishing**. The public site's enquiry form must not claim live
  availability or offer automatic booking confirmation.

## Deliberately not synchronized

Ops accounting, financial reports, authentication, guest identity documents,
staff management, API credentials, migration history and booking records.
Copying the Ops app, its database, or secret-bearing configuration into the
public website would be a security and privacy error.

Ops also has a **draft CMS/offer editor**, but no authenticated, internet-safe,
published CMS API endpoint has been deployed for the separate website.
Therefore the public website must not silently fetch Ops draft offers/rates.
Once an explicitly public, authenticated publishing path is built and
approved, a sanitized read-only public content feed can replace the existing
static presentation without exposing the internal PMS.

## Maintaining parity

Run `npm run test:sync` and the normal lint/build checks in this repo.
Copy only reviewed public presentation code between repositories.
Every future cross-repository data connection must be an explicit design with
API authorization, cache/availability semantics, and isolation tests.

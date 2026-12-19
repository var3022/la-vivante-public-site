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


## Staff Login gateway (code added 19 December 2026)

The public website now provides **Staff Login** on desktop and mobile,
linking to `/staff-login`. This is only a validated redirect and **never**
a login form or proxy to the private backend.

**Production activation prerequisites:**

1. Deploy a separate **24/7, secured La Vivante Ops frontend + Java API** at
   `https://ops.lavivantegroups.com`. Retain MFA, role restrictions,
   HTTPS-only session cookies, private-only API/backend ports, and audited
   authentication. The existing localhost-only Windows Ops launcher is NOT
   an internet deployment and must not be advertised publicly.
2. Provision persistent PostgreSQL in a private network, independent from the
   public website. Restore the existing operating database only through a
   verified encrypted backup, a tested restore rehearsal and audited schema
   migration. Confirm guest/reservation/payment data, journal balances and
   owner/staff permissions before cutover. Do not run the V38 migration on
   the live V37 database without an approved tested migration gate.
3. Verify automated encrypted backup **and** restore, external TLS, domain
   ownership, secure secrets, refresh/session revocation and access logging.
   Before a public rollout verify login, MFA, reservations, booking conflict
   rejection, payment posting and data persistence after server restart.
4. In the website's **actual** hosting provider (Netlify or Vercel), set the
   **server-side** environment variable:
   `LAVIVANTE_OPS_STAFF_ORIGIN=https://ops.lavivantegroups.com`
   and trigger a new deployment. Without it, `/staff-login` fails closed
   with an honest unavailable page. The URL is validated for the exact
   HTTPS hostname, forbidding local/private hosts, credentials, custom ports,
   paths and open-redirect parameters.
5. Click Staff Login on `https://lavivantegroups.com` and confirm it reaches
   the secure Ops login at the separate subdomain. The marketing website
   never holds staff authentication cookies and never sends staff
   credentials to itself.

**Live data only exists where the deployed Ops backend writes to its
authoritative persistent PostgreSQL database.** The link, GitHub merges and
public website redeployment alone do not publish the local database or
synchronize reservations with the independent `homestay-pms` DB.

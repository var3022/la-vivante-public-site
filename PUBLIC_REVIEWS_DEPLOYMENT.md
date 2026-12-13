# Public reviews integration

The public website now shares the La Vivante Ops guest-review carousel, verified Google review cards and FAQ presentation. The guest feedback form is **disabled by default**, because the current Ops installation runs only on the owner's computer at `https://localhost:8443` and cannot safely serve the public Internet.

## Enable public feedback only after a separate secure public API is deployed

Set the server-side environment variable `LAVIVANTE_PUBLIC_REVIEW_API_ORIGIN` to the origin of an audited, publicly reachable **HTTPS** review API with no URL path, username or password. It must serve only the necessary public routes:

- `GET /api/v1/public/guest-reviews` — returns approved reviews.
- `POST /api/v1/public/guest-reviews` — accepts valid reviews and publishes them.

Do **not** point this at `localhost`, a local IP, a tunnel to the owner's laptop, or the private staff Ops app. A public API needs its own persistence, rate limiting, anti-abuse controls, monitoring and appropriate privacy policy. Do not expose staff authentication, guest identities, reservations, finance or administrative endpoints.

When the public API is unavailable or unset, verified Google reviews and FAQs still display; the submission form is replaced by a truthful availability message and the Google review link.

The local Ops app has its own independent guest-feedback workflow. The public website and local Ops will **not** share website review submissions until a secure public data-sync architecture is deployed and verified.

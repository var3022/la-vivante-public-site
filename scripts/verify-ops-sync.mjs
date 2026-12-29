import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const get = (file) => readFileSync(path.join(root, file), "utf8");

const reviews = get("src/app/GuestVoices.tsx");
const reviewApi = get("src/app/api/public/guest-reviews/route.ts");
const feedbackBlueprint = get("public/feedback-form.html");
const booking = get("src/app/BookingSection.tsx");
const homepage = get("src/app/page.tsx");
const price = get("src/app/pricingData.ts");

assert.match(reviews, /setFeedbackEnabled\(data\.submissionsEnabled === true\)/,
  "Direct feedback must be disabled unless the API confirms it is available.");
assert.match(reviews, /feedbackEnabled \? <form/,
  "The review form must be gated by secure public service availability.");
assert.match(reviewApi, /submissionsEnabled:\s*available/,
  "The review service must expose backend readiness explicitly.");
assert.match(reviewApi, /LAVIVANTE_NETLIFY_FEEDBACK_ENABLED === "true"/, "Netlify feedback must remain disabled until form detection and hosted submission verification.");
assert.match(feedbackBlueprint, /data-netlify="true"/);
assert.match(feedbackBlueprint, /netlify-honeypot="bot-field"/);
assert.match(reviews, /publication-consent/);
assert.match(reviews, /fetch\("\/feedback-form\.html"/);
assert.match(reviewApi, /LAVIVANTE_PUBLIC_REVIEW_API_ORIGIN/,
  "Public review submissions may only use an explicitly configured public origin.");
assert.match(reviewApi, /url\.protocol !== "https:"/,
  "Public API origin must reject cleartext HTTP.");
assert.match(reviewApi, /localhost/,
  "Public review origin must explicitly reject localhost.");
assert.match(booking, /Enquire About Your Stay/);
assert.match(booking, /Your stay is confirmed directly by La Vivante Homestay upon review/,
  "Do not claim instant OTA-backed availability on the public site.");
assert.doesNotMatch(homepage, /\/api\/(?:v1\/)?(?:reservations|finance|staff|channel-manager)/,
  "Public homepage must not access internal PMS API routes.");
for (const category of [
  "standard", "deluxe", "premier", "premier-balcony", "family",
]) {
  assert.ok(price.includes('id: "' + category + '"'), "Missing room category: " + category);
}
for (const packageId of [
  "non-ac-no-breakfast", "non-ac-breakfast", "ac-no-breakfast", "ac-breakfast",
]) {
  assert.ok(price.includes('id: "' + packageId + '"'), "Missing stay package: " + packageId);
}
assert.match(price, /\/images\/property\//,
  "Canonical room gallery must use original property photographs.");

process.stdout.write("Public-site / Ops integration boundary verified; no live OTA sync enabled.\n");

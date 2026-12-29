import { NextResponse } from "next/server";
import reviewData from "@/data/la-vivante-google-reviews.json";

type ManualReview = {
  name?: unknown; quote?: unknown; rating?: unknown; url?: unknown;
  date?: unknown; excerpt?: unknown; individualReviewUrlVerified?: unknown;
};

// A public, HTTPS-only, explicitly configured API is required for website submissions.
// Never connect an internet-facing deployment to the owner's localhost or private Ops instance.
function publicReviewApi(): string | null {
  const configured = process.env.LAVIVANTE_PUBLIC_REVIEW_API_ORIGIN?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        url.pathname !== "/" || url.port ||
        /^(localhost|.*\.localhost|.*\.local)$/i.test(url.hostname) ||
        /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/.test(url.hostname)) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export async function GET() {
  const reviews = (reviewData.reviews as ManualReview[])
    .filter(item => typeof item.name === "string" && item.name.trim().length > 0 &&
      (item.quote === undefined || item.quote === null || typeof item.quote === "string") &&
      typeof item.rating === "number" && Number.isInteger(item.rating) && item.rating >= 1 && item.rating <= 5 &&
      typeof item.url === "string" && /^https:\/\/(?:www\.)?(?:google\.[^/]+\/maps\/|maps\.app\.goo\.gl\/)/i.test(item.url))
    .map(item => ({
      source: "Google" as const,
      name: String(item.name).trim(),
      quote: typeof item.quote === "string" ? item.quote.trim() : "",
      rating: Number(item.rating),
      date: typeof item.date === "string" ? item.date.trim() : "",
      excerpt: item.excerpt === true,
      individualReviewUrlVerified: item.individualReviewUrlVerified === true,
      url: String(item.url),
    }));

  const backend = publicReviewApi();
  let websiteReviews: Array<Record<string, unknown>> = [];
  // Enabled only after Netlify Forms detection and a hosted submission test.
  const available = process.env.LAVIVANTE_NETLIFY_FEEDBACK_ENABLED === "true";
  if (backend) {
    try {
      const response = await fetch(backend + "/api/v1/public/guest-reviews", {
        cache: "no-store", signal: AbortSignal.timeout(4000),
      });
      if (response.ok) {
        const result: unknown = await response.json();
        if (Array.isArray(result)) {
          websiteReviews = result;

        }
      }
    } catch {
      // Keep verified Google reviews available if the public API is down.
    }
  }
  const all = [...reviews, ...websiteReviews];
  return NextResponse.json({
    reviews: all, configured: true, submissionsEnabled: available,
    count: all.length,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const backend = publicReviewApi();
  if (!backend) {
    return NextResponse.json({ error: "Website feedback is not yet available. Please review us on Google." }, { status: 503 });
  }
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return NextResponse.json({ error: "JSON is required." }, { status: 415 });
  }
  if (Number(request.headers.get("content-length") || "0") > 6000) {
    return NextResponse.json({ error: "Review is too long." }, { status: 413 });
  }
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid review." }, { status: 400 });
  }
  const r = body as Record<string, unknown>;
  if (typeof r.name !== "string" || r.name.trim().length < 2 || r.name.length > 80 ||
      !Number.isInteger(r.rating) || Number(r.rating) < 1 || Number(r.rating) > 5 ||
      typeof r.message !== "string" || r.message.length > 2000 ||
      typeof r.experience !== "string" || (r.website !== undefined && typeof r.website !== "string")) {
    return NextResponse.json({ error: "Check the review fields." }, { status: 400 });
  }
  try {
    const upstream = await fetch(backend + "/api/v1/public/guest-reviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: r.name.trim(), rating: r.rating,
        message: r.message.trim(), experience: r.experience, website: r.website || "" }),
      cache: "no-store", signal: AbortSignal.timeout(6000),
    });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Review service is temporarily unavailable." }, { status: 503 });
  }
}

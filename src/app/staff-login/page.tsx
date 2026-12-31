import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { trustedOpsLoginUrl } from "@/lib/staffPortal";

// Next.js 16.5 Cache Components: allow this configuration-gated redirect to run per request.
export const instant = false;

export const metadata: Metadata = {
  title: "Staff Login | La Vivante Homestay",
  robots: { index: false, follow: false, noarchive: true },
};

export default async function StaffLoginGateway() {
  // Read hosting configuration at request time, never at static build time.
  await connection();
  const destination = trustedOpsLoginUrl(process.env.LAVIVANTE_OPS_STAFF_ORIGIN);
  if (destination) redirect(destination);

  // Fail closed when Ops is not hosted yet. Never show a fake login form
  // or collect credentials on the marketing site.
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#faf8f4] px-5 py-12 text-[#263c32]">
      <section className="w-full max-w-md rounded-2xl border border-[#dfe4dc] bg-white p-8 shadow-sm">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[#294b3b] font-serif text-2xl font-bold text-white">
          H.
        </span>
        <h1 className="mt-5 font-serif text-2xl font-semibold">Staff portal is not online yet</h1>
        <p className="mt-3 text-sm leading-6 text-[#546258]">
          The private La Vivante operations system has not been connected to a
          secure online address. This website does not accept staff passwords
          or store guest and financial records.
        </p>
        <p className="mt-3 text-sm leading-6 text-[#546258]">
          Until the dedicated Ops server is deployed, staff must use the
          separately secured local operations application.
        </p>
        <Link
          prefetch={false}
          href="/"
          className="mt-6 inline-flex rounded-lg border border-[#294b3b] px-4 py-2 text-sm font-semibold text-[#294b3b] hover:bg-[#f1f5ef]"
        >
          Back to La Vivante
        </Link>
      </section>
    </main>
  );
}

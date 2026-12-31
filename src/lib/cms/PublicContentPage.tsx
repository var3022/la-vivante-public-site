import { headers } from "next/headers";
import { PublicContentProvider } from "./PublicContentProvider";
import { readInitialPublicContent } from "./publicContentInitial";
import { LodgingStructuredData } from "./LodgingStructuredData";

/** Only public pages use request-time CMS rendering; staff login is unchanged. */
export async function PublicContentPage({ children, structuredData = false }: {
  children: React.ReactNode; structuredData?: boolean;
}) {
  const requestHeaders = await headers();
  const initial = await readInitialPublicContent(process.env.LAVIVANTE_CMS_MODE, requestHeaders.get("host"));
  return (
    <PublicContentProvider key={initial.fetchedAt || initial.content.status} initial={initial}>
      {structuredData && <LodgingStructuredData snapshot={initial.content.snapshot} />}
      {children}
    </PublicContentProvider>
  );
}

/**
 * Website-only staff login routing. The public site NEVER authenticates
 * staff, connects to PostgreSQL, or proxies Ops APIs.
 *
 * Set LAVIVANTE_OPS_STAFF_ORIGIN only after the separately deployed Ops
 * service is available over HTTPS at the approved hostname.
 */
export function trustedOpsLoginUrl(rawOrigin: string | undefined): string | null {
  if (!rawOrigin?.trim()) return null;

  try {
    const url = new URL(rawOrigin.trim());
    if (
      url.protocol !== "https:" ||
      url.hostname !== "ops.lavivantegroups.com" ||
      url.username ||
      url.password ||
      url.port ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return url.origin + "/login";
  } catch {
    return null;
  }
}

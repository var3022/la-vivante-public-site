/**
 * Backward-compatible staff login route for existing bookmarks/links.
 * Shares the same hardened, fail-closed Ops entry as /staff-login.
 * No authentication or PMS data is handled by the public website.
 */
export { default, metadata, instant } from "../staff-login/page";

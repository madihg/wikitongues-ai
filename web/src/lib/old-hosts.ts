/**
 * The app's earlier addresses, and where they send people now.
 *
 * The app lives at app.wikitongues.org (since 2026-11). Vercel still serves
 * the same deployment under the two vercel.app names it had before, and a
 * bookmark or an old link kept people on them, signed in separately. Every
 * PAGE on an old host now redirects to the same path on the new one.
 *
 * NOT /api. The public site reads its live numbers from
 * web-three-rho-89.vercel.app/api/public/stats in the visitor's browser, and
 * a redirect to another origin fails the browser's cross-origin check, so
 * the numbers would vanish from the site. The speech worker may also still
 * call back on an old address. Requests under /api are answered where they
 * arrive, as before.
 *
 * Temporary (307), so nothing is cached for good if a host is ever reused.
 */
export const APP_ORIGIN = "https://app.wikitongues.org";

export const OLD_HOSTS = [
  "web-three-rho-89.vercel.app",
  "wikitongues-ai-web.vercel.app",
] as const;

/** Every path except /api and what is under it. */
export const OLD_HOST_SOURCE = "/:path((?!api(?:/|$)).*)";

export function oldHostRedirects() {
  return OLD_HOSTS.map((host) => ({
    source: OLD_HOST_SOURCE,
    has: [{ type: "host" as const, value: host }],
    destination: `${APP_ORIGIN}/:path`,
    permanent: false,
  }));
}

/** Navigation only: no owner credentials or management operations cross the extension bridge. */
export function vaultSecurityPage(value: string): string {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Use your vault app's HTTPS base URL, or HTTP on localhost, without credentials or query parameters.",
    );
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return new URL("settings/security#retired-passwords", url).href;
}

// Only the site and start time cross into the app, in a fragment so the
// server never receives either. The app resolves its own mailbox by item id.
export function vaultMailPage(value: string, origin: string, since: number) {
  const url = new URL("features/password-reset", vaultSecurityPage(value));
  url.hash = new URLSearchParams({
    site: origin,
    since: String(since),
  }).toString();
  return url.href;
}

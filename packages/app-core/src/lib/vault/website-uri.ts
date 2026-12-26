/** Normalize a website the person typed before it is sealed (ADR 0172 sites). */
export function normalizeWebsiteUri(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  let work = trimmed.replace(/\s+/g, "");
  const bareScheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):([^/\s#?].*)$/;
  const matched = work.match(bareScheme);
  if (matched && !work.includes("://")) {
    work = `${matched[1]}://${matched[2]}`;
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(work)) work = `https://${work}`;
  try {
    const url = new URL(work);
    if (!["http:", "https:"].includes(url.protocol)) return trimmed;
    const scheme = url.protocol.toLowerCase();
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    const defaultPort =
      (scheme === "https:" && url.port === "443") ||
      (scheme === "http:" && url.port === "80");
    const port = url.port && !defaultPort ? `:${url.port}` : "";
    const path =
      url.pathname === "/" && !url.search && !url.hash ? "" : url.pathname;
    return `${scheme}//${host}${port}${path}${url.search}${url.hash}`;
  } catch {
    return trimmed;
  }
}

export function normalizeAccountWebsites<T extends { uri: string }>(
  uris: readonly T[],
): T[] {
  return uris.map((entry) => ({
    ...entry,
    uri: normalizeWebsiteUri(entry.uri),
  }));
}

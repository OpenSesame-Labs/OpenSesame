/**
 * Normalize a website the person typed before it is sealed (ADR 0172 sites).
 *
 * `host:port` and `user:pass@host` are not schemes. Spaces in a path, query,
 * or hash stay, and the URL parser encodes them. Spaces in the authority
 * are removed.
 */
export function normalizeWebsiteUri(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  const work = withoutAuthoritySpace(trimmed);
  const slashed = schemeSlashes(work);
  const url =
    (slashed === null ? null : httpUrl(slashed)) ??
    httpUrl(work) ??
    (prefixHttps(work) ? httpUrl(`https://${work}`) : null);
  if (url === null) return trimmed;
  // `*` and `?` are match-pattern tokens, not a host. `new URL("https://*")`
  // parses, and sealing it would turn a wildcard rule into a different URI.
  if (/[*?]/.test(url.hostname)) return trimmed;
  const scheme = url.protocol.toLowerCase();
  const host = sealHost(url.hostname);
  const defaultPort =
    (scheme === "https:" && url.port === "443") ||
    (scheme === "http:" && url.port === "80");
  const port = url.port && !defaultPort ? `:${url.port}` : "";
  const path =
    url.pathname === "/" && !url.search && !url.hash ? "" : url.pathname;
  return `${scheme}//${host}${port}${path}${url.search}${url.hash}`;
}

export function normalizeAccountWebsites<T extends { uri: string }>(
  uris: readonly T[],
): T[] {
  return uris.map((entry) => ({
    ...entry,
    uri: normalizeWebsiteUri(entry.uri),
  }));
}

/**
 * Host for the sealed URL. `URL.hostname` sometimes omits the brackets an
 * IPv6 literal needs, so `https://[::1]:8080/a` would seal as
 * `https://::1:8080/a`. Implementations that already include the brackets
 * are left with one pair. Stripping `www.` must not collapse `www.com`.
 */
function sealHost(hostname: string): string {
  const bare =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
  if (bare.includes(":")) return `[${bare.toLowerCase()}]`;
  const withoutWww = bare.replace(/^www\./i, "");
  const host =
    withoutWww.includes(".") || withoutWww.includes(":") ? withoutWww : bare;
  return host.toLowerCase();
}

/** Schemes a website field must not rewrite into `https://`. */
const NON_WEB_SCHEME =
  /^(?:about|blob|chrome|chrome-extension|data|file|ftp|javascript|mailto|sms|ssh|tel|ws|wss)$/i;

function withoutAuthoritySpace(input: string): string {
  const scheme = input.indexOf("://");
  const from = scheme === -1 ? 0 : scheme + 3;
  const rel = input.slice(from).search(/[/?#]/);
  if (rel === -1) return input.replace(/\s+/g, "");
  const at = from + rel;
  return `${input.slice(0, at).replace(/\s+/g, "")}${input.slice(at)}`;
}

/**
 * `Https:Amazon.com` is a scheme with no slashes. Insert `//` so the host is
 * not left to the parser's scheme-relative special case.
 */
function schemeSlashes(value: string): string | null {
  if (value.includes("://")) return null;
  const match = /^(https?):([^/?#].*)$/i.exec(value);
  const schemeName = match?.[1];
  const rest = match?.[2];
  if (schemeName === undefined || rest === undefined) return null;
  const scheme = schemeName.toLowerCase() === "http" ? "http" : "https";
  return `${scheme}://${rest}`;
}

function httpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** A bare host needs `https://`. An absolute non-web scheme does not. */
function prefixHttps(value: string): boolean {
  if (value.includes("://")) return false;
  if (isHostPort(value) || isUserInfo(value)) return true;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value);
}

/** `example.com:8080` or `localhost:3000/path`, not `https:example.com`. */
function isHostPort(value: string): boolean {
  return /^[^:/?#]+:\d+(?:[/?#]|$)/.test(value);
}

/** `user:pass@host`, not `mailto:ada@host`. */
function isUserInfo(value: string): boolean {
  const matched = /^([^:/?#]+):([^:/?#]*)@[^/?#]/.exec(value);
  return matched !== null && !NON_WEB_SCHEME.test(matched[1] ?? "");
}
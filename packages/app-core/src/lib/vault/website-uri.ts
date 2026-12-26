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
  const scheme = url.protocol.toLowerCase();
  const host = sealHost(url.hostname);
  const defaultPort =
    (scheme === "https:" && url.port === "443") ||
    (scheme === "http:" && url.port === "80");
  const port = url.port && !defaultPort ? `:${url.port}` : "";
  const path =
    url.pathname === "/" && !url.search && !url.hash ? "" : url.pathname;
  // Basic-auth material is part of the sealed address. Dropping userinfo
  // would lose the secret the person typed.
  const userinfo =
    url.username.length > 0
      ? `${url.username}${url.password.length > 0 ? `:${url.password}` : ""}@`
      : "";
  return `${scheme}//${userinfo}${host}${port}${path}${url.search}${url.hash}`;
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
 * Labels that begin a multi-part public suffix (`co.uk`, `com.au`). Stripping
 * `www.` in front of one of these leaves the suffix itself (`www.co.uk` →
 * `co.uk`). A two-label host such as `www.com` is the site, not a prefix.
 */
const SUFFIX_LABEL = new Set([
  "ac",
  "co",
  "com",
  "edu",
  "gob",
  "gov",
  "net",
  "nic",
  "org",
]);

/**
 * Host for the sealed URL. `URL.hostname` sometimes omits the brackets an
 * IPv6 literal needs, so `https://[::1]:8080/a` would seal as
 * `https://::1:8080/a`. Implementations that already include the brackets
 * are left with one pair.
 */
function sealHost(hostname: string): string {
  const bare =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
  if (bare.includes(":")) return `[${bare.toLowerCase()}]`;
  const lower = bare.toLowerCase();
  const labels = lower.split(".");
  const tail = labels[1];
  if (
    labels.length >= 3 &&
    labels[0] === "www" &&
    tail !== undefined &&
    !SUFFIX_LABEL.has(tail)
  ) {
    return labels.slice(1).join(".");
  }
  return lower;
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

function schemeName(value: string): string {
  return /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value)?.[1] ?? "";
}

/** A bare host needs `https://`. An absolute non-web scheme does not. */
function prefixHttps(value: string): boolean {
  if (value.includes("://")) return false;
  // `tel:443` matches host:port. Refuse that scheme before the port check,
  // or prefixing https rewrites it into an https URL.
  if (NON_WEB_SCHEME.test(schemeName(value))) return false;
  if (isHostPort(value) || isUserInfo(value)) return true;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value);
}

/** `example.com:8080` or `localhost:3000/path`, not `https:example.com` or `tel:443`. */
function isHostPort(value: string): boolean {
  if (NON_WEB_SCHEME.test(schemeName(value))) return false;
  return /^[^:/?#]+:\d+(?:[/?#]|$)/.test(value);
}

/** `user:pass@host`, not `mailto:ada@host`. */
function isUserInfo(value: string): boolean {
  const matched = /^([^:/?#]+):([^:/?#]*)@[^/?#]/.exec(value);
  return matched !== null && !NON_WEB_SCHEME.test(matched[1] ?? "");
}

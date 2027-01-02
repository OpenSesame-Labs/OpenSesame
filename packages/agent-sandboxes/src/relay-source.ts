/**
 * JavaScript a deployed relay carries in front of its handler.
 *
 * A deployed relay is one file with no imports, so it can't use
 * `vnet-cookie-jar.ts` or `vnet-server.ts`. This is the same cookie,
 * redirect and body-limit behaviour as text, and `relay-source.test.ts`
 * runs it beside the local relay's jar.
 */
export const RELAY_SHARED_SOURCE = String.raw`
const MAX_BODY = 1048576;
const MAX_COOKIES = 256;
function pathMatches(path, scope) {
  return path === scope || (path.startsWith(scope) && (scope.endsWith("/") || path[scope.length] === "/"));
}
function readCookie(url, line) {
  const parts = line.split(";");
  const eq = parts[0].indexOf("=");
  if (eq <= 0) return null;
  const name = parts[0].slice(0, eq).trim();
  const value = parts[0].slice(eq + 1).trim();
  if (!/^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/.test(name) || /[\x00-\x20\x7f;,]/.test(value)) return null;
  const last = url.pathname.lastIndexOf("/");
  const cookie = { name, value, host: url.hostname, path: last <= 0 ? "/" : url.pathname.slice(0, last), secure: false, expires: null };
  let maxAge = null;
  let domain = false;
  for (const attribute of parts.slice(1)) {
    const split = attribute.trim().split("=");
    const key = split[0].toLowerCase();
    const text = split.slice(1).join("=").trim();
    if (key === "domain") {
      domain = true;
      if (text.replace(/^\./, "").toLowerCase() !== url.hostname.toLowerCase()) return null;
    }
    if (key === "secure") cookie.secure = true;
    if (key === "path" && text.startsWith("/")) cookie.path = text;
    if (key === "expires" && Number.isFinite(Date.parse(text))) cookie.expires = Date.parse(text);
    if (key === "max-age" && /^-?\d+$/.test(text)) maxAge = Number(text);
  }
  if (cookie.secure && url.protocol !== "https:") return null;
  if (name.startsWith("__Secure-") && !cookie.secure) return null;
  if (name.startsWith("__Host-") && (!cookie.secure || cookie.path !== "/" || domain)) return null;
  if (maxAge !== null) cookie.expires = maxAge <= 0 ? 0 : Date.now() + maxAge * 1000;
  return cookie;
}
function storeCookies(jar, url, headers) {
  for (const line of headers.getSetCookie ? headers.getSetCookie() : []) {
    const cookie = readCookie(url, line);
    if (!cookie) continue;
    const at = jar.findIndex((c) => c.host === cookie.host && c.path === cookie.path && c.name === cookie.name);
    if (at >= 0) jar.splice(at, 1);
    if (cookie.expires === null || cookie.expires > Date.now()) jar.push(cookie);
  }
  jar.splice(0, Math.max(0, jar.length - MAX_COOKIES));
}
function cookieHeader(jar, url) {
  return jar
    .filter((c) =>
      c.host === url.hostname &&
      (!c.secure || url.protocol === "https:") &&
      (c.expires === null || c.expires > Date.now()) &&
      pathMatches(url.pathname, c.path))
    .sort((a, b) => b.path.length - a.path.length)
    .map((c) => c.name + "=" + c.value)
    .join("; ");
}
// The next request after a redirect, null when there is none, or { refused: true }.
function nextHop(response, url, method, body, origins) {
  const location = response.headers.get("location");
  if (![301, 302, 303, 307, 308].includes(response.status) || !location) return null;
  let next;
  try { next = new URL(location, url); } catch { return { refused: true }; }
  // A browser turns a redirected POST into a GET, so its body is sent once.
  const read = method === "GET" || method === "HEAD";
  const get = !read && response.status <= 303;
  const sameOrigin = next.origin === url.origin;
  const downgrade = url.protocol === "https:" && next.protocol !== "https:";
  if (!origins.includes(next.origin) || (!sameOrigin && (downgrade || (!read && !get)))) return { refused: true };
  return { refused: false, url: next, method: get ? "GET" : method, body: get ? undefined : body, sameOrigin };
}
async function readLimitedText(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let left = MAX_BODY;
  let text = "";
  while (left > 0) {
    const step = await reader.read();
    if (step.done) return text + decoder.decode();
    const chunk = step.value.subarray(0, left);
    left -= chunk.byteLength;
    text += decoder.decode(chunk, { stream: true });
  }
  await reader.cancel().catch(() => {});
  return text;
}
`;

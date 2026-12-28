/** Paths owned by the SPA. Static documents and auth callbacks must keep
 * their own responses, even under a root-scope installation. */
const locked = new Set([
  "access",
  "activity",
  "agents",
  "connections",
  "identity",
  "join",
  "runs",
  "save",
  "settings",
  "sites",
  "vault",
  "wallet",
]);
const ceremonies = new Set([
  "approve",
  "broker",
  "claim",
  "deadman",
  "delegate",
  "device",
  "guest",
  "i",
  "invoke",
  "live",
]);

export function appPath(pathname: string): "locked" | "ceremony" | null {
  if (pathname === "/" || pathname === "/index.html") return "locked";
  const section = pathname.split("/")[1];
  if (!section) return null;
  if (locked.has(section)) return "locked";
  return ceremonies.has(section) ? "ceremony" : null;
}

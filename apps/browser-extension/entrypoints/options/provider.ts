import {
  type BoundaryValue,
  isJsonObject,
  isString,
} from "@opensesame/os-domain";
import { drivable, withinOrigin } from "../../runner/origin";

// Discovery never arms the runner. Metadata is advisory and cannot choose
// an issuer, issue a credential action or send a user to a different host.
export async function providerOptions(origin: string, get = fetch) {
  if (!drivable(origin) || !origin.startsWith("https://")) throw Error("https");
  async function load(name: string) {
    try {
      const response = await get(`${origin}/.well-known/${name}`, {
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.startsWith("application/json")
      )
        return null;
      const data = await response.json();
      return isJsonObject(data) ? data : null;
    } catch {
      return null;
    }
  }
  const [oidc, passkeys] = await Promise.all([
    load("openid-configuration"),
    load("passkey-endpoints"),
  ]);
  const safe = (url: BoundaryValue) => {
    if (!isString(url) || !withinOrigin(url, origin)) return null;
    const target = new URL(url);
    return !target.search && !target.hash && target.href === url ? url : null;
  };
  return {
    provider:
      oidc?.issuer === origin &&
      !!safe(oidc?.authorization_endpoint) &&
      !!safe(oidc?.jwks_uri),
    manage: safe(passkeys?.manage),
    enroll: safe(passkeys?.enroll),
    change: `${origin}/.well-known/change-password`,
  };
}

export function bindProvider() {
  const form = document.querySelector<HTMLFormElement>("#provider");
  const result = document.querySelector<HTMLElement>("#provider-result");
  if (!form || !result) return;
  let revision = 0;
  form.addEventListener("input", () => {
    revision++;
    result.replaceChildren();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const request = ++revision;
    const origin = String(new FormData(form).get("site"))
      .trim()
      .replace(/\/$/, "");
    result.textContent = "Checking public account options…";
    const found = await providerOptions(origin).catch(() => null);
    if (request !== revision) return;
    if (!found) {
      result.textContent =
        "Enter the HTTPS site address without a page or query.";
      return;
    }
    result.textContent = found.provider
      ? "This site advertises OpenID Connect. Sign in directly with your provider."
      : "Use the site’s own sign-in options. Some sites keep account settings private.";
    function link(label: string, url: string | null) {
      if (!result || !url) return;
      const a = document.createElement("a");
      a.href = url;
      a.rel = "noopener noreferrer";
      a.target = "_blank";
      a.textContent = label;
      result.append(document.createElement("br"), a);
    }
    link(`Open ${origin}`, origin);
    link("Find password settings", found.change);
    link("Manage passkeys", found.manage);
    link("Add a passkey", found.enroll);
  });
}

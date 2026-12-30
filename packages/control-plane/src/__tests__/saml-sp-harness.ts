export { Jar, extractCsrf, req } from "./federated-interaction-helpers.js";

import { startServer } from "../server.js";
import { Jar, extractCsrf, req } from "./federated-interaction-helpers.js";
import { hopUrl } from "./upstream-hop.js";

/** HTTP-level helpers for the native SAML SP suites. */

export type Started = Awaited<ReturnType<typeof startServer>>;
type PostBindingForm = { action: string; fields: AcsFormFields };
/** Exactly what the IdP's POST-binding form carries to the ACS. */
type AcsFormFields = { SAMLResponse?: string; RelayState?: string };
type LoginPage = { jar: Jar; uid: string; html: string };
type StartedSamlLeg = { jar: Jar; uid: string; binding: PostBindingForm };

const RP_ORIGIN = "http://127.0.0.1:4331";

export async function startControlPlane(
  upstreamIssuer: string,
  port: number,
): Promise<Started> {
  return startServer({
    config: {
      host: "127.0.0.1",
      port,
      // publicUrl must match the real bound port: it is the SP entityID, the
      // ACS the AuthnRequest names, and the origin-profile client id.
      publicUrl: `http://127.0.0.1:${port}`,
      issuer: `http://127.0.0.1:${port}`,
    },
    processEnv: {
      ...process.env,
      OPENSESAME_ORIGIN_CLIENTS_ENABLED: "true",
      OPENSESAME_TRUSTED_UPSTREAMS: upstreamIssuer,
    },
  });
}

/** The hidden inputs of the IdP's HTTP-POST binding document. */
function parsePostBinding(html: string): PostBindingForm {
  const action = html.match(/<form[^>]+action="([^"]+)"/)?.[1] ?? "";
  const fields: AcsFormFields = {};
  for (const input of html.matchAll(/<input[^>]*>/g)) {
    const name = input[0].match(/name="([^"]+)"/)?.[1];
    const value = input[0].match(/value="([^"]*)"/)?.[1];
    if (name === "SAMLResponse") fields.SAMLResponse = decodeHtml(value ?? "");
    if (name === "RelayState") fields.RelayState = decodeHtml(value ?? "");
  }
  return { action, fields };
}

function decodeHtml(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

export async function openLoginPage(
  base: string,
  rpOrigin = RP_ORIGIN,
): Promise<LoginPage> {
  const jar = new Jar();
  const res = await req(
    base,
    jar,
    `/auth?${new URLSearchParams({
      client_id: `origin:${rpOrigin}`,
      redirect_uri: `${rpOrigin}/opensesame/callback`,
      response_type: "code",
      scope: "openid",
      state: "s-1",
      nonce: "n-1",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    }).toString()}`,
  );
  const location = res.headers.get("location") ?? "";
  const page = await req(base, jar, location);
  return {
    jar,
    uid: location.slice("/interaction/".length),
    html: await page.text(),
  };
}

/**
 * Drive an SP-initiated leg up to (but not through) the ACS.
 *
 * Returns what the IdP would have made the browser POST, so the caller can
 * decide how to deliver it — which is the point of separating this out: the
 * ACS POST in a real flow carries no cookies at all (T25).
 */
export async function runSamlLegToPostBinding(
  base: string,
  slug: string,
  rpOrigin = RP_ORIGIN,
): Promise<StartedSamlLeg> {
  const { jar, uid, html } = await openLoginPage(base, rpOrigin);
  const start = await req(base, jar, `/interaction/${uid}/federated/saml`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ _csrf: extractCsrf(html), slug }),
  });
  const authnRequestUrl = await hopUrl(start);
  const idpRes = await fetch(authnRequestUrl, { redirect: "manual" });
  return { jar, uid, binding: parsePostBinding(await idpRes.text()) };
}

/** Post an assertion to the ACS the way a browser does: with NO cookies (T25). */
export async function postAcsCookieless(
  acsUrl: string,
  fields: AcsFormFields,
): Promise<Response> {
  const body = new URLSearchParams({ SAMLResponse: fields.SAMLResponse ?? "" });
  if (fields.RelayState !== undefined)
    body.set("RelayState", fields.RelayState);
  return fetch(acsUrl, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

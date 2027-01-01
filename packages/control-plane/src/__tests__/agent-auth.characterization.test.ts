import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentAnonymousRegistrationResponseSchema,
  AgentIdentityRequestSchema,
} from "@opensesame/contracts";
import { overlapCast } from "@opensesame/os-domain";
import { assertSourceOrder } from "@opensesame/testing";
import { describe, expect, it } from "vitest";
import { createControlPlane } from "../create-app.js";
import {
  AGENT_AUTH_CLAIM_CSP,
  agentAuthClaimRedirectUri,
  agentAuthOAuthClient,
  claimErrorCopy,
  renderAgentAuthClaimPage,
  renderAgentAuthLoginPage,
  safeAgentAuthReturnTo,
} from "../ui/agent-auth-pages.js";

/**
 * Characterization snapshots for AgentAuth discovery and the service-owned
 * claim page. These pin what an agent or a human is shown so a wording or
 * advertised-capability change has to be accepted rather than discovered later.
 *
 * If a snapshot fails, read the diff before updating it:
 * - a missing `/agent/identity` is a registration road withdrawn;
 * - `identity_assertion` appearing in discovery advertises ID-JAG;
 * - a `<script>` in the claim HTML is dead under the page CSP and a bug.
 */

function agentApp(issuer: string) {
  return createControlPlane({ config: { port: 0, publicUrl: issuer, issuer } })
    .app;
}

describe("AgentAuth characterization", () => {
  it("pins /auth.md, PRM, and AS metadata for the default enabled set", async () => {
    const app = agentApp("https://127.0.0.1");
    const md = await (await app.request("/auth.md")).text();
    expect(md).toMatchSnapshot();
    expect(md).not.toMatch(/<script/i);

    const prm = await (
      await app.request("/.well-known/oauth-protected-resource")
    ).json();
    expect(prm).toMatchSnapshot();

    const as = await (
      await app.request("/.well-known/oauth-authorization-server")
    ).json();
    expect(as).toMatchSnapshot();
    expect(as.agent_auth.identity_types_supported).toEqual([
      "anonymous",
      "service_auth",
    ]);
  });

  it("pins the claim and login HTML a human is shown", () => {
    expect(
      renderAgentAuthClaimPage({ claimAttemptToken: "clat_fixed.secret" }),
    ).toMatchSnapshot();
    expect(renderAgentAuthClaimPage({ done: true })).toMatchSnapshot();
    expect(
      renderAgentAuthLoginPage({
        returnTo: "/claim?claim_attempt_token=clat_fixed.secret",
        publicUrl: "https://127.0.0.1",
      }),
    ).toMatchSnapshot();
  });

  it("refuses a script tag in any claim-page snapshot", () => {
    const html = renderAgentAuthClaimPage({
      claimAttemptToken: '"><script>alert(1)</script>',
      error: "<script>alert(1)</script>",
    });
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toMatch(/role="alert"/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('class="go"');
    expect(html).not.toMatch(/<button[^>]*>Confirm</);
  });

  it("renders an empty hidden token when none is supplied", () => {
    const html = renderAgentAuthClaimPage({});
    expect(html).toContain('name="claim_attempt_token" value=""');
    expect(html).not.toContain('role="alert"');
  });

  it("names the session, the registration and the scopes being claimed", () => {
    const html = renderAgentAuthClaimPage({
      claimAttemptToken: "clat_fixed.secret",
      principalId: "prn_<1>",
      registrationId: "reg_<2>",
      scopes: ["vault:read", "<vault:write>"],
    });
    expect(html).toContain(
      '<dl class="record"><div><dt>Signed in</dt><dd>prn_&lt;1&gt;</dd></div>' +
        "<div><dt>Registration</dt><dd>reg_&lt;2&gt;</dd></div>" +
        "<div><dt>Scopes</dt><dd>vault:read · &lt;vault:write&gt;</dd></div></dl>",
    );
  });

  it.each([{}, { scopes: [] }])("draws no empty record for %j", (opts) => {
    const html = renderAgentAuthClaimPage(opts);
    expect(html).not.toContain("<dl");
    expect(html).not.toContain("<dt>");
    expect(html).toContain("to the agent.</p></div>\n\n\n<form");
  });

  it("ties a known error's own copy to the code field", () => {
    const html = renderAgentAuthClaimPage({ error: "expired_token" });
    expect(html).toContain(
      '<p class="alert" id="claim-error" role="alert">This claim link has expired. Start the ceremony again from the agent.</p>',
    );
    expect(html).toContain(
      'aria-describedby="claim-hint claim-error" aria-invalid="true">',
    );
    expect(renderAgentAuthClaimPage({})).toContain(
      'aria-describedby="claim-hint"></div>',
    );
  });

  it.each([
    [
      "invalid_user_code",
      "That code does not match. Ask the agent for the current 6 digits and try again.",
    ],
    [
      "expired_token",
      "This claim link has expired. Start the ceremony again from the agent.",
    ],
    [
      "claimed_or_in_flight",
      "This registration is already claimed. You can close this window.",
    ],
    [
      "invalid_request",
      "This claim link is not valid. Start the ceremony again from the agent.",
    ],
    ["unauthorized", "Sign in first, then return to enter the code."],
    ["something_else", "something_else"],
    ["toString", "toString"],
  ])("explains %s", (error, copy) => {
    expect(claimErrorCopy(error)).toBe(copy);
  });

  it.each([
    ["https://id.example", "https://id.example/claim/resume"],
    ["https://id.example/", "https://id.example/claim/resume"],
    ["https://id.example/tenant///", "https://id.example/tenant/claim/resume"],
    ["///", "/claim/resume"],
    ["", "/claim/resume"],
  ])("resumes a claim for issuer %j at %s", (issuer, uri) => {
    expect(agentAuthClaimRedirectUri(issuer)).toBe(uri);
  });

  it("registers the claim client as a public code-flow client", () => {
    expect(agentAuthOAuthClient("https://id.example/")).toEqual({
      client_id: "opensesame-agent-auth",
      client_name: "OpenSesame agent claim",
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"],
      response_types: ["code"],
      redirect_uris: ["https://id.example/claim/resume"],
    });
  });

  it("drops protocol-relative and off-site return_to values", () => {
    expect(safeAgentAuthReturnTo("//evil.example")).toBe("/claim");
    expect(safeAgentAuthReturnTo("https://evil.example")).toBe("/claim");
    expect(safeAgentAuthReturnTo("/\\evil.example")).toBe("/claim");
    expect(safeAgentAuthReturnTo("javascript:alert(1)")).toBe("/claim");
    expect(safeAgentAuthReturnTo("/claim?claim_attempt_token=x")).toBe(
      "/claim?claim_attempt_token=x",
    );
  });

  it("pins CSP and refuses an off-site login return_to on the wire", async () => {
    const app = agentApp("https://127.0.0.1");
    const claim = await app.request(
      "/claim?claim_attempt_token=clat_fixed.secret",
    );
    expect(claim.status).toBe(303);
    expect(AGENT_AUTH_CLAIM_CSP).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    );
    expect(claim.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    );
    expect(claim.headers.get("x-frame-options")).toBe("DENY");
    expect(claim.headers.get("location")).not.toMatch(/:\/\//);

    const login = await app.request("/login?return_to=https://evil.example");
    expect(login.status).toBe(200);
    const html = await login.text();
    expect(html).toMatchSnapshot();
    expect(html).not.toContain("https://evil.example");
    expect(html).toContain('href="/claim"');
    expect(html).toContain('action="/login/start"');
    expect(html).not.toContain('href="/auth"');
    expect(login.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    );

    const started = await app.request("/login/start", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ return_to: "/claim?claim_attempt_token=x" }),
    });
    expect(started.status).toBe(303);
    const location = started.headers.get("location") ?? "";
    expect(location).toContain("/auth?");
    expect(location).toContain("client_id=opensesame-agent-auth");
    expect(location).toContain("code_challenge=");
    expect(location).not.toMatch(/return_to=https:\/\/evil/);
  });
});

const here = dirname(fileURLToPath(import.meta.url));
const serviceSource = readFileSync(
  join(here, "../services/agent-auth.ts"),
  "utf8",
);
const INSTRUMENTED = serviceSource.includes("stryMutAct_");
const describeSourceOracle = INSTRUMENTED ? describe.skip : describe;

describeSourceOracle("PACT — AgentAuth fail-closed ordering", () => {
  it("registers a principal before it mints a service assertion", () => {
    assertSourceOrder(serviceSource, [
      "export async function registerAnonymous",
      "await ctx.repos.transaction",
      "await mintAssertion",
    ]);
  });

  it("revokes pre-claim tokens inside the claim transaction, before audit", () => {
    assertSourceOrder(serviceSource, [
      "export async function completeClaim",
      "claimAgentRegistration",
      "revokeAccessTokensForRegistration",
      "agent_auth.claim.confirmed",
    ]);
  });
});

describe("PACT — AgentAuth wire contract", () => {
  it("anonymous registration responses parse as the published contract", async () => {
    const app = agentApp("http://127.0.0.1:8788");
    const res = await app.request("/agent/identity", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "anonymous" }),
    });
    expect(res.status).toBe(200);
    const body = overlapCast(await res.json());
    expect(
      AgentAnonymousRegistrationResponseSchema.parse(body).registration_type,
    ).toBe("anonymous");
    expect(AgentIdentityRequestSchema.parse({ type: "anonymous" }).type).toBe(
      "anonymous",
    );
  });
});

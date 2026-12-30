import { generateKeyPairSync } from "node:crypto";
import { expect, it } from "vitest";
import { createControlPlane } from "../create-app.js";
import { hostAuthorizationAudiences } from "../services/host-authorization.js";

function expectCeremony(page: Response) {
  const policy = page.headers.get("content-security-policy");
  expect(page.status).toBe(200);
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toContain("unsafe-inline");
  expect(page.headers.get("cache-control")).toBe("no-store");
}

it("refuses an IP-literal Identity RP ID before serving Host authorization", () => {
  const env = {
    OPENSESAME_HOST_AUTHORIZATION_AUDIENCES: "http://127.0.0.1:8787",
  };
  for (const issuer of ["http://127.0.0.1:8788", "http://[::1]:8788"]) {
    expect(
      () => hostAuthorizationAudiences(env, false, issuer),
      issuer,
    ).toThrow(/Identity hostname/);
  }
});

it("serves a non-framable ceremony only to an explicitly configured exact origin", async () => {
  const key = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  }).privateKey.export({ format: "jwk" });
  const plane = createControlPlane({
    config: {
      corsOrigins: ["https://pages.example"],
      publicUrl: "http://localhost:8788",
    },
    processEnv: {
      ...process.env,
      OPENSESAME_HOST_AUTHORIZATION_AUDIENCES: "http://127.0.0.1:8787",
      OPENSESAME_JWKS_JSON: JSON.stringify({
        keys: [{ ...key, alg: "RS256", kid: "page-test", use: "sig" }],
      }),
    },
  });
  const endpoint = (origin: string, state = "s".repeat(43)) =>
    `/v1/host-authorizations/ceremony?origin=${encodeURIComponent(origin)}&state=${state}`;
  for (const origin of [
    "https://attacker.example",
    "https://pages.example.attacker.invalid",
    "null",
    "*",
  ])
    expect((await plane.app.request(endpoint(origin))).status).toBe(403);
  expect(
    (await plane.app.request(endpoint("https://pages.example", "short")))
      .status,
  ).toBe(403);
  const response = await plane.app.request(endpoint("https://pages.example"));
  expectCeremony(response);
  expect(await response.text()).toContain("Verify with passkey");
  const options = await plane.app.request("/v1/host-authorizations/options", {
    method: "POST",
    body: "{}",
  });
  expect(options.status).toBe(401);
  const script = await plane.app.request("/v1/host-authorizations/ceremony.js");
  expect(script.headers.get("content-type")).toContain("text/javascript");
});

it("serves an inert, non-framable hosted review while keeping request APIs authenticated", async () => {
  const { app } = createControlPlane();
  const page = await app.request("/v1/approval/ceremony");
  expectCeremony(page);
  expect(page.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await page.text()).toContain('type="button" disabled');
  const script = await app.request("/v1/approval/ceremony.js");
  expect(script.headers.get("content-type")).toContain("text/javascript");
  const code = await script.text();
  expect(code).toContain('credentials:"same-origin"');
  expect(code).not.toContain("postMessage");
  expect(code).not.toContain("innerHTML");
  for (const suffix of [
    "",
    "/requirement",
    "/activation",
    "/activation/complete",
    "/approve",
    "/deny",
  ]) {
    const response = await app.request(
      `/v1/authorization-requests/areq_other${suffix}`,
      {
        method: ["", "/requirement"].includes(suffix) ? "GET" : "POST",
      },
    );
    expect(response.status).toBe(401);
  }
});

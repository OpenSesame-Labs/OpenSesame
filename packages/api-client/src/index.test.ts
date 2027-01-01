import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type JsonObject, isString, overlapCast } from "@opensesame/os-domain";
import { assertSourceOrder } from "@opensesame/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  accessTokenHash,
  createApiClient,
  createDpopKeyPair,
  normalizeHttpBaseUrl,
  normalizeLoopbackBaseUrl,
} from "./index.js";
import { json, jsonClient } from "./json-client.test-support.js";

function proofPart(proof = "", part = 1): JsonObject {
  const bytes = Buffer.from(proof.split(".")[part] ?? "", "base64url");
  return overlapCast(JSON.parse(bytes.toString("utf8")));
}

function offline(message: string) {
  return jsonClient(() => {
    throw new Error(message);
  }).client;
}

function discoverAt(path: string, document: JsonObject) {
  const { client } = jsonClient((url) =>
    url.includes(path) ? json(document) : new Response("no", { status: 404 }),
  );
  return client.discover();
}

function proofClient(
  reply: (attempt: number) => Response,
  accessToken?: string,
) {
  const proofs: string[] = [];
  const { client } = jsonClient(
    (_, init) => {
      proofs.push(new Headers(init?.headers).get("dpop") ?? "");
      return reply(proofs.length);
    },
    { dpop: true, ...(accessToken && { accessToken }) },
  );
  return { client, proofs };
}

async function expectRetry(error: string, nonce: string, body: string) {
  const headers = {
    "www-authenticate": `DPoP error="${error}"`,
    "dpop-nonce": nonce,
  };
  const { client, proofs } = proofClient(
    (attempt) =>
      attempt === 1 ? new Response(body, { status: 401, headers }) : json({}),
    "opaque",
  );
  expect(await client.whoami()).toEqual({});
  expect(proofs).toHaveLength(2);
  expect(proofPart(proofs[0]).nonce).toBeUndefined();
  expect(proofPart(proofs[1]).nonce).toBe(nonce);
}

async function expectRefusal(headers: HeadersInit = {}) {
  const { client, proofs } = proofClient(
    () => new Response("no", { status: 401, headers }),
    "opaque",
  );
  await expect(client.whoami()).rejects.toThrow(/whoami_failed:401/);
  expect(proofs).toHaveLength(1);
}

describe("normalizeLoopbackBaseUrl", () => {
  it("accepts loopback origins and strips trailing slash", () => {
    for (const [input, expected] of [
      ["http://127.0.0.1:8787/", "http://127.0.0.1:8787"],
      [" http://localhost:8787 ", "http://localhost:8787"],
      ["https://[::1]:8787", "https://[::1]:8787"],
      ["http://api.localhost:8787", "http://api.localhost:8787"],
    ] as const)
      expect(normalizeLoopbackBaseUrl(input), input).toBe(expected);
  });

  it("rejects remote hosts, odd schemes, and credential/query smuggling", () => {
    for (const bad of [
      "http://evil.example",
      "http://10.0.0.5:8787",
      "http://127.0.0.1.evil.example",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "http://user:pass@127.0.0.1:8787",
      "http://127.0.0.1:8787/?next=http://evil.example",
      "http://127.0.0.1:8787/#x",
      "not a url",
      "",
    ]) {
      expect(normalizeLoopbackBaseUrl(bad), bad).toBeNull();
    }
  });
});

describe("api-client", () => {
  it("builds requests against host base url", async () => {
    const { client, calls } = jsonClient(() => new Response("ok"), {
      baseUrl: "https://host.test:8787/",
    });
    await client.health();
    expect(calls[0]?.url).toBe("https://host.test:8787/health/live");
  });

  it("probeDaemon returns unavailable on network error", async () => {
    const client = offline("offline");
    const probe = await client.probeDaemon("http://127.0.0.1:18790");
    expect(probe.available).toBe(false);
  });

  it("discover falls back to ready", async () => {
    const d = await discoverAt("/health/ready", {});
    expect(d.source).toBe("ready");
    expect(d.ready).toBe(true);
  });

  it("createDpopProof has dpop+jwt typ and ES256", async () => {
    const { createDpopProof } = await createDpopKeyPair();
    const proof = await createDpopProof("https://host.test/api", "POST");
    expect(proofPart(proof, 0)).toMatchObject({
      alg: "ES256",
      typ: "dpop+jwt",
    });
  });

  it("will not carry a bearer to a base it should not", () => {
    for (const bad of [
      "http://host.test:8787",
      "https://user:pw@host.test",
      "http://127.0.0.1:8787/?next=x",
      "ftp://127.0.0.1",
      "not a url",
    ]) {
      expect(() => createApiClient({ baseUrl: bad }), bad).toThrow(/baseUrl/);
    }
    expect(createApiClient({ baseUrl: "http://127.0.0.1:8787/" }).baseUrl).toBe(
      "http://127.0.0.1:8787",
    );
  });

  it("binds a proof to the token it travels with", async () => {
    const { client, proofs } = proofClient(
      () => json({}),
      "opaque-session-token",
    );
    await client.whoami();
    const claims = proofPart(proofs.at(-1));
    // The verifier in crates/proof requires ath whenever a token is present.
    expect(claims.ath).toBe(await accessTokenHash("opaque-session-token"));
    expect(claims.htu).toBe("https://host.test:8787/api/v1/whoami");
    expect(claims.htm).toBe("GET");
  });

  it("keeps a query string out of the bound URI", async () => {
    const { createDpopProof } = await createDpopKeyPair();
    const proof = await createDpopProof(
      "https://host.test/api?next=elsewhere",
      "POST",
    );
    const claims = proofPart(proof);
    expect(claims.htu).toBe("https://host.test/api");
    // No token, no ath: the verifier rejects an unexpected one.
    expect(claims.ath).toBeUndefined();
  });

  it("does not follow a resource to a cleartext authorization server", async () => {
    const d = await discoverAt("oauth-protected-resource", {
      resource: "https://host.test:8787",
      authorization_servers: [
        "http://issuer.example.test",
        "https://issuer.example.test",
        42,
      ],
    });
    expect(d.authorizationServers).toEqual(["https://issuer.example.test"]);
  });

  it("does not probe a daemon that is not on this machine", async () => {
    const { client, calls } = jsonClient(() => json({}));
    const probe = await client.probeDaemon("https://daemon.example.test");
    expect(probe.available).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("answers a server that demands its own nonce, once", async () => {
    await expectRetry("use_dpop_nonce", "n-from-server", "{}");
  });

  it("does not retry a refusal that is not about the nonce", async () => {
    await expectRefusal({ "www-authenticate": 'DPoP error="invalid_token"' });
  });

  it("remembers a nonce a server offered on a good response", async () => {
    const { client, proofs } = proofClient(
      () => new Response("{}", { headers: { "dpop-nonce": "n-1" } }),
    );
    await client.health();
    await client.health();
    expect(proofPart(proofs[1]).nonce).toBe("n-1");
  });

  it("syncPull sends device_id", async () => {
    const { client, calls } = jsonClient(() =>
      Response.json({
        format: "opensesame-sync-page",
        version: 2,
        blobs: [],
        next_after: null,
        has_more: false,
      }),
    );
    await client.syncPull({ deviceId: "dev-a", epoch: 3 });
    const body = calls.at(-1)?.body;
    expect(body).toContain("dev-a");
    expect(body).toContain('"after":{"epoch":4,"id":""}');
  });
});

describe("api-client error surfacing", () => {
  it("ignores an error body whose error field is not a string", async () => {
    const { client } = jsonClient(() => json({ error: 42 }, 500));
    await expect(client.listProviders()).rejects.toThrow(
      "providers_failed:500",
    );
  });

  it("fails integration delete with the broker error code", async () => {
    const { client } = jsonClient(() =>
      json({ error: "integration_in_use" }, 409),
    );
    await expect(client.deleteIntegration("integration_01J")).rejects.toThrow(
      "integration_delete_failed:409:integration_in_use",
    );
  });
});

describe("api-client discovery", () => {
  it("parses a minimal protected-resource document", async () => {
    const d = await discoverAt("oauth-protected-resource", {
      dpop_bound_access_tokens_required: true,
    });
    expect(d.source).toBe("prm");
    expect(d.dpopBound).toBe(true);
    expect(d.resource).toBeUndefined();
    expect(d.authorizationServers).toBeUndefined();
  });

  it("reports none when the host answers but exposes neither document", async () => {
    const { client } = jsonClient(() => new Response("no", { status: 503 }));
    const d = await client.discover();
    expect(d).toEqual({ source: "none" });
  });

  it("reports none when the host cannot be reached at all", async () => {
    const d = await offline("connection refused").discover();
    expect(d).toEqual({ source: "none" });
  });
});

describe("api-client daemon probe", () => {
  it("reports health when the local daemon answers", async () => {
    const { client } = jsonClient(() => json({ version: "0.1.0" }));
    const probe = await client.probeDaemon();
    expect(probe.available).toBe(true);
    expect(probe.url).toBe("http://127.0.0.1:18790");
    expect(probe.health).toEqual({ version: "0.1.0" });
  });

  it("reports unavailable when the daemon answers with an error", async () => {
    const { client } = jsonClient(() => new Response("busy", { status: 503 }));
    const probe = await client.probeDaemon("http://127.0.0.1:18790/");
    expect(probe.available).toBe(false);
    expect(probe.health).toBeUndefined();
  });
});

describe("api-client DPoP edge cases", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps an unparseable htu as-is instead of throwing", async () => {
    const { createDpopProof } = await createDpopKeyPair();
    const proof = await createDpopProof("not a url", "post");
    const claims = proofPart(proof);
    expect(claims.htu).toBe("not a url");
    expect(claims.htm).toBe("POST");
  });

  it("mints a jti from getRandomValues when randomUUID is absent", async () => {
    const { createDpopProof } = await createDpopKeyPair();
    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array) => bytes.fill(7),
    });
    const proof = await createDpopProof("https://host.test/api", "GET");
    const claims = proofPart(proof);
    expect(isString(claims.jti)).toBe(true);
    expect(String(claims.jti).length).toBeGreaterThan(0);
  });

  it("refuses to mint a proof when no randomness source exists", async () => {
    const { createDpopProof } = await createDpopKeyPair();
    vi.stubGlobal("crypto", {});
    await expect(
      createDpopProof("https://host.test/api", "GET"),
    ).rejects.toThrow("crypto_unavailable_for_dpop_jti");
  });

  it("refuses to hash a token when Web Crypto is unavailable", async () => {
    vi.stubGlobal("crypto", {});
    await expect(accessTokenHash("opaque")).rejects.toThrow(
      "crypto_subtle_unavailable",
    );
  });

  it("does not retry a bare 401 with no challenge headers", async () => {
    await expectRefusal();
  });

  it("answers a DPoP challenge that carries a nonce but no use_dpop_nonce error", async () => {
    await expectRetry("invalid_proof", "n-2", "no");
  });

  it("ignores a nonce that arrives with a non-DPoP challenge", async () => {
    await expectRefusal({
      "www-authenticate": 'Bearer realm="host"',
      "dpop-nonce": "n-3",
    });
  });
});

describe("normalizeHttpBaseUrl", () => {
  it("allows https anywhere and http only on loopback", () => {
    for (const [input, expected] of [
      ["https://issuer.example.test/", "https://issuer.example.test"],
      ["http://127.0.0.1:8788", "http://127.0.0.1:8788"],
      ["http://127.5.5.5:8788", "http://127.5.5.5:8788"],
      ["http://issuer.example.test", null],
      ["https://user:pw@issuer.example.test", null],
      ["file:///etc/passwd", null],
      ["not a url", null],
    ] as const)
      expect(normalizeHttpBaseUrl(input), input).toBe(expected);
  });
});

describe("PACT — browser extension loopback pin", () => {
  it("popup and background refuse a rewritten remote hostApiBase", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const ext = join(here, "../../../apps/browser-extension");
    assertSourceOrder(readFileSync(join(ext, "runner/host-base.ts"), "utf8"), [
      "normalizeLoopbackBaseUrl",
      "if (normalized) return normalized",
      "DEFAULT_HOST",
    ]);
    assertSourceOrder(
      readFileSync(join(ext, "entrypoints/popup/main.ts"), "utf8"),
      [
        "normalizeLoopbackBaseUrl(raw)",
        "if (!value)",
        // Only the normalized value is stored, sealed at rest (ADR 0149).
        'sealForRest(STORE, "hostApiBase", value)',
        "browser.storage.local.set({ hostApiBase: sealed })",
      ],
    );
    expect(normalizeLoopbackBaseUrl("https://evil.example")).toBeNull();
  });
});

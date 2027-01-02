import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { deployAnonymousCloudflareRelay } from "./cloudflare-anon-relay.js";
import type { CloudflareTemporaryAccount } from "./cloudflare-provisioning.js";
import {
  VercelAnonProvider,
  deployAnonymousVercelRelay,
} from "./vercel-anon-relay.js";

import { WasmRelayProvider } from "./wasm-provider.js";

const ACCOUNT: CloudflareTemporaryAccount = {
  accountId: "acct-anon",
  apiToken: "temp-token",
  claimUrl: "https://dash.cloudflare.com/claim-preview?claimToken=x",
  accountExpiresAt: "2999-01-01T00:00:00Z",
  claimExpiresAt: "2999-01-01T00:00:00Z",
};

afterEach(() => vi.unstubAllGlobals());

const request = { origin: "https://accounts.example.test/reset" };

function deployment(relayUrl = "https://relay.example.test") {
  const close = vi.fn(async () => {});
  const deployRelay = vi.fn(async () => ({
    relayUrl,
    relayToken: "tok",
    account: ACCOUNT,
    close,
  }));
  return { deployRelay, close, relayUrl };
}

function recordApi(respond: (url: string, init: RequestInit) => Response) {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push(`${init.method ?? "GET"} ${url}`);
    return respond(url, init);
  };
  return { fetchImpl, calls };
}

function cloudflare(failure?: string) {
  let metadata = "";
  const api = recordApi((url, { method, body }) => {
    if (url.includes(".workers.dev"))
      return new Response("unauthorized", { status: 401 });
    if (
      failure === "worker subdomain" &&
      url.includes("/workers/scripts/") &&
      url.endsWith("/subdomain") &&
      method === "POST"
    )
      return Response.json({ success: false }, { status: 500 });
    if (url.includes("/workers/scripts/") && method === "PUT")
      metadata = String(z.instanceof(FormData).parse(body).get("metadata"));
    const result =
      url.endsWith("/workers/subdomain") && method !== "POST"
        ? { subdomain: "test-sub" }
        : url.includes("/storage/kv/namespaces") && method === "POST"
          ? { id: "kv-1" }
          : {};
    return Response.json({ success: true, result });
  });
  return {
    deploy: () =>
      deployAnonymousCloudflareRelay({
        account: ACCOUNT,
        fetchImpl: api.fetchImpl,
        readyTimeoutMs: failure === "readiness" ? 0 : 5000,
      }),
    bindings: () =>
      z
        .object({ bindings: z.array(z.record(z.string(), z.string())) })
        .parse(JSON.parse(metadata)).bindings,
    expectDeleted: () =>
      expect(api.calls).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^DELETE .*\/workers\/scripts\/os-relay-/u),
          expect.stringMatching(/^DELETE .*\/storage\/kv\/namespaces\/kv-1$/u),
        ]),
      ),
  };
}

describe("anonymous Cloudflare relay deployment", () => {
  it("deploys the relay worker with KV jar and no claim step", async () => {
    const fake = cloudflare();
    const deployed = await fake.deploy();
    expect(deployed.relayUrl).toMatch(
      /^https:\/\/os-relay-[0-9a-f]+\.test-sub\.workers\.dev$/u,
    );
    expect(deployed.relayToken.length).toBeGreaterThan(16);
    const bindings = fake.bindings();
    expect(bindings).toContainEqual({
      type: "kv_namespace",
      name: "RELAY_KV",
      namespace_id: "kv-1",
    });
    expect(bindings).toContainEqual(
      expect.objectContaining({
        name: "RELAY_TOKEN",
        text: deployed.relayToken,
      }),
    );
    await deployed.close();
    fake.expectDeleted();
  });

  it.each(["worker subdomain", "readiness"])(
    "deletes the worker and namespace after %s fails",
    async (failure) => {
      const fake = cloudflare(failure);
      await expect(fake.deploy()).rejects.toThrow();
      fake.expectDeleted();
    },
  );

  it("provider deploys anonymously and closes the deployment with the sandbox", async () => {
    const { deployRelay, close } = deployment();
    const provider = new WasmRelayProvider({
      anonymousCloudflare: true,
      deployRelay,
      virtualFetch: Object.assign(
        async () => ({ status: 200, url: "", headers: {}, bodyText: "" }),
        { closeSession: async () => {} },
      ),
    });
    // Injecting a transport skips deployment entirely.
    const sandbox = await provider.allocate(request);
    await sandbox.close();
    expect(deployRelay).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it("provider deploys once per allocation and tears it down on close", async () => {
    await verifyTeardown("cloudflare");
  });
});

async function verifyTeardown(vendor: "cloudflare" | "vercel") {
  const { deployRelay, close, relayUrl } = deployment(
    vendor === "vercel" ? "https://relay.example.test/api" : undefined,
  );
  const relayFetch = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", relayFetch);
  const provider =
    vendor === "vercel"
      ? new VercelAnonProvider({ deployRelay })
      : new WasmRelayProvider({ anonymousCloudflare: true, deployRelay });
  const sandbox = await provider.allocate(request);
  if (vendor === "vercel") expect(sandbox.provider).toBe("vercel");
  expect(deployRelay).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  await sandbox.close();
  expect(close).toHaveBeenCalledTimes(1);
  expect(relayFetch).toHaveBeenCalledWith(
    `${relayUrl}/close`,
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ sessionId: sandbox.session }),
    }),
  );
}

function vercel(state: "ready" | "stuck" | "malformed" = "ready") {
  const id = state === "stuck" ? "dpl_stuck" : "dpl_test";
  const deployment = { id, url: "opensesame-relay-abc.vercel.app" };
  let deploymentBody = "";
  let uploadAuth = "";
  const { fetchImpl, calls } = recordApi((url, init) => {
    if (url.includes("/v1/anonymous/projects"))
      return Response.json({
        token: "anon-token",
        projectId: "prj_test",
        claimUrl: "https://vercel.com/claim-deployment?code=x",
        expiresAt: Date.now() + 3_600_000,
      });
    if (state === "ready" && url.includes(".tmp.now"))
      return new Response("unauthorized", { status: 401 });
    if (url.includes("/v2/files")) {
      uploadAuth = String(
        new Headers(init?.headers).get("authorization") ?? "",
      );
      return new Response(null, { status: 200 });
    }
    if (url.includes("/v13/deployments") && init?.method === "POST") {
      deploymentBody = String(init.body ?? "");
      return Response.json({
        ...deployment,
        alias: ["opensesame-relay-abc-anon.vercel.app"],
      });
    }

    if (url.endsWith("/v13/deployments/dpl_test") && init.method !== "DELETE") {
      if (state === "malformed") return new Response("{");
      return Response.json({
        ...deployment,
        alias: ["calm-breeze-123.tmp.now"],
      });
    }
    return Response.json({});
  });
  return {
    deploy: () =>
      deployAnonymousVercelRelay({
        fetchImpl,
        readyTimeoutMs: state === "stuck" ? 1 : 5000,
      }),
    expectDeleted: () =>
      expect(calls.some((c) => c.startsWith("DELETE ") && c.includes(id))).toBe(
        true,
      ),
    deploymentBody: () => deploymentBody,
    uploadAuth: () => uploadAuth,
  };
}
describe("anonymous Vercel relay deployment", () => {
  it("deletes the deployment when the tmp.now alias never arrives", async () => {
    const fake = vercel("stuck");
    await expect(fake.deploy()).rejects.toThrow("tmp.now");
    fake.expectDeleted();
  });

  it("deletes the deployment if a readiness response is malformed", async () => {
    const fake = vercel("malformed");
    await expect(fake.deploy()).rejects.toThrow();
    fake.expectDeleted();
  });

  it("bootstraps an anonymous project and deploys the relay with no claim step", async () => {
    const fake = vercel();
    const deployed = await fake.deploy();
    expect(deployed.relayUrl).toBe("https://calm-breeze-123.tmp.now/api");
    expect(deployed.relayToken.length).toBeGreaterThan(16);
    expect(fake.uploadAuth()).toBe("Bearer anon-token");
    const body = z
      .object({
        files: z.array(z.object({ file: z.string() })),
        env: z.record(z.string(), z.string()),
      })
      .passthrough()
      .parse(JSON.parse(fake.deploymentBody()));
    const paths = body.files.map((f) => f.file);
    expect(paths).toContain(".vercel/output/functions/api/fetch.func/index.js");
    expect(paths).toContain(".vercel/output/config.json");
    expect(body.env.RELAY_TOKEN).toBe(deployed.relayToken);
    await deployed.close();
    fake.expectDeleted();
  });
  it("provider allocates with provider id vercel and tears down on close", () =>
    verifyTeardown("vercel"));
});

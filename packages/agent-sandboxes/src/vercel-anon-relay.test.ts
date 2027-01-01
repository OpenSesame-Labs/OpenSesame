import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  VercelAnonProvider,
  deployAnonymousVercelRelay,
} from "./vercel-anon-relay.js";

afterEach(() => vi.unstubAllGlobals());

function fakeVercelApi(state: "ready" | "stuck" = "ready") {
  const id = state === "stuck" ? "dpl_stuck" : "dpl_test";
  const deployment = { id, url: "opensesame-relay-abc.vercel.app" };
  const calls: string[] = [];
  let deploymentBody = "";
  let uploadAuth = "";
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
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
    if (state === "ready" && url.includes("/v13/deployments/dpl_test"))
      return Response.json({
        ...deployment,
        alias: ["calm-breeze-123.tmp.now"],
      });
    return Response.json({});
  };
  return {
    fetchImpl,
    deleted: () => calls.some((c) => c.startsWith("DELETE ") && c.includes(id)),
    deploymentBody: () => deploymentBody,
    uploadAuth: () => uploadAuth,
  };
}

describe("anonymous Vercel relay deployment", () => {
  it("deletes the deployment when the tmp.now alias never arrives", async () => {
    const fake = fakeVercelApi("stuck");
    await expect(
      deployAnonymousVercelRelay({
        fetchImpl: fake.fetchImpl,
        readyTimeoutMs: 1,
      }),
    ).rejects.toThrow("tmp.now");
    expect(fake.deleted()).toBe(true);
  });

  it("deletes the deployment if a readiness response is malformed", async () => {
    const fake = fakeVercelApi();
    const fetchImpl: typeof fetch = async (input, init) => {
      if (
        String(input).endsWith("/v13/deployments/dpl_test") &&
        init?.method !== "DELETE"
      )
        return new Response("{", { status: 200 });
      return fake.fetchImpl(input, init);
    };
    await expect(
      deployAnonymousVercelRelay({ fetchImpl, readyTimeoutMs: 5_000 }),
    ).rejects.toThrow();
    expect(fake.deleted()).toBe(true);
  });

  it("bootstraps an anonymous project and deploys the relay with no claim step", async () => {
    const fake = fakeVercelApi();
    const deployed = await deployAnonymousVercelRelay({
      fetchImpl: fake.fetchImpl,
      readyTimeoutMs: 5_000,
    });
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
    expect(fake.deleted()).toBe(true);
  });

  it("provider allocates with provider id vercel and tears down on close", async () => {
    let closed = false;
    const relayFetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", relayFetch);
    const provider = new VercelAnonProvider({
      deployRelay: async () => ({
        relayUrl: "https://relay.example.test/api",
        relayToken: "tok",
        close: async () => {
          closed = true;
        },
      }),
    });
    const sandbox = await provider.allocate({
      origin: "https://accounts.example.test/reset",
    });
    expect(sandbox.provider).toBe("vercel");
    await sandbox.close();
    expect(closed).toBe(true);
    expect(relayFetch).toHaveBeenCalledWith(
      "https://relay.example.test/api/close",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ sessionId: sandbox.session }),
      }),
    );
  });
});

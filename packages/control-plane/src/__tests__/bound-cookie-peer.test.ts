import { createHash } from "node:crypto";
import { verifyAuditChain } from "@opensesame/audit";
import { MemoryRepositories } from "@opensesame/database";
import { overlapCast } from "@opensesame/os-domain";
import { expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";

/** What the @hono/node-server adapter hands the app as `c.env`. */
type NodeBindings = { incoming: { socket: { remoteAddress: string } } };
const nodeBindings = (remoteAddress: string): NodeBindings => ({
  incoming: { socket: { remoteAddress } },
});

type App = ReturnType<typeof createControlPlane>["app"];
type MintHeaders = { origin: string; "user-agent"?: string };
function mintProof(
  app: App,
  proof: string,
  headers: MintHeaders,
  env?: NodeBindings,
) {
  return app.request(
    "/v1/bound/session-mint",
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        restoreProofHash: createHash("sha256").update(proof).digest("hex"),
      }),
    },
    env,
  );
}
const mint = (app: App, index: number, env?: NodeBindings) =>
  mintProof(
    app,
    String(index).padStart(64, "0"),
    { origin: "http://localhost", "user-agent": "same-agent" },
    env,
  );
function settings(issuer = "http://localhost") {
  return { port: 0, publicUrl: issuer, issuer };
}
const create = (url?: string) =>
  createControlPlane({ config: settings(url) }).app;
async function mintSeries(app: App, peer?: NodeBindings) {
  const statuses: number[] = [];
  for (let index = 0; index < 11; index += 1)
    statuses.push((await mint(app, index, peer)).status);
  return statuses;
}

it("budgets a bound mint by the connection peer the Node adapter observed", async () => {
  const app = create();
  const statuses = await mintSeries(app, nodeBindings("203.0.113.7"));
  // A peer-keyed bucket allows 60/minute; the header fallback stops at 10.
  expect(statuses).toEqual(new Array(11).fill(201));
  // A second peer with the same User-Agent is its own bucket, so the routed
  // handler keyed on the peer address rather than on the header.
  expect((await mint(app, 99, nodeBindings("198.51.100.2"))).status).toBe(201);
});

it("keeps the header fallback ceiling when no peer is observed", async () => {
  const app = create();
  const statuses = await mintSeries(app);
  expect(statuses.slice(0, 10)).toEqual(new Array(10).fill(201));
  expect(statuses[10]).toBe(429);
});

it("records one proof revocation across independent server instances", async () => {
  const repos = new MemoryRepositories();
  const config = settings();
  const first = createControlPlane({ config, repos });
  const second = createControlPlane({ config, repos });
  second.ctx.stores.provisionalSessions = first.ctx.stores.provisionalSessions;
  second.ctx.stores.provisionalTokens = first.ctx.stores.provisionalTokens;
  const proof = "f".repeat(64);
  const minted = await mintProof(first.app, proof, {
    origin: "http://localhost",
  });
  expect(minted.status).toBe(201);
  const {
    sessionId,
    principalId,
  }: {
    sessionId: string;
    principalId: string;
  } = overlapCast(await minted.json());
  let arrived = 0;
  let release = () => {};
  const together = new Promise<void>((resolve) => {
    release = resolve;
  });
  for (const ctx of [first.ctx, second.ctx]) {
    const read = ctx.repos.auditEvents.getById.bind(ctx.repos.auditEvents);
    vi.spyOn(ctx.repos.auditEvents, "getById").mockImplementation(
      async (id) => {
        const result = await read(id);
        arrived += 1;
        if (arrived === 2) release();
        await together;
        return result;
      },
    );
  }
  const exit = (app: typeof first.app) =>
    app.request("/v1/bound/proof-sign-out", {
      method: "POST",
      headers: {
        origin: "http://localhost",
        "x-opensesame-revoke-session": sessionId,
        "x-opensesame-revoke-secret": proof,
        "x-opensesame-revoke-principal": principalId,
      },
    });
  const responses = await Promise.all([exit(first.app), exit(second.app)]);
  expect(responses.map((response) => response.status)).toEqual([204, 204]);
  const events = await repos.auditEvents.list({ limit: 100 });
  expect(
    events.filter(
      (event) =>
        event.eventType === "principal.provisional_revoked" &&
        event.sessionId === sessionId,
    ),
  ).toHaveLength(1);
  expect(verifyAuditChain([...events].reverse()).ok).toBe(true);
});

it("issues a secure cross-site cookie for an HTTPS Identity deployment", async () => {
  const app = create("https://localhost/identity");
  const response = await mintProof(app, "a".repeat(64), {
    origin: "https://localhost",
  });
  expect(response.status).toBe(201);
  const cookie = response.headers.get("set-cookie") ?? "";
  expect(cookie).toMatch(/SameSite=None/i);
  expect(cookie).toMatch(/;\s*Secure/i);
  expect(cookie).toContain("Path=/identity/v1/bound/");
});

it("refuses proof-bearing public mints from an untrusted simple cross-site request", async () => {
  const app = create("https://localhost");
  const response = await app.request("/v1/principals/provisional", {
    method: "POST",
    headers: {
      origin: "https://attacker.example",
      "content-type": "text/plain",
    },
    body: JSON.stringify({ restoreProofHash: "a".repeat(64) }),
  });
  expect(response.status).toBe(403);
  expect(response.headers.get("set-cookie")).toBeNull();
});

it("cleans oversized sets of invalid session slots without blocking status", async () => {
  const app = create("http://localhost");
  const prefix = "os_provisional_bound_";
  const cookie = Array.from(
    { length: 65 },
    (_, i) => `${prefix}ps_test${i}=invalid`,
  ).join("; ");
  const response = await app.request("/v1/bound/status", {
    headers: { cookie },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ sessions: [], more: true });
  expect(response.headers.get("set-cookie")).toContain(`${prefix}ps_test0`);
});

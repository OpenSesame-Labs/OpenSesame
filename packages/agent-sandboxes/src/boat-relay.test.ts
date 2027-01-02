import { once } from "node:events";
import { createServer } from "node:http";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { WebSocketServer } from "ws";
import { z } from "zod";
import {
  BoatClient,
  BoatDeletionPendingError,
  BoatDeletionUnconfirmedError,
  type BoatJsonValue,
} from "./boat-client.js";
import { BoatSandboxProvider } from "./boat-provider.js";

const id = "bx_23456789";
const origin = "http://127.0.0.1:12345";
const target = { origin: "https://accounts.example.test" };
const operation = {
  id: "bdop_0123456789abcdef0123456789abcdef",
  kind: "sandbox",
  targetId: id,
  status: "completed",
};

const pendingOperation = { ...operation, status: "pending" };
const machineUrl = "https://machine.on.boat.dev";
const apiToken = "boat-key";
const agent = { apiToken, agentCommand: "agent" };
const reply = <T extends Record<string, BoatJsonValue>>(
  fields: T,
  status = 200,
) => new Response(JSON.stringify({ ok: true, ...fields }), { status });

function allocation(
  url: string,
  cleanup: (init?: RequestInit) => Response,
  machine = machineUrl,
  processId = 1,
): typeof fetch {
  return async (input, init) => {
    const path = new URL(
      input instanceof Request ? input.url : input.toString(),
    ).pathname;
    if (path === "/api/v1/sandboxes" && init?.method === "POST")
      return reply({ sandbox: { id, state: "provisioning" } });
    if (path.endsWith("/commands"))
      return reply({ type: "command.started", success: true, processId });
    if (path.endsWith("/host"))
      return reply({ port: 8787, isProtected: true, access: "private", url });
    if (init?.method === "DELETE" || path.includes("deletion-operations"))
      return cleanup(init);
    return reply({ sandbox: { id, state: "ready", url: machine } });
  };
}

async function fixture(mode: "unrelated" | "silent") {
  const silent = mode === "silent";
  const server = createServer((_request, response) =>
    response.writeHead(silent ? 404 : 200).end(),
  );
  const connected = vi.fn();
  server.on("connection", connected);
  const sockets = silent ? new WebSocketServer({ server }) : undefined;
  sockets?.on("connection", (socket) => {
    // Answer the initial handshake only, then ignore every command, including close.
    socket.once("message", () =>
      socket.send(JSON.stringify({ id: 0, ok: true })),
    );
  });
  onTestFinished(async () => {
    if (sockets) {
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
    }
    await server[Symbol.asyncDispose]();
  });
  await once(server.listen(silent ? 8787 : 0, "127.0.0.1"), "listening");
  const { port } = z.object({ port: z.number() }).parse(server.address());
  const url = `http://127.0.0.1:${port}`;
  const deletions: Array<string | null> = [];
  const provider = new BoatSandboxProvider({
    origin,
    ...agent,
    relayCloseTimeoutMs: silent ? 20 : 5000,
    fetchImpl: allocation(
      url,
      (init) => {
        deletions.push(
          new Headers(init?.headers).get("x-ascii-confirm-delete"),
        );
        return reply({ operation }, silent ? 202 : 200);
      },
      silent ? origin : machineUrl,
      silent ? 1 : 7,
    ),
  });
  return { provider, deletions, connected };
}

it("refuses an unrelated hosted port and cleans up before any relay connection", async () => {
  const { provider, deletions, connected } = await fixture("unrelated");
  await expect(provider.allocate(target)).rejects.toThrow(
    "invalid hosted relay destination",
  );
  expect(connected).not.toHaveBeenCalled();
  expect(deletions).toEqual([id]);
});

it("deletes the sandbox when an authenticated relay never answers close", async () => {
  const { provider, deletions } = await fixture("silent");
  const sandbox = await provider.allocate(target);
  await sandbox.close();
  expect(deletions).toEqual([id]);
});

const api = "https://boat.test";
it("resumes a previously accepted deletion with the provider's credential", async () => {
  let authorization: string | null = null;
  const client = new BoatClient({
    origin: api,
    deletionPollIntervalMs: 1,
    async fetchImpl(_input, init) {
      authorization = new Headers(init?.headers).get("authorization");
      return reply({ operation });
    },
  });
  const provider = new BoatSandboxProvider({ client, apiToken });
  await provider.waitForDeletion(id, operation.id);
  expect(authorization).toBe("Bearer boat-key");
});

async function failedAllocation(mode: "pending" | "unavailable") {
  let receipt = pendingOperation;
  const complete = () => {
    receipt = operation;
  };
  const url = "https://other-8787.on.boat.dev?_token=hidden";
  const fetchImpl = allocation(url, (init) => {
    if (mode === "unavailable") throw new Error("network failure after DELETE");
    return reply({ operation: receipt }, init?.method === "DELETE" ? 202 : 200);
  });
  const timeouts =
    mode === "pending"
      ? { deletionTimeoutMs: 100, deletionPollIntervalMs: 1 }
      : {};
  const client = new BoatClient({ origin: api, fetchImpl, ...timeouts });
  const provider = new BoatSandboxProvider({ client, origin: api, ...agent });
  try {
    await provider.allocate(target);
  } catch (error) {
    assert.instanceOf(error, AggregateError);
    return { provider, errors: error.errors, complete };
  }
  throw new Error("expected failed allocation");
}

it("preserves a resumable deletion receipt when failed allocation cleanup is pending", async () => {
  // Reach the deadline during the final poll delay, independent of CPU load.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const failure = failedAllocation("pending");
  try {
    await vi.advanceTimersByTimeAsync(100);
  } finally {
    vi.useRealTimers();
  }
  const { provider, errors, complete } = await failure;
  const pending = errors.find(
    (item) => item instanceof BoatDeletionPendingError,
  );
  assert.instanceOf(pending, BoatDeletionPendingError);
  expect(pending.operationId).toBe(operation.id);
  complete();
  await provider.waitForDeletion(pending.sandboxId, pending.operationId);
});

it("exposes the sandbox ID if allocation fails and the DELETE receipt is unavailable", async () => {
  const { errors } = await failedAllocation("unavailable");
  const unconfirmed = errors.find(
    (item) => item instanceof BoatDeletionUnconfirmedError,
  );
  assert.instanceOf(unconfirmed, BoatDeletionUnconfirmedError);
  expect(unconfirmed.sandboxId).toBe(id);
});

it.each(["reject", "malformed", "mismatch", "stall"] as const)(
  "keeps the sandbox ID when the initial DELETE is %s",
  async (mode) => {
    const fetchImpl: typeof fetch = async () => {
      if (mode === "reject") throw new Error("transport failure");
      if (mode === "stall") return new Promise<Response>(() => {});
      if (mode === "malformed")
        return new Response("invalid JSON", { status: 202 });
      const mismatch = { ...pendingOperation, targetId: "bx_98765432" };
      return reply({ operation: mismatch }, 202);
    };
    const client = new BoatClient({
      origin: api,
      fetchImpl,
      deletionRequestTimeoutMs: 30,
    });
    const deletion = client.deleteSandbox(apiToken, id);
    await expect(deletion).rejects.toBeInstanceOf(BoatDeletionUnconfirmedError);
    await expect(deletion).rejects.toMatchObject({ sandboxId: id });
  },
);

import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it, onTestFinished, vi } from "vitest";
import { WebSocketServer } from "ws";
import { z } from "zod";
import type { BoatJsonValue } from "./boat-client.js";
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
  const machine = silent ? origin : "https://machine.on.boat.dev";
  const processId = silent ? 1 : 7;
  const deletions: Array<string | null> = [];
  const reply = <T extends Record<string, BoatJsonValue>>(
    fields: T,
    status = 200,
  ) => new Response(JSON.stringify({ ok: true, ...fields }), { status });
  const provider = new BoatSandboxProvider({
    origin,
    apiToken: "boat-key",
    agentCommand: "agent",
    relayCloseTimeoutMs: silent ? 20 : 5000,
    async fetchImpl(input, init) {
      const path = new URL(
        input instanceof Request ? input.url : input.toString(),
      ).pathname;
      if (path === "/api/v1/sandboxes" && init?.method === "POST")
        return reply({ sandbox: { id, state: "provisioning" } });
      if (path.endsWith("/commands"))
        return reply({ type: "command.started", success: true, processId });
      if (path.endsWith("/host"))
        return reply({ port: 8787, isProtected: true, access: "private", url });
      if (init?.method === "DELETE") {
        deletions.push(new Headers(init.headers).get("x-ascii-confirm-delete"));
        return reply({ operation }, silent ? 202 : 200);
      }
      return reply({ sandbox: { id, state: "ready", url: machine } });
    },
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

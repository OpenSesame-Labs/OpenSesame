import { once } from "node:events";
import { lstatSync, rmSync } from "node:fs";
import {
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
  createServer,
} from "node:http";
import { type Server, createServer as createSecureServer } from "node:https";
import { dirname } from "node:path";
import type { Duplex } from "node:stream";
import { z } from "zod";
import { loopbackCertificate } from "../native-loopback-certificate.test-support.js";
import type { AiConnectionTransport } from "./types.js";

export type CapturedAiRequest = {
  path: string;
  method: string;
  headers: IncomingMessage["headers"];
  body: string;
};
export async function aiHttpFixture(
  reply: (request: CapturedAiRequest, response: ServerResponse) => void,
) {
  const requests: CapturedAiRequest[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      const captured = {
        path: request.url ?? "",
        method: request.method ?? "",
        headers: request.headers,
        body,
      };
      requests.push(captured);
      reply(captured, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = z
    .object({ port: z.number().int().positive() })
    .parse(server.address());
  const lifetime = new AbortController();
  const transport: AiConnectionTransport = {
    signal: lifetime.signal,
    assertCurrent: () => lifetime.signal.throwIfAborted(),
    fetch,
  };
  return {
    baseUrl: `http://127.0.0.1:${address.port}/custom/v1`,
    requests,
    transport,
    lifetime,
    async close() {
      lifetime.abort();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

export function ownedCertificate(prefix: string) {
  return loopbackCertificate(prefix, (directory) => {
    for (let ancestor = directory; ; ancestor = dirname(ancestor)) {
      const stat = lstatSync(ancestor);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new Error("Owned TLS parent must be a regular directory");
      if (dirname(ancestor) === ancestor) break;
    }
  });
}

/** Only the loopback lifetime is shared. Each service validates its own requests. */
export async function heldResponseServer(
  prefix: string,
  service: (onHeld: () => void) => RequestListener,
) {
  let onHeld!: () => void;
  const held = new Promise<void>((resolve) => {
    onHeld = resolve;
  });
  const listener = service(onHeld);
  return { ...(await listenTls(ownedCertificate(prefix), listener)), held };
}

export async function listenTls(
  tls: ReturnType<typeof loopbackCertificate>,
  listener: RequestListener,
  addressSchema: z.ZodType<{ port: number }> = z.object({
    port: z.number().int().positive(),
  }),
) {
  const sockets = new Set<Duplex>();
  function assertNoSockets() {
    if (sockets.size) throw new Error("Owned TLS sockets remain");
  }
  const cleanup = () => rmSync(tls.directory, { recursive: true, force: true });
  let server: Server;
  try {
    server = createSecureServer(tls, listener);
  } catch (error) {
    cleanup();
    throw error;
  }
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  try {
    await once(server.listen(0, "127.0.0.1"), "listening");
    const address = addressSchema.parse(server.address());
    const abort = new AbortController();
    return {
      origin: `https://127.0.0.1:${address.port}`,
      cert: tls.cert,
      abort,
      port: address.port,
      assertNoSockets,
      async close() {
        abort.abort();
        try {
          const stopped = once(server, "close");
          const closed = [...sockets].map((socket) => once(socket, "close"));
          server.close();
          server.closeAllConnections();
          for (const socket of sockets) socket.destroy();
          await Promise.all([stopped, ...closed]);
          assertNoSockets();
        } finally {
          cleanup();
        }
      },
    };
  } catch (error) {
    server.close();
    server.closeAllConnections();
    cleanup();
    throw error;
  }
}

export async function waitForResponseClose(
  response: ServerResponse | undefined,
  timeout = 1000,
) {
  if (!response) throw new Error("Expected a held TLS response");
  if (!response.closed)
    await once(response, "close", { signal: AbortSignal.timeout(timeout) });
}

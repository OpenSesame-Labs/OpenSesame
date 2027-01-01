import { createHash } from "node:crypto";
import { once } from "node:events";
import { rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:https";
import type { Duplex } from "node:stream";
import type { BoundaryObject } from "@opensesame/os-domain";
import { expect, vi } from "vitest";
import { z } from "zod";
import type { NativeProviderTransport } from "./native-connector-transport.js";
import { configureNativeGithubPersonal } from "./native-github-personal.js";
import { loopbackCertificate } from "./native-loopback-certificate.test-support.js";
import { tlsFetch } from "./native-s3-backup.test-support.js";
import { runtimeFixture } from "./secret-backends/runtime.test-support.js";

export const githubBackupToken = "github_pat_owned-backup-fixture-secret";
export const githubBackupTarget = {
  owner: "octocat",
  repo: "sealed-vault",
  branch: "backup/encrypted",
};
const base = "/repos/octocat/sealed-vault";
// Codeberg implements the same repository Contents API. Each fixture owns
// its files and snapshots, and handles its own routes and HTTP methods.
type Blob = { bytes: Buffer; sha: string };
export type Exchange = {
  method: string;
  url: string;
  body: string;
  closed: boolean;
  premature: boolean;
};
export type RepositoryState = {
  files: Map<string, Blob>;
  snapshots: Map<string, Map<string, Blob>>;
  head: string;
  requests: Exchange[];
  errors: Error[];
  deny: number;
  hold: string;
  held?: Exchange;
  heldResponse?: ServerResponse;
  corrupt: string;
  race: boolean;
};
export function gitBlob(bytes: Buffer): string {
  return createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
}
function commit(state: RepositoryState) {
  state.head = createHash("sha1")
    .update(`commit-${state.snapshots.size}`)
    .digest("hex");
  state.snapshots.set(state.head, new Map(state.files));
}
export function repositoryState(): RepositoryState {
  const state: RepositoryState = {
    files: new Map(),
    snapshots: new Map(),
    head: "",
    requests: [],
    errors: [],
    deny: 0,
    hold: "",
    corrupt: "",
    race: false,
  };
  commit(state);
  return state;
}
export function reply(
  response: ServerResponse,
  body: BoundaryObject,
  status = 200,
) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}
export function readContent(
  state: RepositoryState,
  base: string,
  url: URL,
  response: ServerResponse,
) {
  const id = decodeURIComponent(url.pathname.slice(`${base}/contents/`.length));
  const stored = state.snapshots
    .get(url.searchParams.get("ref") ?? "")
    ?.get(id);
  if (!stored) return reply(response, {}, 404);
  const content = {
    type: "file",
    path: id,
    sha: stored.sha,
    size: stored.bytes.length,
    encoding: "base64",
    content:
      stored.bytes
        .toString("base64")
        .match(/.{1,60}/g)
        ?.join("\n") ?? "",
  };
  if (state.corrupt === "sha") content.sha = "f".repeat(40);
  if (state.corrupt === "path") content.path = "foreign.json";
  if (state.corrupt === "encoding") content.encoding = "none";
  if (state.corrupt === "size") content.size += 1;
  if (state.corrupt === "ciphertext")
    content.content = Buffer.from("plaintext").toString("base64");
  if (state.corrupt === "large") content.content = "A".repeat(1024 * 1024);
  return reply(response, content);
}
const payload = z
  .object({
    message: z.literal("Back up encrypted OpenSesame vault"),
    branch: z.literal("backup/encrypted"),
    content: z.string(),
    sha: z.string().optional(),
  })
  .strict();
export function writeContent(
  state: RepositoryState,
  base: string,
  url: URL,
  row: Exchange,
  provider: "github" | "codeberg",
  response: ServerResponse,
) {
  const input = payload.parse(JSON.parse(row.body));
  if (provider === "codeberg")
    expect(row.method).toBe(input.sha === undefined ? "POST" : "PUT");
  const id = decodeURIComponent(url.pathname.slice(`${base}/contents/`.length));
  let prior = state.files.get(id);
  if (state.race) {
    state.race = false;
    if (!prior) throw new Error("CAS race needs an existing encrypted blob");
    const bytes = Buffer.concat([prior.bytes, Buffer.from("\n")]);
    prior = { bytes, sha: gitBlob(bytes) };
    state.files.set(id, prior);
    commit(state);
  }
  if (prior ? input.sha !== prior.sha : input.sha !== undefined)
    return reply(response, {}, prior && input.sha ? 409 : 422);
  const bytes = Buffer.from(input.content, "base64");
  const sha = gitBlob(bytes);
  expect(bytes.toString("base64")).toBe(input.content);
  expect(JSON.parse(bytes.toString()).format).toBe("opensesame-offline-backup");
  state.files.set(id, { bytes, sha });
  commit(state);
  if (state.corrupt === "write")
    return reply(response, { content: { type: "file", path: id, sha } }, 201);
  return reply(
    response,
    {
      content: { type: "file", path: id, sha },
      commit: {
        sha:
          provider === "codeberg" && state.corrupt === "commit"
            ? "f".repeat(40)
            : state.head,
      },
    },
    prior ? 200 : 201,
  );
}
async function receive(
  request: IncomingMessage,
  response: ServerResponse,
  state: RepositoryState,
) {
  const chunks: Buffer[] = [];
  for await (const part of request) chunks.push(Buffer.from(part));
  const row: Exchange = {
    method: request.method ?? "GET",
    url: request.url ?? "/",
    body: Buffer.concat(chunks).toString(),
    closed: false,
    premature: false,
  };
  state.requests.push(row);
  response.once("close", () => {
    row.closed = true;
    row.premature = !response.writableEnded;
  });
  expect(request.headers.authorization).toBe(`Bearer ${githubBackupToken}`);
  expect(request.headers["x-github-api-version"]).toBe("2022-11-28");
  const url = new URL(row.url, "https://api.github.com");
  if (url.pathname === "/user")
    return reply(response, { id: 12345, login: "octocat", type: "User" });
  if (state.deny)
    return reply(response, { message: githubBackupToken }, state.deny);
  if (state.hold === row.method) {
    state.held = row;
    state.heldResponse = response;
    response.writeHead(200, { "content-type": "application/json" });
    response.flushHeaders();
    response.write("{");
    return;
  }
  if (url.pathname === `${base}/git/ref/heads/backup/encrypted`)
    return reply(response, {
      ref:
        state.corrupt === "ref"
          ? "refs/heads/foreign"
          : "refs/heads/backup/encrypted",
      object: { type: "commit", sha: state.head },
    });
  if (!url.pathname.startsWith(`${base}/contents/`))
    return reply(response, {}, 404);
  if (row.method === "GET") return readContent(state, base, url, response);
  if (row.method === "PUT")
    return writeContent(state, base, url, row, "github", response);
  return reply(response, {}, 405);
}
type Receipt = { path: string; status: number };
type ServerState = Pick<RepositoryState, "errors" | "heldResponse">;
type Handler = (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void | ServerResponse>;

async function repositoryServer(
  prefix: string,
  origin: string,
  state: ServerState,
  handle: Handler,
  seal?: () => Promise<void>,
  received?: Receipt[],
) {
  const local = await runtimeFixture(seal);
  const { directory, cert, key } = loopbackCertificate(prefix);
  const server = createServer({ key, cert }, (request, response) => {
    void handle(request, response).catch((error: Error) => {
      state.errors.push(error);
      response.destroy();
    });
  });
  const sockets = new Set<Duplex>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = z.object({ port: z.number() }).parse(server.address());
  const send = tlsFetch(cert);
  const provider = new AbortController();
  const action = new AbortController();
  const transport: NativeProviderTransport = {
    signal: provider.signal,
    assertCurrent: () => provider.signal.throwIfAborted(),
    fetch: (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(origin);
      expect(init).toMatchObject({
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        mode: "cors",
      });
      url.hostname = "127.0.0.1";
      url.port = String(port);
      const result = send(url, init);
      if (!received) return result;
      return result.then((response) => {
        received.push({
          path: url.pathname + url.search,
          status: response.status,
        });
        return response;
      });
    },
  };
  return {
    local,
    transport,
    provider,
    action,
    async close(verify?: () => void) {
      provider.abort();
      action.abort();
      state.heldResponse?.destroy();
      const stopped = once(server, "close");
      const closed = [...sockets].map((socket) => once(socket, "close"));
      server.close();
      server.closeAllConnections();
      await Promise.all([stopped, ...closed]);
      try {
        expect(sockets.size).toBe(0);
        expect(state.errors).toEqual([]);
        verify?.();
      } finally {
        rmSync(directory, { recursive: true });
        await local.close();
      }
    },
  };
}

// The routed providers also require a native origin grant and a response log.
export async function routedRepositoryServer(
  providerId: string,
  origin: string,
  state: ServerState & { received: Receipt[] },
  handle: Handler,
  seal?: () => Promise<void>,
) {
  const server = await repositoryServer(
    `native-${providerId}-backup-`,
    origin,
    state,
    handle,
    seal,
    state.received,
  );
  server.transport.supportsNativeOrigin = (candidate) => candidate === origin;
  const browserFetch = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Uncaptured browser Fetch forbidden"));
  return {
    ...server,
    browserFetch,
    async close() {
      await server.close(() => expect(browserFetch).not.toHaveBeenCalled());
    },
  };
}

export async function nativeGithubBackupFixture(seal?: () => Promise<void>) {
  const state = repositoryState();
  const server = await repositoryServer(
    "native-github-backup-",
    "https://api.github.com",
    state,
    (req, res) => receive(req, res, state),
    seal,
  );
  const draft = {
    providerId: "github",
    displayName: "Native sealed backups",
    parameters: {},
    credentials: { api_key: githubBackupToken },
  };
  const saved = await configureNativeGithubPersonal(draft, server.transport);
  return { ...server, state, saved, draft, close: () => server.close() };
}

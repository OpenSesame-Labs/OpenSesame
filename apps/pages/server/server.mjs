import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { handleCallback } from "./callback.mjs";
import {
  handleGitBackupPut,
  handleGitBackupPutOptions,
} from "./git-backup-put.mjs";
import {
  handleGithubAppCallback,
  handleGithubAppConvert,
  handleGithubAppConvertOptions,
  handleGithubAppInstallations,
  handleGithubAppLookup,
} from "./github-app.mjs";
import {
  handleGithubAppPutContents,
  handleGithubAppWebhook,
  handleGithubAppWebhookPending,
} from "./github-app-contents.mjs";
import { timelineLifetime, validTimelineEvent } from "./json-boundary.mjs";
import { handleManage, readJsonBody, readRawBody } from "./manage.mjs";
import { isPayloadTooLarge } from "./read-body.mjs";

const port = Number(process.env.PORT ?? 8789);
const host = process.env.HOST ?? "127.0.0.1";

const MANAGE_PATHS = new Set([
  "/api/connect/connectors",
  "/api/connect/authorize",
  "/api/connect/revoke",
  "/api/connect/connector/read",
  "/api/connect/connector/update",
  "/api/connect/token-check",
]);

function writeBodyTooLarge(res) {
  res.writeHead(413, { "content-type": "text/plain; charset=utf-8" });
  res.end("body_too_large");
}

/**
 * Send a handler outcome whose body may reflect request or upstream text.
 * The body is JSON by construction in the handlers that use this, and it
 * must never be reinterpreted as HTML: pin the content type here, after
 * any handler-supplied headers, and forbid sniffing.
 */
function writeJsonOutcome(res, outcome) {
  res.writeHead(outcome.status, {
    ...outcome.headers,
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
  });
  res.end(outcome.body);
}

export function handleRelayRequest(req, res) {
  const url = new URL(req.url ?? "/", "http://relay.invalid");
  const proto = req.headers["x-forwarded-proto"] ?? "http";
  const requestHost = `${proto}://${req.headers.host ?? "localhost"}`;
  const origin = req.headers.origin ?? "";

  void (async () => {
    if (url.pathname === "/api/connect/callback") {
      const outcome = handleCallback(req.url ?? "/", requestHost);
      res.writeHead(outcome.status, outcome.headers);
      res.end(outcome.body);
      return;
    }
    if (url.pathname === "/api/github-app/callback") {
      const outcome = handleGithubAppCallback(req.url ?? "/", requestHost);
      res.writeHead(outcome.status, outcome.headers);
      res.end(outcome.body);
      return;
    }
    if (url.pathname === "/api/github-app/convert") {
      if (req.method === "OPTIONS") {
        const outcome = handleGithubAppConvertOptions(origin);
        res.writeHead(outcome.status, outcome.headers);
        res.end(outcome.body);
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
        res.end("POST only.");
        return;
      }
      let body = {};
      try {
        body = await readJsonBody(req);
      } catch (error) {
        if (isPayloadTooLarge(error)) {
          writeBodyTooLarge(res);
          return;
        }
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_json" }));
        return;
      }
      const outcome = await handleGithubAppConvert(body, origin);
      res.writeHead(outcome.status, outcome.headers);
      res.end(outcome.body);
      return;
    }
    if (url.pathname === "/api/github-app/webhook") {
      if (req.method !== "POST") {
        res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
        res.end("POST only.");
        return;
      }
      let rawBody = "";
      let body = {};
      try {
        rawBody = await readRawBody(req);
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch (error) {
        if (isPayloadTooLarge(error)) {
          writeBodyTooLarge(res);
          return;
        }
        body = {};
      }
      const outcome = await handleGithubAppWebhook(body, req.headers, rawBody);
      res.writeHead(outcome.status, outcome.headers);
      res.end(outcome.body);
      return;
    }
    if (
      url.pathname === "/api/github-app/installations" ||
      url.pathname === "/api/github-app/installation-repos" ||
      url.pathname === "/api/github-app/create-repo" ||
      url.pathname === "/api/github-app/lookup" ||
      url.pathname === "/api/github-app/put-contents" ||
      url.pathname === "/api/github-app/webhook-pending"
    ) {
      if (req.method === "OPTIONS") {
        const outcome = handleGithubAppConvertOptions(origin);
        res.writeHead(outcome.status, outcome.headers);
        res.end(outcome.body);
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
        res.end("POST only.");
        return;
      }
      let body = {};
      try {
        body = await readJsonBody(req);
      } catch (error) {
        if (isPayloadTooLarge(error)) {
          writeBodyTooLarge(res);
          return;
        }
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_json" }));
        return;
      }
      const { handleGithubAppCreateRepo, handleGithubAppInstallationRepos } =
        await import("./github-app-repos.mjs");
      const outcome =
        url.pathname === "/api/github-app/lookup"
          ? await handleGithubAppLookup(body, origin)
          : url.pathname === "/api/github-app/put-contents"
            ? await handleGithubAppPutContents(body, origin)
            : url.pathname === "/api/github-app/installation-repos"
              ? await handleGithubAppInstallationRepos(body, origin)
              : url.pathname === "/api/github-app/create-repo"
                ? await handleGithubAppCreateRepo(body, origin)
                : url.pathname === "/api/github-app/webhook-pending"
                  ? await handleGithubAppWebhookPending(body, origin)
                  : await handleGithubAppInstallations(body, origin);
      writeJsonOutcome(res, outcome);
      return;
    }

    if (url.pathname === "/api/git-backup/put") {
      if (req.method === "OPTIONS") {
        const outcome = handleGitBackupPutOptions(origin);
        res.writeHead(outcome.status, outcome.headers);
        res.end(outcome.body);
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
        res.end("POST only.");
        return;
      }
      let body = {};
      try {
        body = await readJsonBody(req);
      } catch (error) {
        if (isPayloadTooLarge(error)) {
          writeBodyTooLarge(res);
          return;
        }
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_json" }));
        return;
      }
      const outcome = await handleGitBackupPut(body, origin);
      writeJsonOutcome(res, outcome);
      return;
    }
    if (MANAGE_PATHS.has(url.pathname)) {
      let body = {};
      if (req.method !== "GET" && req.method !== "OPTIONS") {
        try {
          body = await readJsonBody(req);
        } catch (error) {
          if (isPayloadTooLarge(error)) {
            writeBodyTooLarge(res);
            return;
          }
          res.writeHead(400, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: { code: "invalid_request", message: "Body must be JSON." },
            }),
          );
          return;
        }
      }
      const outcome = await handleManage({
        method: req.method ?? "GET",
        path: url.pathname,
        origin,
        authorization: req.headers.authorization ?? "",
        requestHost,
        body,
      });
      res.writeHead(outcome.status, outcome.headers);
      res.end(outcome.body);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Nothing here but the Connect relay.");
  })().catch((error) => {
    if (isPayloadTooLarge(error)) {
      writeBodyTooLarge(res);
      return;
    }
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end(error instanceof Error ? error.message : "Relay failed.");
  });
}

/** Write-only diagnostic intake. Only the process console can read events. */
export function timelines(now = Date.now) {
  const sessions = new Map();
  function prune() {
    const cutoff = now() - timelineLifetime;
    for (const [id, session] of sessions)
      if (session.created <= cutoff) sessions.delete(id);
  }
  function record(event) {
    if (!validTimelineEvent(event)) return false;
    prune();
    const { session: id, sequence } = event;
    if (!sessions.has(id)) {
      if (sessions.size >= 200) sessions.delete(sessions.keys().next().value);
      sessions.set(id, { created: now(), events: new Map() });
    }
    const { events } = sessions.get(id);
    if (events.has(sequence)) return false;
    events.set(sequence, event);
    return true;
  }
  function list() {
    prune();
    return Array.from(sessions, ([id, { events, created }]) => {
      const rows = [...events.values()];
      return {
        id,
        started: new Date(created).toISOString(),
        events: rows.length,
        errors: rows.filter(
          (e) => e.action === "error" || e.action === "rejection",
        ).length,
        slow: rows.filter((e) => e.action === "slow").length,
        readyMs: events.get(0)?.ready,
      };
    });
  }
  function timeline(id) {
    prune();
    return Array.from(sessions.get(id)?.events.values() ?? []).sort(
      (a, b) => a.elapsed - b.elapsed || a.sequence - b.sequence,
    );
  }
  return { record, list, timeline, prune, clear: () => sessions.clear() };
}

export function intake(origin, store) {
  const app = new URL(origin);
  if (app.protocol !== "https:" || app.origin !== origin)
    throw new Error("Expected an HTTPS Pages origin");
  const server = createServer(
    { requestTimeout: 5000, headersTimeout: 5000 },
    async (req, res) => {
      function finish(status) {
        res.writeHead(status);
        res.end();
      }
      if (req.url !== "/events" || req.headers.origin !== origin)
        return finish(403);
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Cache-Control", "no-store");
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "POST");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        res.setHeader("Access-Control-Max-Age", "600");
        return finish(204);
      }
      if (req.method !== "POST") return finish(405);
      if (req.headers["content-type"] !== "application/json")
        return finish(415);
      const size = Number(req.headers["content-length"]);
      if (!Number.isInteger(size) || size < 1 || size > 512) return finish(413);
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const event = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        return finish(store.record(event) ? 204 : 400);
      } catch {
        return finish(400);
      }
    },
  );
  server.maxConnections = 64;
  return server;
}

export async function replay(events, write, sleep = pause, signal) {
  let previous = 0;
  for (const event of events) {
    await sleep(Math.min(event.elapsed - previous, 2000), undefined, {
      signal,
    });
    if (signal?.aborted) return;
    previous = event.elapsed;
    write(
      `+${event.elapsed}ms  ${event.screen}  ${event.action}${event.ready === undefined ? "" : `  ready ${event.ready}ms`}`,
    );
  }
}

async function runTelemetryRelay(origin) {
  const store = timelines();
  const server = intake(origin, store);
  server.listen(8790, "127.0.0.1", () =>
    console.log(
      "Telemetry relay on 127.0.0.1:8790. Commands: list, replay <id>, quit",
    ),
  );
  const timer = setInterval(store.prune, 30000).unref();
  try {
    await relayCommands(process.stdin, store, console);
  } finally {
    clearInterval(timer);
    server.close();
    server.closeAllConnections();
    store.clear();
  }
}

export async function relayCommands(stream, store, output) {
  const input = createInterface({ input: stream });
  try {
    await readCommands(input, store, output);
  } finally {
    input.close();
    stream.pause();
  }
}

async function readCommands(input, store, output) {
  let playback;
  for await (const line of input) {
    const [command, id] = line.trim().split(/\s+/);
    if (command === "quit") break;
    if (command === "list") output.table(store.list());
    else if (command === "replay" && store.timeline(id).length) {
      playback?.abort();
      playback = new AbortController();
      const { signal } = playback;
      void replay(store.timeline(id), output.log, pause, signal).catch(() => {
        if (!signal.aborted) output.log("Playback interrupted");
      });
    } else output.log("Use list, replay <id>, or quit");
  }
  playback?.abort();
}

if (import.meta.main) {
  if (process.argv[2] === "telemetry") await runTelemetryRelay(process.argv[3]);
  else
    createServer(handleRelayRequest).listen(port, host, () => {
      console.log(`relay on http://${host}:${port}`);
    });
}

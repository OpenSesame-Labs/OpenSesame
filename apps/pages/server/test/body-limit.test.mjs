import assert from "node:assert/strict";
import { once } from "node:events";
import { PassThrough, Readable } from "node:stream";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { githubAppRelayPlugin } from "../../scripts/github-app-relay-plugin.mjs";
import {
  MAX_INBOUND_BODY_BYTES,
  PayloadTooLargeError,
  readRawBody,
} from "../read-body.mjs";
import {
  handleRelayRequest,
  intake,
  relayCommands,
  replay,
  timelines,
} from "../server.mjs";
import { checkHostedReplay, interceptReports } from "./telemetry-browser.mjs";

function response() {
  let resolve = () => {};
  const finished = new Promise((done) => {
    resolve = done;
  });
  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    resolve();
  };
  return {
    statusCode: 0,
    headers: {},
    body: "",
    finished,
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(body) {
      this.body = body ?? "";
      finish();
    },
    setHeader(key, value) {
      this.headers[key] = value;
    },
    writeHead(status, headers) {
      this.statusCode = status;
      Object.assign(this.headers, headers ?? {});
    },
    end(body) {
      if (body !== undefined) this.body = body;
      finish();
    },
  };
}

function streamingRequest(chunks, fields = {}) {
  const req = Readable.from(chunks);
  req.method = fields.method ?? "POST";
  req.url = fields.url ?? "/api/github-app/webhook";
  req.headers = fields.headers ?? {};
  if ("body" in fields) req.body = fields.body;
  return req;
}

describe("readRawBody ceiling", () => {
  it("reads a body at the ceiling and rejects one byte past it", async () => {
    const atLimit = Buffer.alloc(MAX_INBOUND_BODY_BYTES, 0x61);
    const ok = await readRawBody(streamingRequest([atLimit]));
    assert.equal(ok.length, MAX_INBOUND_BODY_BYTES);

    const over = streamingRequest([
      Buffer.alloc(MAX_INBOUND_BODY_BYTES + 1, 0x62),
    ]);
    await assert.rejects(readRawBody(over), PayloadTooLargeError);
    assert.equal(over.destroyed, true);
  });

  it("rejects a buffered string or buffer without keeping it", async () => {
    const huge = "x".repeat(MAX_INBOUND_BODY_BYTES + 1);
    await assert.rejects(
      readRawBody(streamingRequest([], { body: huge })),
      PayloadTooLargeError,
    );
    await assert.rejects(
      readRawBody(streamingRequest([], { body: Buffer.from(huge) })),
      PayloadTooLargeError,
    );
  });

  it("rejects an async iterable that has no event emitter", async () => {
    const req = {
      destroyed: false,
      async *[Symbol.asyncIterator]() {
        yield Buffer.alloc(MAX_INBOUND_BODY_BYTES + 1);
      },
      destroy() {
        this.destroyed = true;
      },
    };
    await assert.rejects(readRawBody(req), PayloadTooLargeError);
    assert.equal(req.destroyed, true);
  });

  it("answers 405 for a webhook GET without reading the body", async () => {
    let read = false;
    const req = new Readable({
      read() {
        read = true;
        this.push(null);
      },
    });
    req.method = "GET";
    req.url = "/api/github-app/webhook";
    req.headers = {};
    const res = response();
    handleRelayRequest(req, res);
    await res.finished;
    assert.equal(res.statusCode, 405);
    assert.equal(read, false);
  });
});

describe("relay answers 413", () => {
  it("answers 413 from the node relay and still reports invalid JSON", async () => {
    const tooLarge = response();
    handleRelayRequest(
      streamingRequest([Buffer.alloc(MAX_INBOUND_BODY_BYTES + 1)], {
        url: "/api/git-backup/put",
      }),
      tooLarge,
    );
    await tooLarge.finished;
    assert.equal(tooLarge.statusCode, 413);
    assert.equal(tooLarge.body, "body_too_large");

    const webhook = response();
    handleRelayRequest(
      streamingRequest([Buffer.alloc(MAX_INBOUND_BODY_BYTES + 8)], {
        url: "/api/github-app/webhook",
      }),
      webhook,
    );
    await webhook.finished;
    assert.equal(webhook.statusCode, 413);

    const invalid = response();
    handleRelayRequest(
      streamingRequest([Buffer.from("{")], { url: "/api/git-backup/put" }),
      invalid,
    );
    await invalid.finished;
    assert.equal(invalid.statusCode, 400);
    assert.equal(JSON.parse(invalid.body).error, "invalid_json");
  });

  it("answers 413 from the dev relay and does not call the webhook handler", async () => {
    let middleware;
    githubAppRelayPlugin().configureServer({
      middlewares: {
        use(fn) {
          middleware = fn;
        },
      },
    });
    const res = response();
    middleware(
      streamingRequest([Buffer.alloc(MAX_INBOUND_BODY_BYTES + 1)], {
        url: "/api/github-app/webhook",
      }),
      res,
      () => {
        throw new Error("oversized webhook must not fall through");
      },
    );
    await res.finished;
    assert.equal(res.statusCode, 413);
    assert.equal(res.body, "body_too_large");

    const invalid = response();
    middleware(
      streamingRequest([Buffer.from("not-json")], {
        url: "/api/git-backup/put",
      }),
      invalid,
      () => {
        throw new Error("git backup must not fall through");
      },
    );
    await invalid.finished;
    assert.equal(invalid.statusCode, 400);
    assert.equal(JSON.parse(invalid.body).error, "invalid_json");
  });
});

const first = {
  session: crypto.randomUUID(),
  sequence: 0,
  action: "start",
  elapsed: 0,
  screen: "vault",
  ready: 700,
};
const last = { ...first, sequence: 2, action: "error", elapsed: 4000 };
delete last.ready;

it("lists and quits while playback is waiting", { timeout: 1000 }, async () => {
  const store = timelines();
  store.record(last);
  const lines = [];
  const input = new PassThrough();
  const commands = relayCommands(input, store, (line) => lines.push(line));
  input.write(`replay ${first.session}\nlist\nquit\n`);
  await commands;
  assert.ok(input.isPaused());
  const [{ started }] = store.list();
  assert.deepEqual(lines, [
    `${first.session}  ${started}  events 1  errors 1  slow 0`,
  ]);
});

it("only accepts the closed event vocabulary and expires timelines", () => {
  let clock = 0;
  const store = timelines(() => clock);
  for (const invalid of [
    null,
    { ...first, url: "private" },
    { ...first, screen: "private" },
    { ...first, session: "private" },
    { ...last, action: "input" },
    { ...last, elapsed: -1 },
  ])
    assert.equal(store.record(invalid), false);
  assert.equal(store.record(first), true);
  assert.equal(store.record(first), false);
  clock = 1800000;
  assert.deepEqual(store.list(), []);
  assert.deepEqual(store.timeline(first.session), []);
});

it("HTTP ingestion is write-only and local playback orders out-of-order events", async (t) => {
  const origin = "https://app.example";
  const store = timelines();
  const server = intake(origin, store);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/events`;
  const headers = { origin, "Content-Type": "application/json" };
  const post = async (event, from = origin) =>
    (
      await fetch(url, {
        method: "POST",
        headers: { ...headers, origin: from },
        body: JSON.stringify(event),
      })
    ).status;
  assert.equal((await fetch(url, { headers })).status, 405);
  assert.equal(
    (await fetch(url, { headers, method: "OPTIONS" })).headers.get(
      "access-control-allow-origin",
    ),
    origin,
  );
  assert.equal(await post(first, "https://other.example"), 403);
  assert.equal(await post({ ...first, extra: "secret" }), 400);
  assert.equal(await post("x".repeat(600)), 413);
  assert.equal(await post(last), 204);
  assert.equal(await post(first), 204);
  assert.equal(
    await post({ ...last, sequence: 1, elapsed: 300, action: "click" }),
    204,
  );
  assert.equal(store.list()[0].errors, 1);
  const lines = [],
    delays = [];
  await replay(
    store.timeline(first.session),
    (line) => lines.push(line),
    (delay) => delays.push(delay),
  );
  assert.deepEqual(delays, [0, 300, 2000]);
  assert.deepEqual(lines, [
    "+0ms  vault  start  ready 700ms",
    "+300ms  vault  click",
    "+4000ms  vault  error",
  ]);
});

if (process.argv.includes("--hosted-browser")) {
  it("starts hosted replay and remembers opt-out across tabs", () =>
    checkHostedReplay(fileURLToPath(new URL("../../dist", import.meta.url))));
}

// Build with the reserved example origin before running the browser check.
if (process.argv.includes("--browser")) {
  const choices = ["dismiss", "untouched", "apply", "recovery", "errors"];
  for (const choice of choices) {
    it(`Pages telemetry respects first-run choice: ${choice}`, async () => {
      const { expect } = await import("../../scripts/lib/patient-expect.mjs");
      const { createHarness } = await import(
        "../../scripts/lib/static-origin-harness.mjs"
      );
      const origin = "https://opensesame-labs.github.io";
      const base = process.env.VITE_BASE ?? "/OpenSesame/";
      const harness = createHarness({
        origin,
        base,
        dist: fileURLToPath(new URL("../../dist", import.meta.url)),
      });
      const browser = await harness.launch();
      const store = timelines();
      try {
        const { page } = await harness.newPage(browser);
        await interceptReports(page, origin, store);
        await page.goto(origin + base, { waitUntil: "networkidle" });
        await expect(page.getByRole("dialog")).toHaveCount(0);
        if (choice === "recovery") {
          const { sealLocalOnly } = await import(
            "../../scripts/lib/pages-journey.mjs"
          );
          await sealLocalOnly(page);
        } else {
          await page
            .getByRole("button", { name: "Try it without saving", exact: true })
            .click();
          await page.locator(".vault").waitFor();
        }
        const reports = page.getByRole("dialog").getByLabel("Report type");
        const share = page.getByRole("checkbox", {
          name: "Share how I use the app",
        });
        await expect(share).toBeVisible();
        await expect(share).not.toBeChecked();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toContainText("https://relay.example");
        assert.deepEqual(store.list(), []);
        if (choice === "recovery") {
          await share.press("Tab");
          await expect(reports).toBeFocused();
          await reports.press("Tab");
          await expect(
            page.getByRole("button", { name: "Apply choice" }),
          ).toBeFocused();
          await page.keyboard.press("Escape");
          await expect(share).not.toBeVisible();
          assert.deepEqual(store.list(), []);
          return;
        }
        await expect(reports).toHaveValue("Errors only");
        if (choice === "apply") await reports.selectOption("Session replay");
        if (choice !== "untouched") await share.press("Space");
        if (choice === "dismiss") await share.press("Escape");
        else
          await page
            .getByRole("button", { name: "Apply choice" })
            .press("Enter");
        await expect(share).not.toBeVisible();
        if (choice === "apply")
          await expect.poll(() => store.list().length).toBeGreaterThan(0);
        await page.keyboard.press("Escape");
        await page.keyboard.press("g");
        await page.keyboard.press("s");
        await page.getByRole("link", { name: "Features", exact: true }).click();
        const section = page.locator("#feature-telemetry");
        const toggle = section.getByRole("switch");
        await expect(toggle).toHaveAccessibleName(
          await section.locator("#feature-telemetry-title").innerText(),
        );
        if (choice === "errors") {
          await expect(toggle).toHaveAttribute("aria-checked", "true");
          assert.deepEqual(store.list(), []);
          await page.evaluate(() => window.dispatchEvent(new Event("error")));
          await expect.poll(() => store.list().length).toBe(1);
          assert.equal(store.list()[0].errors, 1);
          return;
        }
        if (choice !== "apply") {
          await expect(toggle).toHaveAttribute("aria-checked", "false");
          assert.deepEqual(store.list(), []);
          return;
        }
        await expect(toggle).toHaveAttribute("aria-checked", "true");
        assert.ok(store.list().length);
        await toggle.press("Enter");
        await expect(toggle).toHaveAttribute("aria-checked", "false");
        await page.waitForLoadState("networkidle");
        const before = store.list();
        await page.evaluate(() => window.dispatchEvent(new Event("error")));
        await page.waitForLoadState("networkidle");
        assert.deepEqual(store.list(), before);
        await toggle.press("Enter");
        await expect(toggle).toHaveAttribute("aria-checked", "true");
        await expect
          .poll(() => store.list().length)
          .toBeGreaterThan(before.length);
        assert.ok(store.list().every((row) => row.errors === 0));
      } finally {
        await browser.close();
      }
    });
  }
}

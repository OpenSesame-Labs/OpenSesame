import { EventEmitter } from "node:events";
import { expect, test } from "vitest";
import { observeHttpFailures } from "./http-failures.mjs";
import { offlineAppRequests } from "./offline-app-requests.mjs";

const expected = "https://pages.example/app/vault/health";
const browser404 =
  "Failed to load resource: the server responded with a status of 404 (Not Found)";
const accepted = ["EXPECTED-FALLBACK", "EXPECTED-FALLBACK-CONSOLE"];

function browser(fallback, limit) {
  const page = new EventEmitter();
  const frame = {};
  page.mainFrame = () => frame;
  const kinds = [];
  observeHttpFailures(page, (kind) => kinds.push(kind), fallback, limit);
  return {
    kinds,
    navigate() {
      this.response();
      this.console();
    },
    response(url = expected, type = "document", main = true, status = 404) {
      page.emit("response", {
        url: () => url,
        status: () => status,
        request: () => ({
          isNavigationRequest: () => type === "document",
          resourceType: () => type,
          frame: () => (main ? frame : {}),
        }),
      });
    },
    console(url = expected, text = browser404) {
      page.emit("console", {
        type: () => "error",
        text: () => text,
        location: () => ({ url }),
      });
    },
  };
}

test("admits only the observed exact top-level fallback and one corresponding console error", () => {
  const page = browser(expected);
  page.navigate();
  page.console();
  page.response();
  expect(page.kinds).toStrictEqual([
    ...accepted,
    "console-error",
    "HTTP-ERROR",
  ]);
});

test("admits a bounded reload of the same fallback document", () => {
  const page = browser(expected, 2);
  page.navigate();
  page.navigate();
  page.response();
  expect(page.kinds).toStrictEqual([...accepted, ...accepted, "HTTP-ERROR"]);
});

test("without a fallback allowance every404 and console error fails", () => {
  const page = browser();
  page.navigate();
  expect(page.kinds).toStrictEqual(["HTTP-ERROR", "console-error"]);
});

test("rejects asset, unrelated navigation, subframe and server failures", () => {
  const page = browser(expected);
  page.response("https://pages.example/app/missing.js", "script");
  page.response(`${expected}/other`);
  page.response(expected, "document", false);
  page.response(expected, "document", true, 500);
  expect(page.kinds.filter((kind) => kind === "HTTP-ERROR")).toHaveLength(4);
});

test("a404 string alone, wrong console URL, or different error is never sufficient", () => {
  const page = browser(expected);
  page.console();
  page.response();
  page.console(`${expected}/missing.css`);
  page.console(expected, "application failed with404 (Not Found)");
  expect(page.kinds.filter((kind) => kind === "console-error")).toHaveLength(3);
});

const origin = "http://localhost:41911";
const base = "/OpenSesame/";
const graph = `${base}capability-graph.json`;
const refused = "net::ERR_CONNECTION_REFUSED";

function offlineFixture() {
  const policy = offlineAppRequests(origin, base);
  function observe(path, method = "GET", errorText = refused) {
    const request = {
      url: () => new URL(path, origin).href,
      method: () => method,
      failure: () => ({ errorText }),
    };
    policy.observe(request);
    return request;
  }
  return { policy, observe };
}

test("accounts for only owned app GET fallbacks started during intentional offline cold load", () => {
  const { policy, observe } = offlineFixture();
  const before = observe(graph);
  policy.begin();
  expect(policy.expected(before)).toBe(false);
  const settings = `${base}settings/connections/tailscale`;
  for (const path of [settings, `${base}os-runtime-config.json`, graph]) {
    const current = observe(path);
    expect(policy.expected(current)).toBe(true);
    policy.end();
    expect(policy.expected(current)).toBe(false);
    policy.begin();
  }
});

test.each([
  [`https://control.fixture.test${graph}`],
  [`http://localhost:41912${graph}`],
  [`http://user:pass@localhost:41911${graph}`],
  ["/other/capability-graph.json"],
  ["/OpenSesame/assets/missing.js"],
  [`${graph}?unowned=1`],
  [`${graph}#fragment`],
  [graph, "POST"],
  [graph, "GET", "net::ERR_FAILED"],
])("keeps unexpected request failures actionable: %s %s %s", (...args) => {
  const { policy, observe } = offlineFixture();
  policy.begin();
  expect(policy.expected(observe(...args))).toBe(false);
});

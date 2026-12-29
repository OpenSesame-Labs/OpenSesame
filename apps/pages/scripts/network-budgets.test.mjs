import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";
import {
  installNetwork,
  observeNative,
  observeNetwork,
} from "@opensesame/app-core/lib/network-transport.js";
import { expect, it, vi } from "vitest";
import {
  checkMobileBudget,
  mobileBudgets,
  percentile,
} from "./lib/mobile-budgets.mjs";
import {
  checkBudget,
  journeys,
  monitorTransport,
  routedBudgets,
  transfers,
} from "./lib/network-budgets.mjs";
import { captureBrowserApis } from "./lib/network-probes.mjs";

const origin = "https://app.example";
const base = "/OpenSesame/";

it("enforces each transfer and routed journey limit independently", () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const limits = [
      ...Object.entries(transfers),
      ...Object.values(journeys).flatMap((group) =>
        Object.entries(group).map(([name, [max]]) => [name, max]),
      ),
    ];
    for (const [name, limit] of limits) {
      checkBudget(name, limit, limit);
      expect(() => checkBudget(name, limit + 1, limit)).toThrow(
        /exceeded its request budget/,
      );
    }
    expect(() => checkBudget("new flow", 0, undefined)).toThrow(
      /Missing request budget/,
    );
  } finally {
    log.mockRestore();
  }
});

it("rejects omitted or unknown journeys", async () => {
  const budgets = routedBudgets("reset", origin, base);
  expect(() => budgets.finish()).toThrow(/Missing network journeys/);
  await expect(budgets.watch("unknown", {})).rejects.toThrow(
    /Unknown or repeated/,
  );
});

it("rejects a new API call even when asset traffic falls under budget", async () => {
  const budgets = routedBudgets("reset", origin, base);
  const context = Object.assign(new EventEmitter(), {
    pages: () => [],
    addInitScript: vi.fn(),
  });
  await budgets.watch("passwordReset", context);
  for (const [type, path] of [
    ["document", ""],
    ["fetch", "os-runtime-config.json"],
    ["fetch", "poll"],
  ]) {
    context.emit("request", {
      url: () => origin + base + path,
      resourceType: () => type,
      method: () => "GET",
    });
  }
  expect(() => budgets.finish()).toThrow(/unapproved request/);
});

it.each([
  ["overrun", 'checkBudget("lock", 2, 1);', "exceeded its request budget"],
  [
    "bypass",
    `
    const context = Object.assign(new EventEmitter(), {pages: () => [], addInitScript: async () => {}});
    const verify = await monitorTransport(context);
    context.emit("console", {text: () => "network-probe: bypassed fetch"});
    verify();`,
    "Transport bypass",
  ],
])("exits nonzero on a network %s", (_name, scenario, error) => {
  const module = new URL("./lib/network-budgets.mjs", import.meta.url);
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import {EventEmitter} from "node:events";
    import {checkBudget, monitorTransport} from ${JSON.stringify(module.href)};
    ${scenario}
  `,
    ],
    { encoding: "utf8" },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(error);
});

it("rejects sockets from existing pages and later popups", async () => {
  for (const existing of [true, false]) {
    const page = new EventEmitter();
    const context = Object.assign(new EventEmitter(), {
      pages: () => (existing ? [page] : []),
      addInitScript: vi.fn(),
    });
    const check = await monitorTransport(context);
    if (!existing) context.emit("page", page);
    page.emit("websocket");
    expect(check).toThrow(/unexpected socket/);
  }
});

it("detects a saved pre-boot fetch even if a caller swallows the exception", async () => {
  const native = vi.fn(async () => new Response("ok"));
  const window = { fetch: native };
  const error = vi.fn();
  runInNewContext(`(${captureBrowserApis.toString()})()`, {
    window,
    navigator: {},
    console: { error },
  });
  const stale = window.fetch;
  expect(window.checkNetworkInstallation()).toEqual(["fetch"]);
  installNetwork(window, { middleware: [observeNetwork] });
  expect(window.checkNetworkInstallation()).toEqual([]);
  expect(await (await window.fetch("/ok")).text()).toBe("ok");
  expect(error).not.toHaveBeenCalled();
  expect(() => stale("/private")).toThrow("raw fetch outside transport");
  expect(error).toHaveBeenCalledExactlyOnceWith(
    "network-probe: bypassed fetch",
  );
  expect(native).toHaveBeenCalledTimes(1);
});

it("rejects native methods and constructors captured before transport installation", () => {
  const sendBeacon = vi.fn(() => true);
  const navigator = { sendBeacon };
  const window = { fetch: vi.fn(), navigator, Worker: class {} };
  const error = vi.fn();
  runInNewContext(`(${captureBrowserApis.toString()})()`, {
    window,
    navigator,
    console: { error },
  });
  const stale = navigator.sendBeacon.bind(navigator);
  const OldWorker = window.Worker;
  installNetwork(window, { middleware: [observeNetwork], observeNative });
  expect(navigator.sendBeacon("/event")).toBe(true);
  expect(new window.Worker()).toBeInstanceOf(OldWorker);
  expect(error).not.toHaveBeenCalled();
  expect(() => stale("/event")).toThrow("raw sendBeacon");
  expect(() => new OldWorker()).toThrow("raw Worker");
  expect(sendBeacon).toHaveBeenCalledTimes(1);
  expect(error).toHaveBeenCalledTimes(2);
});

it.each([
  ["extra broker fetch", [""], /broker fetches exceeded/],
  ["one reset probe", [""], null],
  ["missing probe", [], /one reset probe/],
  ["duplicate probe", ["", ""], /one reset probe/],
  ["unrelated endpoint", ["poll"], /unapproved request/],
])("checks static journeys with %s", async (scenario, paths, failure) => {
  const budgets = routedBudgets("static", origin, base);
  for (const [name, [, docs]] of Object.entries(journeys.static)) {
    const context = Object.assign(new EventEmitter(), {
      pages: () => [],
      addInitScript: vi.fn(),
    });
    await budgets.watch(name, context);
    const send = (type, path, method = "GET") =>
      context.emit("request", {
        url: () => origin + base + path,
        resourceType: () => type,
        method: () => method,
      });
    for (let i = 0; i < docs; i++) {
      send("document", "");
      send("fetch", "os-runtime-config.json");
    }
    if (name === "broker" && scenario === "extra broker fetch")
      for (let i = docs; i < 64; i++)
        send("fetch", "assets/generated-data/catalog-abcdefgh.json");
    if (name === "syncedBackup")
      for (const path of paths) send("fetch", path, "HEAD");
  }
  if (failure) expect(() => budgets.finish()).toThrow(failure);
  else budgets.finish();
});

it("checks every mobile ceiling and rejects missing samples", () => {
  for (const [name, [goal, limit]] of Object.entries(mobileBudgets)) {
    checkMobileBudget(name, goal, true);
    checkMobileBudget(name, limit);
    expect(() => checkMobileBudget(name, goal + 1, true)).toThrow(
      /over budget/,
    );
    expect(() => checkMobileBudget(name, limit + 1)).toThrow(/over budget/);
    expect(() => checkMobileBudget(name, Number.NaN)).toThrow(/Missing/);
  }
  const samples = [8, 10, 1, 7, 4, 3, 2, 5, 6, 9];
  expect(percentile(samples, 0.9)).toBe(9);
  expect(percentile([12, 2, 7], 0.5)).toBe(7);
  expect(percentile([], 0.5)).toBeUndefined();
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../test-host.js";
import { STALE_BUILD, isChunkLoadFailure } from "./chunk-load.js";

const assets = "https://example.test/OpenSesame/assets";
const importFailure = "Failed to fetch dynamically imported module";

describe("a lazy chunk that cannot be fetched", () => {
  it.each([
    [
      "Chrome",
      new TypeError(
        `${importFailure}: ${assets}/device-identity-carry-Bvwzak28.js`,
      ),
    ],
    [
      "Firefox",
      new TypeError(
        "error loading dynamically imported module: https://example.test/assets/x.js",
      ),
    ],
    ["Safari", new TypeError("Importing a module script failed.")],
    ["a bundler chunk", new Error("Loading chunk 42 failed.")],
    ["a bundler stylesheet", new Error("Loading CSS chunk 7 failed.")],
  ])("is recognised as %s words it", (_browser, caught) => {
    expect(isChunkLoadFailure(caught)).toBe(true);
  });

  it("is not any other failure", () => {
    for (const caught of [
      new Error("Wrong PIN"),
      new Error(""),
      importFailure,
      null,
    ])
      expect(isChunkLoadFailure(caught)).toBe(false);
  });

  it("is told as the page being out of date, with the remedy", () => {
    expect(STALE_BUILD).toMatch(/out of date/);
    expect(STALE_BUILD).toMatch(/Reload/);
    expect(STALE_BUILD).not.toMatch(/https?:/);
  });
});

describe("stale asset reload guard", () => {
  const key = "os-stale-asset-reload";
  const entry = (hash: string) => `${assets}/pages-${hash}.js`;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function installSession(marker?: string) {
    const store = memoryStorage();
    if (marker !== undefined) store.setItem(key, marker);
    vi.stubGlobal("sessionStorage", store);
    return store;
  }

  // A navigation replaces the document but keeps this tab's storage.
  async function navigate(hash = "AbCd1234") {
    vi.resetModules();
    const { staleAssetReload: guard } = await import("./stale-asset-reload.js");
    guard.beginBuild(entry(hash));
    return guard;
  }

  function expectRetry(guard: Awaited<ReturnType<typeof navigate>>) {
    expect(guard.already()).toBe(false);
    expect(guard.mark()).toBe(true);
  }

  it("keeps a retry across the same build and permits a retry on a new build", async () => {
    installSession();
    expectRetry(await navigate());
    expect((await navigate()).already()).toBe(true);
    expectRetry(await navigate("EfGh5678"));
    expect((await navigate()).already()).toBe(true);
  });

  it("bounds retries even when several different builds are served in one tab", async () => {
    installSession();
    for (const hash of ["AAAAAAAA", "BBBBBBBB", "CCCCCCCC", "DDDDDDDD"]) {
      expectRetry(await navigate(hash));
    }
    expect((await navigate("EEEEEEEE")).already()).toBe(true);
  });

  it("preserves a retry recorded by the previous single-build guard", async () => {
    installSession("pages-AbCd1234.js");
    const guard = await navigate();
    expect(guard.already()).toBe(true);
    guard.beginBuild(entry("EfGh5678"));
    expectRetry(guard);
  });

  it("treats a mixed saved array as a legacy marker, not as trusted build names", async () => {
    const raw = '["pages-AbCd1234.js",42]';
    const values = installSession(raw);
    expectRetry(await navigate());
    expect(JSON.parse(values.getItem(key) ?? "null")).toEqual([
      raw,
      "pages-AbCd1234.js",
    ]);
  });

  it("does not claim a reload can be guarded when tab storage is unavailable", async () => {
    installSession().setItem = () => {
      throw new Error("storage unavailable");
    };
    const guard = await navigate();
    expect(guard.mark()).toBe(false);
    expect(guard.already()).toBe(true);
  });
});

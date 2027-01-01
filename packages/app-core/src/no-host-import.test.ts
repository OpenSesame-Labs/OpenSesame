/**
 * Loading the core touches no port (ADR 0133 §3). Every module is imported
 * fresh with no host installed; one that reads a port while it loads — a
 * singleton whose constructor opens storage or a channel — throws here, as
 * it would in the browser before the shell's boot installs the host.
 */
import { readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureHost, env, host } from "./host.js";

import { clearHostForTest, createTestHost } from "./test-host.js";

const here = dirname(fileURLToPath(import.meta.url));
const SKIP =
  /(\.test\.ts|\.fixture\.ts|\.worker\.ts|\.d\.ts)$|\/(__tests__|doubles|test|node|sandbox)\/|\/test-[\w-]+\.ts$/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith(".ts") && !SKIP.test(full) ? [full] : [];
  });
}

beforeEach(() => {
  const installed = host();
  clearHostForTest();
  return () => configureHost(installed);
});

afterEach(() => {
  vi.resetModules();
});

describe("importing the core with no host installed", () => {
  it("loads every module without reading a port", async () => {
    vi.resetModules();
    const failures: string[] = [];
    for (const path of sources(here)) {
      try {
        await import(pathToFileURL(path).href);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes("no host installed"))
          failures.push(relative(here, path));
      }
    }
    expect(failures).toEqual([]);
  }, 120_000);
});

describe("host", () => {
  it("refuses to answer before a host is installed", () => {
    expect(() => host()).toThrow(/no host installed/);
    expect(() => env()).toThrow(/no host installed/);
  });

  it("answers with the installed host's env", () => {
    configureHost(
      createTestHost({ env: { BASE_URL: "/OpenSesame/", DEV: false } }),
    );
    expect(env()).toEqual({ BASE_URL: "/OpenSesame/", DEV: false });
  });

  it("lets a later install replace an earlier one", () => {
    configureHost(createTestHost());
    configureHost(
      createTestHost({ env: { VITE_HOST_API: "https://h.example" } }),
    );
    expect(env().VITE_HOST_API).toBe("https://h.example");
    expect(env().DEV).toBe(true);
  });

  it("is shared with a second copy of this module", async () => {
    configureHost(createTestHost({ env: { BASE_URL: "/copy/" } }));
    vi.resetModules();
    const second = await import("./host.js");
    expect(second.env().BASE_URL).toBe("/copy/");
  });
});

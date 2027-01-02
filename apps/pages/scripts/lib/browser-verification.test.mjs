import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { experiencePackages } from "./experience-packages.mjs";
import { inShard, inTurn, isFirstShard, parseShard } from "./shard.mjs";

const here = import.meta.dirname;
const scripts = join(here, "..");

describe("experience packages", () => {
  const pages = "@opensesame/pages";
  const database = "@opensesame/database";
  it("walks every block when nothing is named", () => {
    for (const value of [undefined, "", " , "])
      expect(experiencePackages(value)(pages)).toBe(true);
  });
  it("walks only the named packages' blocks", () => {
    const reached = experiencePackages(`${pages}, ${database}`);
    expect(reached(pages)).toBe(true);
    expect(reached(database)).toBe(true);
    expect(reached("@opensesame/app-core")).toBe(false);
  });
});

describe("experience browser preflight", () => {
  it("reports a missing explicit build instead of silently skipping browser coverage", () => {
    const entry = join(scripts, "verify-experience.mjs");
    const env = {
      ...process.env,
      EXPERIENCE_PACKAGES: "browser-only",
      OPENSESAME_VERIFY_PAGES: "1",
      PAGES_VERIFY_DIST: "nonexistent-test-build",
    };
    const options = { cwd: here, encoding: "utf8", env };
    const result = spawnSync(process.execPath, [entry], options);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(join(here, "nonexistent-test-build"));
  });
});

describe("tutorial shards", () => {
  const ids = Array.from({ length: 120 }, (_, i) => `area.tutorial-${i}`);
  function partition(items, count, belongs) {
    const shards = Array.from({ length: count }, (_, i) =>
      parseShard(`${i + 1}/${count}`),
    );
    for (const item of items)
      expect(shards.filter((shard) => belongs(item, shard))).toHaveLength(1);
    return shards.map((shard) => items.filter((item) => belongs(item, shard)));
  }
  it("is one whole shard when unset", () => {
    for (const value of [undefined, ""])
      expect(parseShard(value)).toEqual({ index: 1, count: 1 });
    expect(ids.every((id) => inShard(id, parseShard(undefined)))).toBe(true);
  });
  it("reads k/n and refuses anything else", () => {
    expect(parseShard("2/3")).toEqual({ index: 2, count: 3 });
    for (const bad of ["0/3", "4/3", "1", "a/b", "1/0", "1/3/5", " 1/3"])
      expect(() => parseShard(bad), bad).toThrow(/TUTORIALS_SHARD/);
  });
  it("puts every tutorial in exactly one shard, and spreads them", () => {
    for (const held of partition(ids, 3, inShard)) {
      expect(held.length).toBeGreaterThan(20);
      expect(held.length).toBeLessThan(60);
    }
  });
  it("does not move a tutorial when the library grows", () => {
    const shard = parseShard("2/3");
    const belongs = (id) => inShard(id, shard);
    const before = ids.filter(belongs);
    const after = [...ids, "late.one", "late.two"].filter(belongs);
    expect(after.slice(0, before.length)).toEqual(before);
  });
  it("splits a fixed list in turn, each position in exactly one shard", () => {
    const positions = Array.from({ length: 19 }, (_, i) => i);
    const [first, second] = partition(positions, 2, inTurn);
    expect(first).toHaveLength(10);
    expect(second).toHaveLength(9);
  });
  it("names the variable in the error", () => {
    const invalid = () => parseShard("9/3", "EXPERIENCE_SHARD");
    expect(invalid).toThrow(/EXPERIENCE_SHARD/);
  });
  it("names the first shard as the one that also runs the non-tutorial passes", () => {
    expect(isFirstShard(parseShard("1/3"))).toBe(true);
    expect(isFirstShard(parseShard("2/3"))).toBe(false);
    expect(isFirstShard(parseShard(undefined))).toBe(true);
  });
});

describe("expect timeout", () => {
  async function timeout(value) {
    vi.resetModules();
    vi.stubEnv("PAGES_EXPECT_TIMEOUT_MS", value);
    return (await import("./expect-timeout.mjs")).EXPECT_TIMEOUT_MS;
  }
  afterEach(() => vi.unstubAllEnvs());
  it("is thirty seconds unless a local run shortens it", async () => {
    expect(await timeout(undefined)).toBe(30_000);
    expect(await timeout("2500")).toBe(2500);
  });
  it("ignores a value that is not a positive number", async () => {
    for (const bad of ["", "abc", "0", "-5"])
      expect(await timeout(bad), bad).toBe(30_000);
  });
});

const IMPORT = /(?:from\s*|import\s*\(\s*|import\s+)["']([^"']+)["']/g;

// Set iteration visits newly discovered imports once, including cycles.
function missingTimeout(entry) {
  const files = new Set([entry]);
  let usesExpect = false;
  for (const file of files) {
    let text;
    try {
      text = readFileSync(join(scripts, file), "utf8");
    } catch {
      continue;
    }
    usesExpect ||= /@playwright\/test/.test(text) && /\bexpect\b/.test(text);
    for (const [, spec] of text.matchAll(IMPORT)) {
      if (spec.startsWith(".")) files.add(join(dirname(file), spec));
    }
  }
  return usesExpect && !files.has(join("lib", "expect-timeout.mjs"));
}

describe("every verify script that asserts with Playwright", () => {
  it("is under the one expect timeout", () => {
    const entries = readdirSync(scripts).filter((name) =>
      /^verify-.*(?<!\.test)\.mjs$/.test(name),
    );
    expect(entries.filter(missingTimeout)).toEqual([]);
  });
});

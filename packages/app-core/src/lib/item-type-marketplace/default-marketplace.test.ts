/**
 * Ours is the marketplace every device starts with, so it is held to what a
 * device will check when it reads it: the index parses, every pin matches the
 * committed bytes, every definition parses as a community type, and nothing
 * in it collides with a built-in or with itself. Re-pin after an edit with
 * `node scripts/release/pin-marketplace.mjs`.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonObject } from "@opensesame/os-domain";
import { builtinRegistry, parseDefinition } from "@opensesame/vault-item-types";
import { describe, expect, it } from "vitest";
import {
  MAX_INDEXED_TYPES,
  parseMarketplaceIndex,
} from "./marketplace-index.js";
import { INDEX_PATH } from "./source.js";

const repo = fileURLToPath(new URL("../../../../../", import.meta.url));
const read = (path: string) => readFileSync(join(repo, path), "utf8");

describe("the default marketplace", () => {
  const parsed = parseMarketplaceIndex(read(INDEX_PATH));
  if (!parsed.ok) throw new Error(parsed.message);
  const { itemTypes } = parsed.index;

  it("lists at least one type, every one pinned", () => {
    expect(itemTypes.length).toBeGreaterThan(0);
    for (const entry of itemTypes) expect(entry.sha256).not.toBeNull();
  });

  for (const { path, sha256 } of itemTypes) {
    it(`${path} matches its pin and parses as a community type`, () => {
      const text = read(path);
      expect(createHash("sha256").update(text).digest("hex")).toBe(sha256);
      const definition = parseDefinition(text, "community");
      expect(definition.ok ? [] : definition.errors).toEqual([]);
    });
  }

  it("installs whole beside the built-ins, with no id or extension clash", () => {
    const registry = builtinRegistry();
    for (const entry of itemTypes) {
      const outcome = registry.install(read(entry.path), "vault");
      expect(outcome.ok ? [] : outcome.errors).toEqual([]);
    }
  });
});

describe("parseMarketplaceIndex", () => {
  const pin = "a".repeat(64);
  const entry = { path: "types/vehicle.json", sha256: pin };
  const manifest = {
    apiVersion: "opensesame.dev/v1alpha1",
    kind: "Marketplace",
    metadata: { name: "Types" },
    spec: { itemTypes: [entry] },
  };
  const index = (overrides: JsonObject = {}) =>
    JSON.stringify({ ...manifest, ...overrides });
  const withTypes = (
    ...itemTypes: { path: string; sha256?: string; url?: string }[]
  ) => index({ spec: { itemTypes } });
  const withPath = (path: string) => withTypes({ path });
  const tooMany = Array.from({ length: MAX_INDEXED_TYPES + 1 }, (_, i) => ({
    path: `t${i}.json`,
  }));

  it("reads names and pinned paths", () => {
    expect(parseMarketplaceIndex(index())).toEqual({
      ok: true,
      index: { name: "Types", description: "", itemTypes: [entry] },
    });
  });

  it("tolerates what else a marketplace lists beside item types", () => {
    const spec = { itemTypes: [], connectors: [{ path: "c.json" }] };
    expect(parseMarketplaceIndex(index({ spec })).ok).toBe(true);
  });

  it.each([
    ["an unknown envelope key", index({ extra: 1 })],
    ["another kind", index({ kind: "VaultItemType" })],
    ["another apiVersion", index({ apiVersion: "v2" })],
    ["a nameless marketplace", index({ metadata: {} })],
    [
      "an unknown metadata key",
      index({ metadata: { name: "x", url: "https://e" } }),
    ],
    ["an absolute URL", withPath("https://evil.example/a.json")],
    ["a parent segment", withPath("../a.json")],
    ["a leading slash", withPath("/a.json")],
    ["a non-JSON path", withPath("a.js")],
    ["an unknown entry key", withTypes({ path: "a.json", url: "x" })],
    [
      "an uppercase pin",
      withTypes({ path: "a.json", sha256: pin.toUpperCase() }),
    ],
    ["a path listed twice", withTypes({ path: "a.json" }, { path: "a.json" })],
    ["too many entries", withTypes(...tooMany)],
    ["not JSON", "{"],
    ["an oversized index", " ".repeat(70_000)],
  ])("refuses %s", (_name, text) => {
    expect(parseMarketplaceIndex(text).ok).toBe(false);
  });
});

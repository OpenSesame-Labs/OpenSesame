import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  OPERATION_CAPABILITY,
  capabilitiesWithOperations,
  operationsForCapabilities,
} from "./capability-map.js";
import { CAPABILITIES } from "./index.js";

import { pwaSummaries } from "./pwa-summaries.js";

/** Mirrors `isCapabilityId` in @opensesame/capability-composition (kept pure here). */
const CAPABILITY_ID = /^[a-z][a-z0-9]*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/;

const operations = Object.keys(OPERATION_CAPABILITY);
const surfaced = CAPABILITIES.filter(
  (capability) =>
    capability.surfaces.pwa !== null || capability.surfaces.webmcp !== null,
);

describe("operation → product capability map", () => {
  it("covers every registry operation with a pwa or webmcp surface", () => {
    const missing = surfaced
      .map((capability) => capability.id)
      .filter((id) => !(id in OPERATION_CAPABILITY));
    expect(missing).toEqual([]);
  });

  for (const [name, entries] of [
    ["names no operation the registry does not have", CAPABILITIES],
    [
      "maps only operations that actually reach a pwa or webmcp surface",
      surfaced,
    ],
  ] as const) {
    it(name, () => {
      const ids = new Set(entries.map((entry) => entry.id));
      expect(operations.filter((id) => !ids.has(id))).toEqual([]);
    });
  }

  it("every value is a syntactically valid product capability id", () => {
    for (const [operation, capability] of Object.entries(
      OPERATION_CAPABILITY,
    )) {
      expect(capability, `${operation} → ${capability}`).toMatch(CAPABILITY_ID);
      expect(capability.length).toBeLessThanOrEqual(64);
    }
  });

  it("is frozen data", () => {
    expect(Object.isFrozen(OPERATION_CAPABILITY)).toBe(true);
  });
});

describe("operationsForCapabilities", () => {
  it("returns the sorted operations owned by the given capabilities", () => {
    const ops = operationsForCapabilities(["wallet.spending"]);
    expect(ops).toEqual([...ops].sort());
    expect(ops).toContain("wallet.payment.propose");
    expect(ops.every((op) => op.startsWith("wallet."))).toBe(true);
  });

  it("never widens for unknown ids", () => {
    expect(operationsForCapabilities(["nope.nothing"])).toEqual([]);
    expect(operationsForCapabilities([])).toEqual([]);
  });

  it("partitions the map: the union over all owners is the whole key set", () => {
    const all = operationsForCapabilities(capabilitiesWithOperations());
    expect(all).toEqual([...operations].sort());
  });
});

describe("pwa-summaries.json (ADR 0139: one definition, every target)", () => {
  it("is exactly the page-reachable projection of CAPABILITIES", () => {
    const committed: unknown = JSON.parse(
      readFileSync(new URL("../pwa-summaries.json", import.meta.url), "utf8"),
    );
    expect(committed).toEqual(pwaSummaries(CAPABILITIES));
  });

  it("carries no surface map or exclusion beyond the page's own surface", () => {
    for (const summary of pwaSummaries(CAPABILITIES)) {
      expect(Object.keys(summary).sort()).toEqual([
        "id",
        "plane",
        "surfaces",
        "title",
      ]);
      expect(Object.keys(summary.surfaces)).toEqual(["pwa"]);
    }
  });

  it("drops every capability a page cannot reach", () => {
    const ids = new Set(pwaSummaries(CAPABILITIES).map((s) => s.id));
    for (const capability of CAPABILITIES) {
      expect(ids.has(capability.id)).toBe(capability.surfaces.pwa !== null);
    }
  });
});

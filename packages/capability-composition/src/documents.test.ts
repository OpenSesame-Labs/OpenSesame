import {
  type JsonObject,
  type JsonValue,
  isJsonObject,
} from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import type { ParseResult } from "./diagnostics.js";
import { parseInstancePolicy, parseWorkspaceRestriction } from "./documents.js";
import {
  FIXTURE_INSTALLATION,
  FIXTURE_POLICIES,
  fixtureResolveInput,
} from "./fixtures.js";
import { resolveComposition } from "./resolve.js";

/** A document as a plain JSON object, the way it arrives at the boundary. */
function json<T>(value: T): JsonObject {
  const parsed: JsonValue = JSON.parse(JSON.stringify(value));
  if (!isJsonObject(parsed)) throw new Error("fixture is not an object");
  return parsed;
}

type Parser<T> = (input: JsonObject) => ParseResult<T>;

function roundTrip<T>(parse: Parser<T>, fixture: T) {
  const result = parse(json(fixture));
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.value).toEqual(fixture);
}

function diagnostics<T>(result: ParseResult<T>) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.diagnostics;
}

function rejectionChecks<T>(parse: Parser<T>, fixture: T) {
  const check = <P extends JsonObject>(
    patch: P,
    expected: { path: string } | { code: string },
  ) => {
    const found = diagnostics(parse({ ...json(fixture), ...patch }));
    expect(found).toContainEqual(expect.objectContaining(expected));
  };
  return check;
}

const { family, managedProhibited } = FIXTURE_POLICIES;
const conflict = (path: string) =>
  expect.objectContaining({ code: "CONFLICTING_SETS", path });

describe("parseInstancePolicy", () => {
  const reject = rejectionChecks(parseInstancePolicy, family);
  it("round-trips the fixture policies", () => {
    roundTrip(parseInstancePolicy, family);
    roundTrip(parseInstancePolicy, managedProhibited);
  });

  it("MODEL-02: an id in two of required/optional/prohibited fails with the later path", () => {
    const capabilities = {
      default: "deny",
      required: ["identity.federation"],
      optional: ["connectors.external", "identity.federation"],
      prohibited: ["connectors.external"],
    };
    const result = parseInstancePolicy(json({ ...family, capabilities }));
    expect(diagnostics(result)).toEqual(
      expect.arrayContaining([
        conflict("capabilities.optional[1]"),
        conflict("capabilities.prohibited[0]"),
      ]),
    );
  });

  it("rejects a non-deny default, a foreign updates block, and unknown fields", () => {
    const capabilities = json({ ...family.capabilities, default: "allow" });
    reject({ capabilities }, { path: "capabilities.default" });
    const updates = { ...family.updates, unknownCapabilities: "allow" };
    reject({ updates }, { path: "updates.unknownCapabilities" });
    reject(
      { updates: { ...family.updates, extra: 1 } },
      { code: "UNKNOWN_FIELD" },
    );
    reject({ telemetry: true }, { path: "telemetry" });
    const network = {
      externalServices: "allow",
      allowedServiceOrigins: ["https://a", "https://a"],
    };
    reject({ network }, { code: "DUPLICATE_ID" });
  });

  it("bounds ids, revisions and list sizes", () => {
    for (const revision of ["", "r".repeat(65)])
      reject({ revision }, { path: "revision" });
    reject({ instanceId: "bad id" }, { code: "INVALID_ID" });
    const lists = (optional: string[]) => ({
      capabilities: { default: "deny", required: [], optional, prohibited: [] },
    });
    const tooMany = Array.from({ length: 257 }, (_, i) => `a.c${i}`);
    reject(lists(tooMany), { code: "TOO_MANY_ITEMS" });
    reject(lists(["a.b", "a.b"]), { path: "capabilities.optional[1]" });
  });
});

const NO_IDS: string[] = [];

describe("parseWorkspaceRestriction", () => {
  const base = {
    schemaVersion: 1 as const,
    kind: "WorkspaceCapabilityRestriction" as const,
    instanceId: "fixture-family",
    vaultId: "tomb-1",
    revision: "w1",
    prohibited: NO_IDS,
  };

  it("MODEL-03: preserves allow: null and allow: [] as distinct values", () => {
    const inherit = parseWorkspaceRestriction({ ...base, allow: null });
    const none = parseWorkspaceRestriction({ ...base, allow: [] });
    expect(inherit.ok && inherit.value.allow).toBeNull();
    expect(none.ok && none.value.allow).toEqual([]);
    expect(parseWorkspaceRestriction(base).ok).toBe(false);
  });

  it("MODEL-03: allow: null inherits the ceiling; allow: [] permits no optional capability", () => {
    const input = fixtureResolveInput({
      instancePolicy: family,
      provenance: "same-origin-deployment",
      installation: FIXTURE_INSTALLATION,
      vaultId: "tomb-1",
    });
    const resolve = (allow: string[] | null) =>
      resolveComposition({ ...input, workspace: { ...base, allow } });
    const inherited = resolve(null).capabilities["connectors.external"];
    const none = resolve([]);
    const denied = none.capabilities["connectors.external"];
    expect(inherited?.permitted).toBe(true);
    expect(inherited?.reasons).toEqual(["CONSENT_REQUIRED"]);
    expect(denied?.permitted).toBe(false);
    expect(denied?.reasons).toContain("DENIED_BY_WORKSPACE");
    expect(none.approvedCapabilities).toEqual([
      "settings.core",
      "vault.passwords",
    ]);
  });

  it("rejects an id in both allow and prohibited", () => {
    const result = parseWorkspaceRestriction({
      ...base,
      allow: ["a.b"],
      prohibited: ["a.b"],
    });
    expect(diagnostics(result)).toEqual([conflict("prohibited[0]")]);
  });
});

import { describe, expect, it } from "vitest";
import { buildCatalog, validateCatalog } from "./catalog.js";
import { MAX_DESCRIPTOR_LIST } from "./catalog-fields.js";
import { FIXTURE_CATALOG, fixtureDescriptor as cap } from "./fixtures.js";
import {
  isCapabilityId,
  isModuleId,
  isOpaqueId,
  moduleCapability,
  sortIds,
} from "./ids.js";
import type { CapabilityCatalog, CapabilityDescriptor } from "./types.js";

type Declared = Omit<CapabilityDescriptor, "exposureDigest">;

function diagnostics(catalog: CapabilityCatalog) {
  const result = validateCatalog(catalog);
  return result.ok ? [] : result.diagnostics;
}

function codesOf(catalog: CapabilityCatalog) {
  return diagnostics(catalog).map((d) => d.code);
}

function errors(...descriptors: Declared[]) {
  return codesOf(buildCatalog(descriptors, 1));
}

describe("validateCatalog", () => {
  it("accepts the fixture catalog", () => {
    expect(validateCatalog(FIXTURE_CATALOG)).toEqual({ ok: true });
  });

  it("MODEL-06: rejects an unknown dependency", () => {
    expect(errors(cap("a.b", { dependencies: ["a.missing"] }))).toContain(
      "UNKNOWN_CAPABILITY",
    );
  });

  it("MODEL-06: rejects a dependency cycle, including through an alternative", () => {
    const back = cap("a.c", { dependencies: ["a.b"] });
    const direct = cap("a.b", { dependencies: ["a.c"] });
    const viaSlot = cap("a.b", {
      alternatives: [{ slot: "t", oneOf: ["a.c"] }],
    });
    const self = cap("a.b", { dependencies: ["a.b"] });
    for (const cycle of [[direct, back], [viaSlot, back], [self]])
      expect(errors(...cycle)).toContain("DEPENDENCY_CYCLE");
  });

  it("MODEL-06: rejects a dependency chain deeper than 16 and accepts one of 16", () => {
    const chain = (n: number): Declared[] =>
      Array.from({ length: n + 1 }, (_, i) =>
        cap(`a.c${i}`, { dependencies: i === 0 ? [] : [`a.c${i - 1}`] }),
      );
    expect(validateCatalog(buildCatalog(chain(16), 1))).toEqual({ ok: true });
    expect(errors(...chain(17))).toContain("DEPENDENCY_DEPTH");
  });

  it("MODEL-06: rejects a duplicate id, an oversized catalog, and a bad module prefix boundedly", () => {
    expect(errors(cap("a.b"), cap("a.b"))).toContain("DUPLICATE_ID");
    const many = Array.from({ length: 257 }, (_, i) => cap(`a.c${i}`));
    expect(errors(...many)).toEqual(["CATALOG_TOO_LARGE"]);
    expect(errors(cap("a.b", { moduleIds: ["a.c/runtime"] }))).toContain(
      "INVALID_ID",
    );
  });

  it("rejects core depending on optional, bad text bounds, and slot problems", () => {
    const core = cap("a.core", { tier: "core", dependencies: ["a.opt"] });
    expect(errors(core, cap("a.opt"))).toContain("CORE_DEPENDS_ON_OPTIONAL");
    for (const field of [
      { title: "x".repeat(81) },
      { summary: "x".repeat(401) },
    ]) {
      expect(errors(cap("a.b", field))).toContain("INVALID_LENGTH");
    }
    const codes = errors(
      cap("a.b", {
        alternatives: [
          { slot: "t", oneOf: ["a.c"] },
          { slot: "t", oneOf: [] },
        ],
      }),
      cap("a.c"),
    );
    expect(codes).toContain("INVALID_ID");
    expect(codes).toContain("INVALID_VALUE");
  });

  it("rejects a stored exposure digest that disagrees with the declaration", () => {
    const tampered = withFirst((d) => ({
      ...d,
      dependencies: ["settings.core"],
    }));
    expect(codesOf(tampered)).toContain("INVALID_DIGEST");
  });
});

function codesAt(catalog: CapabilityCatalog): string[] {
  return diagnostics(catalog).map((d) => `${d.code} ${d.path}`);
}

const [first, ...rest] = FIXTURE_CATALOG.capabilities;
if (!first) throw new Error("fixture catalog is empty");

function operationIds(length: number) {
  return Array.from({ length }, (_, i) => `pages.op-${i}`);
}

const withFirst = (
  over: (d: CapabilityDescriptor) => CapabilityDescriptor,
) => ({
  ...FIXTURE_CATALOG,
  capabilities: [over(first), ...rest],
});

describe("descriptor fields", () => {
  it("the fixture catalog declares only known fields, within bounds", () => {
    expect(validateCatalog(FIXTURE_CATALOG)).toEqual({ ok: true });
  });

  it("a misspelt field is UNKNOWN_FIELD, not silently dropped", () => {
    const misspelt = withFirst((d) => ({
      ...d,
      ...{ requiresDocumentReloud: true },
    }));
    expect(codesAt(misspelt)).toContain(
      "UNKNOWN_FIELD capabilities[0].requiresDocumentReloud",
    );
  });

  it("a list past its bound is TOO_MANY_ITEMS, each field named", () => {
    const long = operationIds(MAX_DESCRIPTOR_LIST + 1);
    const { exposureDigest: _digest, ...declared } = first;
    const catalog = buildCatalog(
      [
        {
          ...declared,
          operationIds: long,
          alternatives: [{ slot: "via", oneOf: long }],
        },
      ],
      1,
    );
    const codes = codesAt(catalog);
    expect(codes).toContain("TOO_MANY_ITEMS capabilities[0].operationIds");
    expect(codes).toContain(
      "TOO_MANY_ITEMS capabilities[0].alternatives[0].oneOf",
    );
  });

  it("a list at its bound is accepted", () => {
    const atBound = withFirst((d) => ({
      ...d,
      operationIds: operationIds(MAX_DESCRIPTOR_LIST),
    }));
    expect(codesAt(atBound).filter((c) => c.startsWith("TOO_MANY"))).toEqual(
      [],
    );
  });
});

describe("identifier syntax", () => {
  it("accepts well-formed capability ids and rejects the rest", () => {
    expect(isCapabilityId("vault.passwords")).toBe(true);
    expect(isCapabilityId("enterprise.ca-administration")).toBe(true);
    expect(isCapabilityId("a.b.c-d")).toBe(true);
    for (const id of [
      "Vault.passwords",
      "vault",
      "vault.",
      "vault.-x",
      "vault..x",
    ])
      expect(isCapabilityId(id), id).toBe(false);
    expect(isCapabilityId(`v.${"a".repeat(63)}`)).toBe(false);
  });

  it("accepts module ids of the form <capability>/<unit>", () => {
    expect(isModuleId("connectors.external/section")).toBe(true);
    expect(isModuleId("agents.webmcp/runtime")).toBe(true);
    for (const suffix of ["", "/", "/Runtime"])
      expect(isModuleId("agents.webmcp" + suffix)).toBe(false);
    expect(isModuleId("/runtime")).toBe(false);
    expect(moduleCapability("agents.webmcp/runtime")).toBe("agents.webmcp");
    expect(moduleCapability("nope")).toBeNull();
  });

  it("bounds opaque ids to 1–128 characters of [A-Za-z0-9._:-]", () => {
    expect(isOpaqueId("inst_01:abc.def-x")).toBe(true);
    expect(isOpaqueId("inst/01")).toBe(false);
    expect(isOpaqueId("")).toBe(false);
    expect(isOpaqueId("a".repeat(128))).toBe(true);
    expect(isOpaqueId("a".repeat(129))).toBe(false);
    expect(isOpaqueId("has space")).toBe(false);
  });

  it("starts an opaque id with a letter or digit, so no id is a path step or a flag", () => {
    for (const id of ["0vault", "prj_4f2a"])
      expect(isOpaqueId(id), id).toBe(true);
    for (const id of ["..", ".", ".hidden", "-rf", ":scope", "_x"]) {
      expect(isOpaqueId(id), id).toBe(false);
    }
  });

  it("sorts ids uniquely and locale-free", () => {
    expect(sortIds(["b.x", "a.y", "b.x", "a.b"])).toEqual([
      "a.b",
      "a.y",
      "b.x",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { buildCatalog, validateCatalog } from "./catalog.js";
import { MAX_DESCRIPTOR_LIST } from "./catalog-fields.js";
import { FIXTURE_CATALOG, fixtureDescriptor as cap } from "./fixtures.js";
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
    expect(errors(direct, back)).toContain("DEPENDENCY_CYCLE");
    expect(errors(viaSlot, back)).toContain("DEPENDENCY_CYCLE");
    expect(errors(cap("a.b", { dependencies: ["a.b"] }))).toContain(
      "DEPENDENCY_CYCLE",
    );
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

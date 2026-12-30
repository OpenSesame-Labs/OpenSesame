import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type BoundaryValue, isJsonObject } from "../json.js";
import { canonicalize as nodeCanonicalize } from "./digest.js";
import {
  canonicalize as browserCanonicalize,
  digestManifest,
  sha256Hex,
} from "./digest-browser.js";

const nodeDigest = (value: string | Uint8Array) =>
  `sha256:${createHash("sha256").update(value).digest("hex")}`;
const members = (...entries: [PropertyKey, BoundaryValue][]) =>
  new Map(entries);

describe("browser digest interoperability", () => {
  it.each([
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ])("matches published SHA-256 vectors for %j", (input, digest) => {
    expect(sha256Hex(input ?? "")).toBe(`sha256:${digest}`);
  });

  it.each([1, 55, 56, 63, 64, 65, 127, 128, 129, 4097])(
    "matches the platform oracle across padding boundaries (%i bytes)",
    (length) => {
      const bytes = Uint8Array.from({ length }, (_, index) => index % 251);
      expect(sha256Hex(bytes)).toBe(nodeDigest(bytes));
    },
  );

  it("hashes Unicode as UTF-8 without normalizing distinct strings", () => {
    const value = "fixture 🔐 café";
    expect(sha256Hex(value)).toBe(nodeDigest(value));
    expect(sha256Hex("é")).not.toBe(sha256Hex("e\u0301"));
  });

  it("matches Node canonicalization for supported structured values", () => {
    class Amount {
      toJSON() {
        return { currency: "USD", amount: 7 };
      }
    }
    const values: BoundaryValue[] = [
      null,
      true,
      7,
      "fixture",
      new Date("2026-01-02T03:04:05Z"),
      new Map([
        ["z", 2],
        ["a", 1],
      ]),
      new Amount(),
      { z: [3, { b: 2, a: 1 }], a: null },
    ];
    for (const value of values)
      expect(browserCanonicalize(value)).toBe(nodeCanonicalize(value));
    expect(browserCanonicalize({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    expect(browserCanonicalize([1, 2])).not.toBe(browserCanonicalize([2, 1]));
  });

  it("binds prototype-named JSON members rather than silently omitting them", () => {
    const value: BoundaryValue = JSON.parse(
      '{"b":1,"__proto__":{"x":1},"constructor":{"prototype":{"y":2}},"a":2}',
    );
    if (!isJsonObject(value)) throw new Error("Fixture must be an object");
    expect(browserCanonicalize(value)).toBe(nodeCanonicalize(value));
    expect(digestManifest(value)).not.toBe(
      digestManifest({ b: 1, constructor: { prototype: { y: 2 } }, a: 2 }),
    );
    expect(Object.hasOwn({}, "x")).toBe(false);
  });

  it("binds nested manifest content while ignoring object insertion order", () => {
    const first = { z: [{ b: 2, a: 1 }], a: "fixture" };
    const reordered = { a: "fixture", z: [{ a: 1, b: 2 }] };
    expect(digestManifest(first)).toBe(digestManifest(reordered));
    expect(digestManifest(first)).not.toBe(
      digestManifest({ ...first, a: "changed" }),
    );
    expect(digestManifest(first)).toBe(nodeDigest(nodeCanonicalize(first)));
  });
});

describe("the browser canonicalizer", () => {
  it("keeps an own __proto__ member, as the node one does", () => {
    // JSON.parse makes `__proto__` an ordinary own key; assigning it would call
    // the prototype setter and silently drop it from the text, so a field a
    // person is shown could be a field nothing hashes.
    const value = JSON.parse('{"b":1,"__proto__":{"x":1},"a":2}');
    expect(browserCanonicalize(value)).toBe(
      '{"__proto__":{"x":1},"a":2,"b":1}',
    );
    expect(browserCanonicalize(value)).toBe(nodeCanonicalize(value));
  });

  it("agrees with the node one on ordinary input", () => {
    const value = { z: [3, { y: 1, x: 2 }], a: "text", m: null };
    expect(browserCanonicalize(value)).toBe(nodeCanonicalize(value));
  });
});

describe.each([
  { name: "Node", canonicalize: nodeCanonicalize },
  { name: "browser", canonicalize: browserCanonicalize },
])("$name Map canonicalization", ({ canonicalize }) => {
  it("preserves prototype-named own members without changing the input", () => {
    const map = members(
      ["constructor", { prototype: { tag: "public" } }],
      ["__proto__", { sentinel: 7 }],
    );
    expect(canonicalize(map)).toBe(
      '{"__proto__":{"sentinel":7},"constructor":{"prototype":{"tag":"public"}}}',
    );
    expect(canonicalize(map)).not.toBe(
      canonicalize(
        new Map([["constructor", { prototype: { tag: "public" } }]]),
      ),
    );
    expect(map.size).toBe(2);
    expect(map.get("__proto__")).toEqual({ sentinel: 7 });
  });

  it("retains prototype-named members in nested Maps", () => {
    const map = new Map([["__proto__", { z: 2, a: 1 }]]);
    expect(canonicalize({ nested: map })).toBe(
      '{"nested":{"__proto__":{"a":1,"z":2}}}',
    );
  });

  it("preserves existing numeric-key and insertion-order compatibility", () => {
    const first = members(["b", 2], [10, "ten"], ["a", 1]);
    const second = members(["a", 1], [10, "ten"], ["b", 2]);
    expect(canonicalize(first)).toBe('{"10":"ten","a":1,"b":2}');
    expect(canonicalize(second)).toBe(canonicalize(first));
  });

  it.each([
    { name: "number and string", keys: [1, "1"] },
    { name: "distinct symbols", keys: [Symbol("fixture"), Symbol("fixture")] },
  ] as const)("rejects ambiguous converted keys: $name", ({ keys: [a, b] }) => {
    const map = members([a, 7], [b, 8]);
    expect(() => canonicalize(map)).toThrow("Ambiguous Map key.");
    expect(map.size).toBe(2);
  });
});

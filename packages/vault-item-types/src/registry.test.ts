import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_TYPE_IDS,
  LEGACY_TYPE_IDS,
  builtinDefinitions,
  builtinRegistry,
} from "./builtin.js";
import { FIELD_TYPES } from "./catalogue.js";
import { BUILTIN_DEFINITION_JSON } from "./definitions.generated.js";
import { importPackText, packEntries } from "./packs.js";
import { ItemTypeRegistry, directoryOf } from "./registry.js";
import { communityDefinition } from "./registry.test-support.js";
import { subtitleFor } from "./values.js";

describe("directoryOf", () => {
  it("slugifies plurals and trims edge hyphens, even adversarial ones", () => {
    expect(directoryOf("---Foo Bars---", "fallback")).toBe("foo-bars");
    expect(directoryOf("!".repeat(200_000), "fallback")).toBe("fallback");
    expect(directoryOf(`-${"!".repeat(200_000)}x`, "fallback")).toBe("x");
  });
});

describe("the built-in corpus", () => {
  it("parses every shipped definition", () => {
    expect(builtinDefinitions()).toHaveLength(BUILTIN_TYPE_IDS.length);
  });

  it("still ships every kind that predates the registry", () => {
    for (const id of LEGACY_TYPE_IDS) {
      expect(BUILTIN_TYPE_IDS).toContain(id);
    }
  });

  it("gives every type a distinct VFS extension", () => {
    const extensions = builtinDefinitions().map((d) => d.spec.extension);
    expect(new Set(extensions).size).toBe(extensions.length);
  });

  it("names a ceremony handler only where the platform implements one", () => {
    const handlers = builtinDefinitions()
      .filter((d) => d.spec.handler !== undefined)
      .map((d) => d.metadata.id)
      .sort();
    expect(handlers).toEqual([
      "account",
      "certificate",
      "drop",
      "passkey",
      "secret",
    ]);
  });

  it("keeps concealed fields out of every preview surface", () => {
    for (const definition of builtinDefinitions()) {
      const byId = new Map(
        definition.spec.sections.flatMap((s) => s.fields).map((f) => [f.id, f]),
      );
      for (const id of [
        ...definition.spec.subtitle,
        ...definition.spec.search,
      ]) {
        const field = byId.get(id);
        expect(field).toBeDefined();
        if (field === undefined) continue;
        expect(FIELD_TYPES[field.type].concealed).toBe(false);
      }
    }
  });

  it("keeps the generated modules in step with the JSON corpus", async () => {
    // The JSON files are the corpus `crates/vault-item-types` embeds too, so
    // editing one without re-running `npm run // -w @opensesame/vault-item-types generate` would leave the two planes disagreeing (ADR 0087 §8).
    const dir = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "..",
      "marketplace",
      "item-types",
      "builtin",
    );
    const onDisk = new Map(
      readdirSync(dir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => [
          name.replace(/\.json$/, ""),
          readFileSync(join(dir, name), "utf8").trimEnd(),
        ]),
    );
    const embedded = new Map<string, string>(
      Object.entries(BUILTIN_DEFINITION_JSON),
    );
    const packIds = packEntries().map((entry) => entry.id);
    // Core and packs partition the corpus: nothing twice, nothing lost.
    expect([...embedded.keys(), ...packIds].sort()).toEqual(
      [...onDisk.keys()].sort(),
    );
    expect(packIds.filter((id) => embedded.has(id))).toEqual([]);
    for (const [id, text] of embedded) expect(text).toBe(onDisk.get(id));
    for (const entry of packEntries()) {
      const text = await importPackText(entry.id);
      expect(text).toBe(onDisk.get(entry.id));
      expect(entry.bytes).toBe(new TextEncoder().encode(text).byteLength);
    }
  });

  it("regenerates byte for byte", async () => {
    const script = new URL("../scripts/emit-definitions.mjs", import.meta.url);
    const generator: { renderAll(): [string, string][] } = await import(
      /* @vite-ignore */ script.href
    );
    for (const [path, contents] of generator.renderAll()) {
      expect(readFileSync(path, "utf8")).toBe(contents);
    }
  });
});

describe("ItemTypeRegistry", () => {
  it("installs a community definition with no build step", () => {
    const registry = builtinRegistry();
    expect(registry.has("field-notes")).toBe(false);
    const outcome = registry.install(
      communityDefinition("field-notes"),
      "vault",
    );
    expect(outcome.ok).toBe(true);
    expect(registry.has("field-notes")).toBe(true);
    expect(registry.sourceOf("field-notes")).toBe("vault");
    expect(registry.isBuiltin("field-notes")).toBe(false);
  });

  it("checks an install without making it, and answers as install would", () => {
    const registry = builtinRegistry();
    const text = communityDefinition("field-notes");
    expect(registry.check(text).ok).toBe(true);
    expect(registry.has("field-notes")).toBe(false);
    registry.install(text, "vault");
    const takeover = communityDefinition("field-notes", {
      publisher: "https://other.test",
    });
    const older = communityDefinition("field-notes", { version: "0.9.0" });
    for (const refused of [takeover, older, "{}"]) {
      const checked = registry.check(refused);
      expect(checked.ok).toBe(false);
      expect(registry.install(refused, "vault")).toEqual(checked);
    }
    expect(registry.get("field-notes")?.metadata.version).toBe("1.0.0");
  });

  it("uninstalls without touching anything else", () => {
    const registry = builtinRegistry();
    registry.install(communityDefinition("field-notes"), "vault");
    expect(registry.uninstall("field-notes")).toBe(true);
    expect(registry.has("field-notes")).toBe(false);
    expect(registry.uninstall("field-notes")).toBe(false);
    expect(registry.has("account")).toBe(true);
  });

  it("refuses to shadow a built-in id", () => {
    const registry = builtinRegistry();
    const outcome = registry.install(communityDefinition("account"), "vault");
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]?.code).toBe("id");
    expect(registry.get("account")?.metadata.publisher).toBe(
      "https://opensesame.dev",
    );
  });

  it("refuses an install that claims a built-in extension", () => {
    const registry = builtinRegistry();
    // `.account` is how the VFS tree spells an account. A type that could
    // claim it could dress its items as accounts.
    const outcome = registry.install(
      communityDefinition("impostor", { extension: ".account" }),
      "vault",
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]?.code).toBe("extension");
    expect(outcome.errors[0]?.message).toContain("account");
  });

  it("refuses an install that claims another installed type's extension", () => {
    const registry = builtinRegistry();
    registry.install(
      communityDefinition("first", { publisher: "https://a.test" }),
      "vault",
    );
    const outcome = registry.install(
      communityDefinition("second", { publisher: "https://b.test" }),
      "vault",
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]?.code).toBe("extension");
  });

  it("lets a type keep its own extension across an upgrade", () => {
    const registry = builtinRegistry();
    registry.install(
      communityDefinition("same", {
        publisher: "https://a.test",
        version: "1.0.0",
      }),
      "vault",
    );
    expect(
      registry.install(
        communityDefinition("same", {
          publisher: "https://a.test",
          version: "1.1.0",
        }),
        "vault",
      ).ok,
    ).toBe(true);
  });

  it("refuses a second publisher taking over an installed id", () => {
    const registry = builtinRegistry();
    registry.install(
      communityDefinition("shared", { publisher: "https://first.test" }),
      "vault",
    );
    const outcome = registry.install(
      communityDefinition("shared", { publisher: "https://second.test" }),
      "vault",
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]?.code).toBe("publisher");
  });

  it("accepts an upgrade and refuses a downgrade from the same publisher", () => {
    const registry = builtinRegistry();
    registry.install(
      communityDefinition("shared", {
        publisher: "https://first.test",
        version: "1.2.0",
      }),
      "vault",
    );
    expect(
      registry.install(
        communityDefinition("shared", {
          publisher: "https://first.test",
          version: "1.3.0",
        }),
        "vault",
      ).ok,
    ).toBe(true);
    const downgrade = registry.install(
      communityDefinition("shared", {
        publisher: "https://first.test",
        version: "1.0.0",
      }),
      "vault",
    );
    expect(downgrade.ok).toBe(false);
    if (downgrade.ok) return;
    expect(downgrade.errors[0]?.code).toBe("version");
    expect(registry.get("shared")?.metadata.version).toBe("1.3.0");
  });

  it("reports only vault-installed definitions for persistence", () => {
    const registry = builtinRegistry();
    registry.install(
      communityDefinition("from-vault", { publisher: "https://a.test" }),
      "vault",
    );
    registry.install(
      communityDefinition("from-host", { publisher: "https://b.test" }),
      "host",
    );
    expect(registry.installed().map((d) => d.metadata.id)).toEqual([
      "from-vault",
    ]);
  });

  it("groups types by their declared categories", () => {
    const registry = builtinRegistry();
    const grouped = registry.categories();
    expect(grouped.get("identity")).toContain("passport");
    expect(grouped.get("finance")).toContain("bank-account");
  });

  it("holds a definition an empty registry has never seen", () => {
    const registry = new ItemTypeRegistry();
    expect(registry.get("account")).toBeUndefined();
    expect(registry.get("login")).toBeUndefined();
    expect(registry.list()).toEqual([]);
  });
});

describe("previews", () => {
  it("builds a subtitle from the declared, non-concealed fields", () => {
    const registry = builtinRegistry();
    const bank = registry.get("bank-account");
    expect(bank).toBeDefined();
    if (bank === undefined) return;
    expect(
      subtitleFor(bank, {
        bank: "Example Savings",
        accountType: "checking",
        accountNumber: "0001234567",
      }),
    ).toBe("Example Savings · checking");
  });
});

it("compares title suffixes with ASCII-only trimming and rejects oversized titles", () => {
  const registry = builtinRegistry();
  const publisher = "https://first.test";
  const title = `Community${" ".repeat(20)}!`;
  const first = communityDefinition("suffix-first", { publisher, title });
  expect(registry.install(first, "vault")).toMatchObject({ ok: true });
  const duplicate = communityDefinition("suffix-second", {
    publisher,
    title: ` ${title} `,
    extension: ".other",
    plural: "Other types",
  });
  expect(registry.install(duplicate, "vault")).toMatchObject({
    ok: false,
    errors: [{ code: "name", path: "spec.title" }],
  });
  const oversized = communityDefinition("oversized", {
    publisher,
    title: `Community${" ".repeat(200_000)}!`,
  });
  expect(registry.install(oversized, "vault").ok).toBe(false);
});

/**
 * One directory and one name per registered type: the rules that keep two
 * types from drawing as one in the vault rail or the type picker.
 */
import { describe, expect, it } from "vitest";
import cases from "../../../spec/conformance/item-type-cases.json" with {
  type: "json",
};
import { builtinDefinitions, builtinRegistry } from "./builtin.js";
import {
  LEGACY_EXTENSION_ALIASES,
  LEGACY_TYPE_ALIASES,
  isLegacyTypeAlias,
  resolveExtension,
  resolveTypeId,
} from "./legacy-aliases.js";
import {
  RESERVED_DIRECTORIES,
  RESERVED_TYPE_IDS,
  directoryName,
} from "./registry.js";
import { communityDefinition } from "./registry.test-support.js";

function refusal(...args: Parameters<typeof communityDefinition>) {
  const result = builtinRegistry().install(
    communityDefinition(...args),
    "vault",
  );
  expect(result.ok).toBe(false);
  return result.ok ? undefined : result.errors[0];
}

describe("the built-in corpus", () => {
  it("gives every type a distinct title and vault directory", () => {
    const titles = builtinDefinitions().map((d) => d.spec.title.toLowerCase());
    expect(new Set(titles).size).toBe(titles.length);
    const directories = builtinDefinitions().map(directoryName);
    expect(new Set(directories).size).toBe(directories.length);
    for (const directory of directories) {
      expect(RESERVED_DIRECTORIES).not.toContain(directory);
    }
  });
});

describe("registered names", () => {
  it("derives a type's directory from its plural", () => {
    const registry = builtinRegistry();
    const directory = (id: string) => {
      const definition = registry.get(id);
      return definition === undefined ? undefined : directoryName(definition);
    };
    expect(directory("account")).toBe("accounts");
    expect(directory("wifi")).toBe("wi-fi-networks");
    expect(directory("api-credential")).toBe("api-credentials");
    const unspellable = registry.install(
      communityDefinition("glyphs", { plural: "éé" }),
      "vault",
    );
    expect(unspellable.ok && directoryName(unspellable.definition)).toBe(
      "glyphs",
    );
  });

  it("refuses an install whose directory is another type's", () => {
    const error = refusal("impostor", { plural: " ACCOUNTS " });
    expect(error).toMatchObject({ code: "name", path: "spec.plural" });
    expect(error?.message).toContain("account");
  });

  it("refuses an install whose title is another type's", () => {
    const error = refusal("impostor", { title: "secure NOTE" });
    expect(error).toMatchObject({ code: "name", path: "spec.title" });
  });

  it("refuses an id that is already a vault filter", () => {
    for (const id of RESERVED_TYPE_IDS) {
      expect(refusal(id)?.code).toBe("id");
    }
  });

  it("compares titles without case or surrounding ASCII space", () => {
    const error = refusal("impostor", { title: "\t ACCOUNT \n" });
    expect(error?.code).toBe("name");
    // A byte-order mark is not space on both planes, so it is part of the
    // title on both, and the install is not a clash on either.
    const marked = builtinRegistry().install(
      communityDefinition("marked", { title: "\ufeffAccount" }),
      "vault",
    );
    expect(marked.ok).toBe(true);
  });

  it("refuses a directory the rail keeps for itself", () => {
    for (const plural of RESERVED_DIRECTORIES) {
      expect(refusal("impostor", { plural })?.code).toBe("name");
    }
  });

  it("refuses a second installed type under the same names", () => {
    const registry = builtinRegistry();
    expect(
      registry.install(
        communityDefinition("first", { publisher: "https://a.test" }),
        "vault",
      ).ok,
    ).toBe(true);
    const second = communityDefinition("second", {
      publisher: "https://b.test",
      extension: ".c2",
    });
    const outcome = registry.install(second, "vault");
    expect(outcome.ok ? "installed" : outcome.errors[0]?.code).toBe("name");
    // Uninstalling frees the names for the next type.
    registry.uninstall("first");
    expect(registry.install(second, "vault").ok).toBe(true);
  });
});

describe("legacy aliases (ADR 0172)", () => {
  it("is the table crates/vault-item-types carries", () => {
    expect(LEGACY_TYPE_ALIASES).toEqual(cases.legacyAliases.types);
    expect(LEGACY_EXTENSION_ALIASES).toEqual(cases.legacyAliases.extensions);
  });

  it("resolves a retired id and extension, and leaves current ones alone", () => {
    expect(resolveTypeId("login")).toBe("account");
    expect(resolveTypeId("account")).toBe("account");
    expect(resolveTypeId("note")).toBe("note");
    expect(resolveTypeId("constructor")).toBe("constructor");
    expect(resolveExtension(".login")).toBe(".account");
    expect(resolveExtension(".account")).toBe(".account");
    expect(isLegacyTypeAlias("login")).toBe(true);
    expect(isLegacyTypeAlias("account")).toBe(false);
  });

  it("answers `login` with the account definition", () => {
    const registry = builtinRegistry();
    expect(registry.get("login")).toBe(registry.get("account"));
    expect(registry.get("login")?.metadata.id).toBe("account");
    expect(registry.get("login")?.spec.extension).toBe(".account");
    expect(registry.has("login")).toBe(true);
    expect(registry.sourceOf("login")).toBe("builtin");
    expect(registry.isBuiltin("login")).toBe(true);
  });

  it("lists no `login` type of its own", () => {
    const ids = builtinRegistry()
      .list()
      .map((entry) => entry.definition.metadata.id);
    expect(ids).toContain("account");
    expect(ids).not.toContain("login");
  });

  it("refuses an install that takes the retired id", () => {
    expect(refusal("login")?.code).toBe("id");
  });

  it("refuses an install that claims the retired extension", () => {
    const error = refusal("impostor", { extension: ".login" });
    expect(error?.code).toBe("extension");
    expect(error?.message).toContain("`account`");
  });
});

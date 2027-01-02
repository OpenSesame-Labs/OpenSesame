import { readFileSync } from "node:fs";
import {
  installItemType,
  syncInstalledTypes,
  uninstallItemType,
} from "@opensesame/vault-core";
import {
  RESERVED_DIRECTORIES,
  builtinDefinitions,
  builtinRegistry,
  directoryName,
} from "@opensesame/vault-item-types";
import { afterEach, assert, describe, expect, it } from "vitest";
import { renderModule as quorum } from "../../scripts/emit-quorum-types.mjs";
import { renderModule as mail } from "../../scripts/emit-reset-mail-types.mjs";
import { LEGACY_ITEM_KINDS } from "./contributions.test-support.js";
import { DERIVED_ITEM_KINDS } from "./derived-item-kinds.js";
import {
  defaultCreatableKind,
  isCreatableItemKind,
  itemKindsFrom,
  itemKindsSnapshot,
  withTypeDirectories,
} from "./item-kinds.js";
import { community } from "./item-kinds.test-support.js";
import { RESET_MAIL_TYPES } from "./password-reset/mail-type.generated.js";
import { QUORUM_TYPES } from "./quorum/item-types.generated.js";
import { GUARDIAN_SHARE_TYPE, TRUSTED_CIRCLE_TYPE } from "./quorum/records.js";

const marketplace = new URL(
  "../../../../marketplace/item-types/optional/",
  import.meta.url,
);

function checkEmbedded(
  types: readonly { id: string; version: string; text: string }[],
  render: () => string,
) {
  for (const { id, text, version } of types) {
    const source = readFileSync(new URL(`${id}.json`, marketplace), "utf8");
    it(`${id}: the text equals the marketplace file byte for byte`, () => {
      expect(text).toBe(source);
    });
    it(`${id}: the version equals the one the file declares`, () => {
      expect(version).toBe(JSON.parse(source).metadata.version);
    });
  }

  it("is what the generator writes (before formatting)", () => {
    const output = render();
    for (const { text, version } of types) {
      expect(output).toContain(JSON.stringify(text));
      expect(output).toContain(JSON.stringify(version));
    }
  });
}

describe("the embedded reset mailbox type", () => {
  it("is the one type the mailboxes are kept in", () => {
    expect(RESET_MAIL_TYPES.map((type) => type.id)).toEqual(["email-account"]);
  });
  checkEmbedded(RESET_MAIL_TYPES, mail);
});

describe("the embedded quorum item types", () => {
  it("are the two types the records are kept in", () => {
    expect(QUORUM_TYPES.map((type) => type.id)).toEqual([
      TRUSTED_CIRCLE_TYPE,
      GUARDIAN_SHARE_TYPE,
    ]);
  });
  checkEmbedded(QUORUM_TYPES, quorum);
});

const capabilityKinds = ["passkey", "certificate", "drop"];

describe("derived item kinds", () => {
  it("treats every built-in type other than the base secret and file as a projection", () => {
    const developer = [
      "api-credential",
      "api-key",
      "database",
      "oauth-client",
      "server",
      "ssh-key",
      "token",
    ];
    const elsewhere = new Set([
      ...capabilityKinds,
      "environment",
      ...developer,
    ]);
    const derived = new Set(DERIVED_ITEM_KINDS);
    for (const { metadata, spec } of builtinDefinitions()) {
      const id = metadata.id;
      expect(spec.native).toBeDefined();
      const base = id === "secret" || id === "file";
      if (base)
        expect(spec.native.secret, id).toBe(id === "file" ? "bytes" : "value");
      expect(derived.has(id), id).toBe(!base && !elsewhere.has(id));
    }
  });
});

describe("vault directories", () => {
  const kinds = itemKindsFrom(LEGACY_ITEM_KINDS);
  const boat = community("boat", "Boat", "Boats", ".boat");
  const directories = (...held: string[]) => withTypeDirectories(kinds, held);
  const extraPaths = (rows: typeof kinds) =>
    rows.slice(kinds.length).map((row) => [row.id, row.segment]);
  afterEach(() => syncInstalledTypes(undefined));

  it("draws no directory for a type nobody installed or used", () => {
    expect(withTypeDirectories(kinds)).toEqual(kinds);
  });

  it("gives every installed type its own directory, empty or not", () => {
    installItemType(
      community("resident-id", "Resident ID", "Resident IDs", ".rid"),
    );
    installItemType(boat);
    expect(withTypeDirectories(kinds).slice(kinds.length)).toEqual([
      { id: "boat", segment: "boats", label: "Boat", order: 100 },
      {
        id: "resident-id",
        segment: "resident-ids",
        label: "Resident ID",
        order: 101,
      },
    ]);
    expect(Math.max(...kinds.map((row) => row.order))).toBeLessThan(100);
  });

  it("drops the directory when the type is uninstalled and holds nothing", () => {
    installItemType(boat);
    uninstallItemType("boat");
    expect(withTypeDirectories(kinds).map((row) => row.id)).not.toContain(
      "boat",
    );
  });

  it("keeps a directory for every type the vault holds items of", () => {
    const rows = directories("account", "wifi", "typed", "from-elsewhere");
    expect(extraPaths(rows)).toEqual([["from-elsewhere", "from-elsewhere"]]);
    for (const id of ["account", "wifi"])
      expect(rows.map((row) => row.id)).not.toContain(id);
  });

  it("never brings back a kind a capability owns", () => {
    const core = itemKindsFrom([]);
    expect(withTypeDirectories(core, capabilityKinds)).toEqual(core);
  });

  it("numbers a type not installed here rather than merge it into a taken directory", () => {
    const rows = directories("secrets");
    expect(rows.at(-1)).toMatchObject({ id: "secrets", segment: "secrets-2" });
    const segments = rows.map((row) => row.segment);
    expect(new Set(segments).size).toBe(segments.length);
  });

  it("never draws a type not installed here over a fixed row", () => {
    // Filter IDs get no directory. Reserved names get numbered.
    const rows = directories("trash", "favorites", "notes");
    expect(extraPaths(rows)).toEqual([["notes", "notes-2"]]);
  });

  it("holds each platform kind's directory as its type's or a reserved one", () => {
    // Registry collision checks cover the rail only for these two sets.
    const registry = builtinRegistry();
    for (const row of kinds) {
      const definition = registry.get(row.id);
      assert.isDefined(definition);
      const allowed = [directoryName(definition), ...RESERVED_DIRECTORIES];
      expect(allowed).toContain(row.segment);
    }
  });

  it("refuses to install a type into a directory the rail already draws", () => {
    for (const { id, segment } of kinds) {
      const conflict = community(`x-${id}`, `Other ${id}`, segment, ".xx");
      expect(installItemType(conflict).ok).toBe(false);
    }
  });
});

describe("the kind a creation surface opens on", () => {
  it("is the first one this installation may create, not a hardcoded one", () => {
    // Creation follows rail order even when a plan excludes login.
    expect(defaultCreatableKind()).toBe(itemKindsSnapshot()[0]?.id);
  });

  it("opens on a kind the installation can create", () => {
    expect(isCreatableItemKind(defaultCreatableKind())).toBe(true);
  });
});

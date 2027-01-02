import {
  builtinRegistry,
  dropPack,
  loadPack,
  packEntries,
  parseDefinition,
} from "@opensesame/vault-item-types";
import { beforeEach, describe, expect, it } from "vitest";
import { itemManifest } from "../../lib/item-kinds.test-support.js";
import {
  type PackStatus,
  getPackSnapshot,
} from "../../lib/type-packs/state.js";
import {
  offerRank,
  offerState,
  offerStateLabel,
  publisherLabel,
} from "./item-type-marketplace-model.js";
import {
  formatBytes,
  packGroups,
  packTally,
  transitionSentence,
} from "./item-type-packs-model.js";

function manifest(
  id: string,
  version = "1.0.0",
  publisher = "https://example.org",
  extension = ".mtest",
) {
  return itemManifest({
    id,
    version,
    publisher,
    extension,
    title: "Model test",
    summary: "A type for the model test.",
  });
}

function preview(text: string, registry = builtinRegistry()) {
  const parsed = parseDefinition(text, "community");
  if (!parsed.ok) throw new Error("fixture does not parse");
  const { definition } = parsed;
  const offer = { path: "t.json", text, sha256: "", definition };
  return offerState(registry, { ok: true, ...offer });
}

describe("offerState", () => {
  const update = { kind: "update", from: "1.0.0" };
  it("offers what is not installed", () => {
    const state = preview(manifest("m1"));
    expect(state).toEqual({ kind: "available" });
    expect(offerStateLabel(state)).toBe("Not installed");
  });

  it("withholds a built-in id", () => {
    expect(preview(manifest("wifi")).kind).toBe("builtin");
  });

  it("names installed, update and conflict against what the vault holds", () => {
    const registry = builtinRegistry();
    const installed = manifest("m1");
    registry.install(installed, "vault");
    expect(preview(installed, registry).kind).toBe("installed");
    expect(preview(manifest("m1", "1.2.0"), registry)).toEqual(update);
    const other = manifest("m1", "2.0.0", "https://other.example");
    expect(preview(other, registry)).toEqual({
      kind: "conflict",
      reason: "Installed from example.org",
    });
  });

  it("refuses an extension another type already renders", () => {
    const wifi = manifest("m2", "1.0.0", "https://example.org", ".wifi");
    expect(preview(wifi).kind).toBe("conflict");
  });

  it("asks the registry: title, directory and filter names conflict", () => {
    const registry = builtinRegistry();
    const titled = manifest("m3").replace('"Model test"', '"Wi-Fi network"');
    const titleState = preview(titled, registry);
    expect(titleState.kind).toBe("conflict");
    expect(offerStateLabel(titleState)).toMatch(/already the title/);
    const filter = manifest("favorites");
    expect(offerStateLabel(preview(filter, registry))).toMatch(/vault filter/);
    const plural = manifest("m4").replace('"Model tests"', '"Notes"');
    expect(preview(plural, registry).kind).toBe("conflict");
    for (const text of [titled, filter, plural]) {
      expect(registry.install(text, "vault").ok).toBe(false);
    }
  });

  it("withholds an update the registry would refuse", () => {
    const registry = builtinRegistry();
    registry.install(manifest("m5", "1.0.0"), "vault");
    const clashing = manifest("m5", "1.1.0").replace(".mtest", ".wifi");
    expect(preview(clashing, registry).kind).toBe("conflict");
    expect(registry.install(clashing, "vault").ok).toBe(false);
    expect(preview(manifest("m5", "1.1.0"), registry)).toEqual(update);
  });

  it("carries a refused definition's reason", () => {
    const state = offerState(builtinRegistry(), {
      ok: false,
      path: "x.json",
      problem: "Not found in the repository.",
    });
    expect(offerStateLabel(state)).toBe("Not found in the repository.");
  });

  it("ranks updates first", () => {
    expect(offerRank({ kind: "update", from: "1" })).toBeLessThan(
      offerRank({ kind: "available" }),
    );
    expect(publisherLabel("https://opensesame.dev")).toBe("opensesame.dev");
  });
});

const base = getPackSnapshot();

// The setup loads every pack. Restore just those the list tests switched off.
function withoutPacks() {
  const removed = packEntries().filter(({ id }) => dropPack(id));
  return async () => {
    await Promise.all(removed.map(({ id }) => loadPack(id)));
  };
}

function rowOf(
  id: string,
  status?: PackStatus,
  { held = 0, managed = false } = {},
) {
  const counts = new Map<string, number>(held ? [[id, held]] : []);
  const snapshot = { ...base, status: status ? { [id]: status } : {}, counts };
  return packGroups(snapshot, { managed: new Set(managed ? [id] : []) })
    .flatMap((group) => group.rows)
    .find((row) => row.id === id);
}

describe("the item-type list", () => {
  beforeEach(withoutPacks);
  it("groups the 23 packs by what they are for, in the order people reach for them", () => {
    const groups = packGroups(base);
    expect(groups.map((group) => group.label)).toEqual([
      "Access",
      "Developer",
      "Finance",
      "Identity",
      "Documents",
    ]);
    expect(groups.flatMap((group) => group.rows)).toHaveLength(23);
  });

  it("says what each costs to switch on", () => {
    expect(rowOf("account")?.facts).toMatch(/^\d+ fields? · \d\.\d KB$/);
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
  });

  it("puts a switch on a pack that is off, unchecked", () => {
    expect(rowOf("account")).toMatchObject({
      control: "switch",
      checked: false,
      busy: false,
      phase: "off",
    });
  });

  it("shows a pack on its way as checked and busy", () => {
    for (const phase of ["queued", "downloading", "installing"] as const) {
      const row = rowOf("account", { phase });
      const busy = { checked: true, busy: true, control: "switch" };
      expect(row).toMatchObject(busy);
    }
  });

  it("shows a failure as off with its reason", () => {
    const row = rowOf("account", { phase: "failed", reason: "Offline." });
    expect(row).toMatchObject({ checked: false, reason: "Offline." });
    expect(row?.sentence).toBe("Account did not install: Offline.");
  });

  it("takes the switch away from a type the vault holds items of", () => {
    const row = rowOf("card", { phase: "on" }, { held: 2 });
    expect(row).toMatchObject({ control: "held", checked: true, held: 2 });
    expect(row?.sentence).toBe("Card stays on: this vault has 2 items of it.");
  });

  it("takes the switch away from a type a capability put on", () => {
    const row = rowOf("note", { phase: "on" }, { managed: true });
    expect(row?.control).toBe("managed");
  });

  it("filters by every word, anywhere in what a person might remember", () => {
    const rows = (query: string) =>
      packGroups(base, { query }).flatMap((group) =>
        group.rows.map((r) => r.id),
      );
    expect(rows("wi-fi")).toEqual(["wifi"]);
    expect(rows(".ssh")).toContain("ssh-key");
    expect(rows("finance card")).toEqual(["card"]);
    expect(rows("zzzz")).toEqual([]);
  });

  it("tallies what is on", () => {
    expect(packTally(base)).toBe("0 of 23 on");
    const status = {
      account: { phase: "on" },
      card: { phase: "installing" },
    } as const;
    expect(packTally({ ...base, status })).toBe("1 of 23 on");
  });
});

describe("announcing a change", () => {
  beforeEach(withoutPacks);
  it("speaks arrivals, failures, removals and cancellations only", () => {
    for (const [from, to, reason, expected] of [
      ["installing", "on", null, "Login installed."],
      ["installing", "failed", "Offline", "Login did not install: Offline."],
      ["on", "off", null, "Login removed."],
      ["downloading", "off", null, "Login cancelled."],
      ["off", "queued", null, null],
      ["on", "on", null, null],
    ] as const) {
      expect(transitionSentence("Login", from, to, reason)).toBe(expected);
    }
  });
});

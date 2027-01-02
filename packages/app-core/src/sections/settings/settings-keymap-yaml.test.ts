import { describe, expect, it, onTestFinished } from "vitest";
import { configureHost } from "../../host.js";
import { memoryStorage } from "../../lib/browser-reset.fixture.js";
import {
  loadKeymap,
  resetKeymap,
  saveKeymapData,
} from "../../lib/keymap/store.js";
import { createTestHost } from "../../test-host.js";
import { reconcileSource } from "./settings-config.js";
import { decodeSettings, encodeSettings } from "./settings-files.js";
import { keymapData, keymapDoc } from "./settings-raw-editor-model.js";

/** Settings › Keybindings with keys that hold in one listing (ADR 0156 §6). */
const scoped = {
  values: { singleKeys: true },
  keybindings: { w: "listing.next" },
  contexts: { vault: { d: "item.edit", x: "nop" }, rail: { "g x": "nop" } },
};

const accepted = (source: string, category = "keybindings") =>
  decodeSettings(category, source).ok;

describe("contexts in the Keybindings config.yaml", () => {
  it("spells contexts as a mapping of listings to keys, and reads it back", () => {
    const contexts = { vault: scoped.contexts.vault };
    const source = encodeSettings("keybindings", { ...scoped, contexts });
    expect(source).toContain(
      ["contexts:", "  vault:", "    d: item.edit", "    x: nop"].join("\n"),
    );
    const parsed = decodeSettings("keybindings", source);
    expect(parsed.ok && parsed.doc.contexts).toEqual(contexts);
    const flow = decodeSettings(
      "keybindings",
      "contexts: { vault: { d: item.edit }, rail: { j: ~ } }\n",
    );
    expect(flow.ok && flow.doc.contexts).toEqual({
      vault: { d: "item.edit" },
      rail: { j: "nop" },
    });
  });

  it("refuses contexts the keymap would refuse, and outside Keybindings", () => {
    expect(accepted("contexts:\n  detail:\n    d: item.edit\n")).toBe(false);
    expect(accepted("contexts:\n  vault:\n    Tab: item.edit\n")).toBe(false);
    expect(accepted("contexts:\n  vault:\n    j: item.share\n")).toBe(false);
    expect(accepted("contexts:\n  vault: 5\n")).toBe(false);
    expect(accepted("contexts: [vault]\n")).toBe(false);
    expect(accepted("contexts:\n  vault:\n    d: item.edit\n", "general")).toBe(
      false,
    );
    expect(accepted("contexts:\n  vault:\n")).toBe(true);
  });

  it("patches one context in place, keeping every comment", () => {
    const saved = [
      "# my keys",
      "keybindings:",
      "  w: listing.next # like j",
      "contexts:",
      "  vault: # the list",
      "    d: item.edit # edit in place",
      "    x: nop",
      "",
    ].join("\n");
    const next = {
      ...scoped,
      contexts: { vault: { d: "item.edit" }, rail: { e: "nop" } },
    };
    const out = reconcileSource("keybindings", saved, next);
    expect(out).toContain("# like j");
    expect(out).toContain("# the list");
    expect(out).toContain("# edit in place");
    expect(out).not.toContain("x: nop");
    const parsed = decodeSettings("keybindings", out);
    expect(parsed.ok && parsed.doc.contexts).toEqual(next.contexts);
  });

  it("drops contexts once none holds a key", () => {
    const saved = "contexts:\n  vault:\n    d: item.edit # mine\n";
    const out = reconcileSource("keybindings", saved, {
      values: { singleKeys: true },
      keybindings: {},
      contexts: {},
    });
    expect(out).not.toContain("contexts");
    expect(decodeSettings("keybindings", out).ok).toBe(true);
  });
});

describe("a first binding with a leading comment", () => {
  it("takes its comment with it when it is removed", () => {
    const saved =
      "keybindings:\n  # one\n  w: listing.next\n  # two\n  x: nop\n";
    const out = reconcileSource("keybindings", saved, {
      values: {},
      keybindings: { x: "nop" },
    });
    expect(out).toBe("keybindings:\n  # two\n  x: nop\n");
  });
});

describe("macros in the Keybindings config.yaml", () => {
  const saved = [
    "# my keys",
    "macros:",
    "  # triage the inbox",
    "  triage:",
    "    on: unlock # at the start",
    "    steps: [listing.next, listing.previous] # two moves",
    "  tidy:",
    "    # leave this one be",
    "    steps:",
    "      - listing.next",
    "",
  ].join("\n");
  const base = {
    values: { singleKeys: true },
    keybindings: {},
    macros: {
      triage: { on: "unlock", steps: ["listing.next", "listing.previous"] },
      tidy: { steps: ["listing.next"] },
    },
  };

  it("keeps every macro's spelling and comments when one step list moves", () => {
    const out = reconcileSource("keybindings", saved, {
      ...base,
      macros: {
        ...base.macros,
        triage: { on: "unlock", steps: ["listing.previous"] },
      },
    });
    expect(out).toContain("# triage the inbox");
    expect(out).toContain("# at the start");
    expect(out).toContain("# two moves");
    expect(out).toContain("# leave this one be");
    expect(out).toContain("    steps:\n      - listing.next");
    expect(out).toContain("steps: [ listing.previous ]");
    const parsed = decodeSettings("keybindings", out);
    expect(parsed.ok && parsed.doc.macros).toEqual({
      triage: { on: "unlock", steps: ["listing.previous"] },
      tidy: { steps: ["listing.next"] },
    });
  });

  it("rewrites only the moved field, adds and removes macros in place", () => {
    const out = reconcileSource("keybindings", saved, {
      ...base,
      macros: {
        triage: { steps: ["listing.next", "listing.previous"] },
        extra: { on: "unlock", steps: ["listing.next"] },
      },
    });
    expect(out).toContain("# triage the inbox");
    expect(out).toContain("# two moves");
    expect(out).not.toContain("on: unlock # at the start");
    expect(out).not.toContain("tidy");
    expect(out.indexOf("triage")).toBeLessThan(out.indexOf("extra"));
    const parsed = decodeSettings("keybindings", out);
    expect(parsed.ok && parsed.doc.macros).toEqual({
      triage: { steps: ["listing.next", "listing.previous"] },
      extra: { on: "unlock", steps: ["listing.next"] },
    });
  });

  it("keeps a block list a block list, and the comments on the steps that stay", () => {
    const block =
      "macros:\n  tidy:\n    steps:\n      # first\n      - listing.next # n\n      - listing.previous\n";
    const out = reconcileSource("keybindings", block, {
      ...base,
      macros: { tidy: { steps: ["listing.next"] } },
    });
    expect(out).toContain(
      "    steps:\n      # first\n      - listing.next # n",
    );
    expect(out).not.toContain("[");
    expect(out).not.toContain("listing.previous");
    const grown = reconcileSource("keybindings", block, {
      ...base,
      macros: {
        tidy: { steps: ["listing.previous", "listing.next", "listing.first"] },
      },
    });
    expect(grown).toContain("- listing.next # n");
    expect(grown).not.toContain("[");
    const parsed = decodeSettings("keybindings", grown);
    expect(parsed.ok && parsed.doc.macros).toEqual({
      tidy: { steps: ["listing.previous", "listing.next", "listing.first"] },
    });
  });

  describe("a first macro with a leading comment", () => {
    const one = "macros:\n  # one\n  a: [listing.next]\n";
    const two = `${one}  # two\n  b: [listing.previous]\n`;
    const b = { steps: ["listing.previous"] };
    const expectedB = "  # two\n  b: [ listing.previous ]\n";

    const empty = { values: {}, keybindings: {} };
    type Macros = NonNullable<ReturnType<typeof keymapDoc>["macros"]>;
    function replace(source: string, macros: Macros) {
      const out = reconcileSource("keybindings", source, { ...empty, macros });
      const parsed = decodeSettings("keybindings", out);
      expect(parsed.ok && parsed.doc.macros).toEqual(macros);
      return out;
    }

    it("takes its comment with it when it is removed", () => {
      const out = replace(two, { b });
      expect(out).not.toContain("# one");
      expect(out).toBe(`macros:\n${expectedB}`);
    });

    it("keeps its place and comment when it is renamed", () => {
      expect(replace(two, { c: { steps: ["listing.next"] }, b })).toBe(
        `macros:\n  # one\n  c: [ listing.next ]\n${expectedB}`,
      );
    });

    it("drops the comment with a sole macro that is removed for a new one", () => {
      const z = { steps: ["listing.last"] };
      const out = replace(one, { z });
      expect(out).not.toContain("# one");
    });
  });

  describe("anchors and aliases", () => {
    // Alias rejection requires a fresh file, intentionally dropping comments.
    const intended = {
      ...base,
      macros: {
        a: { steps: ["listing.previous"] },
        b: { steps: ["listing.next"] },
      },
    };
    const header = "macros:\n  # first\n";
    const files = {
      "a steps list": `${header}  a:\n    steps: &s [listing.next]\n  b:\n    steps: *s\n`,
      "a macro mapping": `${header}  a: &m { steps: [listing.next] }\n  b: *m\n`,
    };

    for (const [name, saved] of Object.entries(files)) {
      it(`falls back to a fresh, valid file for ${name}`, () => {
        expect(decodeSettings("keybindings", saved).ok).toBe(false);
        const out = reconcileSource("keybindings", saved, intended);
        expect(out).toBe(encodeSettings("keybindings", intended));
        expect(out).not.toContain("# first");
        expect(out).not.toMatch(/[&*]/);
        const parsed = decodeSettings("keybindings", out);
        expect(parsed.ok && parsed.doc.macros).toEqual(intended.macros);
      });
    }
  });

  it("writes an added trigger first, as a fresh macro does", () => {
    const out = reconcileSource("keybindings", saved, {
      ...base,
      macros: {
        ...base.macros,
        tidy: { on: "unlock", steps: ["listing.next"] },
      },
    });
    expect(out).toContain(
      "    # leave this one be\n    on: unlock\n    steps:\n      - listing.next",
    );
    const parsed = decodeSettings("keybindings", out);
    expect(parsed.ok && parsed.doc.macros?.tidy).toEqual({
      on: "unlock",
      steps: ["listing.next"],
    });
  });

  it("patches a macro written as a bare list of steps", () => {
    const bare = "macros:\n  tidy: [listing.next] # short\n";
    const out = reconcileSource("keybindings", bare, {
      ...base,
      macros: { tidy: { steps: ["listing.previous"] } },
    });
    expect(out).toContain("tidy: [ listing.previous ]");
    expect(out).toContain("# short");
  });
});

type Data = ReturnType<typeof keymapData>;
function roundTrip(source: string, check: (data: Data) => void) {
  // Check the default keymap before installing storage for this edit.
  expect(keymapDoc(loadKeymap()).values).toEqual({ singleKeys: true });
  configureHost(createTestHost({ storage: { local: memoryStorage() } }));
  onTestFinished(() => {
    resetKeymap();
    configureHost(createTestHost());
  });
  const parsed = decodeSettings("keybindings", source);
  if (!parsed.ok) throw new Error(parsed.message);
  const data = keymapData(parsed.doc);
  check(data);
  expect(saveKeymapData(data).ok).toBe(true);
  return keymapDoc(loadKeymap());
}

describe("the raw editor's keymap round trip", () => {
  it("carries contexts from the file to the stored keymap and back", () => {
    const doc = roundTrip(encodeSettings("keybindings", scoped), (data) => {
      expect(data.contexts).toEqual({
        vault: { d: "item.edit", x: null },
        rail: { "g x": null },
      });
    });
    // `g x` strikes nothing in the rail — there is no such key — so it goes.
    const stored = { vault: scoped.contexts.vault };
    expect(loadKeymap().contexts).toEqual(stored);
    expect(doc.contexts).toEqual(stored);
  });
});

describe("gestures in the Keybindings config.yaml (ADR 0170)", () => {
  const base = {
    values: { singleKeys: true },
    keybindings: {},
    gestures: { shake: "item.new", "two-finger-tap": "nop" },
  };

  it("spells gestures as a mapping, and reads it back", () => {
    const source = encodeSettings("keybindings", base);
    expect(source).toContain(
      "gestures:\n  shake: item.new\n  two-finger-tap: nop",
    );
    const parsed = decodeSettings("keybindings", source);
    expect(parsed.ok && parsed.doc.gestures).toEqual(base.gestures);
    const flow = decodeSettings(
      "keybindings",
      "gestures: { shake: ~, two-finger-swipe-up: item.favorite }\n",
    );
    expect(flow.ok && flow.doc.gestures).toEqual({
      shake: "nop",
      "two-finger-swipe-up": "item.favorite",
    });
  });

  it("refuses what the gesture rules refuse, and outside Keybindings", () => {
    expect(accepted("gestures:\n  swipe-right: item.edit\n")).toBe(false);
    expect(accepted("gestures:\n  wave: item.edit\n")).toBe(false);
    expect(accepted("gestures:\n  shake: item.trash\n")).toBe(false);
    expect(accepted("gestures:\n  shake: register.record\n")).toBe(false);
    expect(accepted("gestures: [shake]\n")).toBe(false);
    expect(accepted("motion: sometimes\n")).toBe(false);
    expect(accepted("gestures:\n  shake: item.new\n", "general")).toBe(false);
    expect(accepted("gestures:\n  shake: item.new\n")).toBe(true);
    expect(accepted("motion: false\n")).toBe(true);
  });

  it("writes the motion switch only once it is off", () => {
    expect(keymapDoc(loadKeymap()).values).toEqual({ singleKeys: true });
    const off = { singleKeys: true, motion: false };
    const doc = keymapDoc({ bindings: {}, macros: {}, ...off });
    expect(doc.values).toEqual(off);
  });

  it("patches one gesture in place, keeping every comment", () => {
    const saved =
      "# my gestures\ngestures:\n  shake: item.new # a new item\n  two-finger-tap: nop\n";
    const gestures = {
      shake: "item.new",
      "two-finger-swipe-up": "item.favorite",
    };
    const out = reconcileSource("keybindings", saved, { ...base, gestures });
    expect(out).toContain("# my gestures");
    expect(out).toContain("# a new item");
    expect(out).not.toContain("two-finger-tap");
    const parsed = decodeSettings("keybindings", out);
    expect(parsed.ok && parsed.doc.gestures).toEqual(gestures);
  });

  it("drops gestures once none is changed", () => {
    const saved = "gestures:\n  shake: nop\n";
    const out = reconcileSource("keybindings", saved, {
      ...base,
      gestures: {},
    });
    expect(out).not.toContain("gestures");
  });

  it("carries gestures and motion from the file to the stored keymap and back", () => {
    const source =
      "motion: false\ngestures:\n  shake: item.new\n  two-finger-tap: ~\n";
    const doc = roundTrip(source, (data) => {
      expect(data.motion).toBe(false);
      expect(data.gestures).toEqual({
        ...base.gestures,
        "two-finger-tap": null,
      });
    });
    expect(loadKeymap().gestures).toEqual(base.gestures);
    expect(loadKeymap().motion).toBe(false);
    expect(doc.gestures).toEqual(base.gestures);
    expect(doc.values.motion).toBe(false);
  });
});

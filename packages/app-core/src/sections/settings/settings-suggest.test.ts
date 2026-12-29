import { describe, expect, it } from "vitest";
import { parseConfigYaml } from "../../lib/configuration/yaml-profile.js";
import { reconcileSource } from "./settings-config.js";
import {
  type SettingsDoc,
  decodeSettings,
  encodeSettings,
  suggestSettings,
} from "./settings-files.js";
import { yamlKey } from "./settings-keymap-yaml.js";
import {
  applySuggestion,
  completeAt,
  tabSuggestion,
} from "./settings-raw-editor-model.js";
import { gestureSuggestions, inGestures } from "./settings-suggest.js";

const binding = (line = "") => `keybindings:\n  ${line}`;
const read = (source: string) => decodeSettings("keybindings", source);

describe("suggesting inside the keymap file", () => {
  const at = (source: string) =>
    suggestSettings("keybindings", source, source.length);
  const keys = (line = "") => at(binding(line));

  it("offers nothing on the indented lines of a macro or a trigger", () => {
    const triage = "macros:\n  triage:\n    ";
    for (const source of [
      `${triage}steps: [3 listing.next]`,
      `${triage}s`,
      `${triage}on: un`,
      "macros:\n  t",
      "keybindings:\n  w: listing.next\nmacros:\n  top:\n    steps: [",
    ])
      expect(at(source), source).toEqual([]);
    expect(suggestSettings("general", "keybindings:\n  ", 15)).toEqual([]);
  });

  it("offers keys and ids inside keybindings and a context, and only a real one", () => {
    expect(keys()).toContain("j");
    expect(at("contexts:\n  vault:\n    ")).toContain("j");
    expect(at("contexts:\n  rail:\n    d: ")).toContain("item.edit");
    expect(at("contexts:\n  detail:\n    ")).toEqual([]);
    expect(at("contexts:\n  ")).toEqual([]);
    expect(at("singleKeys: true\n\nkeybindings:\n\n  w: nop\n  ")).toContain(
      "j",
    );
  });

  it("narrows by what is typed before it caps, so later commands are reachable", () => {
    const control = keys("Con");
    expect(control.length).toBeGreaterThan(0);
    expect(control.every((key) => key.startsWith('"Control+'))).toBe(true);
    expect(keys("g")).toEqual(expect.arrayContaining(['"g g"', '"g v"']));
    expect(keys("g")).not.toContain("j");
    expect(keys("w: item.")).toContain("item.edit");
    expect(keys("s: item.s")).toEqual(["item.share"]);
    expect(keys("w: no")).toEqual(["nop"]);
    expect(keys('"g v')).toEqual(['"g v"']);
    expect(keys("w: nope")).toEqual([]);
  });

  it("offers a command that asks first only on its own locked key", () => {
    const w = keys("w: item.");
    expect(w).not.toContain("item.trash");
    expect(w).not.toContain("item.share");
    expect(keys("w: item.s")).toEqual([]);
    expect(at("contexts:\n  vault:\n    w: item.t")).toEqual([]);
    const x = keys("x: item.");
    expect(x).toContain("item.trash");
    expect(x).not.toContain("item.share");
    expect(at("contexts:\n  vault:\n    s: item.s")).toEqual(["item.share"]);
    // Whatever is offered, the file accepts.
    for (const id of keys("w: ")) {
      const parsed = read(binding(`w: ${id}\n`));
      expect(parsed.ok, id).toBe(true);
    }
  });

  it("judges a key the way the file does, whatever its spelling", () => {
    // `X` is `item.purge`'s own locked key, and the file accepts it written
    // any of these ways, so the completion list must offer it for each.
    for (const key of ["X", "Shift+X", "shift+x", "Shift+x"]) {
      expect(keys(`${key}: item.pu`), key).toEqual(["item.purge"]);
      expect(read(binding(`${key}: item.purge\n`)).ok, key).toBe(true);
    }
    expect(keys("Shift+Y: item.pu")).toEqual([]);
  });

  it("offers the macros the file names", () => {
    const source =
      "macros:\n  triage:\n    steps: [listing.first]\nkeybindings:\n  w: macro.";
    expect(at(source)).toEqual(["macro.triage"]);
  });

  it("writes every key it offers as YAML that reads back as that key", () => {
    const suggestions = keys();
    for (const suggestion of [":", "@", "?", "Control+l", "g g", "0", "$"]) {
      const offered = suggestions.find(
        (key) => key.replace(/^"|"$/g, "") === suggestion,
      );
      expect(offered, suggestion).toBeDefined();
      const parsed = parseConfigYaml(`${offered}: nop\n`);
      expect(parsed.ok && Object.keys(parsed.value), suggestion).toEqual([
        suggestion,
      ]);
    }
  });
});

describe("gesture completion (ADR 0170)", () => {
  const at = (source: string) => gestureSuggestions(source, source.length);

  it("knows when the caret is inside gestures:", () => {
    const source = "keybindings:\n  w: listing.next\ngestures:\n  sh";
    expect(inGestures(source, source.length)).toBe(true);
    expect(inGestures("keybindings:\n  w", 16)).toBe(false);
    expect(inGestures("gestures:\n", 0)).toBe(false);
  });

  it("offers gesture names for a key, narrowed to what is typed", () => {
    expect(at("gestures:\n  two-finger-swipe-")).toEqual([
      "two-finger-swipe-left",
      "two-finger-swipe-right",
      "two-finger-swipe-up",
      "two-finger-swipe-down",
    ]);
    expect(at("gestures:\n  sh")).toEqual(["shake"]);
  });

  it("offers only actions a gesture may bind, and the file's own macros", () => {
    const offered = at(
      "macros:\n  top:\n    steps: [listing.first]\ngestures:\n  shake: ",
    );
    expect(offered).toContain("item.favorite");
    expect(offered).toContain("macro.top");
    expect(offered).toContain("nop");
    expect(offered).not.toContain("item.trash");
    expect(offered).not.toContain("register.record");
    expect(at("gestures:\n  shake: item.fav")).toEqual(["item.favorite"]);
  });
});

const tab = (category: string, source: string, caret = source.length) =>
  tabSuggestion(source, caret, suggestSettings(category, source, caret));

describe("what Tab does in the raw editor", () => {
  it("completes only a partly typed word at the end of its line", () => {
    for (const source of ["th", "theme"])
      expect(tab("general", source), source).toBe("theme");
    expect(tab("general", "theme: d")).toBe("dark");
    expect(tab("keybindings", binding("s: item.s"))).toBe("item.share");
    expect(tab("keybindings", binding("w: item.s"))).toBeNull();
    expect(tab("keybindings", binding("Control+"))).toBe('"Control+p"');
  });

  it("leaves Tab alone on an empty line, a finished word or a mid-line caret", () => {
    for (const source of ["", "theme: ", "theme: dark"])
      expect(tab("general", source), source).toBeNull();
    for (const line of ["", "w: ", "w: nop"])
      expect(tab("keybindings", binding(line)), line).toBeNull();
    expect(tab("general", "theme: d", 3)).toBeNull();
  });

  it("never rewrites a macro's steps, its trigger or a context's name", () => {
    const macros =
      "macros:\n  triage:\n    on: unlock\n    steps: [3 listing.next]";
    for (const source of [
      macros,
      `${macros}\n    s`,
      "contexts:\n  v",
      binding("w: listing.next\nmacros:\n  t"),
    ])
      expect(tab("keybindings", source), source).toBeNull();
  });
});

describe("writing a completion", () => {
  it("opens a fresh key with its colon", () => {
    expect(completeAt("th", 2, "theme")).toEqual({
      source: "theme: ",
      caret: 7,
    });
    expect(applySuggestion(binding(), 15, "j")).toBe("keybindings:\n  j: ");
  });

  it("finishes a value without touching the key", () => {
    expect(applySuggestion("theme: d", 8, "dark")).toBe("theme: dark");
    expect(applySuggestion("k:\n  w: it\nz: 1", 10, "item.edit")).toBe(
      "k:\n  w: item.edit\nz: 1",
    );
  });

  it("finishes a key without overwriting the value beside it", () => {
    const done = completeAt(binding("g: help.keymap"), 15, '"g g"');
    expect(done.source).toBe('keybindings:\n  "g g": help.keymap');
    expect(done.caret).toBe(done.source.indexOf("help.keymap"));
  });

  it("reads a quoted key that holds a colon as one key", () => {
    expect(applySuggestion('  ":": ', 7, "nop")).toBe('  ":": nop');
  });
});

describe("keys YAML reads as something else", () => {
  const jump = { w: "listing.next" };
  const original = { "0": "item.edit", ...jump };
  const docFor = (keybindings: SettingsDoc["keybindings"] = {}) => ({
    values: { singleKeys: true },
    keybindings: { ...keybindings },
  });
  function bindingsIn(source: string) {
    const parsed = read(source);
    return parsed.ok && parsed.doc.keybindings;
  }

  it("quotes a key YAML would read as a number or a boolean", () => {
    const doc = {
      ...docFor(original),
      macros: { on: { steps: ["listing.first"] } },
    };
    const source = encodeSettings("keybindings", doc);
    expect(source).toContain('  "0": item.edit');
    expect(source).toContain('  "on":');
    expect(yamlKey("Space")).toBe("Space");
    for (const word of ["true", "False", "null", "yes", "No", "off", "12"])
      expect(yamlKey(word)).toBe(JSON.stringify(word));
    expect(bindingsIn(source)).toEqual(original);
  });

  it("round-trips a `0` binding through the file, keeping every comment", () => {
    const saved = encodeSettings("keybindings", docFor(original))
      .replace('"0": item.edit', '"0": item.edit # zero')
      .replace("w: listing.next", "w: listing.next # like j")
      .replace(/^/, "# my keys\n");
    const patch = (keys: SettingsDoc["keybindings"]) =>
      reconcileSource("keybindings", saved, docFor(keys));
    expect(patch(original)).toBe(saved);
    const edited = { "0": "item.new", ...jump, q: "help.keymap" };
    const moved = patch(edited);
    for (const comment of ["# my keys", "# zero", "# like j"])
      expect(moved).toContain(comment);
    expect(moved.match(/^ {2}"?0"?:/gm)).toHaveLength(1);
    expect(bindingsIn(moved)).toEqual(edited);
    const dropped = patch(jump);
    expect(dropped).toContain("# like j");
    expect(dropped).not.toContain("0");
  });

  it("asks for a bare `0` key to be quoted rather than losing the file", () => {
    const bare = read(binding("0: item.edit\n"));
    expect(bare).toEqual({
      ok: false,
      message: 'Mapping keys must be strings: write "0" in quotes.',
    });
  });

  it("patches a quoted numeric key inside a context the same way", () => {
    const saved = 'contexts:\n  vault:\n    "0": item.edit # zero\n';
    const out = reconcileSource("keybindings", saved, {
      ...docFor(),
      contexts: { vault: { "0": "item.new" } },
    });
    expect(out).toContain("# zero");
    expect(out.match(/^ {4}"?0"?:/gm)).toHaveLength(1);
    const parsed = read(out);
    expect(parsed.ok && parsed.doc.contexts).toEqual({
      vault: { "0": "item.new" },
    });
  });
});

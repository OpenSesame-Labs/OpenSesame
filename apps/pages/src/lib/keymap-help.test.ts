/** @vitest-environment jsdom */
/**
 * ADR 0156: the `?` sheet is drawn from the keys in force. A key moved onto
 * another command leaves its old row and joins the new one; a key taken away
 * is gone; nothing is appended beside a stale default.
 */
import { keymapCommands } from "@opensesame/app-core/lib/keymap/commands.js";
import {
  EMPTY_KEYMAP,
  type KeymapConfig,
} from "@opensesame/app-core/lib/keymap/config.js";
import { describe, expect, it } from "vitest";
import { GESTURE_HELP, gestureHelpRows } from "./gesture-help.js";
import { KEYMAP_HELP_CORE, keymapHelpRows } from "./keymap-help.js";

const config = (changes?: Partial<KeymapConfig>) => ({
  ...EMPTY_KEYMAP,
  ...changes,
});
const sheet = (changes?: Partial<KeymapConfig>) =>
  keymapHelpRows(
    ["v", "s"],
    { voice: true, share: true },
    { config: config(changes), commands: keymapCommands() },
  );
const unbind = (...keys: string[]) =>
  sheet({ bindings: Object.fromEntries(keys.map((key) => [key, "nop"])) });
const touch = (changes?: Partial<KeymapConfig>, motion = true) =>
  gestureHelpRows({ config: config(changes), motion });

function keysOf(rows: ReturnType<typeof sheet>, action: string) {
  return rows.filter(([, label]) => label === action).map(([keys]) => keys);
}

describe("the sheet drawn from the keys in force", () => {
  const enter = ["Open or activate", "Enter"] as const;
  const esc = ["Leave the field, then the pane", "Esc"] as const;
  function expectKeys(
    rows: ReturnType<typeof sheet>,
    ...expected: (readonly [action: string, ...keys: string[]])[]
  ) {
    for (const [action, ...keys] of expected)
      expect(keysOf(rows, action), action).toEqual(keys);
  }

  it("reads as authored while nothing has been rebound", () => {
    expect(sheet()).toEqual([
      ...KEYMAP_HELP_CORE,
      ["g v/s", "Go to a section"],
    ]);
  });

  it("moves j off Move and onto Edit, with no second row beside the old one", () => {
    const rows = sheet({ bindings: { j: "item.edit" } });
    const text = rows.map(([keys, action]) => `${keys} — ${action}`);
    expect(text).not.toContain("j / k or arrows — Move");
    expect(text.join("\n")).not.toMatch(/\bj\b.*Move/);
    expect(text.filter((line) => line.endsWith("— Edit"))).toHaveLength(1);
    // The count row follows what is bound: j is gone, the arrow and k remain.
    expectKeys(
      rows,
      ["Next row", "↓"],
      ["Edit", "j / e"],
      ["Repeat a motion", "3↓  10k"],
    );
  });

  it("drops a row once every key of its commands is taken away", () => {
    const rows = unbind("H", "M", "L");
    expectKeys(rows, ["High, mid, low"]);
    expect(rows.some(([keys]) => keys === "H / M / L")).toBe(false);
  });

  it("keeps the fixed Enter when Dive or climb is rebuilt", () => {
    expectKeys(
      unbind("l"),
      enter,
      ["Climb out", "h / ← / Bksp"],
      ["Dive in", "→"],
    );
  });

  it("still names Esc when the search key is unbound", () => {
    expectKeys(unbind("/"), esc, ["Search this pane"]);
  });

  it("still names Esc and Enter with single keys switched off", () => {
    expectKeys(sheet({ singleKeys: false }), esc, enter);
  });

  it("still names Enter when every dive and climb key is unbound", () => {
    const rows = unbind("l", "h", "ArrowRight", "ArrowLeft", "Backspace");
    expectKeys(rows, enter, ["Dive in"], ["Climb out"]);
  });

  it("follows a person's keys for a command the sheet has no row for", () => {
    const rows = sheet({ bindings: { w: "help.keymap", "?": "nop" } });
    expectKeys(rows, ["Keyboard help (yours)", "w"], ["unbound", "?"]);
  });

  it("says where a key of one listing holds", () => {
    const rows = sheet({ contexts: { vault: { w: "item.edit" } } });
    expect(rows.filter(([keys]) => keys === "w")).toHaveLength(1);
    expect(rows.find(([keys]) => keys === "w")?.[1]).toMatch(/yours, /);
  });

  it("stops naming a jump key that was handed to something else", () => {
    const rows = unbind("g s");
    expect(keysOf(rows, "Go to a section")[0]).toBe("g v");
  });
});

describe("the sheet a finger reads", () => {
  it("is the fixed gestures alone until the keymap is known", () => {
    expect(gestureHelpRows()).toBe(GESTURE_HELP);
  });

  it("lists every gesture in force with what it runs", () => {
    const rows = touch();
    expect(rows.slice(0, GESTURE_HELP.length)).toEqual(GESTURE_HELP);
    expect(rows).toEqual(
      expect.arrayContaining([
        ["Two-finger swipe left", "Dive in"],
        ["Two-finger swipe right", "Climb out"],
        ["Two-finger tap", "Command bar"],
        ["Shake the phone", "Keyboard help"],
        ["Two-finger swipe up", "Last row"],
        ["Two-finger swipe down", "First row"],
      ]),
    );
  });

  it("follows a gesture a person moved, and drops one they struck", () => {
    const rows = touch({
      gestures: { "two-finger-tap": "item.new", "two-finger-swipe-up": "nop" },
    });
    expect(rows).toContainEqual(["Two-finger tap", "New item"]);
    expect(rows.map(([gesture]) => gesture)).not.toContain(
      "Two-finger swipe up",
    );
  });

  it("offers no shake where the phone cannot make one, or it is switched off", () => {
    for (const rows of [touch({}, false), touch({ motion: false })]) {
      expect(rows.map(([gesture]) => gesture)).not.toContain("Shake the phone");
    }
  });
});

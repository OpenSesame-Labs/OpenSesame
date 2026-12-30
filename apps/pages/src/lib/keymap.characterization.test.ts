/** @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerContributionForTest } from "@opensesame/app-core/lib/contributions.js";
import * as fc from "fast-check";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { keymapHelp, registerVaultKeymap } from "./keymap.js";
import {
  listing,
  registerShellJumps,
  resetKeymapDom,
  shortcuts,
  vault,
} from "./keymap.test-harness.js";

afterEach(resetKeymapDom);

// The snapshots describe the complete shell, including contributed g jumps.
// Leave the generated streams on the unextended listing.
describe("listing keymap copy", () => {
  it("says exactly this on the ? sheet", () => {
    onTestFinished(registerShellJumps());
    expect([...keymapHelp()]).toMatchSnapshot();
  });
});

describe("listing keymap session", () => {
  it("records this dispatch log for a vim-like pass", () => {
    onTestFinished(registerShellJumps());
    const { tree, key, type, navigate, showHelp } = listing();
    const calls: string[] = [];
    for (const [name, action] of Object.entries(tree)) {
      if (!vi.isMockFunction(action))
        throw new Error(`Expected a spy for ${name}`);
      action.mockImplementation((...args) => {
        calls.push(args.length ? `${name}:${args.join(",")}` : name);
      });
    }
    showHelp.mockImplementation(() => calls.push("help"));
    type("j5kggG1G");
    key("d", { ctrlKey: true });
    type("Hga");
    key("?", { shiftKey: false });

    expect({
      calls,
      navigate: navigate.mock.calls.map(([path]) => path),
    }).toMatchSnapshot();
  });
});

const keys = fc.constantFrom(
  ..."jkhlGg0159HML",
  "Enter",
  "/",
  "Escape",
  "Tab",
  " ",
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
  "PageDown",
  "Backspace",
  ..."$ynqa",
);

describe("listing keymap properties", () => {
  it("any finite key stream stays inside the count cap and does not throw", () => {
    fc.assert(
      fc.property(fc.array(keys, { maxLength: 48 }), (stream) => {
        const counts: number[] = [];
        const record = (n = 1) => {
          counts.push(n);
        };
        const release = registerVaultKeymap(
          vault({ next: record, previous: record }),
        );
        try {
          const { key } = shortcuts();
          expect(() => {
            for (const name of stream) key(name, { shiftKey: false });
          }).not.toThrow();
          for (const count of counts) {
            expect(count).toBeGreaterThanOrEqual(1);
            expect(count).toBeLessThanOrEqual(999);
          }
        } finally {
          release();
        }
      }),
      { numRuns: 40 },
    );
  });
});

/**
 * Contract: DESIGN.md, the in-app `?` sheet, and the handler speak the same
 * keymap. A motion that lands in one and not the others is a broken TUI.
 */

const here = dirname(fileURLToPath(import.meta.url));
const design = readFileSync(resolve(here, "../../../../DESIGN.md"), "utf8");
const vfs = readFileSync(
  resolve(here, "../../../../docs/design/vault-vfs.md"),
  "utf8",
);

const REQUIRED_IN_DESIGN = [
  "5j",
  "Ctrl-d",
  "Ctrl-f",
  "Ctrl-l",
  "H",
  "M",
  "L",
  "gg",
  "Backspace",
  "Tab",
  "g v/c/a/i/w/y/s",
  "Shift+F10",
  "Shift+Enter",
  "`q{a–z}`",
  "`@@`",
];

describe("listing keymap contract", () => {
  it("the in-app sheet spells out only the jumps that are registered", () => {
    expect(keymapHelp().at(-1)).toEqual(["g v/s", "Go to a section"]);
    onTestFinished(registerShellJumps());
    const bare = keymapHelp().map(([keys]) => keys);
    // The voice (support.local-ai) and the share (sharing.drops) are rows
    // only while their capability contributed the control.
    onTestFinished(
      registerContributionForTest("command-assist", {
        id: "voice",
        order: 0,
        interpret: async () => ({ source: "none", reason: "" }),
        Voice: () => null,
      }),
    );
    onTestFinished(
      registerContributionForTest("secret-share", {
        id: "drop",
        order: 0,
        Panel: () => null,
      }),
    );
    const keys = keymapHelp().map(([keys]) => keys);
    expect(bare).toEqual(keys.filter((key) => key !== "m" && key !== "s"));
    expect(keys).toEqual([
      "Ctrl-l / :",
      "m",
      "j / k or arrows",
      "3j  10k",
      "Ctrl-d / u",
      "Ctrl-f / b or PgUp/Dn",
      "H / M / L",
      "gg / G  0 / $",
      "l / h  Enter  Backspace",
      "Tab / Shift-Tab",
      "F6",
      "/  Esc",
      "y / u",
      "e / x",
      "n / .",
      "s",
      "qa … q  @a  @@",
      "Shift-F10 / Shift-Enter / Menu",
      "g v/c/a/i/w/y/s",
    ]);
  });

  it("DESIGN.md names every motion the sheet advertises", () => {
    for (const token of REQUIRED_IN_DESIGN) {
      expect(design, `DESIGN.md must mention ${token}`).toContain(token);
    }
  });

  it("the VFS design doc names the rail and vault as two listings", () => {
    expect(vfs).toContain("registerRailKeymap");
    expect(vfs).toContain("registerVaultKeymap");
    expect(vfs).toContain("Tab");
    expect(vfs).toContain("[count]");
  });
});

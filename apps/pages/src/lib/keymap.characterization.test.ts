/** @vitest-environment jsdom */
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

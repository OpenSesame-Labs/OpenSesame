import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openDeviceKeyForm } from "./front-door.mjs";

/**
 * Locator double for the leave-or-seal wait. `isVisible` throws when the
 * seal is in strict mode, the way Playwright does for more than one match.
 * `or().first().waitFor` resolves once either target is painted.
 */
function createPage(initial = {}) {
  const state = {
    seal: initial.seal ?? false,
    strictSeal: initial.strictSeal ?? false,
    setup: initial.setup ?? false,
    lead: initial.lead ?? false,
    clicks: [],
  };

  function button(key) {
    const loc = {
      async isVisible() {
        if (key === "seal" && state.strictSeal) {
          throw new Error("strict mode violation");
        }
        return Boolean(state[key]);
      },
      async count() {
        if (key === "seal" && state.strictSeal) return 2;
        return state[key] ? 1 : 0;
      },
      async present() {
        if (key === "seal" && state.strictSeal) return true;
        return Boolean(state[key]);
      },
      async click() {
        state.clicks.push(key);
        if (key === "lead") state.seal = true;
      },
      async waitFor() {
        if (key === "seal" && state.strictSeal) return;
        if (!state[key]) throw new Error(`timed out waiting for ${key}`);
      },
      first() {
        return loc;
      },
      or(other) {
        return {
          first() {
            return {
              async waitFor() {
                const started = Date.now();
                while (Date.now() - started < 3000) {
                  if ((await loc.present()) || (await other.present())) return;
                  await new Promise((resolve) => setTimeout(resolve, 5));
                }
                throw new Error("leave or seal did not paint");
              },
            };
          },
        };
      },
    };
    return loc;
  }

  const page = {
    getByRole(role, options) {
      const name = options?.name;
      if (role === "heading" && name === "Use a passkey") return button("seal");
      if (role === "button" && name === "Set up your own")
        return button("setup");
      if (role === "button" && name === "Default") return button("lead");
      if (role === "button" && name === "Continue on localhost") {
        return button("localhost");
      }
      if (role === "button" && name instanceof RegExp) return button("dismiss");
      throw new Error(`unexpected role ${role} ${String(name)}`);
    },
  };
  return { page, state };
}

describe("openDeviceKeyForm", () => {
  it("waits until the seal or the door paints before it clicks setup", async () => {
    const { page, state } = createPage();
    const pending = openDeviceKeyForm(page);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(state.clicks, []);
    state.setup = true;
    state.lead = true;
    await pending;
    assert.deepEqual(state.clicks, ["setup", "lead"]);
  });

  it("stays on the seal when strict mode would throw from isVisible", async () => {
    const { page, state } = createPage({ strictSeal: true });
    await openDeviceKeyForm(page);
    assert.deepEqual(state.clicks, []);
  });

  it("returns without setup once the passkey seal is already painted", async () => {
    const { page, state } = createPage({ seal: true, setup: true, lead: true });
    await openDeviceKeyForm(page);
    assert.deepEqual(state.clicks, []);
  });
});

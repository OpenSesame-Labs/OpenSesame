/**
 * The capture verbs kept outside `capture-evidence.mjs`: menus and settings
 * files, the ceremonies a link opens, and places the two builds draw
 * differently. `press` is that script's tap-or-click, so a phone capture taps.
 */
import { approvalSteps } from "./capture-approval-steps.mjs";
import { ceremonySteps } from "./capture-ceremony-steps.mjs";
import { factorSteps } from "./capture-factor-steps.mjs";
import { fileSteps } from "./capture-file-steps.mjs";
import { invokeSteps } from "./capture-invoke-steps.mjs";
import { markSteps } from "./capture-mark-steps.mjs";
import { memberSteps } from "./capture-member-steps.mjs";
import { menuSteps } from "./capture-menu-steps.mjs";
import { orgSignInSteps } from "./capture-org-signin-steps.mjs";
import { placeSteps } from "./capture-place-steps.mjs";
import { railSteps } from "./capture-rail-steps.mjs";
import { routingSteps } from "./capture-routing-steps.mjs";
import { pluginAndWalkSteps } from "./capture-settings-walk-steps.mjs";
import { sealLocalOnly, unlockWithPasskey } from "./pages-journey.mjs";

/**
 * Capture verbs for the network a person is on — a screen that answers
 * differently offline is only evidenced by taking the device offline — and
 * for finding what a reset said about it, wherever the build put it.
 */
function networkSteps() {
  return {
    /** Lose the connection, the way a phone loses signal: `navigator.onLine` goes false. */
    async goOffline(page) {
      await page.context().setOffline(true);
      await page.waitForTimeout(400);
    },
    /**
     * Look for the reset's panel — the question, or what a reset left
     * behind — and bring it into the middle of the screen. One build keeps
     * it at the card's foot, another at its head; both are pictured showing
     * it. Skipped when there is none.
     */
    async lookForResetPanel(page) {
      const panel = page.locator(".unlock__danger").first();
      if (!(await panel.count())) return;
      await panel.evaluate((node) => {
        node.scrollIntoView({ block: "center", behavior: "instant" });
      });
      await page.waitForTimeout(600);
    },
  };
}

/**
 * Keys pressed on the page itself, not in a capture field: what a person at
 * the keyboard does before the shell's handler reads a half-typed sequence.
 */
function keySteps() {
  return {
    /**
     * Press keys on the page, then wait `wait` ms. A field that holds focus is
     * blurred first: a key pressed there would be typed, not read by the shell.
     */
    async keysOptional(page, { keys, wait = 0 }) {
      const typing = await page.evaluate(() => {
        const node = document.activeElement;
        return (
          node instanceof HTMLInputElement ||
          node instanceof HTMLTextAreaElement ||
          node instanceof HTMLSelectElement
        );
      });
      if (typing) await page.evaluate(() => document.activeElement?.blur());
      for (const key of keys) await page.keyboard.press(key);
      await page.waitForTimeout(wait);
    },
  };
}

async function sealPasskey(page) {
  await sealLocalOnly(page);
}

export function extraSteps({ press }) {
  return {
    ...menuSteps({ press }),
    ...ceremonySteps({ press }),
    ...approvalSteps(),
    ...factorSteps({ press }),
    ...fileSteps({ press }),
    ...invokeSteps(),
    ...keySteps(),
    ...markSteps({ press }),
    ...memberSteps({ press }),
    ...placeSteps(),
    ...railSteps({ press }),
    ...routingSteps(),
    ...orgSignInSteps(),
    ...networkSteps(),
    sealPasskey,
    /** Reload and unlock, for a change a device only picks up on a cold load. */
    async reloadUnlock(page) {
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForTimeout(5200);
      await unlockWithPasskey(page);
      await page.waitForTimeout(1400);
    },
    ...pluginAndWalkSteps(),
    /**
     * Pick a labelled radio when this build has it — a connector's
     * connection method. A base build without the choice is a legitimate
     * difference, not a miss.
     */
    async chooseOptional(page, name) {
      const radio = page.getByRole("radio", { name, exact: true }).first();
      if ((await radio.count()) && (await radio.isEnabled())) {
        await press(radio);
        await page.waitForTimeout(500);
      }
    },
    /**
     * Choose an option in a labelled native select, by its visible text —
     * a grant's resource kind, connector or policy. A select or option this
     * build does not have is a failure, not a quieter picture.
     */
    async select(page, { label, option }) {
      const field = page.getByLabel(label, { exact: true }).first();
      if (!(await field.count()))
        throw new Error(
          `capture-evidence select("${label}"): no field matched — refusing a silent miss`,
        );
      await field.selectOption({ label: option });
      await page.waitForTimeout(400);
    },
    /**
     * Choose an option in a labelled select when this build has it — a
     * device's platform. A base build without the field is a legitimate
     * difference, not a miss.
     */
    async selectOptional(page, { label, value }) {
      const select = page.getByLabel(label, { exact: true }).first();
      if ((await select.count()) && (await select.isEnabled())) {
        await select.selectOption(value);
        await page.waitForTimeout(400);
      }
    },
    /**
     * Type into a labelled field when this build has it — an endpoint a base
     * build asks for somewhere else. A missing field is a legitimate
     * difference, not a miss.
     */
    async fillOptional(page, { label, text }) {
      const field = page.getByLabel(label, { exact: true }).first();
      if (!(await field.count()) || !(await field.isEnabled())) return;
      // A label can name a key in the other build; only a real field is filled.
      if (!(await field.evaluate((node) => node.matches("input, textarea"))))
        return;
      await field.fill(text);
      await page.waitForTimeout(300);
    },
    /**
     * Press keys into a key-capture field (Settings › Keybindings) when one
     * holds focus, then wait `wait` ms — the capture keeps a sequence once the
     * keymap's timeout lapses. With no capture focused (a base build without
     * one) nothing is pressed: a stray `k` would move the page's listing.
     */
    async captureKeysOptional(page, { keys, wait = 0 }) {
      const capturing = await page.evaluate(
        () => document.activeElement?.closest("[data-key-capture]") != null,
      );
      if (!capturing) return;
      for (const key of keys) await page.keyboard.press(key);
      await page.waitForTimeout(wait);
    },
    /** Type a slash into the status-line command field. */
    async slash(page) {
      const field = page.locator("#command-bar-input");
      await field.click();
      await field.fill("/");
      await page.waitForTimeout(400);
    },
  };
}

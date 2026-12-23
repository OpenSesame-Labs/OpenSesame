/** The current owner seal and joiner-local-vault ceremonies, using only keys. */
import { expect } from "@playwright/test";
import { inLiveSession } from "./live-joined.mjs";
import { peerStates } from "./live-rtc.mjs";

const PIN = "48291037";

/** Where the keyboard is, in words a failure can quote. */
function whereFocus(selector) {
  const el = document.activeElement;
  if (!el || el === document.body) return "on <body>";
  const name = el.getAttribute("aria-label") || el.id || el.tagName;
  if (!el.closest(selector)) return `outside ${selector}: ${name}`;
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  if (box.width === 0 || box.height === 0 || style.visibility === "hidden")
    return `hidden: ${name}`;
  if (!el.matches(":focus-visible")) return `no focus ring: ${name}`;
  return "ok";
}

/**
 * What the keyboard is on. A tree taller than the pane it scrolls in can never
 * be wholly on screen, so the shell reveals its current row instead
 * (`use-vault-focus.ts`): there, that row is where the keyboard is, and it is
 * null unless it is marked as the current one.
 */
function heldControl() {
  const held = document.activeElement;
  const pane = held.matches('[role="tree"]') ? held.parentElement : null;
  if (!pane || held.clientHeight <= pane.clientHeight) return held;
  const row = document.getElementById(
    held.getAttribute("aria-activedescendant") ?? "",
  );
  return row?.getAttribute("aria-selected") === "true" ? row : null;
}

/**
 * Ringed is not seen: the focused control must sit inside the viewport and be
 * what a finger or a pointer hits at its centre, not the sticky strip or bar
 * that scrolled over it (AGENTS.md §5, "visible, useful focus").
 */
function whereSeen(el) {
  if (!el) return "in a tree that marks no current row";
  const box = el.getBoundingClientRect();
  const name = el.getAttribute("aria-label") || el.id || el.tagName;
  const where = `${Math.round(box.width)}x${Math.round(box.height)} at (${Math.round(box.left)},${Math.round(box.top)})`;
  const inside =
    box.top >= 0 &&
    box.left >= 0 &&
    box.bottom <= window.innerHeight &&
    box.right <= window.innerWidth;
  if (!inside) return `outside the viewport: ${name}, ${where}`;
  const x = box.left + box.width / 2;
  const hit = document.elementFromPoint(x, box.top + box.height / 2);
  if (hit && (el === hit || el.contains(hit) || hit.contains(el))) return "ok";
  return `covered by ${hit?.className || hit?.tagName}: ${name}, ${where}`;
}

/**
 * The keyboard is inside `selector`, on something drawn, ringed, inside the
 * viewport and not covered by other chrome — not <body>.
 */
export async function focusIn(page, selector, what) {
  const read = async () => {
    const found = await page.evaluate(whereFocus, selector);
    if (found !== "ok") return found;
    return page.evaluate(whereSeen, await page.evaluateHandle(heldControl));
  };
  await expect
    .poll(read, { message: `${what}: focus`, timeout: 10_000 })
    .toBe("ok");
}

/** Only an unsettled connection is eligible for the loopback retry. */
export class LiveConnectionTimeout extends Error {}

/** These two browsers share a machine; authorize its address through Routes. */
export async function nameKeyboardMachine(page, tabTo) {
  const panel = page.getByRole("dialog", {
    name: "Share personal",
    exact: true,
  });
  const advanced = panel.locator("summary").filter({ hasText: /^Advanced$/ });
  await tabTo(page, advanced);
  await page.keyboard.press("Enter");
  const field = panel.getByLabel("Tailnet, VPN or LAN address", {
    exact: true,
  });
  await tabTo(page, field);
  await page.keyboard.insertText("127.0.0.1");
  const add = panel.getByRole("button", {
    name: "Add the address",
    exact: true,
  });
  await expect(add).toBeEnabled();
  await tabTo(page, add);
  await page.keyboard.press("Enter");
  await expect(panel.getByText("127.0.0.1", { exact: true })).toBeVisible();
  await expect(field).toHaveValue("");
  await tabTo(page, advanced);
  await page.keyboard.press("Enter");
}

/** Consent to the owner's explicitly named same-machine route using keys. */
export async function allowKeyboardMachine(page, tabTo) {
  const allow = page.getByRole("button", {
    name: "Allow the owner's addresses",
    exact: true,
  });
  await expect(allow).toBeVisible();
  await tabTo(page, allow);
  await page.keyboard.press("Enter");
}

/** A phone draws one shell offer above the task, never two (ADR 0225). */
async function oneShellOffer(page) {
  if (page.viewportSize().width > 900) return;
  const drawn = await page
    .locator(".first-visit-seat:not(:empty), .recommendation-preview")
    .filter({ visible: true })
    .count();
  expect(drawn, "shell offers stacked above the vault").toBeLessThan(2);
}

/** Joining opens the person's own vault; return to shared items with keys. */
export async function reopenKeyboardSession(page, tabTo) {
  try {
    await expect(inLiveSession(page)).toBeAttached({ timeout: 45_000 });
  } catch (cause) {
    throw new LiveConnectionTimeout("The live session did not connect", {
      cause,
    });
  }
  await focusIn(page, ".vault", "after Connect opens the local vault");
  await oneShellOffer(page);
  const open = page
    .getByRole("button", { name: "Open live session", exact: true })
    .filter({ visible: true });
  await tabTo(page, open);
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("img", { name: "Joined Team" })).toBeVisible({
    timeout: 45_000,
  });
  // The persistent shell key hands focus to the destination's joined status.
  await expect(page.locator("#live-status")).toBeFocused();
  await focusIn(page, "#live-status", "after opening shared items");
  const leave = page
    .locator(".live-join")
    .getByRole("button", { name: "Leave the session", exact: true });
  await expect(leave).toBeVisible();
  await tabTo(page, leave);
  await expect(leave).toBeFocused();
  await focusIn(page, ".live-join", "after tabbing into the shared session");
}

/** Real ICE state, without UI text, protocol bodies or credentials. */
export async function showKeyboardPeers(owner, joiner) {
  for (const [who, page] of [
    ["owner", owner],
    ["joiner", joiner],
  ]) {
    console.error(
      `${who} peer states: ${JSON.stringify(await peerStates(page))}`,
    );
  }
}

export async function sealLiveKeyboardOwner(page, tabTo, width) {
  await expect(
    page.getByRole("button", { name: "Set up your own" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("button", { name: "Skip all" }));
  await page.keyboard.press("Enter");
  await tabTo(
    page,
    page.getByRole("button", { name: "Use without an account" }),
  );
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("tab", { name: "PIN", exact: true }));
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Device PIN", { exact: true })).toBeFocused();
  await page.keyboard.insertText(PIN);
  await tabTo(page, page.getByLabel("Confirm PIN", { exact: true }));
  await page.keyboard.insertText(PIN);
  const consent = page.getByRole("checkbox", {
    name: "I understand this vault cannot be recovered.",
    exact: true,
  });
  await tabTo(page, consent);
  await page.keyboard.press("Space");
  await expect(consent).toBeChecked();
  const seal = page.getByRole("button", { name: "Seal with PIN", exact: true });
  await expect(seal).toBeEnabled();
  await tabTo(page, seal);
  await page.keyboard.press("Enter");
  await expect(page.locator(".vault")).toBeVisible({ timeout: 30_000 });
  if (width !== 1280) {
    await expect(page.locator(".railtree")).toBeFocused();
    await page.keyboard.press("Enter");
  }
}

export async function prepareLiveKeyboardJoiner(page, tabTo) {
  await tabTo(page, page.getByLabel("Your vault PIN", { exact: true }));
  await page.keyboard.insertText(PIN);
  await tabTo(page, page.getByLabel("Confirm PIN", { exact: true }));
  await page.keyboard.insertText(PIN);
  const consent = page.getByRole("checkbox", {
    name: "I understand this vault cannot be recovered.",
    exact: true,
  });
  await tabTo(page, consent);
  await page.keyboard.press("Space");
  await expect(consent).toBeChecked();
}

/** The joiner opens the link, fills the form and asks; the request code. */
export async function joinerAsks(page, { link, code, tabTo }) {
  await page.goto(link, { waitUntil: "networkidle" });
  await expect(
    page.getByRole("heading", { level: 1, name: "Join a session" }),
  ).toBeVisible({ timeout: 20_000 });
  // A device that has not chosen Live sessions is asked first (ADR 0130).
  const apply = page.getByRole("button", { name: "Apply configuration" });
  if (await apply.isVisible().catch(() => false)) {
    await tabTo(page, apply);
    await page.keyboard.press("Enter");
  }
  const codeField = page.getByLabel("Code", { exact: true });
  if (code) {
    await tabTo(page, codeField);
    await page.keyboard.insertText(code.toLowerCase());
  }
  await tabTo(page, page.getByLabel("Your name"));
  await page.keyboard.insertText("Ada Lovelace");
  await prepareLiveKeyboardJoiner(page, tabTo);
  await tabTo(
    page,
    page.getByRole("button", { name: "Ask to join", exact: true }),
  );
  await page.keyboard.press("Enter");
  const copy = page.getByRole("button", { name: "Copy your join request" });
  // A join request waits on this browser's ICE gathering.
  await expect(copy, "asking lands on the request code").toBeFocused({
    timeout: 20_000,
  });
  await focusIn(page, ".live-join", "after asking");
  await page.keyboard.press("Enter");
  return page.evaluate(() => navigator.clipboard.readText());
}

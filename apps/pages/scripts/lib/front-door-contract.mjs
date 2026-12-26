// The front door and the ceremony behind it (ADR 0115, ADR 0150), on the production
// origin: what a device nobody has set up shows first, and what "Choose
// features first" walks through. Split from verify-static-origin.mjs like the other
// contracts so the walk stays one screen per file.

import { readFileSync } from "node:fs";
import { loadInventory } from "./capability-compose-state.mjs";

const CANONICAL_ICON = `data:image/svg+xml;base64,${readFileSync(
  new URL("../../public/icon.svg", import.meta.url),
).toString("base64")}`;

/** Only the canonical inline tab icon is supported; install icons remain assets. */
export function canonicalTabIcon(icons) {
  return (
    icons.length === 1 &&
    icons[0].type === "image/svg+xml" &&
    icons[0].href === CANONICAL_ICON
  );
}

/** How many optional capabilities the catalog this build ships declares. */
async function optionalCapabilityCount() {
  const { catalog } = await loadInventory();
  return catalog.capabilities.filter((entry) => entry.tier === "optional")
    .length;
}

async function count(page, role, name, exact = false) {
  return page.getByRole(role, { name, exact }).count();
}

/**
 * A. The first screen: one form that makes a vault from a passkey, and a link
 * for every other start (ADR 0232). No sign-in: a device with no vault has
 * nothing to sign in to, and no provider is set up until a person adds one.
 * The door does not ask for a password.
 */
export async function checkFrontDoor(page, check, text) {
  check(
    (await count(page, "heading", "Create your vault", true)) === 1,
    "the first screen is the form that makes a vault",
  );
  check(
    /You don’t need an account or an email/.test(text),
    "the first screen says no account or email is needed",
  );
  check(!/This device is empty/.test(text), "no setup wall");
  for (const field of ["Password", "Type it again"])
    check(
      (await page.getByLabel(field, { exact: true }).count()) === 0,
      `the create form does not ask for "${field}"`,
    );
  for (const [name, label] of [
    ["Create my vault", "one main action on the door"],
    ["Try it without saving", "guest road on the door"],
    [
      "Import passwords from a file",
      "import road on the door: a vault can begin from a backup or a .env file (ADR 0188)",
    ],
    [
      "Join a session",
      "join road on the door, even on the shared origin (ADR 0150)",
    ],
    ["Choose features first", "setup road on the door"],
  ]) {
    check((await count(page, "button", name)) === 1, label);
  }
  for (const [name, label] of [
    ["Continue with Google", "no Google button on the door"],
    ["Continue as guest", "no full-size guest button on the door"],
    ["Skip to the guest vault", "no unlock-footer guest link on the door"],
    ["Sign in instead", "no sign-in until a provider is set up"],
    [
      "Use a passkey instead",
      "no device-key road on the passkey create door",
    ],
    [
      "Use a passkey or PIN instead",
      "no passkey-or-PIN road on the passkey-only create door",
    ],
  ]) {
    check((await count(page, "button", name, true)) === 0, label);
  }
  const icons = await page.evaluate(() =>
    Array.from(document.querySelectorAll('link[rel~="icon"]'), (icon) => ({
      href: icon.getAttribute("href"),
      type: icon.getAttribute("type"),
    })),
  );
  check(
    canonicalTabIcon(icons),
    "exactly one tab icon embeds the canonical SVG with the correct MIME type",
  );
}

/**
 * A2. "Choose features first": the composition ceremony (ADR 0130).
 *
 * A device that has approved nothing opens on the configuration choice
 * (ADR 0154). Custom enters the one tab, `capabilities`, and nothing else.
 * The ceremonies for connectors, backups, AI, identity and MFA are
 * contributions their capabilities register, so a household that never
 * chose external connectors is never asked for a directory endpoint —
 * which is the product requirement this walk exists to hold. Skip all leads
 * back to the create page, with every road still on it.
 */
export async function walkSetupCeremony(page, check, snap) {
  await page.getByRole("button", { name: "Choose features first" }).click();
  const onChoice = await snap(page, "A2-setup-configuration");
  for (const choice of ["Minimal", "Default", "Full", "Custom"]) {
    check(
      (await count(page, "button", choice, true)) === 1,
      `setup offers "${choice}"`,
    );
  }
  check(
    !/How should this installation start\?/.test(onChoice),
    "the configuration choice has no question-title",
  );
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  const onSetup = await snap(page, "A2-setup");
  // Connectors, identity and MFA panels register when those extensions are
  // on (ADR 0153). A fresh device has only the capabilities step.
  const tabs = (await page.getByRole("tab").allTextContents())
    .map((text) => text.trim().toLowerCase())
    .sort();
  check(
    (await page
      .getByRole("tab", { name: "capabilities", selected: true })
      .count()) === 1 && tabs.join(",") === "capabilities",
    `setup opens on the capabilities tab alone (${tabs.join(", ")})`,
  );
  check(
    (await page.getByLabel("Directory endpoint").count()) === 0,
    "no directory endpoint is asked for on the capabilities tab",
  );
  check(
    !/Where do backups live\?|Should a code follow the key\?|Who runs the model\?|How do people sign in\?|Which connectors are already authorized\?|What should this vault sync with\?/.test(
      onSetup,
    ),
    "setup ceremony has no question-title subheaders",
  );
  for (const road of [
    "Use the minimal configuration",
    "Customize this installation",
  ]) {
    check(
      (await count(page, "button", road)) === 1,
      `the ceremony offers "${road}"`,
    );
  }
  check(
    (await count(page, "button", "Join an existing instance")) === 0,
    "the join road is withheld where no operator requires anything",
  );

  await page
    .getByRole("button", { name: /Customize this installation/ })
    .click();
  await snap(page, "A2-setup-purpose");
  const purposes = await page
    .locator(".purpose .preset__name")
    .allTextContents();
  check(
    purposes.join("|") === "Personal|Family|Homelab|Organization|Custom",
    `the purposes are offered in order (${purposes.join(", ")})`,
  );

  await page.getByRole("button", { name: /^Family/ }).click();
  const cards = await snap(page, "A2-setup-cards");
  const rows = await page.locator(".capcards > li").count();
  // One card per optional capability, read from the catalog the build ships,
  // so a capability another branch adds changes this number and not this file.
  // The always-on ones (sharing.drops among them) are not cards.
  const optional = await optionalCapabilityCount();
  check(
    rows === optional,
    `choosing a purpose draws one card per optional capability, none for always-on ones (${rows} of ${optional})`,
  );
  check(
    (await count(page, "button", "Save on this device")) === 1 &&
      !/applied · saved on this device/.test(cards),
    "a purpose is a preview: nothing is applied until it is saved (ADR 0130 consent)",
  );

  await page.getByRole("button", { name: "Skip all" }).click();
  const back = await snap(page, "A2-back");
  check(
    /Create your vault/.test(back) &&
      (await count(page, "button", "Create my vault")) === 1 &&
      (await count(page, "button", "Join a session")) === 1 &&
      (await count(page, "button", "Import passwords from a file")) === 1,
    "skip all leads back to the create page, with join and import still on it",
  );
}

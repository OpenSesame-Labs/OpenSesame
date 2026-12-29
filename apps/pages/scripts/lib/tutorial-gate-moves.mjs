/**
 * The gate tutorials that wait for a move. The move leaves the gate, for setup,
 * a join or an open vault, so each is walked twice from the gate it starts on:
 * by pointer, then by keyboard.
 */

import { createPage, doorSetup } from "./front-door.mjs";
import { hasUsableFocus } from "./tutorial-focus.mjs";
import { startTutorial, walkSteps } from "./tutorial-walk.mjs";

async function door(page, { origin, base }) {
  await page.goto(`${origin}${base}`, { waitUntil: "networkidle" });
  await createPage(page).waitFor({ timeout: 30000 });
}

async function setupChoice(page, env) {
  await door(page, env);
  await doorSetup(page).click();
  await page.getByRole("button", { name: "Custom" }).waitFor();
}

async function setupTabs(page, env) {
  await setupChoice(page, env);
  await page.getByRole("button", { name: "Custom" }).click();
  await page.getByRole("tablist", { name: "Setup step" }).waitFor();
}

/** A load locks the vault this device already holds. */
async function locked(page, { origin, base }) {
  await page.goto(`${origin}${base}vault`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: "Unlock with passkey" })
    .waitFor({ timeout: 20000 });
}

const vaultOpen = (page) =>
  page.getByRole("button", { name: "Lock vault" }).locator("visible=true");

/** The way back to each gate, and the screen it ends on when not at Done. `held` needs the vault this page has sealed. */
const GATES = {
  "gate.guest": { reach: door, opens: vaultOpen },
  "gate.features": { reach: door },
  "gate.join": { reach: door },
  "gate.setup.choose": { reach: setupChoice, opens: createPage },
  "gate.setup": { reach: setupTabs },
  "gate.unlock.passkey": { reach: locked, held: true, opens: vaultOpen },
  "gate.unlock.account": { reach: locked, held: true },
};

export const leavesItsGate = (id) => Object.hasOwn(GATES, id);

async function walkOnce(env, page, row, press) {
  const { check, phone } = env;
  const { reach, opens } = GATES[row.id];
  const label = `${row.id} (${press})`;
  await reach(page, env);
  await startTutorial(page, row.id);
  const seen = await walkSteps(page, {
    id: label,
    check,
    phone,
    total: row.steps,
    press,
    endsAt: opens ?? null,
  });
  check(
    opens || seen.at(-1)?.kind === "close",
    `${label}: reaches its closing card`,
  );
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (seen.at(-1)?.kind === "close") await done.click();
  const focused = await page
    .waitForFunction(hasUsableFocus, null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  check(focused, `${label}: focus is on a visible control afterwards`);
}

export async function walkGateMoves(env, page, row) {
  const { held } = GATES[row.id];
  for (const press of ["pointer", "keyboard"]) {
    if (held) {
      await walkOnce(env, page, row, press);
      continue;
    }
    const own = await env.newPage(env.width);
    try {
      await walkOnce(env, own.page, row, press);
    } finally {
      await own.context.close();
    }
  }
  if (held) await locked(page, env);
}

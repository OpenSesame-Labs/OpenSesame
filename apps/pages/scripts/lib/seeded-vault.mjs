/**
 * Seed a legacy vault in a disposable page on the device's own origin.
 * The app opens the same encrypted storage and finds the vault locked.
 */
import { fileURLToPath } from "node:url";
import { bundle } from "./local-iam-rig.mjs";
import { waitOpen } from "./pages-journey.mjs";

export const SEEDED_PASSWORD = "Cedar-lantern-47-river!";

let fixture = null;

/** Seal a password vault on the device `context` belongs to, then close the page. */
export async function seedPasswordVault(context, origin) {
  return seedVault(context, origin, "password", SEEDED_PASSWORD);
}

/** Reproduce a PIN vault created before passkey-only setup. */
export function seedPinVault(context, origin, pin) {
  return seedVault(context, origin, "pin", pin);
}

async function seedVault(context, origin, kind, credential) {
  fixture ??= await bundle(
    fileURLToPath(new URL("../fixtures/vault-seed.ts", import.meta.url)),
    "VaultSeedFixture",
  );
  await context.route(`${origin}/fixture`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><html><body>Disposable vault fixture</body></html>",
    }),
  );
  const page = await context.newPage();
  await page.goto(`${origin}/fixture`);
  await page.addScriptTag({ content: fixture });
  await page.evaluate(
    ([value, method]) => VaultSeedFixture.seed(value, method),
    [credential, kind],
  );
  await page.close();
}

/** Unlock a vault that holds a master password, from its unlock screen. */
export async function unlockSeeded(page) {
  await page.getByLabel("Password", { exact: true }).fill(SEEDED_PASSWORD);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await waitOpen(page);
}

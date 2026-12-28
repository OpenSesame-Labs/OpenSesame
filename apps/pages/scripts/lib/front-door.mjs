// Browser journeys use Chromium's native WebAuthn implementation and a
// virtual CTAP2.1 authenticator. The browser performs the actual PRF exchange.
const devices = new WeakMap();
export async function equipPasskey(page) {
  const engine = page.context().browser()?.browserType().name();
  if (engine === "firefox" || engine === "webkit") {
    // These engines have no CDP authenticator. Only emulate the initial
    // registration for live-session interoperability in this test document.
    await page.evaluate(() => {
      if (!navigator.credentials)
        Object.defineProperty(navigator, "credentials", { value: {} });
      Object.defineProperty(navigator.credentials, "create", {
        configurable: true,
        value: async ({ publicKey, signal }) => {
          signal?.throwIfAborted();
          if (
            publicKey.rp.id !== location.hostname ||
            !publicKey.extensions?.prf?.eval?.first ||
            publicKey.authenticatorSelection?.userVerification !== "required"
          ) {
            throw new Error("Expected a vault passkey registration with PRF");
          }
          const first = crypto.getRandomValues(new Uint8Array(32)).buffer;
          const clientDataJSON = new TextEncoder().encode(
            JSON.stringify({
              type: "webauthn.create",
              origin: location.origin,
            }),
          ).buffer;
          return Object.create(PublicKeyCredential.prototype, {
            rawId: { value: crypto.getRandomValues(new Uint8Array(32)).buffer },
            response: { value: { clientDataJSON } },
            getClientExtensionResults: {
              value: () => ({
                prf: { enabled: true, results: { first } },
              }),
            },
          });
        },
      });
    });
    return;
  }
  if (devices.has(page)) return devices.get(page);
  const session = await page.context().newCDPSession(page);
  await session.send("WebAuthn.enable");
  const { authenticatorId } = await session.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        hasPrf: true,
        automaticPresenceSimulation: true,
      },
    },
  );
  const device = { cdp: session, authenticatorId };
  devices.set(page, device);
  return device;
}

import { expect } from "./patient-expect.mjs";

/** The link that leaves for the passkey device chooser. */
const DEVICE_KEY = "Choose a passkey device";

/** The create page's heading, which is up exactly while the page is. */
export function createPage(page) {
  return page.getByRole("heading", { level: 1, name: "Create your vault" });
}

/** The door's one guest road. */
export function doorGuest(page) {
  return page.getByRole("button", {
    name: "Try it without saving",
    exact: true,
  });
}

/** The link that opens setup before there is a vault. */
export function doorSetup(page) {
  return page.getByRole("button", {
    name: "Choose features first",
    exact: true,
  });
}

/**
 * Leave the create page for the form that seals with a passkey. A
 * no-op where that form is already up.
 */
export async function openDeviceKeyForm(page) {
  const leave = page.getByRole("button", { name: DEVICE_KEY, exact: true });
  // Known by its way back, not its title: one gate walks the release before
  // this one with the same helper, and a title may differ between the two.
  const seal = page.getByRole("button", {
    name: "Back to vault creation",
    exact: true,
  });
  // A newly opened page can reach network idle before React paints the door.
  await leave.or(seal).first().waitFor({ state: "visible", timeout: 30000 });
  if ((await seal.count()) > 0) return;
  await leave.click();
  await seal.waitFor({ timeout: 15000 });
}

/** A new vault asks about its recovery key first; put that off. */
export async function remindMeLater(
  page,
  chooseBackup = continueWithoutBackup,
) {
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await sheet.waitFor({ timeout: 20000 });
  await sheet.getByRole("button", { name: "Remind me later" }).click();
  await sheet.waitFor({ state: "detached", timeout: 10000 });
  await chooseBackup(page);
}

/**
 * Take the guest road with a tap, and wait until the lock's reveal has let the
 * gate go. Until then its off-screen controls are still in the page, and a
 * measurement would file them under the vault.
 */
export async function tapIntoGuestVault(page) {
  await doorGuest(page).tap();
  await page.locator(".vault").first().waitFor({ timeout: 30_000 });
  await page
    .locator(".unlock, .setup")
    .first()
    .waitFor({ state: "detached", timeout: 15_000 });
  await page.waitForTimeout(1100);
}

/**
 * From the create page, whose main button holds the keyboard on arrival, to
 * the open vault with its recovery key put off. Focus is then the vault's own.
 */
export async function sealByKeyboard(page, tabTo) {
  await equipPasskey(page);
  await expect(
    page.getByRole("button", { name: "Create my vault" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Save your recovery key" });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  await expect(sheet.locator(":focus")).toHaveCount(1);
  await tabTo(page, sheet.getByRole("button", { name: "Remind me later" }));
  await page.keyboard.press("Enter");
  await expect(sheet).toHaveCount(0);
  await continueWithoutBackup(page, tabTo);
}

/** Turn the sign-in features on, then add Google on setup's Identity tab. */
export async function addGoogleInSetup(page) {
  await doorSetup(page).click();
  await page.getByRole("button", { name: "Full", exact: true }).click();
  await createPage(page).waitFor({ timeout: 20000 });
  await doorSetup(page).click();
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page.getByRole("tab", { name: "identity", exact: true }).click();
  await page.getByRole("button", { name: /through Shoo/ }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await createPage(page).waitFor({ timeout: 20000 });
}

/** Complete first-run setup without granting a test browser an external file. */
export async function continueWithoutBackup(page, tabTo) {
  const decline = page.getByRole("button", {
    name: "Continue without a backup",
    exact: true,
  });
  await decline.waitFor({ timeout: 20000 });
  if (tabTo) {
    await tabTo(page, decline);
    await page.keyboard.press("Enter");
  } else {
    await decline.click();
  }
}

/** Grant development network consent in this page's real Chromium context. */
export async function allowLoopbackDevelopment(
  page,
  origin,
  extraPermissions = [],
) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { targetInfo } = await cdp.send("Target.getTargetInfo");
    const permissions = [...extraPermissions, "localNetworkAccess"];
    const grant = (names) =>
      cdp.send("Browser.grantPermissions", {
        permissions: names,
        origin,
        browserContextId: targetInfo.browserContextId,
      });
    try {
      // Chrome 151 separates loopback from local-network access.
      // One grant preserves the caller's other permissions for this origin.
      await grant([...permissions, "loopbackNetwork"]);
    } catch (error) {
      if (!String(error).includes("Unknown permission type: loopbackNetwork"))
        throw error;
      await grant(permissions);
    }
    // Chromium revokes these overrides on detach. The page's context owns
    // this session until it closes, so retain it for the entire real journey.
    return cdp;
  } catch (error) {
    await cdp.detach();
    throw error;
  }
}

// A person's answer to Chromium's local-network prompt, given over CDP.
//
// Chromium asks separately for loopback and for the wider local network. The
// older single name still exists but answers neither, so a walk that grants
// only that one finds the app blocked (`src/browser/host.ts` in app-core reads
// the two current names first).
const PERMISSIONS = ["local-network", "loopback-network"];

/** Answer both prompts with `setting` through the CDP session `cdp`. */
export async function answerLocalNetwork(cdp, { setting, ...scope }) {
  for (const name of PERMISSIONS)
    await cdp.send("Browser.setPermission", {
      permission: { name },
      setting,
      ...scope,
    });
}

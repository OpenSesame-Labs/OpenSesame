import { matchPattern } from "./origin";
import type { RunnerSettings } from "./settings";

/** Return only permissions added for this attempt, unless a run now owns them. */
export async function grantCleanup(origin: string, settings: RunnerSettings) {
  const pattern = matchPattern(origin);
  const before = await browser.permissions.getAll();
  return async () => {
    if (await settings.isArmed(origin)) return;
    for (const run of (await settings.active()).values())
      if (run.origin === origin) return;
    if (!before.origins?.includes(pattern))
      await browser.permissions.remove({ origins: [pattern] });
    if (before.permissions?.includes("scripting")) return;
    if ((await settings.armed()).size || (await settings.active()).size) return;
    const remaining = await browser.permissions.getAll();
    if (!remaining.origins?.some((host) => host.startsWith("https://")))
      await browser.permissions.remove({ permissions: ["scripting"] });
  };
}

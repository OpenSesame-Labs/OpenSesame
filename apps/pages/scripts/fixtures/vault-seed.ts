import "./install-browser-host.js";
import { atRestReady } from "@opensesame/app-core/lib/at-rest/key.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";

/**
 * Create a locked legacy vault through the store. Only disposable browser
 * fixtures load this entry. Use a password for cross-device walks (ADR 0180).
 */
export async function seed(
  credential: string,
  kind: "password" | "pin" = "password",
): Promise<void> {
  await atRestReady();
  if (kind === "pin") await vaultStore.createWithPin(credential);
  else await vaultStore.create(credential);
  vaultStore.lock();
}

import { holdReload } from "@opensesame/app-core/lib/dirty-edit.js";
import { unlockCeremonyStore } from "./unlock-ceremony-store.js";

/**
 * Hold the unlock gate before the vault store emits `unlocked` (lock-v5), and
 * an app update with it: opening a vault takes seconds on a slow device, and
 * a password a manager filled in silently is no unsaved edit to wait for.
 */
export async function withUnlockCeremony<T>(run: () => Promise<T>): Promise<T> {
  const release = holdReload();
  unlockCeremonyStore.begin();
  try {
    return await run();
  } catch (caught) {
    unlockCeremonyStore.end();
    throw caught;
  } finally {
    release();
  }
}

export function cancelUnlockCeremony(): void {
  unlockCeremonyStore.end();
}

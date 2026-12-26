import { ensureOwnerPerson } from "@opensesame/app-core/lib/local-directory-bootstrap.js";
import {
  startPasskeyCreateHandshake,
  type PasskeyCreateHandshake,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  removeVault,
  sealNewVault,
  switchVault,
} from "@opensesame/app-core/lib/vaults.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultStatus } from "./live-join-ask-state.js";

const PLATFORM = { attachment: "platform" as const };

/** Seals the joiner's own vault with a passkey before a live ask (ADR 0180). */
export async function sealJoinerVault(input: {
  store: VaultStore;
  vaultStatus: VaultStatus;
  cleanedName: string;
  signal?: AbortSignal;
}): Promise<void> {
  const priorTomb = input.store.activeTomb();
  let createdTomb: string | undefined;
  let handshake: PasskeyCreateHandshake | undefined;
  try {
    if (input.vaultStatus !== "unlocked") {
      await sealNewVault(input.cleanedName, { shareKey: false });
      createdTomb = input.store.activeTomb();
    }
    handshake = startPasskeyCreateHandshake(PLATFORM, input.signal);
    await input.store.createWithPasskey(
      input.signal,
      PLATFORM,
      handshake,
    );
    await ensureOwnerPerson(input.store.activeTomb(), input.cleanedName);
  } catch (caught) {
    if (handshake) void handshake.credential.catch(() => {});
    if (createdTomb && createdTomb !== priorTomb) {
      await removeVault(createdTomb).catch(() => undefined);
      if (input.vaultStatus === "locked") {
        await switchVault(priorTomb).catch(() => undefined);
      }
    }
    throw caught;
  }
}
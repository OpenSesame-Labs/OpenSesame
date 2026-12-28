import { kvDelete } from "@opensesame/app-core/lib/kv.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  unlockMethodsSeams as seams,
  unwrapVaultKeyWithPrf,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import * as vfs from "@opensesame/app-core/lib/vfs.js";
import { overlapCast } from "@opensesame/os-domain";
import { openVaultBody, readVaultFile } from "@opensesame/vault-core";
import { vi } from "vitest";

const prfOutput = crypto.getRandomValues(new Uint8Array(32)).buffer;

export async function prepareVault() {
  await vfs.vfsFlush();
  for (const path of [vfs.BODY_PATH, vfs.HEADER_PATH, vfs.INDEX_PATH])
    kvDelete(vfs.tombFileKey(vfs.PERSONAL_TOMB, path));
  vaultStore.loadActiveProjectScope();
  vi.spyOn(seams, "createPasskeyUnlockCeremony").mockResolvedValue({
    credential: overlapCast({ rawId: new ArrayBuffer(16) }),
    prfOutput,
    prfSalt: new Uint8Array(32),
    userId: new Uint8Array(16),
  });
  vi.spyOn(seams, "getPasskeyUnlockCeremony").mockResolvedValue(prfOutput);
  await vaultStore.createWithPasskey();
}

export async function readBackup(text: string) {
  const file = readVaultFile(text);
  const key = file.header.unlocks?.passkey;
  if (!key) throw new Error("Missing passkey");
  const raw = await unwrapVaultKeyWithPrf(key, prfOutput);
  return (await openVaultBody(file, raw)).body;
}

export function supportFileSync<T>(choose: () => Promise<T>) {
  vi.stubGlobal("showSaveFilePicker", choose);
  vi.stubGlobal("indexedDB", {});
  const locks = {
    request: (
      _: string,
      options: LockOptions | (() => Promise<void>),
      run?: (lock: Pick<Lock, "name">) => Promise<void>,
    ) => (run ? run({ name: "test" }) : "apply" in options && options()),
  };
  vi.stubGlobal(
    "navigator",
    Object.create(navigator, { locks: { value: locks } }),
  );
}

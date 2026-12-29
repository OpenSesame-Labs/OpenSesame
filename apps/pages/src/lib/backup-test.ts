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
import { type Binding, fileBindings, fileScope } from "./backup-file-sync.js";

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

export function vaultScope() {
  const scope = fileScope(vaultStore.getSnapshot());
  if (!scope) throw new Error("Missing vault");
  return scope;
}

type Access = "implicit" | "prompt";
export function picker(access: Access = "implicit") {
  const file = { text: "", permission: "granted" };
  const close = vi.fn(async () => {});
  const write = vi.fn(async (value: string) => {
    file.text = value;
  });
  const requestPermission = vi.fn(async () => "granted");
  const handle = {
    ...(access === "prompt" && {
      requestPermission,
      queryPermission: async () => file.permission,
    }),
    getFile: async () => ({
      size: file.text.length,
      text: async () => file.text,
    }),
    createWritable: async () => ({ write, close, abort: async () => {} }),
  };
  const choose = vi.fn(async () => handle);
  supportFileSync(choose);
  return { file, choose, write, close, requestPermission };
}

export function storedFile(access: Access = "implicit") {
  let binding: Binding | undefined;
  vi.spyOn(fileBindings, "read").mockImplementation(async () => binding);
  vi.spyOn(fileBindings, "save").mockImplementation(async (key, value) => {
    binding = value;
    return key;
  });
  vi.spyOn(fileBindings, "remove").mockImplementation(async () => {
    binding = undefined;
  });
  return { ...picker(access), binding: () => binding };
}

export function readDownload(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

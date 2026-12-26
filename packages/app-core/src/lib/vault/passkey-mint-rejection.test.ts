import { overlapCast } from "@opensesame/os-domain";
import { randomBytes } from "@opensesame/vault-core";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { kvDelete, kvGet } from "../kv.js";
import {
  BODY_PATH,
  HEADER_PATH,
  PERSONAL_TOMB,
  tombFileKey,
  vfsFlush,
} from "../vfs.js";
import { ATTEMPTS_KEY, VaultStore } from "./store.js";
import type { PasskeyCeremony } from "./unlock-methods.js";
import { unlockMethodsSeams } from "./unlock-methods.js";

const HEADER_KEY = tombFileKey(PERSONAL_TOMB, HEADER_PATH);
const BODY_KEY = tombFileKey(PERSONAL_TOMB, BODY_PATH);

const mint = vi.hoisted(() => ({ fail: null as Error | null }));

vi.mock("@opensesame/vault-core", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@opensesame/vault-core")>();
  return {
    ...actual,
    mintVaultKey: () =>
      mint.fail ? Promise.reject(mint.fail) : actual.mintVaultKey(),
  };
});

const originalSeams = { ...unlockMethodsSeams };
unlockMethodsSeams.createPasskeyUnlockCeremony =
  async (): Promise<PasskeyCeremony> => {
    const prfOutput: ArrayBuffer = overlapCast(randomBytes(32).buffer);
    return {
      credential: overlapCast({ rawId: randomBytes(16).buffer }),
      prfOutput,
      prfSalt: randomBytes(32),
      userId: randomBytes(16),
    };
  };

afterAll(() => {
  Object.assign(unlockMethodsSeams, originalSeams);
});

beforeEach(async () => {
  mint.fail = null;
  await vfsFlush();
  kvDelete(ATTEMPTS_KEY);
  kvDelete(HEADER_KEY);
  kvDelete(BODY_KEY);
});

describe("passkey mint rejection", () => {
  it("rejects mintVaultKey attached before the ceremony await and persists nothing", async () => {
    mint.fail = new Error("mint failed");
    const store = new VaultStore();
    await expect(store.createWithPasskey()).rejects.toThrow(/mint failed/);
    expect(store.getSnapshot().status).toBe("empty");
    expect(kvGet(HEADER_KEY)).toBeNull();
  });
});

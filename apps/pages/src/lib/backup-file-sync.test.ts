/** @vitest-environment jsdom */

import {
  beginBrowserReset,
  resumeStorageWritesForTest,
} from "@opensesame/app-core/lib/storage-halt.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createItem } from "@opensesame/vault-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backupFile, fileScope } from "./backup-file-sync.js";
import { prepareVault, supportFileSync } from "./backup-test.js";

const secret = createItem("secret", "Deploy key");
secret.value = "private-test-value";

beforeEach(prepareVault);

afterEach(() => {
  vaultStore.lock();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["lock", "reset"])(
  "reconciles a file close overlapping a vault %s",
  async (action) => {
    const scope = fileScope(vaultStore.getSnapshot());
    if (!scope) throw new Error("Missing vault");
    let text = "";
    let interrupt = false;
    const handle = {
      getFile: async () => ({ text: async () => text }),
      createWritable: async () => ({
        write: async (value: string) => {
          text = value;
        },
        close: async () => {
          if (!interrupt) return;
          if (action === "lock") vaultStore.lock();
          else beginBrowserReset();
        },
      }),
    };
    supportFileSync(async () => handle);
    expect(await backupFile.choose(scope)).toBe("synced");
    await vaultStore.saveItem(secret);
    interrupt = true;
    try {
      expect(await backupFile.run(scope, "refresh")).toBe("paused");
    } finally {
      if (action === "reset") resumeStorageWritesForTest();
    }
    if (action === "lock") await vaultStore.unlockWithPasskey();
    expect(await backupFile.run(scope, "refresh")).toBe(
      action === "lock" ? "synced" : "off",
    );
    await backupFile.run(scope, "stop");
  },
);

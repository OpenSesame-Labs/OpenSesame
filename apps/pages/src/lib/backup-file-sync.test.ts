/** @vitest-environment jsdom */
import { kvDelete } from "@opensesame/app-core/lib/kv.js";
import {
  beginBrowserReset,
  resumeStorageWritesForTest,
} from "@opensesame/app-core/lib/storage-halt.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  PERSONAL_TOMB,
  tombFileKey,
  vfsFlush,
} from "@opensesame/app-core/lib/vfs.js";
import { createItem } from "@opensesame/vault-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backupFile, fileScope } from "./backup-file-sync.js";

const password = "correct horse battery staple";
const secret = createItem("secret", "Deploy key");
secret.value = "private-test-value";

beforeEach(async () => {
  await vfsFlush();
  for (const path of [BODY_PATH, HEADER_PATH, INDEX_PATH])
    kvDelete(tombFileKey(PERSONAL_TOMB, path));
  vaultStore.loadActiveProjectScope();
});

afterEach(() => {
  vaultStore.lock();
  vi.unstubAllGlobals();
});

function supportFileSync<T>(choose: () => Promise<T>) {
  vi.stubGlobal("showSaveFilePicker", choose);
  vi.stubGlobal("indexedDB", {});
  vi.stubGlobal(
    "navigator",
    Object.create(navigator, {
      locks: {
        value: {
          request: (
            _: string,
            options: LockOptions | (() => Promise<void>),
            run?: (lock: Pick<Lock, "name">) => Promise<void>,
          ) => (run ? run({ name: "test" }) : "apply" in options && options()),
        },
      },
    }),
  );
}

it.each(["lock", "reset"])(
  "reconciles a file close overlapping a vault %s",
  async (action) => {
    await vaultStore.create(password);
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
    if (action === "lock") await vaultStore.unlock(password);
    expect(await backupFile.run(scope, "refresh")).toBe(
      action === "lock" ? "synced" : "off",
    );
    await backupFile.run(scope, "stop");
  },
);

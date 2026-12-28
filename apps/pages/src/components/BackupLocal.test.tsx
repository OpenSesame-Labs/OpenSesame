/** @vitest-environment jsdom */
import {
  installOpfs,
  makeOpfs,
} from "@opensesame/app-core/lib/duress/wipe/fake-opfs.test-support.js";
import {
  kvFileName,
  kvForgetFiles,
  kvGet,
  kvHydrate,
} from "@opensesame/app-core/lib/kv.js";
import { LOCAL_COPY_PATH } from "@opensesame/app-core/lib/vault/offline-backup-file.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { wipeTombOnDestroy } from "@opensesame/app-core/lib/vault/tomb-migration.js";
import { PERSONAL_TOMB, tombFileKey } from "@opensesame/app-core/lib/vfs.js";
import { createItem } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { prepareVault, readBackup } from "../lib/backup-test.js";
import { resetInstallForTest } from "../lib/install.js";
import { BackupReminder, BackupSetup } from "./BackupFile.js";

afterEach(() => {
  cleanup();
  vaultStore.lock();
  resetInstallForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const key = tombFileKey(PERSONAL_TOMB, LOCAL_COPY_PATH);
const name = kvFileName(key);
function mount() {
  return render(
    <MemoryRouter>
      <BackupReminder />
      <BackupSetup done={() => {}} />
    </MemoryRouter>,
  );
}
it("syncs an encrypted local file across edits and reopening without a picker", async () => {
  const root = makeOpfs();
  installOpfs(root);
  const persist = vi.fn().mockResolvedValue(false);
  Object.assign(navigator.storage, { persist });
  await prepareVault();
  const first = mount();
  await screen.findAllByText(/Encrypted copy saved/);
  expect(persist).toHaveBeenCalledOnce();
  expect(screen.queryByText("Sync to file")).toBeNull();
  const before = root.files.get(name);
  expect(before).toBeTruthy();
  const item = createItem("secret", "Local test");
  item.value = "private-test-value";
  await act(() => vaultStore.saveItem(item));
  await screen.findAllByText(/Encrypted copy saved/);
  expect(root.files.get(name)).not.toEqual(before);
  expect(root.files.get(name)).not.toContain(item.value);
  first.unmount();
  kvForgetFiles(new Set([name]));
  await kvHydrate([key]);
  expect((await readBackup(kvGet(key) ?? "")).items[0]?.name).toBe(item.name);
  const last = root.files.get(name);
  mount();
  await screen.findAllByText(/Encrypted copy saved/);
  expect(root.files.get(name)).toBe(last);
  expect(persist).toHaveBeenCalledOnce();
  const file = await root.getFileHandle(name);
  vi.spyOn(file, "createWritable").mockRejectedValueOnce(
    new Error("disk full"),
  );
  await act(() => vaultStore.saveItem({ ...item, name: "Updated" }));
  await screen.findAllByText(/Couldn’t sync/);
  expect(root.files.get(name)).toBe(last);
  fireEvent.focus(window);
  await screen.findAllByText(/Encrypted copy saved/);
  expect((await readBackup(kvGet(key) ?? "")).items[0]?.name).toBe("Updated");
  cleanup();
  vaultStore.lock();
  await wipeTombOnDestroy(PERSONAL_TOMB);
  expect(root.files.has(name)).toBe(false);
});
it("warns when only session storage is available", async () => {
  await prepareVault();
  mount();
  expect(await screen.findAllByText(/only last until/)).toBeTruthy();
  expect(screen.queryByText(/Encrypted copy saved/)).toBeNull();
});

it("waits for Travel Mode before capturing the current body", async () => {
  const root = makeOpfs();
  installOpfs(root);
  await prepareVault();
  const item = createItem("secret", "Retained item");
  await navigator.locks.request("opensesame.travel", async () => {
    mount();
    await act(() => vaultStore.saveItem(item));
    expect(root.files.has(name)).toBe(false);
  });
  await screen.findAllByText(/Encrypted copy saved/);
  expect((await readBackup(kvGet(key) ?? "")).items[0]?.name).toBe(item.name);
});

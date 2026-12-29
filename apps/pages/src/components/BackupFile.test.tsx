/** @vitest-environment jsdom */
import {
  beginBrowserReset,
  browserResetting,
  resumeStorageWritesForTest,
} from "@opensesame/app-core/lib/storage-halt.js";
import { writeSavedItems } from "@opensesame/app-core/lib/vault/item-writes.js";
import * as policy from "@opensesame/app-core/lib/vault/password-history.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { withBodyWriteLock } from "@opensesame/app-core/lib/vault/vault-shared-locks.js";
import { PERSONAL_TOMB } from "@opensesame/app-core/lib/vfs.js";
import { createItem } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Link, MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type Binding,
  backupFile,
  fileBindings,
} from "../lib/backup-file-sync.js";
import {
  picker,
  prepareVault,
  readBackup,
  readDownload,
  storedFile,
  supportFileSync,
  vaultScope,
} from "../lib/backup-test.js";
import * as files from "../lib/file-system.js";
import {
  BackupFileSettings,
  BackupReminder,
  BackupSetup,
} from "./BackupFile.js";

const secret = createItem("secret", "Deploy key");
secret.value = "private-test-value";

function mount(settings = false) {
  return render(
    <MemoryRouter>
      <Link to="/vault">Vault list</Link>
      <BackupReminder />
      {settings && <BackupFileSettings />}
    </MemoryRouter>,
  );
}

const mockDownload = () =>
  vi.spyOn(files, "downloadBlob").mockImplementation(() => undefined);
const syncLabel = "Sync to file";
const button = (name: string) => screen.getByRole("button", { name });
const downloadButton = () => button("Download encrypted copy");
const saveItem = (name = secret.name) =>
  act(() => vaultStore.saveItem({ ...secret, name }));
const interrupt = (action: string) =>
  action === "lock" ? vaultStore.lock() : beginBrowserReset();
const click = (key: HTMLElement) =>
  act(async () => {
    fireEvent.click(key);
  });
const denied = () => new DOMException("Cancelled", "AbortError");
async function expectBackup(text: string, name = secret.name) {
  expect(text).not.toContain(secret.value);
  expect((await readBackup(text)).items[0]?.name).toBe(name);
}
beforeEach(prepareVault);

afterEach(() => {
  cleanup();
  if (browserResetting()) resumeStorageWritesForTest();
  vaultStore.lock();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("does not suggest a backup for a failed save", async () => {
  mount();
  const host = {
    tomb: PERSONAL_TOMB,
    items: [],
    mutate: vi.fn().mockRejectedValue(new Error("Seal failed")),
  };
  await expect(writeSavedItems(host, [secret])).rejects.toThrow("Seal failed");
  expect(screen.queryByLabelText("Vault backup")).toBeNull();
});

it("offers a one-time copy after creation and edit, unless a backup is configured", async () => {
  const configured = vi
    .spyOn(policy, "persistenceProvided")
    .mockReturnValue(false);
  mount();
  await saveItem();
  expect(screen.queryByText("Sync to file")).toBeNull();
  expect(screen.getByText("Download encrypted copy")).toBeTruthy();
  const list = screen.getByText("Vault list");
  list.focus();
  const dismiss = screen.getByLabelText("Dismiss backup reminder");
  dismiss.focus();
  fireEvent.click(dismiss);
  expect(document.activeElement).toBe(list);
  expect(screen.queryByText("Download encrypted copy")).toBeNull();
  await saveItem("Edited");
  expect(screen.getByText("Download encrypted copy")).toBeTruthy();
  const download = mockDownload();
  const copy = downloadButton();
  copy.focus();
  await withBodyWriteLock(PERSONAL_TOMB, async () => {
    fireEvent.click(screen.getByText("Download encrypted copy"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(download).not.toHaveBeenCalled();
  });
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(document.activeElement).toBe(list);
  const [blob, name] = download.mock.calls[0];
  expect(name).toMatch(/\.json$/);
  const contents = await readDownload(blob);
  await expectBackup(contents, "Edited");
  configured.mockReturnValue(true);
  await saveItem("Protected");
  expect(screen.queryByText("Download encrypted copy")).toBeNull();
});

it("syncs an importable encrypted file across remounts and preserves external edits", async () => {
  const { file, choose, requestPermission, binding } = storedFile("prompt");
  choose.mockRejectedValueOnce(denied());
  mount();
  await saveItem();
  const sync = await screen.findByRole("button", { name: syncLabel });
  await click(sync);
  expect(document.activeElement).toBe(sync);
  expect(binding()).toBeUndefined();
  fireEvent.click(button(syncLabel));
  await waitFor(() => expect(binding()).toBeDefined());
  await expectBackup(file.text);
  cleanup();
  file.permission = "prompt";
  mount(true);
  await screen.findAllByText("File sync paused");
  expect(requestPermission).toHaveBeenCalledOnce();
  const paused = file.text;
  await saveItem("While paused");
  expect(file.text).toBe(paused);
  file.permission = "granted";
  fireEvent.focus(window);
  await screen.findByText("File sync is on");
  await expectBackup(file.text, "While paused");
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(choose).toHaveBeenCalledTimes(2);
  const initial = file.text;
  await saveItem("Rotated");
  await waitFor(() => expect(file.text).not.toBe(initial));
  await expectBackup(file.text, "Rotated");
  file.permission = "denied";
  const last = file.text;
  await saveItem("Paused");
  await screen.findAllByText("File sync paused");
  expect(file.text).toBe(last);
  file.permission = "prompt";
  file.text = "external change";
  fireEvent.focus(window);
  const buttons = await screen.findAllByRole("button", { name: "Resume sync" });
  fireEvent.click(buttons[0]);
  await screen.findAllByText(/file changed outside/);
  expect(requestPermission).toHaveBeenCalledTimes(2);
  expect(file.text).toBe("external change");
  fireEvent.click(screen.getAllByRole("button", { name: "Stop sync" })[0]);
  await waitFor(() => expect(binding()).toBeUndefined());
  expect(file.text).toBe("external change");
});

function setup() {
  const done = vi.fn();
  render(<BackupSetup done={done} />, { wrapper: MemoryRouter });
  return done;
}

it("offers a download and explicit opt-out when file access is unavailable", async () => {
  const done = setup();
  expect(screen.queryByRole("button", { name: syncLabel })).toBeNull();
  expect(document.activeElement).toBe(downloadButton());
  const download = mockDownload().mockImplementation(() => {
    throw Error("unavailable");
  });
  fireEvent.click(downloadButton());
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Skip external backup" }));
  expect(done).toHaveBeenCalledOnce();
});

it("waits for a grant, the initial write and a saved binding before completing setup", async () => {
  const { choose, requestPermission, close, write } = picker("prompt");
  choose.mockRejectedValueOnce(denied());
  requestPermission.mockResolvedValueOnce("denied");
  close.mockRejectedValueOnce(new Error("disk full"));
  const save = vi
    .spyOn(fileBindings, "save")
    .mockRejectedValueOnce(new Error("Storage unavailable"))
    .mockResolvedValue("key");
  const done = setup();
  const sync = button(syncLabel);
  expect(document.activeElement).toBe(sync);
  expect(choose).not.toHaveBeenCalled();
  await click(sync);
  expect(screen.getByText(/wasn’t granted/)).toBeTruthy();
  await click(sync);
  expect(requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
  expect(write).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(sync);
  await screen.findByText(/couldn’t start/);
  expect(save).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(sync);
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(sync);
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledTimes(2);
  expect((await readBackup(write.mock.calls[2][0])).items).toHaveLength(0);
});

it("can finish with a one-time download after declining file access", async () => {
  supportFileSync(
    vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")),
  );
  const download = mockDownload();
  const save = vi.spyOn(fileBindings, "save");
  const done = setup();
  fireEvent.click(button(syncLabel));
  await screen.findByText(/wasn’t granted/);
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(downloadButton());
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(save).not.toHaveBeenCalled();
  expect(done).toHaveBeenCalledOnce();
});

it.each(["lock", "reset"])(
  "discards file access granted after a vault %s",
  async (action) => {
    const scope = vaultScope();
    const createWritable = vi.fn();
    supportFileSync(async () => ({ createWritable }));
    const save = vi.spyOn(fileBindings, "save");
    const pending = backupFile.choose(scope);
    interrupt(action);
    expect(await pending).toBe("paused");
    expect(createWritable).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  },
);

it.each(["/vault/new/account", "/vault/example/edit"])(
  "leaves %s clear and shows the next reminder only after returning to the item",
  async (editor) => {
    vi.spyOn(policy, "persistenceProvided").mockReturnValue(false);
    render(
      <MemoryRouter initialEntries={["/vault/example"]}>
        <BackupReminder />
        <Link to={editor}>Open editor</Link>
        <Link to="/vault/example">View item</Link>
      </MemoryRouter>,
    );
    const open = () => fireEvent.click(screen.getByText("Open editor"));
    const back = () => fireEvent.click(screen.getByText("View item"));
    const reminder = () => screen.queryByLabelText("Vault backup");
    await saveItem();
    expect(reminder()).toBeTruthy();
    open();
    expect(reminder()).toBeNull();
    back();
    expect(reminder()).toBeNull();
    open();
    await saveItem("Updated");
    expect(reminder()).toBeNull();
    back();
    expect(reminder()).toBeTruthy();
  },
);

it("forgets in-memory access on reset when storage is unavailable", async () => {
  const binding: Binding = {
    // SAFETY: this fixture checks reference identity only and never calls handle methods.
    handle: { kind: "file" } as FileSystemFileHandle,
    revision: 1,
    mark: "fixture",
    digest: "fixture",
  };
  await fileBindings.save("shared", binding);
  expect(await fileBindings.read("shared")).toBe(binding);
  beginBrowserReset();
  expect(await fileBindings.read("shared")).toBeUndefined();
});

it.each(["lock", "reset"])(
  "reconciles a file close overlapping a vault %s",
  async (action) => {
    const scope = vaultScope();
    const { close } = picker();
    expect(await backupFile.choose(scope)).toBe("synced");
    await vaultStore.saveItem(secret);
    close.mockImplementationOnce(async () => {
      interrupt(action);
    });
    expect(await backupFile.run(scope, "refresh")).toBe("paused");
    if (action === "reset") resumeStorageWritesForTest();
    if (action === "lock") await vaultStore.unlockWithPasskey();
    expect(await backupFile.run(scope, "refresh")).toBe(
      action === "lock" ? "synced" : "off",
    );
    if (action === "lock") vi.stubGlobal("indexedDB", {});
    expect(await backupFile.run(scope, "stop")).toBe("off");
  },
);

it("offers newly available file sync after reopening without prompting or nagging", async () => {
  vi.spyOn(policy, "persistenceProvided").mockReturnValue(false);
  vi.stubGlobal("showSaveFilePicker", undefined);
  mount();
  cleanup();
  const pick = vi.fn();
  supportFileSync(pick);
  mount();
  await screen.findByText(/Your browser can now update/);
  expect(pick).not.toHaveBeenCalled();
  fireEvent.click(button("Dismiss backup reminder"));
  fireEvent.focus(window);
  await waitFor(() => expect(backupFile.state(vaultScope())).toBe("off"));
  expect(screen.queryByText(/Your browser can now update/)).toBeNull();
  expect(pick).not.toHaveBeenCalled();
});

it("refreshes an open settings panel and pauses a missing picker until it returns", async () => {
  const { choose, file } = storedFile();
  vi.stubGlobal("showSaveFilePicker", undefined);
  mount(true);
  expect(screen.queryByRole("button", { name: syncLabel })).toBeNull();
  vi.stubGlobal("showSaveFilePicker", choose);
  fireEvent(window, new Event("pageshow"));
  const buttons = await screen.findAllByRole("button", { name: syncLabel });
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(buttons[0]);
  await screen.findByText("File sync is on");
  const before = file.text;
  vi.stubGlobal("showSaveFilePicker", undefined);
  fireEvent.focus(window);
  await screen.findAllByText(/File access is unavailable/);
  expect(screen.queryByText("File sync is on")).toBeNull();
  await saveItem();
  expect(file.text).toBe(before);
  vi.stubGlobal("showSaveFilePicker", choose);
  fireEvent(document, new Event("visibilitychange"));
  await screen.findByText("File sync is on");
  expect(choose).toHaveBeenCalledOnce();
  await expectBackup(file.text);
});

it("keeps existing bytes when a different file is selected", async () => {
  const createWritable = vi.fn();
  supportFileSync(async () => ({
    getFile: async () => ({ size: 42 }),
    createWritable,
  }));
  const done = setup();
  fireEvent.click(button(syncLabel));
  await screen.findByText(/already has data/);
  expect(createWritable).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});

it("reconnects a matching snapshot after reload and catches up after Stop", async () => {
  const scope = vaultScope();
  const { file } = picker();
  expect(await backupFile.choose(scope)).toBe("synced");
  expect(await backupFile.choose(scope)).toBe("synced");
  expect(await backupFile.run(scope, "stop")).toBe("off");
  await vaultStore.saveItem(secret);
  expect(await backupFile.choose(scope)).toBe("synced");
  await expectBackup(file.text);
  await backupFile.run(scope, "stop");
  file.text = "external edit";
  expect(await backupFile.choose(scope)).toBe("changed");
  expect(file.text).toBe("external edit");
});

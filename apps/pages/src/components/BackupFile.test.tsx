/** @vitest-environment jsdom */
import {
  beginBrowserReset,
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
  fileScope,
} from "../lib/backup-file-sync.js";
import {
  prepareVault,
  readBackup,
  supportFileSync,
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

const downloadButton = () =>
  screen.getByRole("button", { name: "Download encrypted copy" });
beforeEach(prepareVault);

afterEach(() => {
  cleanup();
  vaultStore.lock();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("does not suggest a backup for a failed save", async () => {
  mount();
  const host = {
    tomb: PERSONAL_TOMB,
    items: [],
    mutate: async () => {
      throw new Error("Seal failed");
    },
  };
  await act(async () => {
    await expect(writeSavedItems(host, [secret])).rejects.toThrow(
      "Seal failed",
    );
  });
  expect(screen.queryByLabelText("Vault backup")).toBeNull();
});

it("offers a one-time copy after creation and edit, unless a backup is configured", async () => {
  const configured = vi
    .spyOn(policy, "persistenceProvided")
    .mockReturnValue(false);
  mount();
  await act(() => vaultStore.saveItem(secret));
  expect(screen.queryByText("Sync to file")).toBeNull();
  expect(screen.getByText("Download encrypted copy")).toBeTruthy();
  const list = screen.getByText("Vault list");
  list.focus();
  const dismiss = screen.getByLabelText("Dismiss backup reminder");
  dismiss.focus();
  fireEvent.click(dismiss);
  expect(document.activeElement).toBe(list);
  expect(screen.queryByText("Download encrypted copy")).toBeNull();
  await act(() => vaultStore.saveItem({ ...secret, name: "Edited" }));
  expect(screen.getByText("Download encrypted copy")).toBeTruthy();
  const download = vi
    .spyOn(files, "downloadBlob")
    .mockImplementation(() => undefined);
  const copy = downloadButton();
  copy.focus();
  await withBodyWriteLock(PERSONAL_TOMB, async () => {
    fireEvent.click(copy);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(download).not.toHaveBeenCalled();
  });
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(document.activeElement).toBe(list);
  const [blob, name] = download.mock.calls[0];
  expect(name).toMatch(/\.json$/);
  const contents = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  expect(contents).not.toContain(secret.value);
  expect((await readBackup(contents)).items[0]?.name).toBe("Edited");
  configured.mockReturnValue(true);
  await act(() => vaultStore.saveItem({ ...secret, name: "Protected" }));
  expect(screen.queryByText("Download encrypted copy")).toBeNull();
});

it("syncs an importable encrypted file across remounts and preserves external edits", async () => {
  let binding: Binding | undefined;
  let text = "";
  let permission = "granted";
  const handle = {
    queryPermission: async () => permission,
    getFile: async () => ({ text: async () => text }),
    createWritable: async () => ({
      write: async (value: string) => {
        text = value;
      },
      close: async () => undefined,
    }),
  };
  const choose = vi
    .fn()
    .mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"))
    .mockResolvedValue(handle);
  supportFileSync(choose);
  vi.spyOn(fileBindings, "read").mockImplementation(async () => binding);
  vi.spyOn(fileBindings, "save").mockImplementation(async (key, value) => {
    binding = value;
    return key;
  });
  vi.spyOn(fileBindings, "remove").mockImplementation(async () => {
    binding = undefined;
  });
  mount();
  await act(() => vaultStore.saveItem(secret));
  const sync = await screen.findByRole("button", { name: "Sync to file" });
  await act(async () => {
    fireEvent.click(sync);
  });
  expect(document.activeElement).toBe(sync);
  expect(binding).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Sync to file" }));
  await waitFor(() => expect(binding).toBeDefined());
  expect(text).not.toContain(secret.value);
  expect((await readBackup(text)).items[0]?.name).toBe(secret.name);
  cleanup();
  mount(true);
  await screen.findByText("File sync is on");
  const initial = text;
  await act(() => vaultStore.saveItem({ ...secret, name: "Rotated" }));
  await waitFor(() => expect(text).not.toBe(initial));
  expect((await readBackup(text)).items[0]?.name).toBe("Rotated");
  permission = "denied";
  const last = text;
  await act(() => vaultStore.saveItem({ ...secret, name: "Paused" }));
  await screen.findAllByText("File sync paused");
  expect(text).toBe(last);
  permission = "granted";
  text = "external change";
  await act(() => vaultStore.saveItem({ ...secret, name: "Next" }));
  await screen.findAllByText(/file changed outside/);
  expect(text).toBe("external change");
  fireEvent.click(screen.getAllByRole("button", { name: "Stop sync" })[0]);
  await waitFor(() => expect(binding).toBeUndefined());
  expect(text).toBe("external change");
});

function setup() {
  const done = vi.fn();
  render(
    <MemoryRouter>
      <BackupSetup done={done} />
    </MemoryRouter>,
  );
  return done;
}

it("offers a download and explicit opt-out when file access is unavailable", async () => {
  const done = setup();
  expect(screen.queryByRole("button", { name: "Sync to file" })).toBeNull();
  expect(document.activeElement).toBe(downloadButton());
  const download = vi.spyOn(files, "downloadBlob").mockImplementation(() => {
    throw new Error("unavailable");
  });
  fireEvent.click(downloadButton());
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Continue without a backup"));
  expect(done).toHaveBeenCalledOnce();
});

it("waits for a grant, the initial write and a saved binding before completing setup", async () => {
  const write = vi.fn();
  const requestPermission = vi
    .fn()
    .mockResolvedValueOnce("denied")
    .mockResolvedValue("granted");
  const close = vi
    .fn()
    .mockRejectedValueOnce(new Error("disk full"))
    .mockResolvedValue(undefined);
  const choose = vi
    .fn()
    .mockRejectedValueOnce(new DOMException("cancelled", "AbortError"))
    .mockResolvedValue({
      requestPermission,
      createWritable: async () => ({
        write,
        close,
        abort: async () => undefined,
      }),
    });
  supportFileSync(choose);
  const save = vi
    .spyOn(fileBindings, "save")
    .mockRejectedValueOnce(new Error("Storage unavailable"))
    .mockResolvedValue("key");
  const done = setup();
  const sync = screen.getByRole("button", { name: "Sync to file" });
  expect(document.activeElement).toBe(sync);
  expect(choose).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(sync);
  });
  expect(screen.getByText(/wasn’t granted/)).toBeTruthy();
  await act(async () => {
    fireEvent.click(sync);
  });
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
  const download = vi
    .spyOn(files, "downloadBlob")
    .mockImplementation(() => undefined);
  const save = vi.spyOn(fileBindings, "save");
  const done = setup();
  fireEvent.click(screen.getByRole("button", { name: "Sync to file" }));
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
    const scope = fileScope(vaultStore.getSnapshot());
    if (!scope) throw new Error("Missing vault");
    const createWritable = vi.fn();
    supportFileSync(async () => ({ createWritable }));
    const save = vi.spyOn(fileBindings, "save");
    try {
      const pending = backupFile.choose(scope);
      if (action === "lock") vaultStore.lock();
      else beginBrowserReset();
      expect(await pending).toBe("paused");
      expect(createWritable).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    } finally {
      resumeStorageWritesForTest();
    }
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
    await act(() => vaultStore.saveItem(secret));
    expect(reminder()).toBeTruthy();
    open();
    expect(reminder()).toBeNull();
    back();
    expect(reminder()).toBeNull();
    open();
    await act(() => vaultStore.saveItem({ ...secret, name: "Updated" }));
    expect(reminder()).toBeNull();
    back();
    expect(reminder()).toBeTruthy();
  },
);

it("forgets session-only access when reset starts on a shared origin", async () => {
  const binding: Binding = {
    // SAFETY: this fixture checks reference identity only and never calls handle methods.
    handle: { kind: "file" } as FileSystemFileHandle,
    revision: 1,
    mark: "fixture",
    digest: "fixture",
  };
  await fileBindings.save("shared", binding);
  expect(await fileBindings.read("shared")).toBe(binding);
  try {
    beginBrowserReset();
    expect(await fileBindings.read("shared")).toBeUndefined();
  } finally {
    resumeStorageWritesForTest();
  }
});

import { registerLegacyItemKinds } from "@opensesame/app-core/lib/contributions.test-support.js";
import { switchCredentialPacksOn } from "@opensesame/app-core/lib/type-packs/credential-packs.test-support.js";
import {
  type AccountItem,
  type Folder,
  type PasswordMethod,
  type VaultItem,
  passwordMethod,
} from "@opensesame/vault-core";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, beforeEach, vi } from "vitest";

import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { ItemEditor } from "./ItemEditor.js";

export type VaultFixture = {
  current: { items: VaultItem[]; folders: Folder[]; guest?: boolean };
};

export const vault: VaultFixture = { current: { items: [], folders: [] } };
export const saveItem = vi.fn<(item: VaultItem) => Promise<void>>();
export const saveItems =
  vi.fn<(items: readonly VaultItem[]) => Promise<void>>();

export function open(path = "/vault/new/account") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/vault/new/:kind?" element={<ItemEditor mode="new" />} />
        <Route
          path="/vault/:itemId/edit"
          element={<ItemEditor mode="edit" />}
        />
        <Route path="*" element={<div>navigated away</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

export function input(label: string | RegExp): HTMLInputElement {
  return inputByLabel(label, "input");
}

export function inputByLabel(
  label: string | RegExp,
  selector?: string,
): HTMLInputElement {
  const element = screen.getByLabelText(label, { selector });
  if (!(element instanceof HTMLInputElement))
    throw new Error(`expected an input for ${String(label)}`);
  return element;
}

export function block(name: string) {
  return within(screen.getByRole("group", { name: `${name} method` }));
}

/** Open a password line's options, closed until its key is pressed. */
export async function showOptions(group: ReturnType<typeof block>) {
  const key = group.getByRole("button", { name: "Password options" });
  if (key.getAttribute("aria-expanded") !== "true") await userEvent.click(key);
}

export function savedItem(): VaultItem {
  const item = saveItem.mock.calls[0]?.[0];
  if (!item) throw new Error("missing saved vault item");
  return item;
}

export function saved(): AccountItem {
  const item = savedItem();
  if (item.kind !== "account") throw new Error("expected a saved account");
  return item;
}

export function passwordOf(item: VaultItem): PasswordMethod {
  if (item.kind !== "account") throw new Error("expected a saved account");
  const method = passwordMethod(item);
  if (!method) throw new Error("expected a password method");
  return method;
}

/** The editor's seams and per-test reset, installed by the suite that calls it. */
export function installEditorHarness(): void {
  installEditorVault(saveItems);
  beforeAll(registerLegacyItemKinds);
  beforeAll(switchCredentialPacksOn);
}

/** ItemEditor also runs with single-item saves and no legacy item kinds. */
export function installEditorVault(batchSave?: typeof saveItems) {
  beforeAll(() => {
    const original = { ...vaultHooksSeams };
    Object.assign(vaultHooksSeams, {
      useVault: () => vault.current,
      useVaultStore: () =>
        batchSave ? { saveItem, saveItems: batchSave } : { saveItem },
      useCopySecret: () => vi.fn().mockResolvedValue("copied"),
    });
    return () => {
      Object.assign(vaultHooksSeams, original);
    };
  });
  beforeEach(() => {
    vault.current = { items: [], folders: [] };
    saveItem.mockResolvedValue(undefined);
    batchSave?.mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
}

/** Missing-item route without a navigation fallback. */
export function renderMissingEditor() {
  render(
    <MemoryRouter initialEntries={["/vault/itm_gone/edit"]}>
      <Routes>
        <Route
          path="/vault/:itemId/edit"
          element={<ItemEditor mode="edit" />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

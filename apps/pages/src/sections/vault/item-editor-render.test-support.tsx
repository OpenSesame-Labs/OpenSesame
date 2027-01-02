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
import type { ReactNode } from "react";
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

export function open(
  path = "/vault/new/account",
  {
    links,
    destination = <Route path="*" element={<div>navigated away</div>} />,
  }: { links?: ReactNode; destination?: ReactNode } = {},
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {links}
      <Routes>
        <Route path="/vault/new/:kind?" element={<ItemEditor mode="new" />} />
        <Route
          path="/vault/:itemId/edit"
          element={<ItemEditor mode="edit" />}
        />
        {destination}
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
  installEditorVault({ batchSave: saveItems });
  beforeAll(registerLegacyItemKinds);
  beforeAll(switchCredentialPacksOn);
}

/** ItemEditor also runs with single-item saves and no legacy item kinds. */
export function installEditorVault({
  batchSave,
  store,
}: {
  batchSave?: typeof saveItems;
  store?: ReturnType<typeof vaultHooksSeams.useVaultStore>;
} = {}) {
  beforeAll(() => {
    const original = { ...vaultHooksSeams };
    Object.assign(vaultHooksSeams, {
      useVault: () => vault.current,
      useVaultStore: () =>
        store ??
        (batchSave ? { saveItem, saveItems: batchSave } : { saveItem }),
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

export const primaryFields = [
  ["passkey", "Relying party"],
  ["card", "Number"],
  ["note", "Notes"],
  ["secret", "Secret value"],
  ["certificate", "Common name"],
  ["api-key", "X-Api-Key value"],
  ["authenticator", "Authenticator secret"],
  ["oauth-client", "Client id"],
  ["token", "Token"],
  ["password", "Password"],
];

type Segment = "Folder" | "Type";

/** Open a segment the way a person does, with a click, and return its list. */
async function openList(label: Segment) {
  await userEvent.click(screen.getByLabelText(label));
  return screen.getByRole("listbox", { name: `${label} choices` });
}

/** The keys of the rows a segment offers, in order. */
export async function listedKeys(label: Segment): Promise<string[]> {
  const box = await openList(label);
  const keys = within(box)
    .getAllByRole("option")
    .map((option) => option.getAttribute("data-key") ?? "");
  await userEvent.keyboard("{Escape}");
  return keys;
}

/** Choose the row with `key` from a segment's list with the pointer. */
export async function choose(label: Segment, key: string) {
  const box = await openList(label);
  const row = box.querySelector(`[data-key="${key}"]`);
  if (!row) throw new Error(`${label} offers no ${key}`);
  await userEvent.click(row);
}

/** What a segment reads as now: `./`, `Work/`, `.card`. */
export function shown(label: Segment): string {
  return inputByLabel(label).value;
}

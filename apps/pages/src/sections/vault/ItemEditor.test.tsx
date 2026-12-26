import { registerLegacyItemKinds } from "@opensesame/app-core/lib/contributions.test-support.js";
import { folderKey } from "@opensesame/app-core/lib/vault/path-suggest.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import * as passwordHistory from "@opensesame/app-core/lib/vault/password-history.js";
import {
  type AccountItem,
  type Folder,
  type PasswordMethod,
  type VaultItem,
  createItem,
  manualPassword,
  methodsOfType,
  newUri,
  passwordMethod,
} from "@opensesame/vault-core";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
/** @vitest-environment jsdom */
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { choose, shown } from "./path-field.test-support.js";

import { ItemEditor } from "./ItemEditor.js";

type VaultFixture = {
  current: { items: VaultItem[]; folders: Folder[]; tomb?: string };
};

const vault = vi.hoisted(
  (): VaultFixture => ({ current: { items: [], folders: [] } }),
);
const saveItem = vi.hoisted(() => vi.fn<(item: VaultItem) => Promise<void>>());

import { vaultHooksSeams } from "../../lib/vault/hooks.js";

const originalVaultHooksSeams = { ...vaultHooksSeams };
Object.assign(vaultHooksSeams, {
  useVault: () => ({ ...vault.current, tomb: "editor-test" }),
  useVaultStore: () => ({ saveItem }),
  useCopySecret: () => vi.fn().mockResolvedValue("copied"),
});
afterAll(() => Object.assign(vaultHooksSeams, originalVaultHooksSeams));

import { expectInTray } from "../../components/tray.test-support.js";
import {
  type AccountSeed,
  makeAccount as makeAccountBase,
} from "./account.test-support.js";
import {
  inputByLabel,
  renderEditor,
  renderMissingEditor,
} from "./item-editor-render.test-support.js";
import {
  scanFillSeams,
  applyScanFill,
  clearScanRetiredPasswords,
  scanRetiredPasswords,
} from "./use-scan-fill.js";

const originalScanFillSeams = { ...scanFillSeams };

function makeAccount(overrides: AccountSeed = {}): AccountItem {
  return makeAccountBase({
    id: "itm_1",
    name: "Webmail",
    password: "old-password",
    passwordChangedAt: "2026-08-01T00:00:00Z",
    ...overrides,
  });
}

function passwordOf(item: VaultItem): PasswordMethod {
  if (item.kind !== "account") throw new Error("expected a saved account");
  const method = passwordMethod(item);
  if (!method) throw new Error("expected a password method");
  return method;
}

function savedItem(): VaultItem {
  const item = saveItem.mock.calls[0]?.[0];
  if (!item) throw new Error("missing saved vault item");
  return item;
}

describe("ItemEditor", () => {
  beforeEach(() => {
    vault.current = { items: [], folders: [], tomb: "editor-test" };
    saveItem.mockClear();
    saveItem.mockResolvedValue(undefined);
    const opened = vaultStore.getSnapshot();
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...opened,
      status: "unlocked",
      tomb: "editor-test",
    });
  });

  afterEach(() => {
    cleanup();
    Object.assign(scanFillSeams, originalScanFillSeams);
    vi.restoreAllMocks();
  });

  it("offers scan on the editor without saving", () => {
    scanFillSeams.useEnabled = () => true;
    renderEditor();
    expect(screen.getByRole("button", { name: "Scan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scan username" })).toBeTruthy();
    expect(
      document.querySelector('input[type="file"][accept="image/*"]'),
    ).toBeTruthy();
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("requires a username before saving an unnamed account", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await expectInTray("Enter a username or give this account a name.");
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("focuses the password when it was cleared", async () => {
    renderEditor();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Mail");
    await userEvent.clear(screen.getByLabelText(/^Password$/i));
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await expectInTray("Enter a password or tap generate to make one.");
    expect(document.activeElement).toBe(screen.getByLabelText(/^Password$/i));
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("keeps the folder when a derived account title contains a slash", async () => {
    const account = makeAccount({
      id: "itm_derived",
      name: "example.com/ada",
      username: "ada",
      uris: [newUri("https://example.com/login")],
      folderId: "work",
    });
    vault.current = {
      items: [account],
      folders: [{ id: "work", name: "Work", createdAt: "2026-01-01" }],
    };
    renderEditor("/vault/itm_derived/edit");
    const name = screen.getByLabelText(/^Name$/i);
    expect(name).toHaveProperty("value", "");
    expect(name.getAttribute("placeholder")).toBe("example.com/ada");
    await userEvent.click(name);
    await userEvent.tab();
    expect(name).toHaveProperty("value", "");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const [item, folder] = saveItem.mock.calls[0] as unknown as [
      VaultItem,
      Folder | undefined,
    ];
    expect(item).toMatchObject({
      name: "example.com/ada",
      folderId: "work",
    });
    expect(folder).toMatchObject({ id: "work", name: "Work" });
  });

  it("opens a derived passkey title blank and keeps its folder", async () => {
    const passkey = createItem("passkey", "example.com/ada");
    passkey.id = "itm_passkey";
    passkey.rpId = "example.com";
    passkey.username = "ada";
    passkey.folderId = "work";
    vault.current = {
      items: [passkey],
      folders: [{ id: "work", name: "Work", createdAt: "2026-01-01" }],
    };
    renderEditor("/vault/itm_passkey/edit");
    const name = screen.getByLabelText(/^Name$/i);
    expect(name).toHaveProperty("value", "");
    expect(name.getAttribute("placeholder")).toBe("example.com/ada");
    await userEvent.click(name);
    await userEvent.tab();
    expect(name).toHaveProperty("value", "");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saveItem.mock.calls[0]?.[0]).toMatchObject({
      name: "example.com/ada",
      folderId: "work",
    });
  });

  it("keeps a note title that matches its body preview", async () => {
    const note = createItem("note", "Apartment lease");
    note.id = "itm_note";
    note.notes = "Apartment lease\nkeys in the drawer";
    note.folderId = "work";
    vault.current = {
      items: [note],
      folders: [{ id: "work", name: "Work", createdAt: "2026-01-01" }],
    };
    renderEditor("/vault/itm_note/edit");
    const name = screen.getByLabelText(/^Name$/i);
    expect(name).toHaveProperty("value", "");
    expect(name.getAttribute("placeholder")).toBe("Apartment lease");
    await userEvent.click(name);
    await userEvent.tab();
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saveItem.mock.calls[0]?.[0]).toMatchObject({
      kind: "note",
      name: "Apartment lease",
      folderId: "work",
    });
  });

  it("derives the saved name from the username when the name field is empty", async () => {
    renderEditor();
    await userEvent.type(screen.getByLabelText(/^Username \/ ID$/i), "niri");
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const saved = savedItem();
    if (saved.kind !== "account") throw new Error("expected saved account");
    expect(saved.name).toBe("niri");
    expect(saved.username).toBe("niri");
  });

  it("creates a new account and navigates to its detail", async () => {
    renderEditor();
    expect(screen.queryByLabelText(/^Type$/i)).toBeNull();
    expect(screen.getByText(".account")).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Webmail");
    await userEvent.clear(screen.getByLabelText(/^Username \/ ID$/i));
    await userEvent.type(
      screen.getByLabelText(/^Username \/ ID$/i),
      "me@example.com",
    );
    await userEvent.clear(screen.getByLabelText(/^Password$/i));
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const saved = savedItem();
    if (saved.kind !== "account") throw new Error("expected saved account");
    expect(saved.name).toBe("Webmail");
    expect(saved.username).toBe("me@example.com");
    // Typing a password is choosing to type it: the generator is Manual.
    expect(passwordOf(saved)).toMatchObject({
      secret: "s3cret-s3cret",
      generator: { id: "manual" },
      pepper: true,
    });
    expect(await screen.findByText("navigated away")).toBeTruthy();
  });

  it("prefills a new account from the save-prompt query", () => {
    renderEditor("/vault/new/account?name=Mail&uri=https://mail.example.com");
    expect(inputByLabel(/^Name$/i).value).toBe("Mail");
    expect(screen.getByDisplayValue("https://mail.example.com")).toBeTruthy();
  });

  it("does not offer a connection reference on a secret", () => {
    renderEditor("/vault/new/secret?name=Token&ref=conn/github/pat");
    expect(screen.queryByLabelText(/Connection reference/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Add connection reference" }),
    ).toBeNull();
  });

  it("offers a connection reference on a server", () => {
    renderEditor("/vault/new/server");
    expect(screen.getByLabelText(/Connection reference/i)).toBeTruthy();
  });

  it("prefills a new passkey relying party from the query", () => {
    renderEditor("/vault/new/passkey?uri=example.com");
    expect(inputByLabel(/Relying party/i).value).toBe("example.com");
  });

  it("switches item kind and keeps the name", async () => {
    const revoke = registerLegacyItemKinds();
    try {
      renderEditor("/vault/new");
      await userEvent.clear(screen.getByLabelText(/^Name$/i));
      await userEvent.type(screen.getByLabelText(/^Name$/i), "My card");
      await choose("Type", "card");
      expect(screen.getByLabelText(/Cardholder/i)).toBeTruthy();
      expect(inputByLabel(/^Name$/i).value).toBe("My card");
      expect(shown("Type")).toBe(".card");
    } finally {
      revoke();
    }
  });
  it("formats card numbers and keeps the stored value numeric", async () => {
    renderEditor("/vault/new/card");
    await userEvent.type(
      screen.getByLabelText(/^Number$/i),
      "4111-1111 x 4242",
    );
    expect(inputByLabel(/^Number$/i).value).toBe("4111 1111 4242");
    expect(inputByLabel(/^Number$/i).value.replace(/\s/g, "")).toBe(
      "411111114242",
    );
  });

  it("infers a brand from a checksum-valid number and accepts a manual brand otherwise", async () => {
    renderEditor("/vault/new/card");
    expect(screen.queryByRole("button", { name: "Add brand" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Add security code" }),
    ).toBeNull();
    expect(screen.getByLabelText("Security code (optional)")).toBeTruthy();

    await userEvent.type(
      screen.getByLabelText(/^Number$/i),
      "4111111111111111",
    );
    expect(inputByLabel("Brand")).toHaveProperty("value", "Visa");
    expect(screen.getByText(/Detected from the number: Visa/)).toBeTruthy();

    await userEvent.clear(screen.getByLabelText(/^Number$/i));
    await userEvent.type(
      screen.getByLabelText(/^Number$/i),
      "1234567812345670",
    );
    expect(inputByLabel("Brand")).toHaveProperty("value", "");
    await userEvent.type(screen.getByLabelText("Brand"), "Credit union");
    expect(inputByLabel("Brand")).toHaveProperty("value", "Credit union");
    await userEvent.type(
      screen.getByLabelText("Security code (optional)"),
      "12a3",
    );
    expect(inputByLabel("Security code (optional)")).toHaveProperty(
      "value",
      "123",
    );
  });
  it("adds, edits, and removes website addresses", async () => {
    renderEditor("/vault/new/account?uri=https://old.example.com");
    await userEvent.click(screen.getByRole("button", { name: /Add address/i }));
    const address = screen.getByLabelText("Address 2");
    await userEvent.type(address, "https://mail.example.com");
    await userEvent.selectOptions(
      screen.getByLabelText("Match rule 2"),
      "exact",
    );
    await userEvent.click(screen.getByLabelText("Remove address 1"));
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Mail");
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({
      kind: "account",
      uris: [{ uri: "https://mail.example.com", match: "exact" }],
    });
  });
  it("keeps a generated password unbound when no site was chosen", async () => {
    renderEditor();
    await userEvent.type(screen.getByLabelText(/^Username \/ ID$/i), "niri");
    await userEvent.click(
      screen.getByRole("button", { name: /Generate another password/i }),
    );
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({
      kind: "account",
      uris: [],
    });
  });
  it("saves an all-domains wildcard only when explicitly chosen", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: /Add address/i }));
    await userEvent.type(screen.getByLabelText("Address 1"), "*");
    await userEvent.selectOptions(
      screen.getByLabelText("Match rule 1"),
      "wildcard",
    );
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Everywhere");
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({
      kind: "account",
      uris: [{ uri: "*", match: "wildcard" }],
    });
  });
  it("adds an explicit all-domains wildcard and saves its removal", async () => {
    renderEditor();
    expect(screen.queryByLabelText("Address 1")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Add address/i }));
    await userEvent.type(screen.getByLabelText("Address 1"), "*");
    await userEvent.selectOptions(
      screen.getByLabelText("Match rule 1"),
      "wildcard",
    );
    expect(inputByLabel("Address 1").value).toBe("*");
    expect(screen.getByLabelText("Match rule 1")).toHaveProperty(
      "value",
      "wildcard",
    );
    await userEvent.click(screen.getByLabelText("Remove address 1"));
    expect(screen.queryByLabelText("Address 1")).toBeNull();
    await userEvent.type(screen.getByLabelText(/^Username \/ ID$/i), "niri");
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({ kind: "account", uris: [] });
  });
  it("reveals the password field and generates another", async () => {
    renderEditor();
    const password = inputByLabel(/^Password$/i);
    expect(password.type).toBe("password");
    await userEvent.click(
      screen.getByRole("button", { name: /Show password/i }),
    );
    expect(password.type).toBe("text");
    await userEvent.click(
      screen.getByRole("button", { name: /Hide password/i }),
    );
    expect(password.type).toBe("password");
    const before = password.value;
    await userEvent.click(
      screen.getByRole("button", { name: /Generate another password/i }),
    );
    expect(password.value.length).toBeGreaterThan(0);
    expect(password.value).not.toBe(before);
    expect(password.type).toBe("text");
  });

  it("says there is nothing to edit for a missing item", () => {
    renderMissingEditor();
    expect(screen.getByText("Nothing to edit")).toBeTruthy();
  });

  it("edits an existing account and bumps changedAt on password change", async () => {
    vault.current = { items: [makeAccount()], folders: [] };
    renderEditor("/vault/itm_1/edit");
    expect(screen.queryByLabelText(/^Type$/i)).toBeNull();
    const password = screen.getByLabelText(/^Password$/i);
    await userEvent.clear(password);
    await userEvent.type(password, "brand-new-password");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const method = passwordOf(savedItem());
    expect(method.secret).toBe("brand-new-password");
    expect(method.changedAt).not.toBe("2026-08-01T00:00:00Z");
  });

  it("keeps changedAt when the password is untouched", async () => {
    vault.current = { items: [makeAccount()], folders: [] };
    renderEditor("/vault/itm_1/edit");
    const username = screen.getByLabelText(/^Username \/ ID$/i);
    await userEvent.clear(username);
    await userEvent.type(username, "other@example.com");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(passwordOf(savedItem()).changedAt).toBe("2026-08-01T00:00:00Z");
  });

  it("saves a secret value and leaves the connection reference empty", async () => {
    const sent = vi.spyOn(globalThis, "fetch");
    renderEditor("/vault/new/secret?ref=conn/github/pat");
    await userEvent.clear(screen.getByLabelText(/^Name$/i));
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Deploy hook");
    await userEvent.clear(screen.getByLabelText(/Secret value/i));
    await userEvent.type(screen.getByLabelText(/Secret value/i), "whsec_1");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    expect(await screen.findByText("navigated away")).toBeTruthy();
    const saved = savedItem();
    if (saved.kind !== "secret") throw new Error("expected saved secret");
    expect(saved.name).toBe("Deploy hook");
    expect(saved.value).toBe("whsec_1");
    expect(saved.connectionRef).toBe("");
    expect(sent).not.toHaveBeenCalled();
    sent.mockRestore();
  });

  it("keeps grantee editing out of secret ceremonies and preserves grants", async () => {
    renderEditor("/vault/new/secret");
    expect(screen.queryByLabelText(/Grantees/i)).toBeNull();
    cleanup();
    const secret = createItem("secret");
    secret.grantees = ["agt_one", "agt_two"];
    vault.current.items = [secret];
    renderEditor(`/vault/${secret.id}/edit`);
    expect(screen.queryByLabelText(/Grantees/i)).toBeNull();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Token");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toHaveProperty("grantees", secret.grantees);
  });

  it("keeps the capability ceiling off the secret form and preserves one", async () => {
    renderEditor("/vault/new/secret");
    expect(screen.queryByText("Capability ceiling")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Add capability/i }),
    ).toBeNull();
    cleanup();
    const secret = createItem("secret");
    secret.ceiling = [
      {
        id: "g1",
        action: "http.post",
        resource: "https://deploy.example.com",
      },
    ];
    vault.current.items = [secret];
    renderEditor(`/vault/${secret.id}/edit`);
    expect(screen.queryByText("Capability ceiling")).toBeNull();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Token");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const saved = savedItem();
    if (saved.kind !== "secret") throw new Error("expected saved secret");
    expect(saved.ceiling).toEqual(secret.ceiling);
  });

  it("manages custom fields with conceal toggles", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: /Add custom/ }));
    const name = screen.getByLabelText("Field name");
    await userEvent.type(name, "API key");
    const value = inputByLabel("Field value");
    await userEvent.type(value, "ak_123");
    expect(value.type).toBe("text");
    await userEvent.click(
      screen.getByRole("button", { name: /Conceal this field/i }),
    );
    expect(value.type).toBe("password");
    await userEvent.type(screen.getByLabelText(/^Name$/i), "With fields");
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const saved = savedItem();
    expect(saved.fields).toEqual([
      expect.objectContaining({
        name: "API key",
        value: "ak_123",
        hidden: true,
      }),
    ]);
  });

  it("removes custom fields", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: /Add custom/ }));
    await userEvent.type(screen.getByLabelText("Field name"), "API key");
    await userEvent.click(
      screen.getByRole("button", { name: /Remove API key/i }),
    );
    expect(screen.queryByLabelText("Field name")).toBeNull();
  });

  it("assigns a folder and favorite flag", async () => {
    vault.current = {
      items: [],
      folders: [{ id: "fld_1", name: "Work", createdAt: "2026-08-01" }],
    };
    renderEditor();
    await choose("Folder", folderKey("fld_1"));
    await userEvent.click(screen.getByRole("button", { name: "Pin item" }));
    screen.getByRole("button", { name: "Unpin item", pressed: true });
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Filed");
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({ folderId: "fld_1", favorite: true });
  });

  it("edits passkey and note fields", async () => {
    renderEditor("/vault/new/passkey");
    await userEvent.type(
      screen.getByLabelText(/Relying party/i),
      "example.com",
    );
    await userEvent.selectOptions(
      screen.getByLabelText(/^Authenticator$/i),
      "cross-platform",
    );
    await userEvent.type(screen.getByLabelText(/Credential id/i), "Y3JlZA");
    await userEvent.type(screen.getByLabelText(/^Name$/i), "My key");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saveItem.mock.calls[0]?.[0]).toMatchObject({
      kind: "passkey",
      rpId: "example.com",
      authenticator: "cross-platform",
      credentialIdB64: "Y3JlZA",
    });
  });

  it("surfaces save failures", async () => {
    saveItem.mockRejectedValue(new Error("vault locked"));
    renderEditor();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Nope");
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await expectInTray("vault locked");
  });

  it("uses a generic message for non-Error save failures", async () => {
    saveItem.mockRejectedValue("boom");
    renderEditor();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Nope");
    await userEvent.type(screen.getByLabelText(/^Password$/i), "s3cret-s3cret");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await expectInTray("Could not save this item");
  });

  it("cancels back to the vault list for new items", () => {
    renderEditor();
    const cancel = screen.getByRole("link", { name: /Cancel/i });
    expect(cancel.getAttribute("href")).toBe("/vault");
  });

  it("refuses a save when the opened tomb no longer matches", async () => {
    const at = "2026-08-01T00:00:00.000Z";
    vault.current = {
      items: [
        makeAccount({
          id: "itm_tomb",
          methods: [
            manualPassword("itm_tomb:password", "live-secret", at),
            manualPassword("itm_tomb:password:extra", "extra-secret", at),
          ],
        }),
      ],
      folders: [],
    };
    renderEditor("/vault/itm_tomb/edit");
    const opened = vaultStore.getSnapshot();
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...opened,
      status: "unlocked",
      tomb: "other-tomb",
    });
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await expectInTray("The vault changed before this item could be saved.");
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("saves one live password after an extra password is retired", async () => {
    vi.spyOn(passwordHistory, "retireAccountPasswords").mockResolvedValue(
      undefined,
    );
    const at = "2026-08-01T00:00:00.000Z";
    vault.current = {
      items: [
        makeAccount({
          id: "itm_one",
          methods: [
            manualPassword("itm_one:password", "live-secret", at),
            manualPassword("itm_one:password:extra", "extra-secret", at),
          ],
        }),
      ],
      folders: [],
    };
    renderEditor("/vault/itm_one/edit");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem.mock.calls.length).toBeGreaterThan(1));
    const last = saveItem.mock.calls.at(-1)?.[0];
    if (!last || last.kind !== "account") throw new Error("expected account");
    const passwords = methodsOfType(last, "password");
    expect(passwords).toHaveLength(1);
    expect(passwords[0]?.secret).toBe("live-secret");
    expect(JSON.stringify(last)).not.toContain("extra-secret");
  });

  it("clears scan-retired passwords when the edited item reloads", async () => {
    const at = "2026-08-01T00:00:00.000Z";
    const account = makeAccount({
      id: "itm_scan_reload",
      methods: [manualPassword("itm_scan_reload:password", "old-password", at)],
    });
    vault.current = { items: [account], folders: [] };
    const editTree = (id: string) => (
      <MemoryRouter initialEntries={[`/vault/${id}/edit`]}>
        <Routes>
          <Route
            path="/vault/:itemId/edit"
            element={<ItemEditor mode="edit" />}
          />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(editTree("itm_scan_reload"));

    // A scan replaced the password, retiring the previous one. The draft is
    // still uncommitted when the vault item reloads from elsewhere.
    applyScanFill(account, [{ fieldId: "password", value: "scanned-secret" }]);
    expect(scanRetiredPasswords("itm_scan_reload")).toEqual([
      { methodId: "itm_scan_reload:password", password: "old-password" },
    ]);

    const reloaded = makeAccount({
      id: "itm_scan_reload",
      methods: [
        manualPassword("itm_scan_reload:password", "synced-password", at),
      ],
    });
    vault.current = { items: [reloaded], folders: [] };
    rerender(editTree("itm_scan_reload"));

    // The reset draft must not carry the stale retirement: the plaintext map
    // is cleared, and a later save archives nothing from the reverted scan.
    expect(scanRetiredPasswords("itm_scan_reload")).toBeUndefined();
    const retire = vi
      .spyOn(passwordHistory, "retireAccountPasswords")
      .mockResolvedValue(undefined);
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(retire).not.toHaveBeenCalled();
    const saved = saveItem.mock.calls[0]?.[0];
    if (saved?.kind !== "account") throw new Error("expected account");
    expect(passwordOf(saved).secret).toBe("synced-password");
    clearScanRetiredPasswords("itm_scan_reload");
  });
});

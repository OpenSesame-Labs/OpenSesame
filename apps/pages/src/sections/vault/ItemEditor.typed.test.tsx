/** @vitest-environment jsdom */
/**
 * The typed editor: formatters that group what is typed and keep the stored
 * value raw, secrets and custom fields. Split from `ItemEditor.test.tsx`,
 * which had grown past its recorded size.
 */
import {
  type Folder,
  type VaultItem,
  createItem,
  createTypedItem,
  itemTypeRegistry,
  newValues,
} from "@opensesame/vault-core";
import type { FieldValue, FieldValues } from "@opensesame/vault-item-types";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

type VaultFixture = { current: { items: VaultItem[]; folders: Folder[] } };

const vault = vi.hoisted(
  (): VaultFixture => ({ current: { items: [], folders: [] } }),
);
const saveItem = vi.hoisted(() =>
  vi.fn<(item: VaultItem, folder?: Folder) => Promise<void>>(),
);

import { vaultHooksSeams } from "../../lib/vault/hooks.js";

const originalVaultHooksSeams = { ...vaultHooksSeams };
Object.assign(vaultHooksSeams, {
  useVault: () => vault.current,
  useVaultStore: () => ({ saveItem }),
  useCopySecret: () => vi.fn().mockResolvedValue("copied"),
});
afterAll(() => Object.assign(vaultHooksSeams, originalVaultHooksSeams));

import { clearNotices } from "@opensesame/app-core/lib/notices.js";
import { expectInTray } from "../../components/tray.test-support.js";
import {
  inputByLabel,
  renderEditor,
} from "./item-editor-render.test-support.js";

function savedItem(): VaultItem {
  const item = saveItem.mock.calls[0]?.[0];
  if (!item) throw new Error("missing saved vault item");
  return item;
}

function isFieldRecord(
  value: FieldValue | undefined,
): value is Record<string, string> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Group patches keep sibling defaults. A scalar or list replaces its field. */
function mergeFieldValues(base: FieldValues, patch: FieldValues): FieldValues {
  const merged: Record<string, FieldValue> = { ...base };
  for (const [key, patchValue] of Object.entries(patch)) {
    const baseValue = merged[key];
    merged[key] =
      isFieldRecord(baseValue) && isFieldRecord(patchValue)
        ? { ...baseValue, ...patchValue }
        : patchValue;
  }
  return merged;
}

function typedItem(
  typeId: string,
  name: string,
  patch: FieldValues,
  id: string,
): VaultItem {
  const definition = itemTypeRegistry().get(typeId);
  if (!definition) throw new Error(`${typeId} is not installed`);
  return {
    ...createTypedItem(
      definition,
      mergeFieldValues(newValues(definition), patch),
      name,
    ),
    id,
  };
}

describe("ItemEditor, typed and secret fields", () => {
  beforeEach(() => {
    vault.current = { items: [], folders: [] };
    saveItem.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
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

  it("notifies and focuses a typed card number that fails its check digit", async () => {
    clearNotices();
    vault.current = {
      items: [
        typedItem(
          "card",
          "Personal",
          { number: "4242424242424243" },
          "itm_card",
        ),
      ],
      folders: [],
    };
    renderEditor("/vault/itm_card/edit");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await expectInTray("The card number doesn't match its check digit.");
    expect(document.activeElement).toBe(screen.getByLabelText(/^Number$/i));
    expect(document.activeElement).toBe(document.getElementById("number"));
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("notifies and focuses an address postal code that fails its country", async () => {
    clearNotices();
    vault.current = {
      items: [
        typedItem(
          "address",
          "Home",
          { postal: { country: "CA", postalCode: "123456" } },
          "itm_address",
        ),
      ],
      folders: [],
    };
    renderEditor("/vault/itm_address/edit");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await expectInTray("Enter a Canadian postal code.");
    expect(document.activeElement).toBe(
      document.getElementById("postal.postalCode"),
    );
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("saves a typed card whose number passes its check digit", async () => {
    vault.current = {
      items: [
        typedItem("card", "Personal", { number: "4242424242424242" }, "itm_ok"),
      ],
      folders: [],
    };
    renderEditor("/vault/itm_ok/edit");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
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
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({
      kind: "account",
      uris: [{ uri: "https://mail.example.com", match: "exact" }],
    });
  });
  it("keeps a generated password unbound when no site was chosen", async () => {
    renderEditor();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Loose");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({
      kind: "account",
      uris: [],
    });
  });
  it("saves an all-domains wildcard only when explicitly chosen", async () => {
    renderEditor();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Anywhere");
    await userEvent.click(screen.getByRole("button", { name: /Add address/i }));
    await userEvent.type(screen.getByLabelText("Address 1"), "*");
    await userEvent.selectOptions(
      screen.getByLabelText("Match rule 1"),
      "wildcard",
    );
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({
      kind: "account",
      uris: [{ uri: "*", match: "wildcard" }],
    });
  });
  it("adds an explicit all-domains wildcard and saves its removal", async () => {
    renderEditor();
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Anywhere");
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
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(savedItem()).toMatchObject({ kind: "account", uris: [] });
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
});

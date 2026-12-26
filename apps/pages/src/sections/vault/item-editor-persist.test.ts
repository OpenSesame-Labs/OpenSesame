import * as passwordHistory from "@opensesame/app-core/lib/vault/password-history.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  DEFAULT_RULES,
  type PasswordMethod,
  type VaultItem,
  createItem,
  createTypedItem,
  itemTypeRegistry,
  manualPassword,
  newValues,
} from "@opensesame/vault-core";
import type { FieldValues } from "@opensesame/vault-item-types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeAccount } from "./account.test-support.js";
import {
  type EditorPersistInput,
  editorDraftError,
  editorSaveIssue,
  persistEditorDraft,
} from "./item-editor-persist.js";

const AT = "2026-08-01T00:00:00.000Z";

function sphinxMethod(id: string): PasswordMethod {
  return {
    id,
    type: "password",
    generator: {
      id: "sphinx",
      rules: { ...DEFAULT_RULES },
      realm: "bank.example",
      counter: 0,
      oprfKeyB64: "AAAA",
    },
    pepper: true,
    secret: "",
    changedAt: AT,
  };
}

function sealedMethod(id: string): PasswordMethod {
  return {
    id,
    type: "password",
    generator: { id: "manual" },
    pepper: true,
    secret: "",
    sealed: {
      v: 2,
      kdf: { alg: "PBKDF2-SHA256", saltB64: "AA", iterations: 1 },
      seal: { ivB64: "AA", ctB64: "AA" },
    },
    changedAt: AT,
  };
}

function issueFor(methods: PasswordMethod[]) {
  const account = makeAccount({
    id: "itm_meta",
    name: "Bank",
    username: "ada",
    methods,
  });
  return editorSaveIssue(account, {
    accountNameExplicit: true,
    typedName: "Bank",
  });
}

function typed(typeId: string, patch: FieldValues, name = "Item"): VaultItem {
  const definition = itemTypeRegistry().get(typeId);
  if (!definition) throw new Error(`${typeId} is not installed`);
  return createTypedItem(
    definition,
    { ...newValues(definition), ...patch },
    name,
  );
}

async function persist(draft: VaultItem): Promise<{
  ok: boolean;
  message?: string;
  saved: VaultItem[];
}> {
  const saved: VaultItem[] = [];
  const result = await persistEditorDraft({
    draft,
    existing: undefined,
    items: [],
    writer: {
      saveItem: async (item) => {
        saved.push(item);
      },
      saveItems: async () => {
        throw new Error("unexpected saveItems");
      },
    },
    locate: () => ({ name: draft.name, folderId: null }),
    pendingDeliveryId: undefined,
    issuanceKey: "issue-1",
    rememberIssued: () => undefined,
    clearDelivery: () => undefined,
  });
  return result.ok
    ? { ok: true, saved }
    : { ok: false, message: result.message, saved };
}

describe("persistEditorDraft sealed titles", () => {
  it("seals a derived host/user title without turning it into a folder", async () => {
    const account = makeAccount({
      name: "",
      username: "ada",
      uris: [
        { id: "u1", uri: "https://www.example.com/login", match: "domain" },
      ],
    });
    const saved: VaultItem[] = [];
    const result = await persistEditorDraft({
      draft: account,
      existing: undefined,
      items: [],
      writer: {
        saveItem: async (item) => {
          saved.push(item);
        },
        saveItems: async () => {
          throw new Error("unexpected saveItems");
        },
      },
      locate: () => ({ name: "", folderId: "work" }),
      pendingDeliveryId: undefined,
      issuanceKey: "issue-1",
      rememberIssued: () => undefined,
      clearDelivery: () => undefined,
    });
    expect(result.ok).toBe(true);
    expect(saved[0]).toMatchObject({
      name: "example.com/ada",
      folderId: "work",
    });
  });

  it("refuses a derived title that cannot be a sealed name", async () => {
    const account = makeAccount({
      name: "",
      username: "../ada",
      uris: [{ id: "u1", uri: "https://example.com", match: "domain" }],
    });
    const result = await persist(account);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/above the vault root/);
    expect(result.saved).toEqual([]);
  });
});

describe("editorSaveIssue legacy passwords", () => {
  it("allows a metadata save when the canonical password is Sphinx", () => {
    expect(
      issueFor([
        manualPassword("extra-pass", "older-secret", AT),
        sphinxMethod("itm_meta:password"),
      ]),
    ).toBeNull();
  });

  it("allows a metadata save when the canonical password is pepper-sealed", () => {
    expect(
      issueFor([
        manualPassword("extra-pass", "", AT),
        sealedMethod("itm_meta:password"),
      ]),
    ).toBeNull();
  });

  it("still blocks a blank canonical password ahead of an older secret", () => {
    expect(
      issueFor([
        manualPassword("extra-pass", "older-secret", AT),
        manualPassword("itm_meta:password", "", AT),
      ]),
    ).toMatchObject({
      message: "Enter a password or tap generate to make one.",
      focus: "password",
    });
  });

  it("blocks a cleared legacy password when the canonical id is missing", () => {
    expect(
      issueFor([
        manualPassword("itm_meta:password:legacy", "  ", AT),
        manualPassword("extra-pass", "older-secret", AT),
      ]),
    ).toMatchObject({
      message: "Enter a password or tap generate to make one.",
      focus: "password",
    });
  });

  it("still blocks a blank derived password that has no root", () => {
    const account = makeAccount({
      id: "itm_blank",
      name: "Bank",
      username: "ada",
      password: "",
    });
    account.methods = [
      {
        id: "itm_blank:password",
        type: "password",
        generator: { id: "derived", rules: { ...DEFAULT_RULES }, counter: 0 },
        pepper: true,
        secret: "",
        changedAt: AT,
      },
    ];
    expect(
      editorSaveIssue(account, {
        accountNameExplicit: true,
        typedName: "Bank",
      }),
    ).toMatchObject({ focus: "password" });
  });
});

describe("editorDraftError", () => {
  it("forwards an explicit typed name the way save does", () => {
    const account = makeAccount({
      id: "itm_blank",
      name: "",
      username: "",
      uris: [],
    });
    expect(editorDraftError(account)).toBe(
      "Enter a username or give this account a name.",
    );
    expect(
      editorDraftError(account, {
        accountNameExplicit: true,
        typedName: "Bank",
      }),
    ).toBeNull();
    const card = createItem("card", "Personal");
    expect(editorDraftError(card)).toBeNull();
    expect(editorDraftError(card, { typedName: "  " })).toBe(
      "Give this item a name so you can find it again.",
    );
  });
});

describe("editorSaveIssue focus", () => {
  function environmentItem(values: Record<string, string>, name = "Prod") {
    const definition = itemTypeRegistry().get("environment");
    if (definition === undefined) throw new Error("environment type missing");
    return {
      ...createTypedItem(definition, values, name),
      id: "itm_env",
    };
  }

  it("focuses the first missing typed field", () => {
    expect(
      editorSaveIssue(environmentItem({}), { typedName: "Prod" }),
    ).toMatchObject({
      focus: "environment",
    });
  });

  it("focuses the environment control named by a schema problem", () => {
    expect(
      editorSaveIssue(
        environmentItem({
          environment: "Bad/Name",
          schema: "DATABASE_URL=",
          aliases: "",
        }),
        { typedName: "Prod" },
      ),
    ).toMatchObject({ focus: "environment" });
    expect(
      editorSaveIssue(
        environmentItem({
          environment: "prod",
          schema: "not a key",
          aliases: "",
        }),
        { typedName: "Prod" },
      ),
    ).toMatchObject({ focus: "schema" });
    expect(
      editorSaveIssue(
        environmentItem({
          environment: "prod",
          schema: "DATABASE_URL=",
          aliases: "OTHER=Backend/Database",
        }),
        { typedName: "Prod" },
      ),
    ).toMatchObject({ focus: "aliases" });
  });

  it("focuses the certificate common name", () => {
    const certificate = createItem("certificate", "Web");
    if (certificate.kind !== "certificate") throw new Error("fixture");
    certificate.commonName = "";
    expect(editorSaveIssue(certificate, { typedName: "Web" })).toMatchObject({
      message: "Enter the certificate's common name before issuing it.",
      focus: "cert-cn",
    });
  });
});

function passwordIds(item: VaultItem): string[] {
  if (item.kind !== "account") return [];
  return item.methods
    .filter((method) => method.type === "password")
    .map((method) => method.id);
}

function persistInput(draft: VaultItem): EditorPersistInput & {
  writer: {
    saveItem: ReturnType<typeof vi.fn<(item: VaultItem) => Promise<void>>>;
    saveItems: ReturnType<typeof vi.fn>;
  };
} {
  const saveItem = vi.fn<(item: VaultItem) => Promise<void>>(async () => {});
  const saveItems = vi.fn(async () => {});
  return {
    draft,
    existing: draft,
    items: [draft],
    writer: { saveItem, saveItems },
    locate: () => ({ name: "Bank", folderId: null }),
    accountNameExplicit: true,
    pendingDeliveryId: undefined,
    issuanceKey: "issue-1",
    rememberIssued: () => {},
    clearDelivery: () => {},
  };
}

describe("editorSaveIssue format checks", () => {
  it("rejects an invalid IBAN on a typed bank account", () => {
    expect(
      editorSaveIssue(
        typed("bank-account", {
          bank: "West",
          iban: "GB82WEST12345698765433",
        }),
        {},
      ),
    ).toEqual({
      message: "The IBAN check digits don't match.",
      focus: "iban",
    });
  });

  it("rejects an invalid routing number on a typed bank account", () => {
    expect(
      editorSaveIssue(
        typed("bank-account", {
          bank: "West",
          routingNumber: "021000022",
        }),
        {},
      ),
    ).toEqual({
      message: "The routing number check digit doesn't match.",
      focus: "routingNumber",
    });
  });

  it("rejects a typed card number that fails Luhn", () => {
    expect(
      editorSaveIssue(typed("card", { number: "4242424242424243" }), {}),
    ).toEqual({
      message: "The card number doesn't match its check digit.",
      focus: "number",
    });
  });

  it("rejects an address postal code that does not match its country", () => {
    expect(
      editorSaveIssue(
        typed("address", {
          postal: { country: "CA", postalCode: "123456" },
        }),
        {},
      ),
    ).toEqual({
      message: "Enter a Canadian postal code.",
      focus: "postal.postalCode",
    });
  });

  it("asks for a name, then a required field, before a format error", () => {
    expect(
      editorSaveIssue(typed("card", { number: "4242424242424243" }, "  "), {})
        ?.focus,
    ).toBe("name");
    expect(
      editorSaveIssue(
        typed(
          "bank-account",
          { bank: "", routingNumber: "021000022" },
          "Checking",
        ),
        {},
      ),
    ).toEqual({
      message: "Fill in Bank before saving.",
      focus: "bank",
    });
  });

  it("allows a valid typed card and an unfinished IBAN", () => {
    expect(
      editorSaveIssue(typed("card", { number: "4242424242424242" }), {}),
    ).toBeNull();
    expect(
      editorSaveIssue(
        typed("bank-account", { bank: "West", iban: "GB82" }),
        {},
      ),
    ).toBeNull();
  });

  it("does not write a typed item whose format check failed", async () => {
    const outcome = await persist(
      typed("bank-account", {
        bank: "West",
        iban: "GB82WEST12345698765433",
      }),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toBe("The IBAN check digits don't match.");
    expect(outcome.saved).toEqual([]);
  });

  it("writes a typed card whose number passes Luhn", async () => {
    const draft = typed("card", { number: "4242424242424242" }, "Personal");
    const outcome = await persist(draft);
    expect(outcome.ok).toBe(true);
    expect(outcome.saved).toHaveLength(1);
    expect(outcome.saved[0]).toMatchObject({
      kind: "typed",
      typeId: "card",
      name: "Personal",
    });
  });
});

describe("persistEditorDraft password retirement", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function accountWithExtra() {
    const account = makeAccount({
      id: "itm_retire",
      name: "Bank",
      username: "ada",
      password: "live-secret",
    });
    account.methods.push(
      manualPassword("extra-pass", "older-secret", AT),
      sealedMethod("sealed-extra"),
    );
    return account;
  }

  function useSnapshot(status: "unlocked" | "locked", tomb: string): void {
    const current = vaultStore.getSnapshot();
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...current,
      status,
      tomb,
    });
  }

  it("records retired passwords only after the vault write commits", async () => {
    useSnapshot("unlocked", "tomb-a");
    const order: string[] = [];
    const retire = vi
      .spyOn(passwordHistory, "retireAccountPasswords")
      .mockImplementation(async () => {
        order.push("retire");
      });
    const input = persistInput(accountWithExtra());
    input.writer.saveItem.mockImplementation(async () => {
      order.push("save");
      expect(retire).not.toHaveBeenCalled();
    });
    const result = await persistEditorDraft(input);
    expect(result).toEqual({ ok: true, id: "itm_retire", folderId: null });
    expect(order).toEqual(["save", "retire"]);
    const saved = input.writer.saveItem.mock.calls[0]?.[0];
    expect(saved && passwordIds(saved)).toEqual([
      "itm_retire:password",
      "sealed-extra",
    ]);
    expect(retire).toHaveBeenCalledWith("tomb-a", "itm_retire", [
      { methodId: "extra-pass", password: "older-secret" },
    ]);
  });

  it("does not record history when the save fails", async () => {
    useSnapshot("unlocked", "tomb-a");
    const retire = vi
      .spyOn(passwordHistory, "retireAccountPasswords")
      .mockResolvedValue(undefined);
    const input = persistInput(accountWithExtra());
    input.writer.saveItem.mockRejectedValue(new Error("disk full"));
    const result = await persistEditorDraft(input);
    expect(result).toMatchObject({ ok: false, message: "disk full" });
    expect(retire).not.toHaveBeenCalled();
  });

  it("restores extra passwords when history recording fails", async () => {
    useSnapshot("unlocked", "tomb-a");
    vi.spyOn(passwordHistory, "retireAccountPasswords").mockRejectedValue(
      new Error("history full"),
    );
    const input = persistInput(accountWithExtra());
    const result = await persistEditorDraft(input);
    expect(result).toEqual({ ok: false, message: "history full" });
    const calls = input.writer.saveItem.mock.calls;
    expect(calls).toHaveLength(2);
    const collapsed = calls[0]?.[0];
    const restored = calls[1]?.[0];
    expect(collapsed && passwordIds(collapsed)).toEqual([
      "itm_retire:password",
      "sealed-extra",
    ]);
    expect(restored && passwordIds(restored)).toEqual([
      "itm_retire:password",
      "extra-pass",
      "sealed-extra",
    ]);
    if (restored?.kind !== "account") throw new Error("fixture");
    const extra = restored.methods.find((method) => method.id === "extra-pass");
    expect(extra?.type === "password" ? extra.secret : "").toBe("older-secret");
  });

  it("keeps extra secrets when the vault is not unlocked", async () => {
    useSnapshot("locked", "tomb-a");
    const retire = vi
      .spyOn(passwordHistory, "retireAccountPasswords")
      .mockResolvedValue(undefined);
    const input = persistInput(accountWithExtra());
    const result = await persistEditorDraft(input);
    expect(result.ok).toBe(true);
    const saved = input.writer.saveItem.mock.calls[0]?.[0];
    expect(saved && passwordIds(saved)).toEqual([
      "itm_retire:password",
      "extra-pass",
      "sealed-extra",
    ]);
    expect(retire).not.toHaveBeenCalled();
  });
});

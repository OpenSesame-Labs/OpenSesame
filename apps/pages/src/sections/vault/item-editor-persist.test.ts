import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import * as passwordHistory from "@opensesame/app-core/lib/vault/password-history.js";
import type { VaultStatus } from "@opensesame/app-core/lib/vault/store-state.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  DEFAULT_RULES,
  type PasswordMethod,
  type VaultItem,
  createItem,
  createTypedItem,
  itemTypeRegistry,
  manualPassword,
} from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeAccount } from "./account.test-support.js";
import * as commitSavedAccount from "./commit-saved-account.js";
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

  it("does not block when a blank canonical sits beside a readable password", () => {
    // The live password is the readable extra. A blank canonical is not the
    // field that has to be filled.
    expect(
      issueFor([
        manualPassword("extra-pass", "older-secret", AT),
        manualPassword("itm_meta:password", "", AT),
      ]),
    ).toBeNull();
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
    input.openedTomb = "tomb-a";
    input.writer.saveItem.mockImplementation(async () => {
      order.push("save");
    });
    const result = await persistEditorDraft(input);
    expect(result).toEqual({ ok: true, id: "itm_retire", folderId: null });
    expect(order).toEqual(["save", "retire", "save"]);
    const holding = input.writer.saveItem.mock.calls[0]?.[0];
    const stripped = input.writer.saveItem.mock.calls[1]?.[0];
    expect(holding && passwordIds(holding)).toEqual([
      "itm_retire:password",
      "sealed-extra",
      "extra-pass",
    ]);
    expect(stripped && passwordIds(stripped)).toEqual([
      "itm_retire:password",
      "sealed-extra",
    ]);
    expect(retire).toHaveBeenCalledWith("tomb-a", "itm_retire", [
      { methodId: "extra-pass", password: "older-secret" },
    ]);
    expect(order.indexOf("retire")).toBeGreaterThan(order.indexOf("save"));
  });

  it("does not record history when the save fails", async () => {
    useSnapshot("unlocked", "tomb-a");
    const retire = vi
      .spyOn(passwordHistory, "retireAccountPasswords")
      .mockResolvedValue(undefined);
    const input = persistInput(accountWithExtra());
    input.openedTomb = "tomb-a";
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
    input.openedTomb = "tomb-a";
    const result = await persistEditorDraft(input);
    expect(result).toEqual({ ok: false, message: "history full" });
    const calls = input.writer.saveItem.mock.calls;
    expect(calls).toHaveLength(1);
    const holding = calls[0]?.[0];
    expect(holding && passwordIds(holding)).toEqual([
      "itm_retire:password",
      "sealed-extra",
      "extra-pass",
    ]);
    if (holding?.kind !== "account") throw new Error("fixture");
    const extra = holding.methods.find((method) => method.id === "extra-pass");
    expect(extra?.type === "password" ? extra.secret : "").toBe("older-secret");
  });

  it("does not write when the opened tomb does not match", async () => {
    useSnapshot("unlocked", "tomb-a");
    const retire = vi
      .spyOn(passwordHistory, "retireAccountPasswords")
      .mockResolvedValue(undefined);
    const input = persistInput(accountWithExtra());
    input.openedTomb = "tomb-b";
    const result = await persistEditorDraft(input);
    expect(result).toEqual({
      ok: false,
      message: "The vault changed before this item could be saved.",
    });
    expect(input.writer.saveItem).not.toHaveBeenCalled();
    expect(retire).not.toHaveBeenCalled();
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
      "sealed-extra",
      "extra-pass",
    ]);
    expect(retire).not.toHaveBeenCalled();
  });

  it("refuses a locked save when another vault opens before the write", async () => {
    const current = vaultStore.getSnapshot();
    const state: { status: VaultStatus; tomb: string } = {
      status: "locked",
      tomb: "tomb-a",
    };
    vi.spyOn(vaultStore, "getSnapshot").mockImplementation(() => ({
      ...current,
      status: state.status,
      tomb: state.tomb,
    }));
    // Between the persist's snapshot and the write, the scope is replaced:
    // vault B opens where vault A was locked.
    vi.spyOn(commitSavedAccount, "restoreRetiredPasswords").mockImplementation(
      (account) => {
        state.status = "unlocked";
        state.tomb = "tomb-b";
        return account;
      },
    );
    const input = persistInput(accountWithExtra());
    input.openedTomb = "tomb-a";
    const result = await persistEditorDraft(input);
    expect(result).toEqual({
      ok: false,
      message: "The vault changed before this item could be saved.",
    });
    expect(input.writer.saveItem).not.toHaveBeenCalled();
  });

  it("does not strip into a vault that changed after history was recorded", async () => {
    useSnapshot("unlocked", "tomb-a");
    const retire = vi
      .spyOn(passwordHistory, "retireAccountPasswords")
      .mockImplementation(async () => {
        useSnapshot("unlocked", "tomb-b");
      });
    const input = persistInput(accountWithExtra());
    input.openedTomb = "tomb-a";
    const result = await persistEditorDraft(input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain(
      "The vault changed before this item could be saved.",
    );
    expect(retire).toHaveBeenCalledTimes(1);
    expect(input.writer.saveItem).toHaveBeenCalledTimes(1);
  });
});

describe("persistEditorDraft derived titles", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function useSnapshot(status: "unlocked" | "locked", tomb: string): void {
    const current = vaultStore.getSnapshot();
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...current,
      status,
      tomb,
    });
  }

  function blankAccount(username: string, uri?: string) {
    return makeAccount({
      id: "itm_derived",
      name: "",
      username,
      password: "live-secret",
      uris: uri ? [{ id: "site", uri, match: "domain" }] : [],
    });
  }

  it("seals a username-derived label in the folder locate chose", async () => {
    useSnapshot("locked", "");
    const folder = { id: "work", name: "Work", createdAt: "2026-01-01" };
    const input = persistInput(
      blankAccount("ada", "https://example.com/login"),
    );
    input.accountNameExplicit = false;
    input.locate = () => ({ name: "", folderId: "work", folder });
    const result = await persistEditorDraft(input);
    expect(result).toEqual({ ok: true, id: "itm_derived", folderId: "work" });
    expect(input.writer.saveItem).toHaveBeenCalledWith(
      expect.objectContaining({ name: "example.com/ada", folderId: "work" }),
      folder,
    );
  });

  it("seals a username of the maximum name length", async () => {
    useSnapshot("locked", "");
    const username = "u".repeat(FIELD_LIMITS.name);
    const input = persistInput(blankAccount(username));
    input.accountNameExplicit = false;
    input.locate = () => ({ name: "", folderId: null });
    const result = await persistEditorDraft(input);
    expect(result).toEqual({ ok: true, id: "itm_derived", folderId: null });
    expect(input.writer.saveItem.mock.calls[0]?.[0]).toMatchObject({
      name: username,
    });
  });

  it.each(["..", "../ada"])(
    "refuses a username-derived name %s that climbs above the vault root",
    async (username) => {
      useSnapshot("locked", "");
      const input = persistInput(blankAccount(username));
      input.accountNameExplicit = false;
      input.locate = () => ({ name: "", folderId: "work" });
      const result = await persistEditorDraft(input);
      expect(result).toEqual({
        ok: false,
        message: "The path cannot go above the vault root.",
      });
      expect(input.writer.saveItem).not.toHaveBeenCalled();
    },
  );

  it("refuses a derived label that still contains .. after path resolution", async () => {
    useSnapshot("locked", "");
    const input = persistInput(
      blankAccount("foo/../ada", "https://example.com/login"),
    );
    input.accountNameExplicit = false;
    input.locate = () => ({ name: "", folderId: null });
    const result = await persistEditorDraft(input);
    expect(result).toEqual({
      ok: false,
      message: "The path cannot go above the vault root.",
    });
    expect(input.writer.saveItem).not.toHaveBeenCalled();
  });

  it("refuses an over-long username and an over-long host/user label", async () => {
    useSnapshot("locked", "");
    const tooLong = persistInput(
      blankAccount("u".repeat(FIELD_LIMITS.name + 1)),
    );
    tooLong.accountNameExplicit = false;
    tooLong.locate = () => ({ name: "", folderId: null });
    const longUser = await persistEditorDraft(tooLong);
    expect(longUser).toEqual({
      ok: false,
      message: `A name can be at most ${FIELD_LIMITS.name} characters.`,
    });

    const wide = persistInput(
      blankAccount("u".repeat(FIELD_LIMITS.name), "https://example.com/login"),
    );
    wide.accountNameExplicit = false;
    wide.locate = () => ({ name: "", folderId: null });
    const longLabel = await persistEditorDraft(wide);
    expect(longLabel).toEqual({
      ok: false,
      message: `A name can be at most ${FIELD_LIMITS.name} characters.`,
    });
    expect(tooLong.writer.saveItem).not.toHaveBeenCalled();
    expect(wide.writer.saveItem).not.toHaveBeenCalled();
  });

  it("keeps an explicit title locate already accepted", async () => {
    useSnapshot("locked", "");
    const input = persistInput(blankAccount("../ada"));
    input.accountNameExplicit = true;
    input.locate = () => ({ name: "My bank", folderId: null });
    const result = await persistEditorDraft(input);
    expect(result).toEqual({ ok: true, id: "itm_derived", folderId: null });
    expect(input.writer.saveItem.mock.calls[0]?.[0]).toMatchObject({
      name: "My bank",
    });
  });

  it("refuses a passkey title derived from .. and seals a safe one", async () => {
    const climbed = createItem("passkey", "");
    climbed.id = "itm_pk";
    climbed.rpId = "..";
    climbed.username = "ada";
    const refused = persistInput(climbed);
    refused.accountNameExplicit = false;
    refused.locate = () => ({ name: "", folderId: "work" });
    const bad = await persistEditorDraft(refused);
    expect(bad).toEqual({
      ok: false,
      message: "The path cannot go above the vault root.",
    });
    expect(refused.writer.saveItem).not.toHaveBeenCalled();

    const passkey = createItem("passkey", "");
    passkey.id = "itm_pk";
    passkey.rpId = "example.com";
    passkey.username = "ada";
    passkey.folderId = "work";
    const folder = { id: "work", name: "Work", createdAt: "2026-01-01" };
    const input = persistInput(passkey);
    input.accountNameExplicit = false;
    input.locate = () => ({ name: "", folderId: "work", folder });
    const result = await persistEditorDraft(input);
    expect(result).toEqual({ ok: true, id: "itm_pk", folderId: "work" });
    expect(input.writer.saveItem).toHaveBeenCalledWith(
      expect.objectContaining({ name: "example.com/ada", folderId: "work" }),
      folder,
    );
  });

  it("refuses a card title derived from a brand that climbs out", async () => {
    const card = createItem("card", "");
    card.id = "itm_card";
    card.brand = "../Visa";
    const input = persistInput(card);
    input.locate = () => ({ name: "", folderId: null });
    const result = await persistEditorDraft(input);
    expect(result).toEqual({
      ok: false,
      message: "The path cannot go above the vault root.",
    });
    expect(input.writer.saveItem).not.toHaveBeenCalled();
  });
});

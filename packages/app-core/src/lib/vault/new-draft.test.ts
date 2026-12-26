import {
  type VaultItem,
  accountTotp,
  createItem,
  installItemType,
  itemTypeRegistry,
  memoryObjectStore,
  sealFile,
  syncInstalledTypes,
} from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { producedPassword, visiblePassword } from "../account.test-support.js";
import {
  acceptsDraftUsername,
  generateDraftLabels,
  isGeneratedDraftName,
  nameForPickedFile,
  newItemDraft,
  prefillNewDraft,
  readDraftPrefill,
} from "./new-draft.js";

describe("new vault draft defaults", () => {
  it("honors installed public defaults and leaves PINs empty for the person", () => {
    const bank = newItemDraft("bank-account");
    if (bank.kind !== "typed") throw new Error("fixture");
    expect(bank.values.pin).toBe("");
    const definition = itemTypeRegistry().get("database");
    if (!definition) throw new Error("fixture");
    try {
      const installed = installItemType(
        JSON.stringify({
          ...definition,
          metadata: {
            ...definition.metadata,
            id: "defaulted-database",
            publisher: "https://community.test",
          },
          spec: {
            ...definition.spec,
            title: "Defaulted database",
            plural: "Defaulted databases",
            extension: ".testdb",
            sections: definition.spec.sections.map((section) => ({
              ...section,
              fields: section.fields.map((field) =>
                field.id === "engine"
                  ? { ...field, default: "postgresql" }
                  : field,
              ),
            })),
          },
        }),
      );
      expect(installed).toMatchObject({ ok: true });
      expect(newItemDraft("defaulted-database")).toMatchObject({
        values: { engine: "postgresql" },
      });
    } finally {
      syncInstalledTypes({});
    }
    expect(acceptsDraftUsername("missing")).toBe(false);
    expect(() => generateDraftLabels("missing")).toThrow(
      "Unknown vault item type",
    );
  });
  it("starts native drafts empty instead of inventing aliases or secrets", () => {
    expect(newItemDraft("account")).toMatchObject({
      name: "",
      username: "",
    });
    expect(newItemDraft("passkey")).toMatchObject({
      name: "",
      username: "",
      credentialIdB64: "",
      publicKeyB64: "",
    });
    expect(newItemDraft("certificate")).toMatchObject({
      commonName: "",
      certificatePem: "",
      privateKeyPem: "",
    });
    expect(newItemDraft("card")).toMatchObject({
      number: "",
      cardholder: "",
      code: "",
    });
    expect(newItemDraft("secret")).toMatchObject({ value: "" });
    const account = newItemDraft("account");
    if (account.kind !== "account") throw new Error("fixture");
    expect(visiblePassword(account)).toBe("");
    expect(accountTotp(account)).toBe("");
    expect(account.uris).toEqual([]);
    expect(createItem("account").uris).toEqual([]);
  });
  it("leaves typed user fields empty while keeping schema defaults", () => {
    const draft = newItemDraft("database");
    if (draft.kind !== "typed") throw new Error("fixture");
    expect(draft.values.password).toBe("");
    expect(draft.values.username).toBe("");
    expect(draft.values.connectionString).toBe("");
    expect(producedPassword(createItem("account"))).toBe("");
    expect(() => newItemDraft("missing-type")).toThrow(
      "Unknown vault item type",
    );
  });
});

describe("isGeneratedDraftName", () => {
  it("recognises the name its own type generated", () => {
    expect(
      isGeneratedDraftName(generateDraftLabels("secret").name, "secret"),
    ).toBe(true);
    expect(
      isGeneratedDraftName(generateDraftLabels("account").name, "account"),
    ).toBe(true);
  });

  it("says no to a name another type generated", () => {
    expect(
      isGeneratedDraftName(generateDraftLabels("account").name, "secret"),
    ).toBe(false);
  });

  it("says no to any name that is not this type's generated shape", () => {
    expect(isGeneratedDraftName("Login f54fa2ea", "secret")).toBe(false);
    expect(isGeneratedDraftName("", "secret")).toBe(false);
    expect(isGeneratedDraftName("Secret", "secret")).toBe(false);
    expect(isGeneratedDraftName("Secret f54fa2ea extra", "secret")).toBe(false);
    expect(isGeneratedDraftName("Secret F54FA2EA", "secret")).toBe(false);
  });

  it("counts a typed name that is exactly the shape as generated", () => {
    expect(isGeneratedDraftName("Secret f54fa2ea", "secret")).toBe(true);
  });

  it("says no for a type this device has never heard of", () => {
    expect(isGeneratedDraftName("Secret f54fa2ea", "not-installed")).toBe(
      false,
    );
  });
});

describe("public link prefills", () => {
  it.each([
    ["software-license", "seats", "12"],
    ["wifi", "hidden", "false"],
    ["wifi", "hidden", "true"],
    ["passport", "issuingCountry", "US"],
    ["server", "consoleUrl", "https://example.com"],
  ])("accepts a declared %s %s scalar", (type, field, value) => {
    expect(
      prefillNewDraft(type, new URLSearchParams({ [`field.${field}`]: value })),
    ).toMatchObject({ values: { [field]: value } });
  });
  it.each([
    ["software-license", "seats", "0xFF"],
    ["software-license", "seats", "1e999"],
    ["wifi", "hidden", "yes"],
    ["passport", "issuingCountry", "USA"],
    ["account", "uris", "https://example.com"],
    ["software-license", "registeredEmail", "private@example.com"],
  ])("refuses an invalid %s %s scalar", (type, field, value) => {
    expect(() =>
      prefillNewDraft(type, new URLSearchParams({ [`field.${field}`]: value })),
    ).toThrow("invalid_prefill");
  });
  it("bounds the whole query and puts a connection reference on a server", () => {
    expect(() =>
      readDraftPrefill(new URLSearchParams({ name: "x".repeat(2049) })),
    ).toThrow("invalid_prefill");
    const secret = prefillNewDraft(
      "secret",
      new URLSearchParams({ ref: "conn/github/pat" }),
    );
    expect(secret.kind === "secret" ? secret.connectionRef : "x").toBe("");
    expect(
      prefillNewDraft(
        "server",
        new URLSearchParams({ ref: "conn/github/pat" }),
      ),
    ).toMatchObject({
      typeId: "server",
      values: { connectionRef: "conn/github/pat" },
    });
    expect(
      prefillNewDraft(
        "database",
        new URLSearchParams({ ref: "conn/github/pat" }),
      ),
    ).toMatchObject({
      typeId: "database",
      values: { connectionRef: "conn/github/pat" },
    });
  });
  it("validates typed public fields against their manifest and rejects secret fields", () => {
    expect(
      prefillNewDraft(
        "database",
        new URLSearchParams({
          "field.engine": "postgresql",
          "field.databaseName": "public_demo",
        }),
      ),
    ).toMatchObject({
      values: { engine: "postgresql", databaseName: "public_demo" },
    });
    for (const query of [
      "field.password=secret",
      "field.connectionString=secret",
      "field.engine=bad",
      "field.missing=value",
      "username=one&field.username=two",
    ]) {
      expect(() =>
        prefillNewDraft("database", new URLSearchParams(query)),
      ).toThrow("invalid_prefill");
    }
  });
  it("uses public labels and a website without replacing empty drafts", () => {
    const item = prefillNewDraft(
      "account",
      new URLSearchParams({
        name: "Example",
        username: "public_alias",
        uri: "https://example.com/login",
        folder: "work",
      }),
    );
    expect(item).toMatchObject({
      name: "Example",
      username: "public_alias",
      folderId: "work",
      uris: [{ uri: "https://example.com/login" }],
    });
    if (item.kind !== "account") throw new Error("fixture");
    expect(visiblePassword(item)).toBe("");
  });
  it("keeps an empty root on the default algorithmic password method", () => {
    const item = newItemDraft("account");
    if (item.kind !== "account") throw new Error("fixture");
    const [first, ...rest] = item.methods;
    expect(rest).toEqual([]);
    expect(first).toMatchObject({
      type: "password",
      pepper: true,
      generator: { id: "derived", counter: 0, rules: { length: 20 } },
      secret: "",
    });
  });
  it("still opens an account draft for the retired login name", () => {
    const item = prefillNewDraft(
      "login",
      new URLSearchParams({ uri: "https://example.com" }),
    );
    expect(item.kind).toBe("account");
    expect(newItemDraft("login").kind).toBe("account");
  });
  it("derives the label and RP hostname from a valid site, not its port", () => {
    expect(
      prefillNewDraft(
        "passkey",
        new URLSearchParams({ uri: "https://example.com:8443" }),
      ),
    ).toMatchObject({ name: "example.com", rpId: "example.com" });
    expect(
      prefillNewDraft("database", new URLSearchParams({ username: "db_user" })),
    ).toMatchObject({ values: { username: "db_user" } });
  });
  it.each([
    "password=secret",
    "totp=seed",
    "value=secret",
    "notes=secret",
    "name=one&name=two",
    "name=%00bad",
    "username=%E2%80%AEhidden",
    "uri=javascript:alert(1)",
    "uri=https://user:password@example.com",
    "uri=https://example.com/?token=secret",
    "uri=https://example.com/%23safe#secret",
    "folder=../../private",
    "ref=https://attacker.example",
    `name=${"x".repeat(121)}`,
  ])("refuses %s without echoing its value", (query) => {
    expect(() => readDraftPrefill(new URLSearchParams(query))).toThrow(
      "invalid_prefill",
    );
  });
});

function sealed(name: string): Promise<string> {
  return sealFile({
    name,
    mediaType: "text/plain",
    bytes: new TextEncoder().encode("contents"),
    stores: [memoryObjectStore()],
  });
}

function fileDraft(name?: string): VaultItem {
  return newItemDraft("file", name);
}

describe("nameForPickedFile", () => {
  it("names a new file item after the file it imports", async () => {
    const draft = fileDraft();
    expect(draft.name).toBe("");
    expect(nameForPickedFile(draft, "bytes", await sealed("report.pdf"))).toBe(
      "report.pdf",
    );
  });

  it("renames again when a second file replaces the first", async () => {
    const first = await sealed("report.pdf");
    const base = fileDraft("report.pdf");
    if (base.kind !== "typed") throw new Error("fixture");
    const draft = { ...base, values: { ...base.values, bytes: first } };
    expect(nameForPickedFile(draft, "bytes", await sealed("invoice.pdf"))).toBe(
      "invoice.pdf",
    );
  });

  it("keeps a name the person typed", async () => {
    const draft = fileDraft("Tax return 2026");
    expect(
      nameForPickedFile(draft, "bytes", await sealed("report.pdf")),
    ).toBeUndefined();
  });

  it("takes the name when the name field was cleared", async () => {
    const draft = { ...fileDraft(), name: "  " };
    expect(nameForPickedFile(draft, "bytes", await sealed("id.png"))).toBe(
      "id.png",
    );
  });

  it("ignores fields that are not files and values that are not files", async () => {
    const draft = fileDraft();
    expect(
      nameForPickedFile(draft, "nope", await sealed("a.txt")),
    ).toBeUndefined();
    expect(nameForPickedFile(draft, "bytes", "plain text")).toBeUndefined();
    expect(
      nameForPickedFile(newItemDraft("secret"), "bytes", await sealed("a.txt")),
    ).toBeUndefined();
  });

  it("keeps the name inside the name limit and out of folder paths", async () => {
    const long = `${"x".repeat(200)}.txt`;
    const named = nameForPickedFile(fileDraft(), "bytes", await sealed(long));
    expect(named?.length).toBe(120);
  });

  it("renames again after a long file name was clipped", async () => {
    const first = await sealed(`${"x".repeat(200)}.txt`);
    const base = fileDraft();
    const clipped = nameForPickedFile(base, "bytes", first);
    if (base.kind !== "typed" || clipped === undefined)
      throw new Error("fixture");
    const draft = {
      ...base,
      name: clipped,
      values: { ...base.values, bytes: first },
    };
    expect(nameForPickedFile(draft, "bytes", await sealed("b.txt"))).toBe(
      "b.txt",
    );
  });
});

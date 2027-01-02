import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { createBitwardenApiBackend } from "./bitwarden.js";
import { createOnePasswordConnectBackend } from "./onepassword.js";
import {
  type SecretFixtureHandler,
  secretHttpFixture,
} from "./onepassword-http.test-support.js";
import type {
  SecretBackend,
  SecretBackendConfiguration,
  SecretBackendItemInput,
} from "./types.js";

async function serve(handler: SecretFixtureHandler) {
  const server = await secretHttpFixture(handler);
  onTestFinished(server.close);
  return server;
}

const unused = {
  projectId: "",
  organizationId: "",
  identityUrl: "",
  environment: "",
  secretPath: "",
  clientId: "",
  clientSecret: "",
  passwordListId: "",
  fileFormat: "",
};
const rejects = <T>(attempt: Promise<T> | undefined, code: string) =>
  expect(attempt).rejects.toMatchObject({ code });

async function connect(
  backend: SecretBackend,
  config: SecretBackendConfiguration,
  badToken?: string,
) {
  if (badToken) {
    const invalid = { ...config, token: badToken };
    await rejects(backend.authenticate(invalid), "authentication");
  }
  const session = await backend.authenticate(config);
  expect(JSON.stringify(session)).not.toContain(config.token);
  if (badToken)
    await rejects(backend.listItems({ ...session }), "authentication");
  async function create(input: SecretBackendItemInput, owner = session) {
    const item = await backend.createItem?.(input, owner);
    if (!item) throw new Error("Missing create capability");
    return item;
  }
  const notes = (selector: string) => backend.getNotes(selector, session);
  async function duplicates(first: string, second: string) {
    const add = (value: string) =>
      create({ name: "Duplicate", notes: value, secret: "" });
    const item = await add(first);
    await add(second);
    await rejects(notes("Duplicate"), "ambiguous");
    return item.id;
  }
  async function login(secret: string) {
    const input = {
      name: "Login",
      kind: "login" as const,
      notes: "Account note",
      secret,
      username: "alice",
      url: "https://example.com",
      fields: { team: "Platform" },
    };
    expect(await create(input)).toMatchObject(input);
  }
  async function note(name: string, content: string, secret: string) {
    const input = { name, notes: content, secret, kind: "note" as const };
    const item = await create(input);
    expect(item).toMatchObject(input);
    expect(await notes(name)).toBe(content);
    return item.id;
  }
  return { backend, session, create, notes, duplicates, login, note };
}

const VaultWrite = z.object({
  name: z.string(),
  notes: z.string(),
  folderId: z.string().nullable(),
  type: z.number(),
  fields: z.array(
    z.object({ name: z.string(), value: z.string(), type: z.number() }),
  ),
  login: z
    .object({
      username: z.string(),
      password: z.string(),
      uris: z.array(z.object({ uri: z.string() })),
    })
    .nullable(),
  secureNote: z.object({ type: z.literal(0) }).nullable(),
});
const VaultItem = VaultWrite.extend({ id: z.string() });
type VaultFixtureItem = z.infer<typeof VaultItem>;

async function bitwarden(check?: "locked" | "invalid") {
  const items = new Map<string, VaultFixtureItem>();
  let status = "unlocked";
  const success = <T>(data: T) => ({
    body: JSON.stringify({ success: true, data }),
  });
  const server = await serve(({ headers, path, method, body }) => {
    if (headers.authorization !== "Bearer proxy-token") return { status: 401 };
    if (path === "/status") return success({ status });
    if (path === "/list/object/items")
      return success({ object: "list", data: [...items.values()] });
    if (path === "/object/item" && method === "POST") {
      const input = VaultWrite.parse(JSON.parse(body));
      const item = { ...input, id: crypto.randomUUID() };
      items.set(item.id, item);
      return success(item);
    }
    const id = path.slice("/object/item/".length);
    const previous = items.get(id);
    if (!previous) return { status: 404 };
    if (method === "GET") return success(previous);
    if (method === "DELETE") {
      items.delete(id);
      return success({ object: "item" });
    }
    if (method === "PUT") {
      const input = VaultItem.parse(JSON.parse(body));
      items.set(id, input);
      return success(input);
    }
    return { status: 405 };
  });
  const backend = createBitwardenApiBackend();
  const config: SecretBackendConfiguration = {
    ...unused,
    providerId: "bitwarden",
    name: "Bitwarden API",
    mode: "bitwarden-api",
    baseUrl: server.url,
    token: "proxy-token",
    vaultId: "chosen-folder",
  };
  if (check === "locked") {
    status = "locked";
    await rejects(backend.authenticate(config), "locked");
    status = "unlocked";
  }
  const bad = check === "invalid" ? "bad-token" : undefined;
  const api = await connect(backend, config, bad);
  return { ...api, config, requests: server.requests };
}

describe("Bitwarden/Vaultwarden Vault Management API over real HTTP", () => {
  it("round-trips secure notes, hidden secrets and logins through the documented API envelopes", async () => {
    const { backend, session, ...api } = await bitwarden();
    const id = await api.note("Backup", "encrypted-vault-data", "recovery-key");
    await api.login("password");
    const update = {
      name: "Updated backup",
      notes: "next-encrypted-data",
      secret: "recovery-key",
    };
    await backend.updateItem?.(id, update, session);
    expect(await api.notes(id)).toBe("next-encrypted-data");
    await backend.deleteItem?.(id, session);
    expect(await backend.listItems(session)).toHaveLength(1);
    await backend.disconnect(session);
    await rejects(api.notes("Login"), "authentication");
    expect(api.requests.some((r) => r.path === "/lock")).toBe(false);
  });

  it("refuses locked vaults and duplicate names", async () => {
    const api = await bitwarden("locked");
    await api.duplicates("0", "1");
  });

  it("scopes item reads, updates and deletions to the selected folder", async () => {
    const { backend, session, ...api } = await bitwarden();
    const other = { ...api.config, vaultId: "other-folder" };
    const external = await backend.authenticate(other);
    const input = { name: "Other folder", notes: "excluded", secret: "" };
    const { id } = await api.create(input, external);
    expect(await backend.listItems(session)).toHaveLength(0);
    await rejects(backend.getItem(id, session), "not-found");
    await rejects(backend.deleteItem?.(id, session), "not-found");
  });

  it("does not accept a reconstructed session or leak upstream credential error details", async () => {
    await bitwarden("invalid");
  });
});

const ConnectWrite = z.object({
  title: z.string(),
  category: z.string(),
  vault: z.object({ id: z.string() }),
  fields: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      purpose: z.string().optional(),
      label: z.string().optional(),
      value: z.string(),
    }),
  ),
  urls: z.array(z.object({ href: z.string() })),
});
const ConnectItem = ConnectWrite.extend({
  id: z.string(),
  version: z.number(),
});
type ConnectFixtureItem = z.infer<typeof ConnectItem>;

async function onePassword(badToken?: string) {
  const items = new Map<string, ConnectFixtureItem>();
  const root = "/v1/vaults/selected-vault/items";
  const summary = ({ id, title, category }: ConnectFixtureItem) => ({
    id,
    title,
    category,
  });
  const server = await serve(({ headers, path, method, body }) => {
    if (headers.authorization !== "Bearer connect-token")
      return { status: 401, body: '{"message":"credential echo forbidden"}' };
    if (path === "/v1/vaults/selected-vault")
      return { body: '{"id":"selected-vault","name":"Backups"}' };
    if (path === root && method === "GET")
      return { body: JSON.stringify([...items.values()].map(summary)) };
    if (path === root && method === "POST") {
      const input = ConnectWrite.parse(JSON.parse(body));
      if (input.vault.id !== "selected-vault") return { status: 400 };
      const item = { ...input, id: crypto.randomUUID(), version: 1 };
      items.set(item.id, item);
      return { status: 201, body: JSON.stringify(item) };
    }
    const id = path.slice(root.length + 1);
    const previous = items.get(id);
    if (!previous) return { status: 404 };
    if (method === "GET") return { body: JSON.stringify(previous) };
    if (method === "DELETE") {
      items.delete(id);
      return { status: 204 };
    }
    if (method === "PUT") {
      const input = ConnectItem.parse(JSON.parse(body));
      if (input.version !== previous.version || input.id !== id)
        return { status: 409 };
      const item = { ...input, version: previous.version + 1 };
      items.set(id, item);
      return { body: JSON.stringify(item) };
    }
    return { status: 405 };
  });
  const config: SecretBackendConfiguration = {
    ...unused,
    providerId: "onepassword",
    name: "1Password",
    mode: "onepassword-connect",
    baseUrl: server.url,
    token: "connect-token",
    vaultId: "selected-vault",
  };
  return connect(createOnePasswordConnectBackend(), config, badToken);
}

describe("1Password Connect over real HTTP", () => {
  it("authenticates the selected vault and creates, reads, updates and deletes protected notes", async () => {
    const { backend, session, note } = await onePassword();
    const name = "Encrypted vault backup";
    const id = await note(name, "encrypted-backup-contents", "");
    expect(await backend.listItems(session)).toHaveLength(1);
    const changes = { notes: "updated-backup", secret: "new-secret" };
    await backend.updateItem?.(id, { name, kind: "note", ...changes }, session);
    expect(await backend.getItem(id, session)).toMatchObject(changes);
    await backend.deleteItem?.(id, session);
    await rejects(backend.getItem(id, session), "not-found");
    await backend.disconnect(session);
    await rejects(backend.listItems(session), "authentication");
  });

  it("round-trips login and custom fields without exposing token material in summaries", async () => {
    const { backend, session, login } = await onePassword();
    await login("password-value");
    const summaries = await backend.listItems(session);
    expect(JSON.stringify(summaries)).not.toContain("password-value");
  });

  it("rejects duplicate names while exact item IDs remain usable", async () => {
    const { notes, duplicates } = await onePassword();
    const id = await duplicates("one", "two");
    expect(await notes(id)).toBe("one");
  });

  it("rejects bad credentials and forged or cross-instance session handles", async () => {
    const { session } = await onePassword("wrong");
    const other = createOnePasswordConnectBackend();
    await rejects(other.listItems(session), "authentication");
  });
});

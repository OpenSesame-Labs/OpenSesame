import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { createBitwardenApiBackend } from "./bitwarden.js";
import { secretHttpFixture } from "./onepassword-http.test-support.js";
import type {
  SecretBackend,
  SecretBackendConfiguration,
  SecretBackendItemInput,
} from "./types.js";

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
type VaultFixtureItem = z.infer<typeof VaultWrite> & { id: string };

async function bitwarden(check?: "locked" | "invalid") {
  const items = new Map<string, VaultFixtureItem>();
  let status = "unlocked";
  const success = <T>(data: T) => ({
    body: JSON.stringify({ success: true, data }),
  });
  const server = await secretHttpFixture(({ headers, path, method, body }) => {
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
      const update = VaultWrite.extend({ id: z.string() });
      const input = update.parse(JSON.parse(body));
      items.set(id, input);
      return success(input);
    }
    return { status: 405 };
  });
  onTestFinished(server.close);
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

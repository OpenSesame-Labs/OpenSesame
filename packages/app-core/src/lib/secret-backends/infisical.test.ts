import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createInfisicalBackend } from "./infisical.js";
import {
  type BackendWireFixture,
  backendWireFixture,
} from "./infisical-passwordstate.test-support.js";
import { createPasswordstateBackend } from "./passwordstate.js";
import { secretBackendDraft } from "./presets.js";
import type { SecretBackend, SecretBackendSession } from "./types.js";

async function expectSessionRevoked(
  backend: SecretBackend,
  session: SecretBackendSession,
) {
  await expect(backend.listItems({ ...session })).rejects.toMatchObject({
    code: "authentication",
  });
  await backend.disconnect(session);
  await expect(backend.listItems(session)).rejects.toMatchObject({
    code: "authentication",
  });
}

let fixture: BackendWireFixture;
let credential: string;
function useBackend(provider: "infisical" | "passwordstate") {
  beforeEach(async () => {
    credential = randomBytes(24).toString("base64url");
    fixture = await backendWireFixture(provider, credential);
  });
  afterEach(async () => fixture.close());
}
describe("Infisical native HTTP secrets", () => {
  useBackend("infisical");
  const config = () => ({
    ...secretBackendDraft("infisical"),
    baseUrl: fixture.baseUrl,
    projectId: "project-1",
    environment: "dev",
    secretPath: "/backups",
    token: credential,
  });

  it("authenticates Universal Auth and round-trips secrets, comments, rename and delete over real HTTP", async () => {
    const backend = createInfisicalBackend();
    const session = await backend.authenticate({
      ...config(),
      token: "",
      clientId: "machine-id",
      clientSecret: credential,
    });
    expect(JSON.stringify(session)).not.toContain(credential);
    expect(fixture.seen[0]).toMatchObject({
      method: "POST",
      path: "/mounted/api/v1/auth/universal-auth/login",
      authorization: "",
      body: { clientId: "machine-id", clientSecret: credential },
    });
    const input = {
      name: "backup",
      notes: "multiline\nnotes",
      secret: "${UNCHANGED_LITERAL}\nsecret",
    };
    const created = await backend.createItem?.(input, session);
    expect(created).toMatchObject({ ...input, id: "backup" });
    expect(await backend.listItems(session)).toEqual([
      { id: "backup", name: "backup", kind: "secret" },
    ]);
    expect(await backend.getNotes("backup", session)).toBe(input.notes);
    expect((await backend.getItem("backup", session)).secret).toBe(
      input.secret,
    );
    const read = fixture.seen.find(
      (req) =>
        req.path.startsWith("/mounted/api/v4/secrets/backup?") &&
        req.method === "GET",
    );
    expect(read?.path).toContain("expandSecretReferences=false");
    const updated = await backend.updateItem?.(
      "backup",
      { ...input, name: "renamed", secret: "rotated" },
      session,
    );
    expect(updated).toMatchObject({
      id: "renamed",
      name: "renamed",
      secret: "rotated",
    });
    await backend.deleteItem?.("renamed", session);
    expect(await backend.listItems(session)).toEqual([]);
  });

  it("binds token sessions to their configured endpoint and refuses forged or disconnected sessions", async () => {
    const backend = createInfisicalBackend();
    const draft = config();
    const session = await backend.authenticate(draft);
    draft.baseUrl = "https://must-not-receive-credentials.example";
    await backend.listItems(session);
    expect(fixture.seen).toHaveLength(2);
    expect(
      fixture.seen.every((req) => req.authorization === `Bearer ${credential}`),
    ).toBe(true);
    await expectSessionRevoked(backend, session);
    expect(fixture.seen).toHaveLength(2);
  });

  it("refuses incomplete login, unsafe names and unsupported field loss before write", async () => {
    const backend = createInfisicalBackend();
    await expect(
      backend.authenticate({
        ...config(),
        clientId: "machine-id",
        clientSecret: "",
      }),
    ).rejects.toMatchObject({ code: "configuration" });
    const session = await backend.authenticate(config());
    await expect(backend.getItem("..", session)).rejects.toMatchObject({
      code: "configuration",
    });
    await expect(
      backend.createItem?.(
        { name: "secret", notes: "", secret: "", fields: { pin: "123" } },
        session,
      ),
    ).rejects.toMatchObject({ code: "unsupported" });
    expect(fixture.seen).toHaveLength(1);
  });

  it("surfaces unreadable responses, hidden values and credential refusals without server text", async () => {
    const backend = createInfisicalBackend();
    const session = await backend.authenticate(config());
    await backend.createItem?.(
      { name: "hidden", notes: "", secret: credential },
      session,
    );
    fixture.mode("hidden");
    await expect(backend.getItem("hidden", session)).rejects.toMatchObject({
      code: "response",
    });
    fixture.mode("malformed");
    await expect(backend.listItems(session)).rejects.toMatchObject({
      code: "response",
    });
    fixture.mode("reject");
    await expect(backend.listItems(session)).rejects.toMatchObject({
      code: "authentication",
    });
    await expect(backend.listItems(session)).rejects.not.toThrow(credential);
  });

  it("refuses credential-bearing redirects and reports browser CORS failures accurately", async () => {
    fixture.mode("redirect");
    await expect(
      createInfisicalBackend().authenticate(config()),
    ).rejects.toMatchObject({ code: "network" });
    const cors = createInfisicalBackend(async () => {
      throw new TypeError(`Failed to fetch ${credential}`);
    });
    await expect(cors.authenticate(config())).rejects.toThrow(/CORS/);
    await expect(cors.authenticate(config())).rejects.not.toThrow(credential);
  });
});

describe("Passwordstate native HTTP passwords", () => {
  useBackend("passwordstate");
  const config = () => ({
    ...secretBackendDraft("passwordstate"),
    baseUrl: fixture.baseUrl,
    passwordListId: "77",
    token: credential,
  });

  it("authenticates an API key and round-trips password CRUD with documented wire fields", async () => {
    const backend = createPasswordstateBackend();
    const session = await backend.authenticate(config());
    expect(JSON.stringify(session)).not.toContain(credential);
    const item = {
      name: "OpenSesame backup",
      notes: "backup\nnotes",
      secret: "protected-secret",
      username: "alice",
      url: "https://example.com",
    };
    const created = await backend.createItem?.(item, session);
    expect(created).toMatchObject(item);
    if (!created) throw new Error("Expected native create support");
    expect(fixture.seen[0]?.path).toBe(
      "/mounted/api/passwords/77?QueryAll&ExcludePassword=True",
    );
    expect(fixture.seen[1]).toMatchObject({
      method: "POST",
      path: "/mounted/api/passwords",
      authorization: credential,
      body: {
        PasswordListID: 77,
        Title: item.name,
        Notes: item.notes,
        Password: item.secret,
        UserName: item.username,
        URL: item.url,
        PasswordResetEnabled: false,
      },
    });
    expect(await backend.listItems(session)).toEqual([
      { id: created.id, name: item.name, kind: "login" },
    ]);
    expect(await backend.getNotes(item.name, session)).toBe(item.notes);
    expect((await backend.getItem(created.id, session)).secret).toBe(
      item.secret,
    );
    expect(
      await backend.updateItem?.(
        created.id,
        { ...item, secret: "changed" },
        session,
      ),
    ).toMatchObject({ id: created.id, secret: "changed" });
    await backend.deleteItem?.(created.id, session);
    expect(
      fixture.seen.some(
        (req) =>
          req.path ===
            `/mounted/api/passwords/${created.id}?MoveToRecycleBin=True` &&
          req.method === "DELETE",
      ),
    ).toBe(true);
    expect(await backend.listItems(session)).toEqual([]);
  });

  it("refuses ambiguous names and IDs outside the selected password list", async () => {
    const backend = createPasswordstateBackend();
    const session = await backend.authenticate(config());
    const item = { name: "duplicate", notes: "", secret: "value" };
    const first = await backend.createItem?.(item, session);
    await backend.createItem?.(item, session);
    await expect(backend.getItem(item.name, session)).rejects.toMatchObject({
      code: "ambiguous",
    });
    await expect(backend.getItem("999999", session)).rejects.toMatchObject({
      code: "not-found",
    });
    expect(
      fixture.seen.some((req) => req.path === "/mounted/api/passwords/999999"),
    ).toBe(false);
    if (!first) throw new Error("Expected native create support");
    expect((await backend.getItem(first.id, session)).id).toBe(first.id);
  });

  it("does not report managed password reset queues as completed updates", async () => {
    const backend = createPasswordstateBackend();
    const session = await backend.authenticate(config());
    const item = { name: "managed", notes: "", secret: "old" };
    const created = await backend.createItem?.(item, session);
    if (!created) throw new Error("Expected native create support");
    fixture.mode("queued");
    await expect(
      backend.updateItem?.(created.id, { ...item, secret: "new" }, session),
    ).rejects.toThrow(/queued/);
    expect((await backend.getItem(created.id, session)).secret).toBe("old");
  });

  it("fences credentials to the authenticated endpoint and invalidates disconnected or forged sessions", async () => {
    const backend = createPasswordstateBackend();
    const draft = config();
    const session = await backend.authenticate(draft);
    draft.baseUrl = "https://must-not-receive-api-key.example";
    await backend.listItems(session);
    await expectSessionRevoked(backend, session);
    expect(fixture.seen).toHaveLength(2);
    expect(fixture.seen.every((req) => req.authorization === credential)).toBe(
      true,
    );
  });

  it("returns sanitized permission and malformed-response failures", async () => {
    fixture.mode("reject");
    const backend = createPasswordstateBackend();
    await expect(backend.authenticate(config())).rejects.toMatchObject({
      code: "authentication",
    });
    await expect(backend.authenticate(config())).rejects.not.toThrow(
      credential,
    );
    fixture.mode("malformed");
    await expect(backend.authenticate(config())).rejects.toMatchObject({
      code: "response",
    });
    fixture.mode("normal");
    await expect(
      backend.authenticate({ ...config(), passwordListId: "../other" }),
    ).rejects.toMatchObject({ code: "configuration" });
  });
});

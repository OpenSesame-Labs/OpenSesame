import { afterEach, beforeEach, expect, it } from "vitest";
import {
  readDeviceRows,
  readDeviceSecrets,
} from "../device-connector-records.js";
import { kvForgetAll } from "../kv.js";
import { createProject, setActiveProject } from "../projects.js";
import {
  runtimeFixture,
  sealRuntimeVault,
} from "../secret-backends/runtime.test-support.js";
import { sealTestVault } from "../vault/passkey.test-support.js";
import { vaultStore } from "../vault/store.js";
import { vfsFlush } from "../vfs.js";
import {
  forgetBrowserNodeState,
  openBrowserNodeState,
  readBrowserNodeState,
  savedBrowserNodeConfiguration,
} from "./browser-node-store.js";
import {
  assertTailscaleAppCurrent,
  forgetTailscaleApp,
  hydrateTailscaleApps,
  openTailscaleApp,
  readTailscaleApp,
  saveTailscaleApp,
} from "./store.js";

const config = {
  apiBase: "https://api.tailscale.com/",
  tailnet: "-",
  redirectUri: "https://operator.example/callback",
  name: "Operator deployment",
};
const app = {
  id: "generated-tailnet-app-id",
  name: config.name,
  clientSecret: "operator-private-app-secret-fixture",
  redirectURIs: [config.redirectUri],
  scopes: ["auth_keys:create:once"],
};
let fixture: Awaited<ReturnType<typeof runtimeFixture>>;
beforeEach(async () => {
  fixture = await runtimeFixture(sealRuntimeVault);
});
afterEach(async () => {
  await fixture.close();
});
async function saveApp() {
  await hydrateTailscaleApps();
  return saveTailscaleApp(config, app, tomb(), check);
}
function tomb() {
  return vaultStore.getSnapshot().tomb;
}
function check() {
  if (vaultStore.getSnapshot().status !== "unlocked") throw new Error("locked");
}
it("keeps generated app secrets only in actual encrypted vault CredentialItems and cold reloads metadata references", async () => {
  const saved = await saveApp();
  expect(openTailscaleApp(saved, tomb())).toEqual(app);
  expect(JSON.stringify(readDeviceRows())).not.toContain(app.clientSecret);
  expect(JSON.stringify(readDeviceSecrets())).not.toContain(app.clientSecret);
  const item = vaultStore
    .getSnapshot()
    .items.find((entry) => entry.kind === "credential");
  expect(item).toMatchObject({
    kind: "credential",
    method: { type: "token", token: app.clientSecret },
  });
  kvForgetAll();
  await hydrateTailscaleApps();
  expect(readTailscaleApp(saved.connectionId)).toEqual(saved);
  expect(openTailscaleApp(saved, tomb())).toEqual(app);
  await vaultStore.flushPendingWrites();
  for (const value of fixture.files.values())
    expect(value).not.toContain(app.clientSecret);
});
it("refuses foreign target metadata, another vault and use after lock before opening a secret", async () => {
  const saved = await saveApp();
  expect(() =>
    openTailscaleApp(
      { ...saved, apiBase: "https://attacker.example/" },
      tomb(),
    ),
  ).toThrow();
  expect(() => openTailscaleApp(saved, "another-vault")).toThrow();
  vaultStore.lock();
  expect(() => openTailscaleApp(saved, saved.vaultTomb)).toThrow();
  await vaultStore.unlockWithPasskey();
});
it("removes its metadata and exact referenced credential without preserving a usable handle", async () => {
  const saved = await saveApp();
  await forgetTailscaleApp(saved, tomb(), check);
  expect(readTailscaleApp(saved.connectionId)).toBeNull();
  expect(() => assertTailscaleAppCurrent(saved)).toThrow();
  expect(() => openTailscaleApp(saved, tomb())).toThrow();
});
it("does not publish metadata if the staged credential is edited before atomic commit", async () => {
  await hydrateTailscaleApps();
  fixture.beforeAtomicWrite(async () => {
    fixture.beforeAtomicWrite();
    const current = vaultStore
      .getSnapshot()
      .items.find((entry) => entry.kind === "credential");
    if (
      !current ||
      current.kind !== "credential" ||
      current.method.type !== "token"
    )
      throw new Error("Expected token item");
    const edited = structuredClone(current);
    if (edited.method.type === "token")
      edited.method.token = "user-edited-token";
    await vaultStore.saveItem(edited);
  });
  await expect(saveTailscaleApp(config, app, tomb(), check)).rejects.toThrow();
  expect(readTailscaleApp()).toBeNull();
  expect(
    vaultStore
      .getSnapshot()
      .items.some(
        (item) =>
          item.kind === "credential" &&
          item.method.type === "token" &&
          item.method.token === "user-edited-token",
      ),
  ).toBe(true);
});

function token() {
  const item = vaultStore.getSnapshot().items[0];
  if (item?.kind !== "credential" || item.method.type !== "token")
    throw new Error("Expected the integration token");
  return structuredClone(item);
}
async function saved(kind: "app" | "node") {
  const vault = tomb();
  if (kind === "node") {
    const { record } = await openBrowserNodeState(
      {
        hostname: "fixture-browser",
        controlURL: "https://controlplane.tailscale.com",
      },
      vault,
      check,
    );
    return {
      forget: () => forgetBrowserNodeState(vault, check),
      usable: () => readBrowserNodeState(record),
      metadata: savedBrowserNodeConfiguration,
    };
  }
  const removalConfig = { ...config, name: "Fixture app" };
  const record = await saveTailscaleApp(
    removalConfig,
    {
      ...app,
      id: "fixture-app-id",
      name: removalConfig.name,
      clientSecret: "fixture-tailscale-removal-secret",
    },
    vault,
    check,
  );
  return {
    forget: () => forgetTailscaleApp(record, vault, check),
    usable: () => openTailscaleApp(record, vault),
    metadata: () => readTailscaleApp(record.connectionId),
  };
}

for (const kind of ["app", "node"] as const) {
  it.each(["missing", "invalid binding"])(
    `removes ${kind} metadata after %s custody without reopening or destroying the item`,
    async (change) => {
      const connection = await saved(kind);
      const item = token();
      if (change === "missing") await vaultStore.trashItem(item.id);
      else {
        item.fields = [];
        await vaultStore.saveItem(item);
      }
      const expected = structuredClone(vaultStore.getSnapshot().items);
      expect(connection.usable).toThrow();
      await expect(connection.forget()).resolves.toBeUndefined();
      expect(connection.metadata()).toBeNull();
      expect(connection.usable).toThrow();
      expect(vaultStore.getSnapshot().items).toEqual(expected);
    },
  );

  it(`retains a user edit queued during ${kind} metadata removal and revokes the saved handle`, async () => {
    const connection = await saved(kind);
    const item = token();
    if (item.method.type === "token")
      item.method.token = "queued-user-fixture-token";
    fixture.beforeAtomicWrite(async () => {
      fixture.beforeAtomicWrite();
      await vaultStore.saveItem(item);
    });
    await expect(connection.forget()).resolves.toBeUndefined();
    expect(connection.metadata()).toBeNull();
    expect(connection.usable).toThrow();
    expect(token().method).toEqual(item.method);
  });

  it(`refuses ${kind} metadata removal if its owning vault locks during durable publication`, async () => {
    const connection = await saved(kind);
    await vaultStore.trashItem(token().id);
    await vaultStore.flushPendingWrites();
    await vfsFlush();
    fixture.beforeAtomicWrite(async () => {
      fixture.beforeAtomicWrite();
      vaultStore.lock();
    });
    await expect(connection.forget()).rejects.toThrow();
    await vaultStore.unlockWithPasskey();
    expect(connection.metadata()).not.toBeNull();
    expect(readDeviceRows()).toHaveLength(1);
  });

  it(`refuses dangling ${kind} removal from a different unlocked vault`, async () => {
    const connection = await saved(kind);
    await vaultStore.trashItem(token().id);
    await vaultStore.flushPendingWrites();
    await vfsFlush();
    const project = await createProject(
      "Tailscale credential recovery isolation",
    );
    await setActiveProject(project.id);
    vaultStore.loadActiveProjectScope();
    await sealTestVault(vaultStore);
    await expect(connection.forget()).rejects.toThrow(/vault/);
    expect(readDeviceRows()).toHaveLength(1);
    await setActiveProject("personal");
    vaultStore.loadActiveProjectScope();
  });
}

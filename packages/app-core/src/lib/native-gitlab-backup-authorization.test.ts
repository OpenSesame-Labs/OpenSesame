import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { connectPlan } from "./connect-plan.js";
import { nativeCatalogResources } from "./native-api-catalog-resources.js";
import {
  configureNativeApiConnector,
  invokeNativeApiConnector,
} from "./native-api-connectors.js";
import { readNativeConnector } from "./native-connector-store.js";
import { openNativeGitlabBackup } from "./native-gitlab-backup.js";
import {
  gitlabBackupTarget,
  gitlabBackupToken,
  nativeGitlabBackupFixture,
} from "./native-gitlab-backup.test-support.js";
import { nativeGitlabBackupTarget } from "./native-gitlab-backup-target.js";
import {
  type SecretBackendBackupHandle,
  backUpVaultToSecretBackend,
} from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

let fixture: Awaited<ReturnType<typeof nativeGitlabBackupFixture>>;
const handles: SecretBackendBackupHandle[] = [];
const tasks: Promise<unknown>[] = [];
beforeEach(async () => {
  fixture = await nativeGitlabBackupFixture();
});
afterEach(async () => {
  for (const handle of handles.splice(0))
    await handle.backend.disconnect(handle.session);
  await Promise.allSettled(tasks.splice(0));
  await fixture.close();
  vi.restoreAllMocks();
});
async function open() {
  const handle = await openNativeGitlabBackup(
    fixture.saved.connectionId,
    gitlabBackupTarget,
    {
      vault: vaultStore,
      transport: fixture.transport,
      signal: fixture.action.signal,
    },
  );
  handles.push(handle);
  return handle;
}
it("preserves the account-only /user verification and membership-project read with both fields explicitly optional", async () => {
  const method = connectPlan("gitlab")?.methods.find(
    (entry) => entry.kind === "api-key",
  );
  if (method?.kind !== "api-key") throw new Error("Missing API-key method");
  expect(method.preset?.templateParams).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: "backup_project",
        required: false,
        secret: false,
      }),
      expect.objectContaining({
        name: "backup_branch",
        required: false,
        secret: false,
      }),
    ]),
  );
  const start = fixture.state.requests.length;
  const view = await configureNativeApiConnector(
    { ...fixture.draft, parameters: {} },
    fixture.transport,
  );
  expect(fixture.state.requests.slice(start).map((row) => row.url)).toEqual([
    "/api/v4/user",
  ]);
  expect(nativeGitlabBackupTarget(view.configuration.parameters)).toBeNull();
  await expect(
    invokeNativeApiConnector(
      view.connectionId,
      "provider.read",
      {},
      fixture.transport,
    ),
  ).resolves.toHaveProperty("label", "owned-user");
  const resource = nativeCatalogResources.find(
    (row) => row.providerId === "gitlab",
  );
  if (!resource) throw new Error("Missing project resource");
  await expect(
    resource.read(view.connectionId, {}, fixture.transport),
  ).resolves.toMatchObject({ items: [{ id: "842", label: "Sealed vault" }] });
  await expect(
    openNativeGitlabBackup(view.connectionId, gitlabBackupTarget, {
      vault: vaultStore,
      transport: fixture.transport,
    }),
  ).rejects.toThrow();
});
it.each(["project", "archived", "readonly", "ref"])(
  "refuses a provider's %s target proof without changing the saved connection",
  async (corrupt) => {
    const saved = readNativeConnector(fixture.saved.connectionId);
    fixture.state.corrupt = corrupt;
    await expect(
      configureNativeApiConnector(
        {
          ...fixture.draft,
          connectionId: fixture.saved.connectionId,
          revision: saved?.revision,
        },
        fixture.transport,
      ),
    ).rejects.toThrow();
    expect(readNativeConnector(fixture.saved.connectionId)).toEqual(saved);
  },
);
type InvalidTargets = Record<string, string>[];
const invalid: InvalidTargets = [
  { backup_project: "owned/project" },
  { backup_project: "owned/project", backup_branch: "../bad" },
  { backup_project: "https://foreign.example/project", backup_branch: "main" },
  { endpoint: "https://foreign.example" },
];
it.each(invalid)(
  "refuses invalid target before HTTP: %o",
  async (parameters) => {
    const count = fixture.state.requests.length;
    await expect(
      configureNativeApiConnector(
        { ...fixture.draft, parameters },
        fixture.transport,
      ),
    ).rejects.toThrow();
    expect(fixture.state.requests).toHaveLength(count);
  },
);

it("does not mistake read-only API access for a successful backup or expose a reflected provider error", async () => {
  const handle = await open();
  fixture.state.writeDeny = 403;
  const write = backUpVaultToSecretBackend(handle, "Read-only token backup");
  await expect(write).rejects.toMatchObject({ code: "response" });
  await expect(write).rejects.not.toThrow(gitlabBackupToken);
  expect(fixture.state.files.size).toBe(0);
  expect(readNativeConnector(fixture.saved.connectionId)?.status).toBe(
    "connected",
  );
});
it("sanitizes credential-reflecting target parser failures", async () => {
  fixture.state.corrupt = "reflection";
  const pending = configureNativeApiConnector(
    {
      ...fixture.draft,
      connectionId: fixture.saved.connectionId,
      revision: readNativeConnector(fixture.saved.connectionId)?.revision,
    },
    fixture.transport,
  );
  await expect(pending).rejects.toMatchObject({ code: "response" });
  await expect(pending).rejects.not.toThrow(gitlabBackupToken);
});
it("invalidates a refused original credential during the initial account probe", async () => {
  fixture.state.deny = 401;
  await expect(open()).rejects.toMatchObject({ code: "authorization" });
  expect(readNativeConnector(fixture.saved.connectionId)?.status).not.toBe(
    "connected",
  );
});

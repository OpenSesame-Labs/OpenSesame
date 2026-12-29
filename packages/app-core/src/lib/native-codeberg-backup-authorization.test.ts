import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureNativeBrowserOAuthConnector } from "./native-browser-oauth-connectors.js";
import { openNativeCodebergBackup } from "./native-codeberg-backup.js";
import {
  codebergBackupTarget,
  nativeCodebergBackupFixture,
} from "./native-codeberg-backup.test-support.js";
import { nativeCodebergBackupTarget } from "./native-codeberg-backup-target.js";
import { loadNativeConnectorRecord } from "./native-connector-store.js";
import {
  type SecretBackendBackupHandle,
  backUpVaultToSecretBackend,
} from "./secret-backends/backup-transfer.js";
import { vaultStore } from "./vault/store.js";

let fixture: Awaited<ReturnType<typeof nativeCodebergBackupFixture>>;
const handles: SecretBackendBackupHandle[] = [];
const tasks: Promise<unknown>[] = [];
beforeEach(async () => {
  fixture = await nativeCodebergBackupFixture();
});
afterEach(async () => {
  for (const handle of handles.splice(0))
    await handle.backend.disconnect(handle.session);
  await Promise.allSettled(tasks.splice(0));
  await fixture.close();
  vi.restoreAllMocks();
});
async function open() {
  const handle = await openNativeCodebergBackup(
    fixture.saved.connectionId,
    codebergBackupTarget,
    {
      vault: vaultStore,
      transport: fixture.transport,
      signal: fixture.action.signal,
    },
  );
  handles.push(handle);
  return handle;
}
it("refreshes an expired real grant on the same captured route before opening, without adopting or exposing a fake API key", async () => {
  const initial = loadNativeConnectorRecord(fixture.saved.connectionId);
  const expiry = initial?.privateState.grants.user?.expiresAt;
  if (!expiry) throw new Error("Expected actual issued expiry");
  vi.spyOn(Date, "now").mockReturnValue(expiry + 1);
  const handle = await open();
  await expect(
    backUpVaultToSecretBackend(handle, "Refreshed backup"),
  ).resolves.toHaveProperty("id");
  const rotated = loadNativeConnectorRecord(fixture.saved.connectionId);
  expect(fixture.state.refreshes).toBe(1);
  expect(rotated?.privateState.credentials).toEqual({});
  expect(rotated?.privateState.recovery).toEqual([]);
  expect(rotated?.privateState.grants.user?.accessToken).toBe(
    fixture.state.token,
  );
  expect(rotated?.privateState.grants.user?.refreshToken).toBe(
    fixture.state.refresh,
  );
  expect(rotated?.configuration.requestedScopes.user).toEqual([]);
});
type InvalidTargets = Record<string, string>[];
const invalid: InvalidTargets = [
  { backup_owner: "owned-user" },
  {
    backup_owner: "owned-user",
    backup_repo: "sealed-vault",
    backup_branch: "../bad",
  },
  { endpoint: "https://foreign.example" },
];
it.each(invalid)(
  "refuses invalid target input before HTTP: %o",
  async (parameters) => {
    const count = fixture.state.requests.length;
    await expect(
      configureNativeBrowserOAuthConnector(
        {
          ...fixture.draft,
          parameters: { client_id: "public-browser-client", ...parameters },
        },
        fixture.transport,
      ),
    ).rejects.toThrow();
    expect(fixture.state.requests).toHaveLength(count);
  },
);
it("preserves account-only configurations without enabling a fabricated backup target", async () => {
  const view = await configureNativeBrowserOAuthConnector(
    { ...fixture.draft, parameters: { client_id: "public-browser-client" } },
    fixture.transport,
  );
  expect(nativeCodebergBackupTarget(view.configuration.parameters)).toBeNull();
  await expect(
    openNativeCodebergBackup(view.connectionId, codebergBackupTarget, {
      vault: vaultStore,
      transport: fixture.transport,
    }),
  ).rejects.toThrow();
});

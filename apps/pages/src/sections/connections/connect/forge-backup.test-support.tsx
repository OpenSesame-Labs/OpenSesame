import { catalogProvider } from "@opensesame/app-core/lib/connector-catalog.js";
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "@opensesame/app-core/lib/device-connector-records.js";
import { deviceConnection } from "@opensesame/app-core/lib/device-connectors.js";
import { ensureDeviceIdentityKey } from "@opensesame/app-core/lib/device-identity-key.js";
import {
  kvFileName,
  kvFlush,
  kvForgetFiles,
  kvHydrate,
} from "@opensesame/app-core/lib/kv.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import type { NativeProviderTransport } from "@opensesame/app-core/lib/native-connector-transport.js";
import type { NativeConnectorView } from "@opensesame/app-core/lib/native-connector-view.js";
import {
  createProject,
  setActiveProject,
} from "@opensesame/app-core/lib/projects.js";
import { sealTestVault } from "@opensesame/app-core/lib/vault/passkey.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { vfsFlush } from "@opensesame/app-core/lib/vfs.js";
import { createItem } from "@opensesame/vault-core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { createActivation } from "../../../modules/activation.js";
import { bindNativeApiRuntime } from "../../../modules/connectors.external/native-api-runtime.js";
import { bindNativeOAuthRuntime } from "../../../modules/connectors.external/native-oauth-runtime.js";
import { bindNativeRuntime } from "../../../modules/connectors.external/native-runtime.js";
import { createTestContext } from "../../../modules/test-context.js";
import { ConnectorSettingsPage } from "../SettingsPage.js";

export function mountBackup(providerId: string, connectionId?: string) {
  const provider = catalogProvider(providerId);
  if (!provider) throw new Error(`Missing ${providerId} catalog row`);
  const onFlash = vi.fn();
  const connection = connectionId ? deviceConnection(connectionId) : null;
  return {
    ...render(
      <MemoryRouter>
        <ConnectorSettingsPage
          provider={provider}
          providerId={providerId}
          connection={connection}
          connections={connection ? [connection] : []}
          loading={false}
          online={true}
          canConfigure={true}
          configureHint=""
          flash={null}
          rememberOffer={null}
          onFlash={onFlash}
          onRememberOffer={() => {}}
          onChanged={() => {}}
        />
      </MemoryRouter>,
    ),
    onFlash,
  };
}

export function newRows(id: string, saved: string) {
  return readDeviceRows().filter(
    (row) => row.providerId === id && row.connectionId !== saved,
  );
}
export function configured(
  id: string,
  saved: string,
  parameters: Record<string, string>,
) {
  const created = newRows(id, saved);
  expect(created).toHaveLength(1);
  const connectionId = created[0]?.connectionId;
  if (!connectionId)
    throw new Error(`Expected newly configured ${id} connection`);
  expect(readNativeConnector(connectionId)?.configuration.parameters).toEqual(
    parameters,
  );
  return connectionId;
}

type RoundTrip = {
  name: string;
  token: string;
  branchLabel: string;
  reloadPin?: boolean;
  sourcePin: string;
  destinationPin: string;
  mount: () => void;
  configure: () => Promise<ReturnType<typeof mountBackup>> | Promise<void>;
  fixture: {
    state: {
      files: ReadonlyMap<string, { bytes: { toString(): string } }>;
      requests: readonly { url: string }[];
    };
    local: { files: ReadonlyMap<string, string> };
  };
  allowed: (url: string) => boolean;
};
async function coldReload(mount: () => void, pin?: string) {
  cleanup();
  await kvFlush();
  if (pin) {
    await vaultStore.flushPendingWrites();
    await vfsFlush();
    vaultStore.lock();
  }
  kvForgetFiles(new Set(DEVICE_CONNECTOR_KEYS.map(kvFileName)));
  await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
  if (pin) await vaultStore.unlockWithPin(pin);
  return mount();
}

export function verifyRoundTrip(getOptions: () => RoundTrip) {
  it("configures, cold reloads, backs up and restores through shared forms into a different passkey vault", async () => {
    const options = getOptions();
    const { name, fixture, token, mount, sourcePin, destinationPin } = options;
    async function targetVault() {
      cleanup();
      await vaultStore.flushPendingWrites();
      await vfsFlush();
      vaultStore.lock();
      const project = await createProject(
        `${name} restore ${crypto.randomUUID()}`,
      );
      await setActiveProject(project.id);
      vaultStore.loadActiveProjectScope();
      await sealTestVault(vaultStore);
      await vaultStore.enrollPin(destinationPin);
      const kept = createItem("note", "Keep destination note");
      await vaultStore.saveItem(kept);
      const identity = await ensureDeviceIdentityKey(
        vaultStore.getSnapshot().tomb,
      );
      await coldReload(mount);
      await screen.findByRole("form", { name: "Restore vault backup" });
      return { kept, identity };
    }
    await vaultStore.enrollPin(sourcePin);
    const source = createItem("secret", `Mounted ${name} source`);
    source.value = `mounted-${name.toLowerCase()}-ciphertext-canary`;
    await vaultStore.saveItem(source);
    await options.configure();
    await coldReload(
      mount,
      options.reloadPin === false ? undefined : sourcePin,
    );
    expect(screen.getByLabelText(options.branchLabel)).toHaveProperty(
      "value",
      "backup/encrypted",
    );
    fireEvent.submit(
      await screen.findByRole("form", { name: "Back up vault" }),
    );
    const saved = await screen.findByLabelText("Saved backup ID");
    const id = saved.getAttribute("value") ?? "";
    expect(id).toMatch(/^backups\/.+\.json$/);
    expect(fixture.state.files.get(id)?.bytes.toString()).not.toContain(
      source.value,
    );
    const target = await targetVault();
    fireEvent.change(screen.getByLabelText("Backup name or ID"), {
      target: { value: id },
    });
    fireEvent.submit(
      screen.getByRole("form", { name: "Restore vault backup" }),
    );
    await screen.findByRole("img", {
      name: "1 items restored from encrypted backup",
    });
    expect(vaultStore.getSnapshot().items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: source.id, value: source.value }),
        expect.objectContaining({ id: target.kept.id }),
      ]),
    );
    expect(
      (await ensureDeviceIdentityKey(vaultStore.getSnapshot().tomb)).keyId,
    ).toBe(target.identity.keyId);
    cleanup();
    await vaultStore.flushPendingWrites();
    await vfsFlush();
    vaultStore.lock();
    await expect(vaultStore.unlockWithPin(sourcePin)).rejects.toThrow();
    await vaultStore.unlockWithPin(destinationPin);
    expect(
      vaultStore
        .getSnapshot()
        .items.some(
          (item) =>
            item.id === source.id &&
            item.kind === "secret" &&
            item.value === source.value,
        ),
    ).toBe(true);
    expect(JSON.stringify(readDeviceRows())).not.toContain(token);
    expect([...fixture.local.files.values()].join()).not.toContain(token);
    expect(
      fixture.state.requests.every((row) => options.allowed(row.url)),
    ).toBe(true);
  });
}

type Withdrawal = "unmount" | "provider" | "vault" | "replacement";
type Exchange = { method: string; url: string };
type HeldBackup = {
  mountHeld: () => Promise<ReturnType<typeof mountBackup>>;
  provider: AbortController;
  state: {
    hold: string;
    requests: Exchange[];
    held?: Exchange;
    received?: { path: string; status: number }[];
  };
  replace: () => Promise<NativeConnectorView> | Promise<void>;
  filePath?: string;
};
export async function heldWithdrawal(
  { mountHeld, provider, state, replace, filePath }: HeldBackup,
  method: "POST" | "GET" | "PUT",
  withdrawal: Withdrawal,
) {
  if (method === "PUT") state.hold = method;
  const mounted = await mountHeld();
  if (method === "GET") {
    fireEvent.submit(
      await screen.findByRole("form", { name: "Back up vault" }),
    );
    const saved = await screen.findByLabelText("Saved backup ID");
    await screen.findByRole("img", {
      name: "Encrypted vault backup saved and verified",
    });
    fireEvent.change(screen.getByLabelText("Backup name or ID"), {
      target: { value: saved.getAttribute("value") ?? "" },
    });
  }
  if (method !== "PUT") {
    mounted.onFlash.mockClear();
    state.hold = method;
  }
  fireEvent.submit(
    await screen.findByRole("form", {
      name: method === "GET" ? "Restore vault backup" : "Back up vault",
    }),
  );
  await waitFor(() => expect(state.held?.method).toBe(method));
  if (method !== "PUT") {
    await waitFor(() =>
      expect(state.received?.at(-1)).toEqual({
        path: state.held?.url,
        status: method === "POST" ? 201 : 200,
      }),
    );
    expect(state.held).toMatchObject({ closed: false, premature: false });
    expect(
      screen.getByLabelText(
        method === "POST" ? "Backup name" : "Backup name or ID",
      ),
    ).toHaveProperty("disabled", true);
    expect(mounted.onFlash).not.toHaveBeenCalledWith(
      expect.objectContaining({ tone: "err" }),
    );
  }
  const heldIndex = state.held ? state.requests.indexOf(state.held) : -1;
  expect(heldIndex).toBeGreaterThanOrEqual(0);
  if (withdrawal === "unmount") mounted.unmount();
  if (withdrawal === "provider") provider.abort();
  if (withdrawal === "vault") vaultStore.lock();
  if (withdrawal === "replacement") await replace();
  await waitFor(() =>
    expect(state.held).toMatchObject({ closed: true, premature: true }),
  );
  if (filePath)
    expect(
      state.requests
        .slice(heldIndex + 1)
        .filter((row) => row.url.includes(filePath)),
    ).toEqual([]);
  else
    expect(
      state.requests.some(
        (row) => row.method === "GET" && row.url.includes("/contents/"),
      ),
    ).toBe(false);
  expect(screen.queryByLabelText("Saved backup ID")).toBeNull();
  expect(mounted.onFlash).not.toHaveBeenCalledWith(
    expect.objectContaining({ tone: "ok" }),
  );
}

export function bindBackupFixture(
  fixture: {
    provider: AbortController;
    transport: NativeProviderTransport;
    close: () => Promise<void>;
    bindConsent?: () => () => void;
  },
  oauth = true,
) {
  const test = createTestContext();
  const ctx = {
    ...test.ctx,
    lease: { ...test.ctx.lease, signal: fixture.provider.signal },
    egress: { ...test.ctx.egress, fetch: fixture.transport.fetch },
  };
  const activation = createActivation(ctx, "connectors.external");
  bindNativeRuntime(ctx, activation);
  bindNativeApiRuntime(activation);
  if (oauth) bindNativeOAuthRuntime(activation);
  const releaseConsent = fixture.bindConsent?.();

  return async () => {
    cleanup();
    releaseConsent?.();
    activation.dispose();
    await setActiveProject("personal");
    vaultStore.loadActiveProjectScope();
    await fixture.close();
  };
}

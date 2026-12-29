/** @vitest-environment jsdom */

import * as factory from "@opensesame/app-core/lib/secret-backends/factory.js";
import * as loader from "@opensesame/app-core/lib/secret-backends/onepassword-sdk-loader.js";
import { secretBackendDraft } from "@opensesame/app-core/lib/secret-backends/presets.js";
import {
  publicSecretBackendDraft,
  validateSecretBackendDraft,
} from "@opensesame/app-core/lib/secret-backends/schema.js";
import type { SecretBackendDraft } from "@opensesame/app-core/lib/secret-backends/types.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  backendConnection,
  backendProvider,
} from "../section-fixtures.test-support.js";
import { SecretBackendPanels } from "./SecretBackendPanels.js";
import { secretBackendDependencies as dependencies } from "./secret-backend-dependencies.js";

const bitwarden = backendProvider(
  "bitwarden",
  "Bitwarden",
  "https://bitwarden.com/help/bitwarden-apis/",
);
const onePassword = backendProvider(
  "1password",
  "1Password",
  "https://www.1password.dev/sdks",
);
const savedId = "saved-native";
const master = "Master password (this connection only)";
const denied = "Native authentication denied";
const native = {
  providerId: "1password",
  mode: "onepassword-sdk",
  baseUrl: "https://account.1password.invalid",
  vaultId: "native-vault",
  token: "native-ui-private-fixture",
} as const;
const token = "Service account token";
const method = "Connection method";
const account = "1Password account URL";
async function fillNative(user: ReturnType<typeof userEvent.setup>) {
  await user.type(field(account), native.baseUrl);
  await user.type(field(token), native.token);
  await user.type(field("Vault ID"), native.vaultId);
}
function displayed(): SecretBackendDraft {
  return {
    ...secretBackendDraft("bitwarden"),
    baseUrl: "https://api.owned.example",
    identityUrl: "https://identity.owned.example",
    accountEmail: "owned@example.test",
    clientId: "user.00000000-0000-4000-8000-000000000001",
    deviceIdentifier: "00000000-0000-4000-8000-000000000002",
  };
}

const field = (label: string) => screen.getByLabelText(label);
let stored: SecretBackendDraft | null;

function draw(provider: typeof bitwarden, id = provider.id) {
  const onFlash = vi.fn();
  const onChanged = vi.fn();
  const user = userEvent.setup();
  const connection = backendConnection({
    connectionId: savedId,
    providerId: provider.id,
    connectionRef: `secret-backend://${provider.id}/fixture`,
    logicalName: `${provider.id}/fixture`,
    displayName: "Saved native",
    status: "pending",
  });
  vi.spyOn(dependencies, "saveSecretBackendConnection").mockImplementation(
    async (draft) => {
      const saved =
        provider === onePassword ? validateSecretBackendDraft(draft) : draft;
      stored = publicSecretBackendDraft(saved);
      return connection;
    },
  );
  render(
    <SecretBackendPanels
      provider={{ ...provider, id }}
      connection={stored ? connection : null}
      online
      onFlash={onFlash}
      onChanged={onChanged}
    />,
  );
  return {
    user,
    onFlash,
    onChanged,
    click: (name: string) => user.click(screen.getByRole("button", { name })),
    select: (mode: string) => user.selectOptions(field(method), mode),
    type: (label: string, value: string) => user.type(field(label), value),
  };
}
beforeEach(() => {
  stored = null;
  vi.spyOn(vaultStore, "onLock").mockImplementation(() => () => {});
  vi.spyOn(dependencies, "listSecretBackendConnections").mockReturnValue([]);
  vi.spyOn(dependencies, "readSecretBackendConnection").mockImplementation(
    () => stored,
  );
  for (const action of ["probeSecretBackend", "connectSecretBackend"] as const)
    vi.spyOn(dependencies, action).mockRejectedValue(new Error(denied));
  vi.spyOn(factory, "createSecretBackend");
  vi.spyOn(loader, "createBrowserOnePasswordClient");
  vi.spyOn(loader, "onePasswordBrowserAssets");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Boundary actions reject locally so a denied request must leave no workspace.
async function rejectAction(
  action: string,
  view: ReturnType<typeof draw>,
  saved = false,
) {
  const connect = saved
    ? "Connect saved secret backend"
    : "Connect secret backend";
  await view.click(action === "Test" ? "Test secret backend" : connect);
  await waitFor(() =>
    expect(view.onFlash).toHaveBeenCalledWith({ tone: "err", text: denied }),
  );
  const fn =
    action === "Test"
      ? dependencies.probeSecretBackend
      : dependencies.connectSecretBackend;
  const [draft, id, signal] = vi.mocked(fn).mock.calls[0];
  expect(signal).toBeInstanceOf(AbortSignal);
  expect(
    screen.queryByRole("region", { name: "Secret backend items" }),
  ).toBeNull();
  expect(
    screen.queryByRole("img", { name: "Secret backend connection verified" }),
  ).toBeNull();
  return { draft, id, signal };
}
it.each(["Test", "Connect"])(
  "passes the supplied master password when explicitly using a saved native %s and clears denied input",
  async (action) => {
    stored = displayed();
    const view = draw(bitwarden);
    await view.type(master, "one-attempt-password");
    const { draft, id } = await rejectAction(action, view, true);
    expect(draft).toMatchObject({
      mode: "bitwarden-api",
      accountEmail: "owned@example.test",
      masterPassword: "one-attempt-password",
      deviceIdentifier: stored.deviceIdentifier,
    });
    expect(id).toBe(savedId);
    expect(field(master)).toHaveProperty("value", "");
  },
);
it.each(["Test", "Connect"])(
  "dispatches explicit native %s with its caller signal and keeps denied authentication out of the workspace",
  async (action) => {
    const view = draw(onePassword);
    await fillNative(view.user);
    const { draft, signal } = await rejectAction(action, view);
    expect(draft).toEqual(expect.objectContaining(native));
    expect(signal?.aborted).toBe(true);
    expect(
      screen.queryByRole("img", { name: "Secret backend session connected" }),
    ).toBeNull();
    expect(view.onChanged).not.toHaveBeenCalled();
  },
);

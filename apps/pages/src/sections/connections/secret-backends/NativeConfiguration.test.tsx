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
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
async function filledOnePassword() {
  const view = draw(onePassword);
  await view.type(account, native.baseUrl);
  await view.type(token, native.token);
  await view.type("Vault ID", native.vaultId);
  return view;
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
function expectIdle() {
  expect(dependencies.probeSecretBackend).not.toHaveBeenCalled();
  expect(dependencies.connectSecretBackend).not.toHaveBeenCalled();
}
let stored: SecretBackendDraft | null;
let lock: () => void;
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
    onFlash,
    onChanged,
    click: (name: string) => user.click(screen.getByRole("button", { name })),
    select: (mode: string) => user.selectOptions(field(method), mode),
    type: (label: string, value: string) => user.type(field(label), value),
  };
}
beforeEach(() => {
  stored = null;
  lock = () => {};
  vi.spyOn(vaultStore, "onLock").mockImplementation((callback) => {
    lock = callback;
    return () => {};
  });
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
  try {
    expect(factory.createSecretBackend).not.toHaveBeenCalled();
    expect(loader.createBrowserOnePasswordClient).not.toHaveBeenCalled();
    expect(loader.onePasswordBrowserAssets).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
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
    const view = await filledOnePassword();
    const { draft, signal } = await rejectAction(action, view);
    expect(draft).toEqual(expect.objectContaining(native));
    expect(signal?.aborted).toBe(true);
    expect(
      screen.queryByRole("img", { name: "Secret backend session connected" }),
    ).toBeNull();
    expect(view.onChanged).not.toHaveBeenCalled();
  },
);

const clientSecret = "Personal API client secret";
const device = "Device identifier";

it("drops an unrelated organization target when BYO switches from Secrets Manager to a personal account", async () => {
  const { select, type, click } = draw(bitwarden, "byo-secret-backend");
  await select("bitwarden-secrets");
  await type("Organization ID", "previous-machine-organization");
  await select("bitwarden-api");
  await type(master, "one-attempt-password");
  await click("Test secret backend");
  const probe = vi.mocked(dependencies.probeSecretBackend);
  await waitFor(() => expect(probe).toHaveBeenCalledOnce());
  expect(probe.mock.calls[0][0]).toMatchObject({
    organizationId: "",
    mode: "bitwarden-api",
  });
});

it.each(["bitwarden", "vaultwarden", "byo-secret-backend"])(
  "composes identical personal-account fields and an ephemeral concealed unlock control for %s",
  async (id) => {
    const { select } = draw(bitwarden, id);
    if (id === "byo-secret-backend") await select("bitwarden-api");
    for (const label of [
      "API base URL",
      "Identity API URL",
      "Account email",
      "Personal API client ID",
      "Personal folder ID (optional)",
    ])
      expect(field(label)).toBeTruthy();
    expect(field(clientSecret)).toHaveProperty("type", "password");
    expect(field(master)).toMatchObject({
      type: "password",
      autocomplete: "off",
    });
    expect(field(device)).toHaveProperty(
      "value",
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
    expectIdle();
  },
);

it("saves shared native metadata without the master password, blanks the API secret, and retains the connection-specific device identifier", async () => {
  stored = displayed();
  const { type, click, onChanged } = draw(bitwarden);
  const identifier = field(device).getAttribute("value");
  await type(clientSecret, "owned-api-secret");
  await type(master, "never-save-this-password");
  await click("Save secret backend");
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  const save = vi.mocked(dependencies.saveSecretBackendConnection);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      clientSecret: "owned-api-secret",
      accountEmail: "owned@example.test",
      deviceIdentifier: identifier,
    }),
    savedId,
  );
  expect(save.mock.calls[0][0]).not.toHaveProperty("masterPassword");
  expect(field(master)).toHaveProperty("value", "");
  expect(field(clientSecret)).toHaveProperty("value", "");
  expect(field(device)).toHaveProperty("value", identifier);
  expect(stored).not.toHaveProperty("masterPassword");
});

it("clears temporary unlock input on target edit, reload, method change, and vault lock", async () => {
  stored = displayed();
  const { type, click, select } = draw(bitwarden);
  await type(master, "target-bound");
  await type("Account email", "x");
  expect(field(master)).toHaveProperty("value", "");
  await type(master, "reload-bound");
  await click("Reload secret backend");
  expect(field(master)).toHaveProperty("value", "");
  await type(master, "lock-bound");
  act(() => lock());
  expect(field(master)).toHaveProperty("value", "");
  await type(master, "method-bound");
  await select("file-import");
  await select("bitwarden-api");
  expect(field(master)).toHaveProperty("value", "");
});

it.each(["1password", "byo-secret-backend"])(
  "composes real shared native fields for %s",
  async (id) => {
    const { select } = draw(onePassword, id);
    if (id === "byo-secret-backend") await select(native.mode);
    expect(field(method)).toHaveProperty("value", native.mode);
    expect(
      screen.getByRole("option", { name: "1Password native SDK" }),
    ).toHaveProperty("value", native.mode);
    expect(field(account)).toHaveProperty(
      "placeholder",
      "https://team.1password.com",
    );
    expect(field(token)).toMatchObject({
      type: "password",
      autocomplete: "new-password",
    });
    expect(field("Vault ID")).toHaveProperty("value", "");
    const form = screen.getByRole("region", {
      name: "Secret backend configuration",
    });
    expect(within(form).getAllByRole("textbox")).toHaveLength(3);
    expect(screen.queryByLabelText("API base URL")).toBeNull();
  },
);

it("saves native metadata through the shared form without invoking the SDK and blanks the displayed token", async () => {
  const { click, onChanged } = await filledOnePassword();
  await click("Save secret backend");
  await screen.findByRole("button", { name: "Connect saved secret backend" });
  expect(dependencies.saveSecretBackendConnection).toHaveBeenCalledWith(
    expect.objectContaining(native),
    undefined,
  );
  expect(field(token)).toHaveProperty("value", "");
  expect(stored?.token).toBe("");
  expect(onChanged).toHaveBeenCalledOnce();
  expectIdle();
});

it("clears native credentials when switching to Connect and back", async () => {
  const { select, type } = await filledOnePassword();
  await select("onepassword-connect");
  expect(field("Access token")).toHaveProperty("value", "");
  await type("Access token", "connect-only-fixture");
  await select(native.mode);
  expect(field(token)).toHaveProperty("value", "");
});

it.each([
  ["onepassword-sdk", token, ""],
  ["onepassword-connect", "Access token", ""],
  ["file-import", "Export format", "1password-1pux"],
] as const)(
  "opens a saved %s record without changing its method or allocating SDK state",
  (mode, label, value) => {
    stored = { ...secretBackendDraft("1password"), ...native, mode, token: "" };
    draw(onePassword);
    expect(field(method)).toHaveProperty("value", mode);
    expect(field(label)).toHaveProperty("value", value);
  },
);

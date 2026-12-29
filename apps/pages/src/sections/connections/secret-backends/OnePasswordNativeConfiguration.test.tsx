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

let stored: SecretBackendDraft | null;
const provider = backendProvider(
  "1password",
  "1Password",
  "https://www.1password.dev/sdks",
);
function connection() {
  return backendConnection({
    connectionId: "saved-native",
    providerId: provider.id,
    connectionRef: `secret-backend://${provider.id}/fixture`,
    logicalName: `${provider.id}/fixture`,
    displayName: "Saved native",
    status: "pending",
  });
}
const field = (label: string) => screen.getByLabelText(label);
const button = (name: string) => screen.getByRole("button", { name });
function draw(id = "1password") {
  const onFlash = vi.fn();
  const onChanged = vi.fn();
  return {
    ...render(
      <SecretBackendPanels
        provider={{ ...provider, id }}
        connection={stored ? connection() : null}
        online
        onFlash={onFlash}
        onChanged={onChanged}
      />,
    ),
    user: userEvent.setup(),
    onFlash,
    onChanged,
  };
}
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
function nativeFields() {
  const form = screen.getByRole("region", {
    name: "Secret backend configuration",
  });
  return within(form).getAllByRole("textbox");
}
beforeEach(() => {
  stored = null;
  vi.spyOn(vaultStore, "onLock").mockImplementation(() => () => {});
  vi.spyOn(dependencies, "listSecretBackendConnections").mockReturnValue([]);
  vi.spyOn(dependencies, "readSecretBackendConnection").mockImplementation(
    () => stored,
  );
  vi.spyOn(dependencies, "saveSecretBackendConnection").mockImplementation(
    async (draft) => {
      stored = publicSecretBackendDraft(validateSecretBackendDraft(draft));
      return connection();
    },
  );
  for (const action of ["probeSecretBackend", "connectSecretBackend"] as const)
    vi.spyOn(dependencies, action).mockRejectedValue(
      new Error("Native authentication denied"),
    );
  vi.spyOn(factory, "createSecretBackend");
  vi.spyOn(loader, "createBrowserOnePasswordClient");
  vi.spyOn(loader, "onePasswordBrowserAssets");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(["1password", "byo-secret-backend"])(
  "composes real shared native fields for %s",
  async (id) => {
    const { user } = draw(id);
    if (id === "byo-secret-backend")
      await user.selectOptions(field(method), "onepassword-sdk");
    expect(field(method)).toHaveProperty("value", "onepassword-sdk");
    expect(
      screen.getByRole("option", { name: "1Password native SDK" }),
    ).toHaveProperty("value", "onepassword-sdk");
    expect(field(account)).toHaveProperty(
      "placeholder",
      "https://team.1password.com",
    );
    expect(field(token)).toMatchObject({
      type: "password",
      autocomplete: "new-password",
    });
    expect(field("Vault ID")).toHaveProperty("value", "");
    expect(nativeFields()).toHaveLength(3);
    expect(screen.queryByLabelText("API base URL")).toBeNull();
    expect(factory.createSecretBackend).not.toHaveBeenCalled();
    expect(loader.createBrowserOnePasswordClient).not.toHaveBeenCalled();
  },
);

it("saves native metadata through the shared form without invoking the SDK and blanks the displayed token", async () => {
  const { user, onChanged } = draw();
  await fillNative(user);
  await user.click(button("Save secret backend"));
  await screen.findByRole("button", { name: "Connect saved secret backend" });
  expect(dependencies.saveSecretBackendConnection).toHaveBeenCalledWith(
    expect.objectContaining(native),
    undefined,
  );
  expect(field(token)).toHaveProperty("value", "");
  expect(stored?.token).toBe("");
  expect(onChanged).toHaveBeenCalledOnce();
  expect(dependencies.probeSecretBackend).not.toHaveBeenCalled();
  expect(dependencies.connectSecretBackend).not.toHaveBeenCalled();
  expect(factory.createSecretBackend).not.toHaveBeenCalled();
  expect(loader.createBrowserOnePasswordClient).not.toHaveBeenCalled();
  expect(loader.onePasswordBrowserAssets).not.toHaveBeenCalled();
});

it("clears native credentials when switching to Connect and back", async () => {
  const { user } = draw();
  await fillNative(user);
  await user.selectOptions(field(method), "onepassword-connect");
  expect(field("Access token")).toHaveProperty("value", "");
  await user.type(field("Access token"), "connect-only-fixture");
  await user.selectOptions(field(method), "onepassword-sdk");
  expect(field(token)).toHaveProperty("value", "");
  expect(loader.createBrowserOnePasswordClient).not.toHaveBeenCalled();
});

it.each(["onepassword-sdk", "onepassword-connect", "file-import"] as const)(
  "opens a saved %s record without changing its method or allocating SDK state",
  (mode) => {
    stored = { ...secretBackendDraft("1password"), ...native, mode, token: "" };
    draw();
    expect(field(method)).toHaveProperty("value", mode);
    if (mode === "onepassword-sdk")
      expect(field(token)).toHaveProperty("value", "");
    if (mode === "onepassword-connect")
      expect(field("Access token")).toHaveProperty("value", "");
    if (mode === "file-import")
      expect(field("Export format")).toHaveProperty("value", "1password-1pux");
    expect(loader.createBrowserOnePasswordClient).not.toHaveBeenCalled();
    expect(loader.onePasswordBrowserAssets).not.toHaveBeenCalled();
  },
);

// These rejected boundary requests verify native configuration dispatch, not provider authentication.
it.each(["Test", "Connect"])(
  "dispatches explicit native %s with its caller signal and keeps denied authentication out of the workspace",
  async (action) => {
    const { user, onFlash, onChanged } = draw();
    await fillNative(user);
    await user.click(
      button(
        action === "Test" ? "Test secret backend" : "Connect secret backend",
      ),
    );
    await waitFor(() =>
      expect(onFlash).toHaveBeenCalledWith({
        tone: "err",
        text: "Native authentication denied",
      }),
    );
    const calls = vi.mocked(
      action === "Test"
        ? dependencies.probeSecretBackend
        : dependencies.connectSecretBackend,
    ).mock.calls;
    expect(calls[0]?.[0]).toEqual(expect.objectContaining(native));
    expect(calls[0]?.[2]).toBeInstanceOf(AbortSignal);
    expect(calls[0]?.[2]?.aborted).toBe(true);
    expect(
      screen.queryByRole("region", { name: "Secret backend items" }),
    ).toBeNull();
    expect(
      screen.queryByRole("img", { name: "Secret backend connection verified" }),
    ).toBeNull();
    expect(
      screen.queryByRole("img", { name: "Secret backend session connected" }),
    ).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
  },
);

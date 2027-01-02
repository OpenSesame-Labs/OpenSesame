import { federationSeams } from "@opensesame/app-core/lib/federation.js";
import { identitySeams } from "@opensesame/app-core/lib/identity.js";
import {
  idpRegistrySeams,
  listIdpRegistrations,
  registerIdp,
} from "@opensesame/app-core/lib/idp-registry.js";
import { providersSeams } from "@opensesame/app-core/lib/providers.js";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
/** @vitest-environment jsdom */
import { identityHookSeams } from "../../bindings/identity.js";
import { expectInTray } from "../../components/tray.test-support.js";
import {
  installIdentityWorkspace,
  renderIdentity,
} from "./workspace-test-support.js";

installIdentityWorkspace();

beforeEach(() => {
  let stored: string | null = null;
  vi.spyOn(idpRegistrySeams, "read").mockImplementation(() => stored);
  vi.spyOn(idpRegistrySeams, "write").mockImplementation((value) => {
    stored = value;
  });
  vi.spyOn(identitySeams, "identityBase").mockReturnValue("");
  vi.spyOn(identityHookSeams, "useIdentitySession").mockReturnValue(null);
  vi.spyOn(providersSeams, "listFederatedProviders").mockResolvedValue([]);
  vi.spyOn(federationSeams, "beginSignIn").mockResolvedValue();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("Unexpected network call"))),
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function chooseDefault() {
  renderIdentity("/identity?view=providers");
  const add = screen.getByRole("button", { name: "Add a sign-in provider" });
  expect(add.textContent).toBe("");
  expect(add.className).toContain("icon-btn--sm");
  await userEvent.click(add);
  await userEvent.click(
    await screen.findByRole("button", { name: "Continue with Shoo" }),
  );
}

async function expectShooSignIn() {
  await waitFor(() =>
    expect(federationSeams.beginSignIn).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "shoo",
        issuer: "https://shoo.dev",
        protocol: "shoo",
      }),
      { providerHint: "shoo" },
    ),
  );
}

async function expectFailedRegistration() {
  vi.mocked(federationSeams.beginSignIn).mockRejectedValue(
    new Error("Sign-in unavailable"),
  );
  await chooseDefault();
  await expectInTray("Sign-in unavailable");
  expect(screen.queryByText("Sign-in unavailable")).toBeNull();
}

it("registers the compiled browser provider without an Identity endpoint", async () => {
  await chooseDefault();
  await expectShooSignIn();
  expect(listIdpRegistrations()).toEqual([
    expect.objectContaining({ id: "opensesame-device", kind: "device" }),
    expect.objectContaining({ id: "shoo", issuer: "https://shoo.dev" }),
  ]);
  expect(fetch).not.toHaveBeenCalled();
});

it("reuses the compiled route when signing in from the saved provider row", async () => {
  registerIdp({
    id: "shoo",
    issuer: "https://shoo.dev",
    label: "Shoo",
    kind: "first-class",
    registeredAt: "2026-09-10T00:00:00Z",
  });
  renderIdentity("/identity?view=providers");
  await userEvent.click(await screen.findByRole("treeitem", { name: /Shoo/ }));
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await expectShooSignIn();
  expect(fetch).not.toHaveBeenCalled();
});

it("preserves an existing provider when a registration retry cannot start", async () => {
  const previous = {
    id: "shoo",
    issuer: "https://shoo.dev",
    label: "Existing provider",
    kind: "first-class" as const,
    registeredAt: "2026-09-01T00:00:00Z",
  };
  registerIdp(previous);
  await expectFailedRegistration();
  expect(listIdpRegistrations()).toEqual([
    expect.objectContaining({ id: "opensesame-device", kind: "device" }),
    previous,
  ]);
});

it("removes only the new record when initial registration cannot start", async () => {
  await expectFailedRegistration();
  expect(listIdpRegistrations()).toEqual([
    expect.objectContaining({ id: "opensesame-device", kind: "device" }),
  ]);
});

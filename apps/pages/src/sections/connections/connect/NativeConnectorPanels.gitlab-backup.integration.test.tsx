/** @vitest-environment jsdom */

import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import {
  gitlabBackupToken,
  nativeGitlabBackupFixture,
} from "@opensesame/app-core/lib/native-gitlab-backup.test-support.js";
import { setActiveProject } from "@opensesame/app-core/lib/projects.js";
import { sealRuntimeVault } from "@opensesame/app-core/lib/secret-backends/runtime.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createItem } from "@opensesame/vault-core";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createActivation } from "../../../modules/activation.js";
import { bindNativeApiRuntime } from "../../../modules/connectors.external/native-api-runtime.js";
import { bindNativeOAuthRuntime } from "../../../modules/connectors.external/native-oauth-runtime.js";
import { bindNativeRuntime } from "../../../modules/connectors.external/native-runtime.js";
import { createTestContext } from "../../../modules/test-context.js";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";

import { mountBackup, verifyRoundTrip } from "./forge-backup.test-support.js";

declareConnectionsTutorial();

let fixture: Awaited<ReturnType<typeof nativeGitlabBackupFixture>>;
let activation: ReturnType<typeof createActivation>;
let connectionId: string | undefined;
// Exercise real PIN custody at the production KDF floor. Short-PIN work-factor
// scaling is covered by pin-kdf and unlock-factor-pin-crypto tests.
const sourcePin = "8361947250816394";
const destinationPin = "6839152740968253";
const parameters = {
  backup_project: "owned-group/sealed-vault",
  backup_branch: "backup/encrypted",
};
beforeEach(async () => {
  connectionId = undefined;
  fixture = await nativeGitlabBackupFixture(sealRuntimeVault);
  const test = createTestContext();
  const ctx = {
    ...test.ctx,
    lease: { ...test.ctx.lease, signal: fixture.provider.signal },
    egress: { ...test.ctx.egress, fetch: fixture.transport.fetch },
  };
  activation = createActivation(ctx, "connectors.external");
  bindNativeRuntime(ctx, activation);
  bindNativeApiRuntime(activation);
  bindNativeOAuthRuntime(activation);
});
afterEach(async () => {
  cleanup();
  activation.dispose();
  await setActiveProject("personal");
  vaultStore.loadActiveProjectScope();
  await fixture.close();
});
function mount() {
  return mountBackup("gitlab", connectionId);
}
async function configureTarget() {
  const mounted = mount();
  expect(screen.queryByTestId("forge-backup-sync")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "API Key" }));
  expect(screen.getByLabelText("GitLab API key")).toHaveProperty("value", "");
  fireEvent.click(screen.getByText("Sign-in options", { selector: "summary" }));
  for (const [label, value] of [
    ["GitLab API key", gitlabBackupToken],
    ["Backup project (optional)", parameters.backup_project],
    ["Backup branch (optional)", parameters.backup_branch],
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const start = fixture.state.requests.length;
  fireEvent.click(
    screen.getByRole("button", { name: "Verify and connect GitLab" }),
  );
  await screen.findByRole("form", { name: "Back up vault" }).catch((error) => {
    expect(mounted.onFlash).not.toHaveBeenCalledWith(
      expect.objectContaining({ tone: "err" }),
    );
    throw error;
  });
  expect(
    fixture.state.requests
      .slice(start)
      .some((row) => row.url === "/api/v4/user"),
  ).toBe(true);
  const created = readDeviceRows().filter(
    (row) =>
      row.providerId === "gitlab" &&
      row.connectionId !== fixture.saved.connectionId,
  );
  expect(created).toHaveLength(1);
  connectionId = created[0]?.connectionId;
  if (!connectionId)
    throw new Error("Expected actual newly configured GitLab connection");
  expect(readNativeConnector(connectionId)?.configuration.parameters).toEqual(
    parameters,
  );
  return mounted;
}
verifyRoundTrip(() => ({
  name: "GitLab",
  token: gitlabBackupToken,
  branchLabel: "Backup branch (optional)",
  sourcePin,
  destinationPin,
  mount,
  configure: configureTarget,
  fixture,
  allowed: (url) =>
    url === "/api/v4/user" ||
    url.startsWith("/api/v4/projects/owned-group%2Fsealed-vault"),
}));
it.each(["unmount", "provider", "vault", "replacement"] as const)(
  "withdraws held actual POST201 on %s without readback or late success",
  async (withdrawal) => {
    await heldWithdrawal("POST", withdrawal);
  },
);
it.each(["unmount", "provider", "vault", "replacement"] as const)(
  "withdraws held actual GET200 restore on %s without late success",
  async (withdrawal) => {
    await heldWithdrawal("GET", withdrawal);
  },
);
type Withdrawal = "unmount" | "provider" | "vault" | "replacement";
async function heldWithdrawal(method: "POST" | "GET", withdrawal: Withdrawal) {
  await vaultStore.saveItem(createItem("note", "Held GitLab source"));
  const mounted = await configureTarget();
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
  mounted.onFlash.mockClear();
  fixture.state.hold = method;
  fireEvent.submit(
    await screen.findByRole("form", {
      name: method === "POST" ? "Back up vault" : "Restore vault backup",
    }),
  );
  await waitFor(() => expect(fixture.state.held?.method).toBe(method));
  await waitFor(() =>
    expect(fixture.state.received.at(-1)).toEqual({
      path: fixture.state.held?.url,
      status: method === "POST" ? 201 : 200,
    }),
  );
  expect(fixture.state.held).toMatchObject({ closed: false, premature: false });
  expect(
    screen.getByLabelText(
      method === "POST" ? "Backup name" : "Backup name or ID",
    ),
  ).toHaveProperty("disabled", true);
  expect(mounted.onFlash).not.toHaveBeenCalledWith(
    expect.objectContaining({ tone: "err" }),
  );
  const heldIndex = fixture.state.requests.findIndex(
    (row) => row === fixture.state.held,
  );
  if (withdrawal === "unmount") mounted.unmount();
  if (withdrawal === "provider") fixture.provider.abort();
  if (withdrawal === "vault") vaultStore.lock();
  if (withdrawal === "replacement")
    await configureNativeApiConnector(
      {
        ...fixture.draft,
        parameters,
        connectionId,
        revision: readNativeConnector(connectionId ?? "")?.revision,
        displayName: "Changed mounted backup",
      },
      fixture.transport,
    );
  await waitFor(() =>
    expect(fixture.state.held).toMatchObject({ closed: true, premature: true }),
  );
  expect(
    fixture.state.requests
      .slice(heldIndex + 1)
      .filter((row) => row.url.includes("/repository/files/")),
  ).toEqual([]);
  expect(screen.queryByLabelText("Saved backup ID")).toBeNull();
  expect(mounted.onFlash).not.toHaveBeenCalledWith(
    expect.objectContaining({ tone: "ok" }),
  );
}
it("preserves fresh account-only connection, optional blank fields and actual membership-project action", async () => {
  mount();
  fireEvent.click(screen.getByRole("radio", { name: "API Key" }));
  fireEvent.click(screen.getByText("Sign-in options", { selector: "summary" }));
  for (const label of [
    "Backup project (optional)",
    "Backup branch (optional)",
  ]) {
    expect(screen.getByLabelText(label)).toHaveProperty("required", false);
    expect(screen.getByLabelText(label)).toHaveProperty("value", "");
  }
  fireEvent.change(screen.getByLabelText("GitLab API key"), {
    target: { value: gitlabBackupToken },
  });
  const start = fixture.state.requests.length;
  fireEvent.click(
    screen.getByRole("button", { name: "Verify and connect GitLab" }),
  );
  await screen.findByRole("button", { name: "List membership projects" });
  expect(screen.queryByRole("form", { name: "Back up vault" })).toBeNull();
  expect(fixture.state.requests.slice(start).map((row) => row.url)).toEqual([
    "/api/v4/user",
  ]);
  fireEvent.click(
    screen.getByRole("button", { name: "List membership projects" }),
  );
  await screen.findByText("Showing 1 membership projects from first page");
  expect(fixture.state.requests.at(-1)?.url).toBe(
    "/api/v4/projects?membership=true&simple=true&per_page=20&page=1",
  );
});

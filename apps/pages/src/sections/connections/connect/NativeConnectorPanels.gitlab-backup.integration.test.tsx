/** @vitest-environment jsdom */

import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import {
  gitlabBackupToken,
  nativeGitlabBackupFixture,
} from "@opensesame/app-core/lib/native-gitlab-backup.test-support.js";
import { sealRuntimeVault } from "@opensesame/app-core/lib/secret-backends/runtime.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createItem } from "@opensesame/vault-core";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";

import {
  bindBackupFixture,
  heldWithdrawal,
  mountBackup,
  verifyRoundTrip,
} from "./forge-backup.test-support.js";

declareConnectionsTutorial();

let fixture: Awaited<ReturnType<typeof nativeGitlabBackupFixture>>;
let dispose: () => Promise<void>;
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
  dispose = bindBackupFixture(fixture);
});
afterEach(() => dispose());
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
function heldBackup() {
  return {
    state: fixture.state,
    provider: fixture.provider,
    filePath: "/repository/files/",
    mountHeld: async () => {
      await vaultStore.saveItem(createItem("note", "Held GitLab source"));
      return configureTarget();
    },
    replace: () =>
      configureNativeApiConnector(
        {
          ...fixture.draft,
          parameters,
          connectionId,
          revision: readNativeConnector(connectionId ?? "")?.revision,
          displayName: "Changed mounted backup",
        },
        fixture.transport,
      ),
  };
}
it.each(["unmount", "provider", "vault", "replacement"] as const)(
  "withdraws held actual POST201 on %s without readback or late success",
  async (withdrawal) => {
    await heldWithdrawal(heldBackup(), "POST", withdrawal);
  },
);
it.each(["unmount", "provider", "vault", "replacement"] as const)(
  "withdraws held actual GET200 restore on %s without late success",
  async (withdrawal) => {
    await heldWithdrawal(heldBackup(), "GET", withdrawal);
  },
);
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

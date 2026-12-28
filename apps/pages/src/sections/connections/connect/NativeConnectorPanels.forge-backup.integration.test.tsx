/** @vitest-environment jsdom */

import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import {
  bitbucketBackupToken,
  nativeBitbucketBackupFixture,
} from "@opensesame/app-core/lib/native-bitbucket-backup.test-support.js";
import { configureNativeBrowserOAuthConnector } from "@opensesame/app-core/lib/native-browser-oauth-connectors.js";
import {
  codebergBackupToken,
  nativeCodebergBackupFixture,
} from "@opensesame/app-core/lib/native-codeberg-backup.test-support.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import {
  gitlabBackupToken,
  nativeGitlabBackupFixture,
} from "@opensesame/app-core/lib/native-gitlab-backup.test-support.js";
import { sealRuntimeVault } from "@opensesame/app-core/lib/secret-backends/runtime.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { createItem } from "@opensesame/vault-core";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nativeCallbackUrl } from "../../../modules/connectors.external/native-oauth-runtime.js";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";

import {
  bindBackupFixture,
  heldWithdrawal,
  mountBackup,
  verifyRoundTrip,
} from "./forge-backup.test-support.js";

declareConnectionsTutorial();

type ApiFixture = Awaited<
  ReturnType<
    typeof nativeGitlabBackupFixture | typeof nativeBitbucketBackupFixture
  >
>;
type ApiBackup = {
  id: string;
  name: string;
  token: string;
  start: () => Promise<ApiFixture>;
  parameters: Record<string, string>;
  fields: Record<string, string>;
  filePath: string;
  userUrl: string;
  prefix: string;
};

const branch = "backup/encrypted";
const optionalBranch = "Backup branch (optional)";
const gitlab: ApiBackup = {
  id: "gitlab",
  name: "GitLab",
  token: gitlabBackupToken,
  start: () => nativeGitlabBackupFixture(sealRuntimeVault),
  parameters: {
    backup_project: "owned-group/sealed-vault",
    backup_branch: branch,
  },
  fields: {
    "Backup project (optional)": "owned-group/sealed-vault",
    [optionalBranch]: branch,
  },
  filePath: "/repository/files/",
  userUrl: "/api/v4/user",
  prefix: "/api/v4/projects/owned-group%2Fsealed-vault",
};

function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function signIn(api: ApiBackup, fixture: ApiFixture, withBackup: boolean) {
  const key = `${api.name} API key`;
  fireEvent.click(screen.getByRole("radio", { name: "API Key" }));
  if (withBackup)
    expect(screen.getByLabelText(key)).toHaveProperty("value", "");
  fireEvent.click(screen.getByText("Sign-in options", { selector: "summary" }));
  if (withBackup) {
    enter(key, api.token);
    for (const [label, value] of Object.entries(api.fields))
      enter(label, value);
  } else {
    for (const label of Object.keys(api.fields)) {
      expect(screen.getByLabelText(label)).toHaveProperty("required", false);
      expect(screen.getByLabelText(label)).toHaveProperty("value", "");
    }
    enter(key, api.token);
  }
  const start = fixture.state.requests.length;
  fireEvent.click(
    screen.getByRole("button", { name: `Verify and connect ${api.name}` }),
  );
  return start;
}

function newRows(id: string, saved: string) {
  return readDeviceRows().filter(
    (row) => row.providerId === id && row.connectionId !== saved,
  );
}
function configured(
  id: string,
  saved: string,
  parameters: ApiBackup["parameters"],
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

function apiBackup(api: ApiBackup) {
  const { id, name, token, parameters, filePath, userUrl, prefix } = api;
  let fixture: ApiFixture;
  let dispose: () => Promise<void>;
  let connectionId: string | undefined;
  // Exercise real PIN custody at the production KDF floor. Short-PIN work-factor
  // scaling is covered by pin-kdf and unlock-factor-pin-crypto tests.
  const sourcePin = "8361947250816394";
  const destinationPin = "6839152740968253";
  beforeEach(async () => {
    connectionId = undefined;
    fixture = await api.start();
    dispose = bindBackupFixture(fixture);
  });
  afterEach(() => dispose());
  function mount() {
    return mountBackup(id, connectionId);
  }
  async function configureTarget() {
    const mounted = mount();
    expect(screen.queryByTestId("forge-backup-sync")).toBeNull();

    const start = signIn(api, fixture, true);
    await screen
      .findByRole("form", { name: "Back up vault" })
      .catch((error) => {
        expect(mounted.onFlash).not.toHaveBeenCalledWith(
          expect.objectContaining({ tone: "err" }),
        );
        throw error;
      });
    expect(
      fixture.state.requests.slice(start).some((row) => row.url === userUrl),
    ).toBe(true);

    connectionId = configured(id, fixture.saved.connectionId, parameters);
    return mounted;
  }
  verifyRoundTrip(() => ({
    name,
    token,
    branchLabel: optionalBranch,
    sourcePin,
    destinationPin,
    mount,
    configure: configureTarget,
    fixture,
    allowed: (url) => url === userUrl || url.startsWith(prefix),
  }));
  function heldBackup() {
    return {
      state: fixture.state,
      provider: fixture.provider,
      filePath,
      mountHeld: async () => {
        await vaultStore.saveItem(createItem("note", `Held ${name} source`));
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

  return () => {
    mount();
    const start = signIn(api, fixture, false);
    return { fixture, start };
  };
}
describe("GitLab", () => {
  const accountOnly = apiBackup(gitlab);
  it("preserves fresh account-only connection, optional blank fields and actual membership-project action", async () => {
    const { fixture, start } = accountOnly();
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
});

describe("Bitbucket", () => {
  const accountOnly = apiBackup({
    id: "bitbucket",
    name: "Bitbucket",
    token: bitbucketBackupToken,
    start: () => nativeBitbucketBackupFixture(sealRuntimeVault),
    parameters: {
      backup_owner: "owned-workspace",
      backup_repo: "sealed-vault",
      backup_branch: branch,
    },
    fields: {
      "Backup repository owner (optional)": "owned-workspace",
      "Backup repository name (optional)": "sealed-vault",
      [optionalBranch]: branch,
    },
    filePath: "/src/",
    userUrl: "/2.0/user",
    prefix: "/2.0/repositories/owned-workspace/sealed-vault",
  });
  it("preserves a fresh API-token account-only connection and optional blank repository fields", async () => {
    const { fixture, start } = accountOnly();
    await waitFor(() =>
      expect(newRows("bitbucket", fixture.saved.connectionId)).toHaveLength(1),
    );
    expect(screen.queryByRole("form", { name: "Back up vault" })).toBeNull();
    expect(fixture.state.requests.slice(start).map((row) => row.url)).toEqual([
      "/2.0/user",
    ]);
  });
});

const branchLabel = "Backup repository branch";
function enterRepository(owner: string) {
  enter("Backup repository owner", owner);
  enter("Backup repository name", "sealed-vault");
  enter(branchLabel, branch);
}
const sourcePin = "83619472";
const destinationPin = "68391527";
describe("Codeberg", () => {
  let fixture: Awaited<ReturnType<typeof nativeCodebergBackupFixture>>;
  let connectionId: string | undefined;
  let dispose: () => Promise<void>;
  const parameters = {
    backup_owner: "owned-user",
    backup_repo: "sealed-vault",
    backup_branch: branch,
  };
  beforeEach(async () => {
    connectionId = undefined;
    fixture = await nativeCodebergBackupFixture(
      {
        authorize: false,
        backupTarget: false,
        redirectUri: nativeCallbackUrl(),
      },
      sealRuntimeVault,
    );
    dispose = bindBackupFixture(fixture);
  });
  afterEach(() => dispose());
  const mount = () => mountBackup("codeberg", connectionId);
  async function configure() {
    const mounted = mount();
    expect(screen.queryByTestId("forge-backup-sync")).toBeNull();
    const label = "Codeberg public client ID";
    expect(screen.getByLabelText(label)).toHaveProperty("value", "");
    enter(label, "public-browser-client");
    expect(fixture.state.exchanges).toBe(0);
    fireEvent.click(
      screen.getByText("Sign-in options", { selector: "summary" }),
    );
    enterRepository(parameters.backup_owner);
    fireEvent.click(
      screen.getByRole("button", { name: "Sign in to Codeberg" }),
    );
    await screen
      .findByRole("form", { name: "Back up vault" })
      .catch((error) => {
        expect(mounted.onFlash).not.toHaveBeenCalledWith(
          expect.objectContaining({ tone: "err" }),
        );
        throw error;
      });
    expect(fixture.state.exchanges).toBe(1);
    connectionId = configured(
      "codeberg",
      fixture.saved.connectionId,
      parameters,
    );
    return mounted;
  }
  verifyRoundTrip(() => ({
    name: "Codeberg",
    token: codebergBackupToken,
    branchLabel,
    sourcePin,
    destinationPin,
    mount,
    configure,
    fixture,
    allowed: (url) =>
      url === "/login/oauth/access_token" ||
      url === "/api/v1/user" ||
      url.startsWith("/api/v1/repos/owned-user/sealed-vault/"),
  }));
  it.each(["unmount", "provider", "vault", "replacement"] as const)(
    "withdraws held actual POST on %s without readback or late success",
    async (withdrawal) => {
      await vaultStore.saveItem(createItem("note", "Held Codeberg source"));
      await heldWithdrawal(
        {
          state: fixture.state,
          provider: fixture.provider,
          mountHeld: configure,
          replace: () =>
            configureNativeBrowserOAuthConnector(
              {
                ...fixture.draft,
                parameters: { ...fixture.draft.parameters, ...parameters },
                connectionId,
                revision: readNativeConnector(connectionId ?? "")?.revision,
                displayName: "Changed mounted backup",
              },
              fixture.transport,
            ),
        },
        "POST",
        withdrawal,
      );
    },
  );
});

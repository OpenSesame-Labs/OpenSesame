/** @vitest-environment jsdom */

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
  githubBackupToken,
  nativeGithubBackupFixture,
} from "@opensesame/app-core/lib/native-github-backup.test-support.js";
import { configureNativeGithubPersonal } from "@opensesame/app-core/lib/native-github-personal.js";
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
  configured,
  heldWithdrawal,
  mountBackup,
  newRows,
  verifyRoundTrip,
} from "./forge-backup.test-support.js";

declareConnectionsTutorial();

type ApiFixture = Awaited<
  ReturnType<
    typeof nativeGitlabBackupFixture | typeof nativeBitbucketBackupFixture
  >
>;
type ApiBackup = Omit<
  Target<ApiFixture>,
  "connect" | "allowed" | "credentials"
> & {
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

function clickButton(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}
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
  clickButton(`Verify and connect ${api.name}`);
  return start;
}

type CodebergFixture = Awaited<ReturnType<typeof nativeCodebergBackupFixture>>;
type Target<F> = {
  id: string;
  name: string;
  token: string;
  parameters: Record<string, string>;
  start: () => Promise<F>;
  allowed: (url: string) => boolean;
  connect: (fixture: F) => () => void;
  credentials: typeof apiCredentials;
  filePath?: string;
};
const withdrawals = ["unmount", "provider", "vault", "replacement"] as const;
function freshBackup<F extends ApiFixture | CodebergFixture>(
  target: Target<F>,
) {
  const { id, name, parameters, filePath } = target;
  let fixture: F;
  let dispose: () => Promise<void>;
  let connectionId: string | undefined;
  beforeEach(async () => {
    connectionId = undefined;
    fixture = await target.start();
    dispose = bindBackupFixture(fixture);
  });
  afterEach(() => dispose());
  const mount = () => mountBackup(id, connectionId);
  async function configure() {
    const mounted = mount();
    expect(screen.queryByTestId("forge-backup-sync")).toBeNull();
    const verify = target.connect(fixture);
    await screen
      .findByRole("form", { name: "Back up vault" })
      .catch((error) => {
        expect(mounted.onFlash).not.toHaveBeenCalledWith(
          expect.objectContaining({ tone: "err" }),
        );
        throw error;
      });

    verify();
    connectionId = configured(id, fixture.saved.connectionId, parameters);
    return mounted;
  }
  verifyRoundTrip(() => ({
    ...target,
    mount,
    configure,
    fixture,
    ...target.credentials,
  }));
  async function replace() {
    const changes = {
      connectionId,
      revision: readNativeConnector(connectionId ?? "")?.revision,
      displayName: "Changed mounted backup",
    };
    if ("bindConsent" in fixture)
      await configureNativeBrowserOAuthConnector(
        {
          ...fixture.draft,
          ...changes,
          parameters: { ...fixture.draft.parameters, ...parameters },
        },
        fixture.transport,
      );
    else
      await configureNativeApiConnector(
        { ...fixture.draft, ...changes, parameters },
        fixture.transport,
      );
  }
  async function mountHeld() {
    await vaultStore.saveItem(createItem("note", `Held ${name} source`));
    return configure();
  }
  const held = () => ({
    state: fixture.state,
    provider: fixture.provider,
    filePath,
    mountHeld,
    replace,
  });
  const post = filePath ? "POST201" : "POST";
  it.each(withdrawals)(
    `withdraws held actual ${post} on %s without readback or late success`,
    (withdrawal) => heldWithdrawal(held(), "POST", withdrawal),
  );
  if (filePath)
    it.each(withdrawals)(
      "withdraws held actual GET200 restore on %s without late success",
      (withdrawal) => heldWithdrawal(held(), "GET", withdrawal),
    );
  return () => {
    mount();
    return fixture;
  };
}
// Exercise real PIN custody at the production KDF floor. Short-PIN scaling
// is covered by pin-kdf and unlock-factor-pin-crypto tests.
const apiCredentials = {
  branchLabel: optionalBranch,
  sourcePin: "8361947250816394",
  destinationPin: "6839152740968253",
};
function apiBackup(api: ApiBackup) {
  const mount = freshBackup({
    ...api,
    credentials: apiCredentials,
    allowed: (url) => url === api.userUrl || url.startsWith(api.prefix),
    connect(fixture) {
      const start = signIn(api, fixture, true);
      return () =>
        expect(
          fixture.state.requests
            .slice(start)
            .some((row) => row.url === api.userUrl),
        ).toBe(true);
    },
  });
  return () => {
    const fixture = mount();
    return { fixture, start: signIn(api, fixture, false) };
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
    clickButton("List membership projects");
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
    parameters: repository("owned-workspace"),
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

const repositoryCredentials = {
  branchLabel,
  sourcePin: "83619472",
  destinationPin: "68391527",
};
function repository(owner: string) {
  return {
    backup_owner: owner,
    backup_repo: "sealed-vault",
    backup_branch: branch,
  };
}
describe("Codeberg", () => {
  const parameters = repository("owned-user");
  freshBackup({
    id: "codeberg",
    credentials: repositoryCredentials,
    name: "Codeberg",
    token: codebergBackupToken,
    parameters,
    start: () =>
      nativeCodebergBackupFixture(
        {
          authorize: false,
          backupTarget: false,
          redirectUri: nativeCallbackUrl(),
        },
        sealRuntimeVault,
      ),
    allowed: (url) =>
      url === "/login/oauth/access_token" ||
      url === "/api/v1/user" ||
      url.startsWith("/api/v1/repos/owned-user/sealed-vault/"),
    connect(fixture) {
      const label = "Codeberg public client ID";
      expect(screen.getByLabelText(label)).toHaveProperty("value", "");
      enter(label, "public-browser-client");
      expect(fixture.state.exchanges).toBe(0);
      fireEvent.click(
        screen.getByText("Sign-in options", { selector: "summary" }),
      );
      enterRepository(parameters.backup_owner);
      clickButton("Sign in to Codeberg");
      return () => expect(fixture.state.exchanges).toBe(1);
    },
  });
});

describe("GitHub", () => {
  let fixture: Awaited<ReturnType<typeof nativeGithubBackupFixture>>;
  let dispose: () => Promise<void>;
  const parameters = repository("octocat");
  beforeEach(async () => {
    fixture = await nativeGithubBackupFixture(sealRuntimeVault);
    dispose = bindBackupFixture(fixture, false);
  });
  afterEach(() => dispose());
  const mount = () => mountBackup("github", fixture.saved.connectionId);
  async function configure() {
    mount();
    const choice = { name: "Personal access token", checked: true };
    expect(screen.getByRole("radio", choice)).toBeTruthy();
    expect(screen.queryByTestId("github-app-presence")).toBeNull();
    expect(screen.queryByTestId("forge-backup-sync")).toBeNull();
    enter("GitHub personal access token", githubBackupToken);
    enterRepository(parameters.backup_owner);
    clickButton("Verify and connect GitHub");
    await screen.findByRole("form", { name: "Back up vault" });
  }
  verifyRoundTrip(() => ({
    name: "GitHub",
    token: githubBackupToken,
    ...repositoryCredentials,
    reloadPin: false,
    mount,
    configure,
    fixture,
    allowed: (url) =>
      url === "/user" || url.startsWith("/repos/octocat/sealed-vault/"),
  }));
  it.each(withdrawals)(
    "withdraws held actual PUT on %s without readback or late success",
    async (withdrawal) => {
      const { draft, saved, transport, state, provider } = fixture;
      const target = {
        ...draft,
        parameters,
        connectionId: saved.connectionId,
        revision: saved.revision,
      };
      await configureNativeGithubPersonal(target, transport);
      await vaultStore.saveItem(createItem("note", "Held GitHub source"));
      const replace = () =>
        configureNativeGithubPersonal(
          {
            ...target,
            revision: saved.revision + 1,
            displayName: "Changed mounted backup",
          },
          transport,
        );
      await heldWithdrawal(
        { state, provider, mountHeld: async () => mount(), replace },
        "PUT",
        withdrawal,
      );
    },
  );
});

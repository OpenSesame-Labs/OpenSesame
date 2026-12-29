import { createItem } from "@opensesame/vault-core";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "./device-connector-records.js";
import { kvFileName, kvFlush, kvForgetFiles, kvHydrate } from "./kv.js";
import { configureNativeApiConnector as configureGitlab } from "./native-api-connectors.js";
import {
  configureNativeBrowserOAuthConnector as configureCodeberg,
  verifyNativeBrowserOAuthConnector,
} from "./native-browser-oauth-connectors.js";
import { openNativeCodebergBackup as codeberg } from "./native-codeberg-backup.js";
import {
  codebergBackupToken,
  nativeCodebergBackupFixture,
  codebergBackupTarget as repo,
} from "./native-codeberg-backup.test-support.js";
import { nativeCodebergBackupTarget as parseCodeberg } from "./native-codeberg-backup-target.js";
import { readNativeConnector as read } from "./native-connector-store.js";
import { bindNativeProviderTransport as bind } from "./native-connector-transport.js";
import { openNativeGitlabBackup as gitlab } from "./native-gitlab-backup.js";
import {
  gitlabBackupToken,
  nativeGitlabBackupFixture,
  gitlabBackupTarget as project,
} from "./native-gitlab-backup.test-support.js";
import {
  type SecretBackendBackupHandle as Handle,
  backUpVaultToSecretBackend as backup,
} from "./secret-backends/backup-transfer.js";
import { vaultStore as vault } from "./vault/store.js";

const get = (h: Handle) =>
  h.backend.getItem("opensesame-vault.backup.json", h.session);
async function setup(provider: "Codeberg" | "GitLab") {
  const lab = provider === "GitLab";
  const fixture = lab
    ? await nativeGitlabBackupFixture()
    : await nativeCodebergBackupFixture();
  const { transport, state, action, saved, draft } = fixture;
  const id = saved.connectionId;
  const options = { vault, transport };
  const handles: Handle[] = [];
  const tasks: Promise<unknown>[] = [];
  onTestFinished(async () => {
    for (const h of handles) await h.backend.disconnect(h.session);
    await Promise.allSettled(tasks);
    await fixture.close();
    vi.restoreAllMocks();
  });
  async function open(
    opts: Parameters<typeof gitlab>[2] = { ...options, signal: action.signal },
  ) {
    const handle = lab
      ? await gitlab(id, project, opts)
      : await codeberg(id, repo, opts);
    handles.push(handle);
    return handle;
  }
  async function offline<T>(operation: () => Promise<T>) {
    const count = state.requests.length;
    await expect(operation()).rejects.toThrow();
    expect(state.requests).toHaveLength(count);
  }
  async function drain<T, R>(pending: Promise<T>, withdraw: () => R) {
    tasks.push(pending);
    const rejected = expect(pending).rejects.toThrow();
    await expect.poll(() => state.held).toBeDefined();
    await withdraw();
    await rejected;
    await expect.poll(() => state.held?.premature).toBe(true);
  }
  function edit(repo: string, displayName: string) {
    const update = { connectionId: id, revision: read(id)?.revision };
    if ("method" in draft) {
      const parameters = { ...draft.parameters, backup_repo: repo };
      return configureCodeberg({ ...draft, ...update, parameters }, transport);
    }
    return configureGitlab({ ...draft, ...update, displayName }, transport);
  }
  function configure(parameters: Record<string, string>) {
    return "method" in draft
      ? configureCodeberg({ ...draft, parameters }, transport)
      : configureGitlab({ ...draft, parameters }, transport);
  }
  const operations = { open, offline, drain, edit, configure };
  return { ...fixture, ...operations, lab, id, options };
}
function both(
  codebergName: string,
  gitlabName: string,
  run: (ctx: Awaited<ReturnType<typeof setup>>) => Promise<void>,
) {
  it(codebergName, async () => run(await setup("Codeberg")));
  it(gitlabName, async () => run(await setup("GitLab")));
}
both(
  "cold-reopens an actual PKCE grant with its exact saved target and independently retained credential custody",
  "cold-reopens the exact target and original sealed key without exposing it in public records or durable local storage",
  async ({ local, lab, id, state, open }) => {
    const token = lab ? gitlabBackupToken : codebergBackupToken;
    const pin = "83619472";
    if (lab) {
      await vault.enrollPin(pin);
      await vault.removePassword();
    }
    const saved = read(id);
    expect(saved?.status).toBe("connected");
    if (lab) await vault.flushPendingWrites();
    else
      expect(saved?.configuration.parameters).toEqual({
        backup_owner: "owned-user",
        backup_repo: "sealed-vault",
        backup_branch: "backup/encrypted",
      });
    await kvFlush();
    if (lab) vault.lock();
    kvForgetFiles(new Set(DEVICE_CONNECTOR_KEYS.map(kvFileName)));
    if (lab) await vault.unlockWithPin(pin);
    await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
    expect(read(id)?.configuration).toEqual(saved?.configuration);
    expect(JSON.stringify(readDeviceRows())).not.toContain(token);
    expect([...local.files.values()].join()).not.toContain(token);
    await vault.saveItem(createItem("note", "Cold backup source"));
    expect(await backup(await open(), "Cold backup")).toHaveProperty("id");
    if ("exchanges" in state) {
      expect(state.exchanges).toBe(1);
      expect(state.refreshes).toBe(0);
    }
  },
);
both(
  "keeps an already verified account revision stable under the actual rendered-view caller fence",
  "keeps an existing verified revision stable under a rendered-view caller fence",
  async ({ options, id, open }) => {
    const saved = read(id);
    if (!saved) throw Error("Missing saved connection");
    const assertCurrent = () => expect(read(id)?.revision).toBe(saved.revision);
    const handle = await open({ ...options, assertCurrent });
    expect(await backup(handle, "Rendered backup")).toHaveProperty("id");
    assertCurrent();
  },
);
both(
  "does not substitute a passed target for the configured target or perform protected HTTP for mismatches",
  "does not substitute an unconfigured project or branch before any protected request",
  async ({ lab, options, id, offline }) => {
    await offline(() =>
      lab
        ? gitlab(id, { ...project, project: "foreign/project" }, options)
        : codeberg(id, { ...repo, repo: "foreign" }, options),
    );
  },
);
both(
  "ends old handles on a target-only edit even when the OAuth account fingerprint remains unchanged",
  "invalidates the original handle after a same-key configuration edit",
  async ({ id, lab, saved, open, offline, edit }) => {
    const handle = await open();
    const before = lab ? saved : read(id);
    const { configuration } = await edit("other", "Edited destination owner");
    expect(configuration.fingerprint).toBe(before?.configuration.fingerprint);
    expect(handle.session.signal?.aborted).toBe(true);
    await offline(() => get(handle));
    if (!lab)
      expect(parseCodeberg(configuration.parameters)?.repo).toBe("other");
  },
);
both(
  "refuses a different actual account before obtaining repository authority",
  "rejects a different actual account before acquiring repository authority",
  async ({ lab, open, state }) => {
    state.corrupt = "account";
    const start = state.requests.length;
    await expect(open()).rejects.toMatchObject({ code: "stale" });
    expect(state.requests.slice(start).map((r) => r.url)).toEqual([
      lab ? "/api/v4/user" : "/api/v1/user",
    ]);
  },
);
both(
  "physically drains the initial account probe when its exact target changes",
  "cancels the initial account probe on saved-configuration replacement",
  async ({ state, open, drain, edit }) => {
    state.hold = "GET";
    if ("holdPath" in state) state.holdPath = "/api/v4/user";
    await drain(open(), () => {
      if ("holdPath" in state) state.hold = "";
      return edit("changed-during-probe", "Replaced during account proof");
    });
  },
);
both(
  "captures the authorized native route once and never adopts a replacement during held I/O",
  "captures the original native route once and never sends credentials to a replacement activation",
  async ({ provider, action, transport, open, state, drain, offline }) => {
    const blocked = async () => {
      throw Error("Unexpected transport");
    };
    const uncaptured = vi.fn(blocked);
    const replacement = vi.fn(blocked);
    const capture = vi.fn(() => transport);
    const release = bind({ ...transport, fetch: uncaptured, capture });
    let restore = () => {};
    try {
      const handle = await open({ vault, signal: action.signal });
      state.hold = "GET";
      await drain(get(handle), () => {
        restore = bind({ ...transport, fetch: replacement });
        provider.abort();
      });
      await offline(() => get(handle));
      expect(capture).toHaveBeenCalledOnce();
      expect(uncaptured).not.toHaveBeenCalled();
      expect(replacement).not.toHaveBeenCalled();
    } finally {
      restore();
      release();
    }
  },
);
for (const method of ["POST", "PUT"]) {
  both(
    `physically drains held ${method} on caller withdrawal and makes no later provider requests`,
    `physically drains a successful held ${method} response on caller withdrawal and makes no follow-on requests`,
    async ({ action, lab, state, open, drain, offline }) => {
      const handle = await open();
      const { backend, session } = handle;
      const { id } = await backup(handle, "Initial backup");
      const current = await backend.getItem(id, session);
      state.hold = method;
      const field = lab ? "last_commit_id" : "sha";
      const fields = { [field]: current.fields?.[field] ?? "" };
      const update = backend.updateItem;
      if (!update) throw Error("Missing CAS update");
      const { notes } = current;
      const kind = "note" as const;
      const item = { name: "Held update", kind, notes, secret: "", fields };
      const pending =
        method === "POST"
          ? backup(handle, "Held create")
          : update(id, item, session);
      await drain(pending, async () => {
        if (lab) {
          const held = state.held;
          if (!held) throw Error("Missing held response");
          const status = method === "POST" ? 201 : 200;
          const path = held.url;
          await expect
            .poll(() => state.received)
            .toContainEqual({ path, status });
          expect(held.premature).toBe(false);
        }
        action.abort();
      });
      await offline(() => backup(handle, "After withdrawal"));
    },
  );
}
it("refuses an absent branch while opening instead of returning a usable backup handle", async () => {
  const { draft, transport, id, options } = await setup("Codeberg");
  if (!("method" in draft)) throw Error("Expected OAuth");
  const parameters = { ...draft.parameters, backup_branch: "missing" };
  const update = { connectionId: id, revision: read(id)?.revision };
  await configureCodeberg({ ...draft, ...update, parameters }, transport);
  await verifyNativeBrowserOAuthConnector(id, transport);
  await expect(
    codeberg(id, { ...repo, branch: "missing" }, options),
  ).rejects.toMatchObject({ code: "not-found" });
});

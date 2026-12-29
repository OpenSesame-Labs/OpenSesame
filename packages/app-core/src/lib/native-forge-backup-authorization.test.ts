import { expect, it, onTestFinished, vi } from "vitest";
import { configureNativeApiConnector as configureGitlab } from "./native-api-connectors.js";
import { configureNativeBrowserOAuthConnector as configureCodeberg } from "./native-browser-oauth-connectors.js";
import { openNativeCodebergBackup as codeberg } from "./native-codeberg-backup.js";
import {
  nativeCodebergBackupFixture,
  codebergBackupTarget as repo,
} from "./native-codeberg-backup.test-support.js";
import { readNativeConnector as read } from "./native-connector-store.js";
import { bindNativeProviderTransport as bind } from "./native-connector-transport.js";
import { openNativeGitlabBackup as gitlab } from "./native-gitlab-backup.js";
import {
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

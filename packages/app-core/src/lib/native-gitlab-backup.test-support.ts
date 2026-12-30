import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect } from "vitest";
import { z } from "zod";
import {
  type State,
  commit,
  forgeBackupFixture,
  recordRequest,
  reply,
} from "./native-bitbucket-backup.test-support.js";
export const gitlabBackupToken = "fixture-gitlab-key-independent-wire-oracle";
export const gitlabBackupTarget = {
  project: "owned-group/sealed-vault",
  branch: "backup/encrypted",
};
const base = "/api/v4/projects/owned-group%2Fsealed-vault";
function readContent(state: State, url: URL, response: ServerResponse) {
  const id = decodeURIComponent(
    url.pathname.slice(`${base}/repository/files/`.length),
  );
  const revision = url.searchParams.get("ref") ?? "";
  const stored = state.snapshots.get(revision)?.get(id);
  if (!stored) return reply(response, {}, 404);
  const content = {
    file_path: id,
    encoding: "base64",
    size: stored.bytes.length,
    content: stored.bytes.toString("base64"),
    content_sha256: createHash("sha256").update(stored.bytes).digest("hex"),
    commit_id: revision,
    last_commit_id: stored.lastCommit,
  };
  if (state.corrupt === "digest") content.content_sha256 = "f".repeat(64);
  if (state.corrupt === "path") content.file_path = "foreign.json";
  if (state.corrupt === "encoding") content.encoding = "none";
  if (state.corrupt === "size") content.size++;
  if (state.corrupt === "ciphertext")
    content.content = Buffer.from("plaintext").toString("base64");
  if (state.corrupt === "large") content.content = "A".repeat(1024 * 1024);
  if (state.corrupt === "commit") content.commit_id = "f".repeat(40);
  if (state.corrupt === "last") content.last_commit_id = "not-a-commit";
  return reply(response, content);
}
const payload = z
  .object({
    commit_message: z.literal("Back up encrypted OpenSesame vault"),
    branch: z.literal("backup/encrypted"),
    encoding: z.literal("base64"),
    content: z.string(),
    last_commit_id: z.string().optional(),
  })
  .strict();
function writeContent(
  state: State,
  url: URL,
  body: string,
  response: ServerResponse,
  method: string,
) {
  const input = payload.parse(JSON.parse(body));
  const id = decodeURIComponent(
    url.pathname.slice(`${base}/repository/files/`.length),
  );
  let prior = state.files.get(id);
  expect(method).toBe(input.last_commit_id === undefined ? "POST" : "PUT");
  if (state.race) {
    state.race = false;
    if (!prior) throw new Error("Missing CAS source");
    commit(state);
    prior = { ...prior, lastCommit: state.head };
    state.files.set(id, prior);
    state.snapshots.set(state.head, new Map(state.files));
  }
  if (
    prior
      ? input.last_commit_id !== prior.lastCommit
      : input.last_commit_id !== undefined
  )
    return reply(response, { message: gitlabBackupToken }, 400);
  const bytes = Buffer.from(input.content, "base64");
  expect(bytes.toString("base64")).toBe(input.content);
  expect(JSON.parse(bytes.toString()).format).toBe("opensesame-offline-backup");
  commit(state);
  state.files.set(id, { bytes, lastCommit: state.head });
  state.snapshots.set(state.head, new Map(state.files));
  if (state.afterWriteRace) {
    commit(state);
    state.files.set(id, {
      bytes: Buffer.from(
        bytes.toString().replace('"format"', '"wrong_format"'),
      ),
      lastCommit: state.head,
    });
    state.snapshots.set(state.head, new Map(state.files));
  }
  return reply(
    response,
    {
      file_path: state.corrupt === "write" ? "foreign.json" : id,
      branch: gitlabBackupTarget.branch,
    },
    prior ? 200 : 201,
  );
}
function providerResource(
  state: State,
  url: URL,
  response: ServerResponse,
): boolean {
  if (url.pathname === "/api/v4/user") {
    reply(response, {
      id: 12345,
      username: state.corrupt === "account" ? "foreign-user" : "owned-user",
    });
    return true;
  }
  if (url.pathname === "/api/v4/projects") {
    reply(response, [{ id: 842, name: "Sealed vault" }]);
    return true;
  }
  if (url.pathname === base) {
    reply(response, {
      id: 842,
      path_with_namespace:
        state.corrupt === "project"
          ? "foreign/repo"
          : gitlabBackupTarget.project,
      archived: state.corrupt === "archived",
      repository_access_level:
        state.corrupt === "reflection" ? gitlabBackupToken : "enabled",
    });
    return true;
  }
  if (url.pathname === `${base}/repository/branches/backup%2Fencrypted`) {
    reply(response, {
      name: state.corrupt === "ref" ? "foreign" : gitlabBackupTarget.branch,
      can_push: state.corrupt !== "readonly",
      commit: { id: state.head },
    });
    return true;
  }
  return false;
}
async function receive(
  request: IncomingMessage,
  response: ServerResponse,
  state: State,
) {
  const exchange = await recordRequest(
    request,
    response,
    state,
    "https://gitlab.com",
    gitlabBackupToken,
  );
  if (!exchange) return;
  const { row, url } = exchange;
  if (providerResource(state, url, response)) return;
  if (!url.pathname.startsWith(`${base}/repository/files/`))
    return reply(response, {}, 404);
  if (row.method === "GET") return readContent(state, url, response);
  if (["POST", "PUT"].includes(row.method))
    return writeContent(state, url, row.body, response, row.method);
  return reply(response, {}, 405);
}
export async function nativeGitlabBackupFixture(seal?: () => Promise<void>) {
  const draft = {
    providerId: "gitlab",
    displayName: "GitLab encrypted backup",
    parameters: {
      backup_project: gitlabBackupTarget.project,
      backup_branch: gitlabBackupTarget.branch,
    },
    credentials: { api_key: gitlabBackupToken },
  };
  return forgeBackupFixture({
    origin: "https://gitlab.com",
    holdPath: "/repository/files/",
    receive,
    draft,
    seal,
  });
}

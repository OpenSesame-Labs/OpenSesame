import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect } from "vitest";
import {
  beginNativeBrowserAuthorization,
  configureNativeBrowserOAuthConnector,
} from "./native-browser-oauth-connectors.js";
import {
  type Exchange,
  type RepositoryState,
  readContent,
  reply,
  repositoryState,
  routedRepositoryServer,
  writeContent,
} from "./native-github-backup.test-support.js";
import { oauthDraft } from "./native-oauth.test-support.js";
import { bindNativeOAuthBrowserPort } from "./native-oauth-browser-port.js";

export { gitBlob } from "./native-github-backup.test-support.js";
export const codebergBackupToken = "codeberg-owned-backup-issued-secret";
export const codebergBackupTarget = {
  owner: "owned-user",
  repo: "sealed-vault",
  branch: "backup/encrypted",
};
const base = "/api/v1/repos/owned-user/sealed-vault";
type State = RepositoryState & {
  challenge: string;
  token: string;
  refresh: string;
  exchanges: number;
  refreshes: number;
  callback: string;
  received: { path: string; status: number }[];
};
const callback = "https://selfhost.example/auth/native-connector.html";
function tokenResponse(state: State, body: string, response: ServerResponse) {
  const form = new URLSearchParams(body);
  expect(form.has("client_secret")).toBe(false);
  expect(form.get("client_id")).toBe("public-browser-client");
  if (form.get("grant_type") === "authorization_code") {
    expect(form.get("code")).toBe("single-use-codeberg-code");
    expect(form.get("redirect_uri")).toBe(state.callback);
    expect(
      createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url"),
    ).toBe(state.challenge);
    expect(state.exchanges++).toBe(0);
    state.token = codebergBackupToken;
  } else {
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe(state.refresh);
    state.refreshes++;
    state.token = `codeberg-rotated-access-${state.refreshes}`;
    state.refresh = `codeberg-rotated-refresh-${state.refreshes}`;
  }
  reply(response, {
    access_token: state.token,
    refresh_token: state.refresh,
    token_type: "Bearer",
    expires_in: 900,
  });
}
async function receive(
  request: IncomingMessage,
  response: ServerResponse,
  state: State,
) {
  const chunks: Buffer[] = [];
  for await (const part of request) chunks.push(Buffer.from(part));
  const row: Exchange = {
    method: request.method ?? "GET",
    url: request.url ?? "/",
    body: Buffer.concat(chunks).toString(),
    closed: false,
    premature: false,
  };
  state.requests.push(row);
  response.once("close", () => {
    row.closed = true;
    row.premature = !response.writableEnded;
  });
  const url = new URL(row.url, "https://codeberg.org");
  if (url.pathname === "/login/oauth/access_token")
    return tokenResponse(state, row.body, response);
  expect(request.headers.authorization).toBe(`Bearer ${state.token}`);
  expect(request.headers["x-github-api-version"]).toBeUndefined();
  if (state.deny)
    return reply(response, { message: codebergBackupToken }, state.deny);
  if (state.hold === row.method) {
    state.held = row;
    state.heldResponse = response;
    response.writeHead(row.method === "POST" ? 201 : 200, {
      "content-type": "application/json",
    });
    response.flushHeaders();
    response.write("{");
    return;
  }
  if (url.pathname === "/api/v1/user")
    return reply(response, {
      id: state.corrupt === "account" ? 54321 : 12345,
      login: "owned-user",
      full_name: "Owned Codeberg user",
    });
  if (url.pathname === `${base}/branches/backup%2Fencrypted`)
    return reply(response, {
      name: state.corrupt === "ref" ? "foreign" : "backup/encrypted",
      commit: { id: state.head },
    });
  if (!url.pathname.startsWith(`${base}/contents/`))
    return reply(response, {}, 404);
  if (row.method === "GET") return readContent(state, base, url, response);
  if (["POST", "PUT"].includes(row.method))
    return writeContent(state, base, url, row, "codeberg", response);
  return reply(response, {}, 405);
}
function browserPort(state: State) {
  return bindNativeOAuthBrowserPort({
    redirectUri: state.callback,
    navigate: () => {
      throw new Error("Unexpected full-page navigation");
    },
    scrubCallback: () => {},
    authorize: async (href, options) => {
      const url = new URL(href);
      expect(url.origin).toBe("https://codeberg.org");
      expect(url.pathname).toBe("/login/oauth/authorize");
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("scope")).toBe("");
      state.challenge = url.searchParams.get("code_challenge") ?? "";
      return new URLSearchParams({
        native_state: options.state,
        native_code: "single-use-codeberg-code",
      }).toString();
    },
  });
}
type CodebergFixtureOptions = {
  authorize?: boolean;
  backupTarget?: boolean;
  redirectUri?: string;
};
function initialState(options: CodebergFixtureOptions): State {
  return {
    ...repositoryState(),
    challenge: "",
    token: "",
    refresh: "codeberg-issued-refresh",
    exchanges: 0,
    refreshes: 0,
    callback: options.redirectUri ?? callback,
    received: [],
  };
}
function backupDraft(options: CodebergFixtureOptions) {
  const draft = oauthDraft("codeberg");
  if (options.backupTarget !== false)
    draft.parameters = {
      ...draft.parameters,
      backup_owner: "owned-user",
      backup_repo: "sealed-vault",
      backup_branch: "backup/encrypted",
    };
  return draft;
}
export async function nativeCodebergBackupFixture(
  options: CodebergFixtureOptions = {},
  seal?: () => Promise<void>,
) {
  const state = initialState(options);
  const server = await routedRepositoryServer(
    "codeberg",
    "https://codeberg.org",
    state,
    (req, res) => receive(req, res, state),
    seal,
  );
  const draft = backupDraft(options);
  const browserRelease = browserPort(state);
  const saved = await configureNativeBrowserOAuthConnector(
    draft,
    server.transport,
  );
  if (options.authorize !== false)
    await beginNativeBrowserAuthorization(
      saved.connectionId,
      "user",
      server.transport,
    );
  return {
    ...server,
    state,
    saved,
    draft,
    bindConsent: () => browserPort(state),
    async close() {
      browserRelease();
      await server.close();
    },
  };
}

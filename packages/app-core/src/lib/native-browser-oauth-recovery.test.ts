import { expect, it, vi } from "vitest";
import { kvSeams } from "./kv.js";
import {
  attestNativeBrowserOAuthRevocation,
  nativeBrowserOAuthRevocationInstructions,
} from "./native-browser-oauth-attestation.js";
import {
  beginNativeBrowserAuthorization,
  configureNativeBrowserOAuthConnector,
  finishNativeBrowserAuthorization,
  invokeNativeBrowserOAuthConnector,
  verifyNativeBrowserOAuthConnector,
} from "./native-browser-oauth-connectors.js";
import { browserOAuthClassification } from "./native-browser-oauth-profile.js";
import { retryNativeConnectorCleanup } from "./native-connector-lifecycle.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
  updateNativeConnector,
} from "./native-connector-store.js";
import {
  gitlabAccount,
  installNativeOAuthTests,
  oauthAuthority,
  oauthCallback,
  oauthDraft,
  oauthToken,
} from "./native-oauth.test-support.js";
import { nativeOAuthGuard } from "./native-oauth-session.js";

installNativeOAuthTests();

async function startAuthorization() {
  const provider = oauthAuthority();
  const { connectionId } = await configureNativeBrowserOAuthConnector(
    oauthDraft(),
  );
  await beginNativeBrowserAuthorization(connectionId);
  return {
    provider,
    connectionId,
    finish: () => finishNativeBrowserAuthorization(oauthCallback(connectionId)),
  };
}

it("retains an already-issued late credential after capability disposal and never activates it", async () => {
  const { provider, connectionId, finish } = await startAuthorization();
  provider.transport.settleCredentialMutation = async () => {
    provider.assertCurrent.mockImplementation(() => {
      throw new Error("Captured lease expired");
    });
    return new Response(JSON.stringify(oauthToken()), { status: 200 });
  };
  await expect(finish()).rejects.toThrow("lease expired");
  const record = loadNativeConnectorRecord(connectionId);
  expect(record?.privateState.grants).toEqual({});
  expect(record?.privateState.recovery[0]?.grant?.refreshToken).toBe(
    "private-issued-refresh",
  );
  expect(readNativeConnector(connectionId)?.status).toBe("cleanup");
  expect(provider.fetch).not.toHaveBeenCalled();
  provider.assertCurrent.mockImplementation(() => undefined);
  provider.replies.push({ body: null }, { body: null });
  expect((await retryNativeConnectorCleanup(connectionId)).status).toBe(
    "configuration",
  );
});
it("seals an issued pair from its private retained journal before retrying provider cleanup after disk failure", async () => {
  const { provider, connectionId, finish } = await startAuthorization();
  const write = vi.spyOn(kvSeams, "kvSetDurable");
  const original = write.getMockImplementation();
  if (!original) throw new Error("Expected persistent test storage");
  let failing = true;
  write.mockImplementation(async (key, value) => {
    if (failing && provider.fetch.mock.calls.length > 0)
      throw new Error("Disk unavailable");
    await original(key, value);
  });
  provider.replies.push({ body: oauthToken() }, { body: null, status: 503 });
  await expect(finish()).rejects.toThrow("cleanup");
  expect(
    loadNativeConnectorRecord(connectionId)?.privateState.recovery[0]?.grant,
  ).toBeUndefined();
  expect(readNativeConnector(connectionId)?.status).toBe("cleanup");
  failing = false;
  provider.replies.push({ body: null }, { body: null });
  expect((await retryNativeConnectorCleanup(connectionId)).status).toBe(
    "configuration",
  );
  const revocation = new URLSearchParams(
    String(provider.fetch.mock.calls[2]?.[1]?.body),
  );
  expect(revocation.get("token")).toBe("private-issued-refresh");
  expect(
    loadNativeConnectorRecord(connectionId)?.privateState.recovery,
  ).toEqual([]);
});
it("refreshes an expired public GitLab grant and retains its actual prior permissions when refresh omits scope", async () => {
  const { provider, connectionId, finish } = await startAuthorization();
  provider.replies.push(
    { body: { ...oauthToken(), expires_in: 1 } },
    { body: gitlabAccount },
  );
  await finish();
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 2000);
  provider.replies.push(
    {
      body: {
        access_token: "rotated-private-access",
        refresh_token: "rotated-private-refresh",
        token_type: "Bearer",
        expires_in: 3600,
      },
    },
    { body: gitlabAccount },
    { body: gitlabAccount },
  );
  expect(
    await invokeNativeBrowserOAuthConnector(connectionId, "provider.read"),
  ).toEqual({ label: "Verified GitLab user", items: [] });
  const form = new URLSearchParams(
    String(provider.fetch.mock.calls[2]?.[1]?.body),
  );
  expect(form.get("grant_type")).toBe("refresh_token");
  expect(form.get("refresh_token")).toBe("private-issued-refresh");
  const saved = loadNativeConnectorRecord(connectionId);
  expect(saved?.privateState.grants.user?.refreshToken).toBe(
    "rotated-private-refresh",
  );
  expect(saved?.privateState.grants.user?.scopes).toEqual(["read_user"]);
  expect(saved?.privateState.recovery).toEqual([]);
  expect(readNativeConnector(connectionId)?.status).toBe("connected");
});
it("clears ready state when a previously verified provider refuses the actual saved grant", async () => {
  const { provider, connectionId, finish } = await startAuthorization();
  provider.replies.push({ body: oauthToken() }, { body: gitlabAccount });
  await finish();
  provider.replies.push({ body: { error: "private-body" }, status: 401 });
  await expect(verifyNativeBrowserOAuthConnector(connectionId)).rejects.toThrow(
    "expired",
  );
  expect(readNativeConnector(connectionId)?.status).toBe("reauthorize");
  expect(readNativeConnector(connectionId)?.verifiedAt).toBeNull();
  expect(
    loadNativeConnectorRecord(connectionId)?.privateState.grants.user
      ?.accessToken,
  ).toBe("private-issued-access");
});

it("cannot activate a rotated recovery credential using proof from the prior token", async () => {
  const { provider, connectionId, finish } = await startAuthorization();
  provider.fetch.mockImplementationOnce(
    async () => new Response(JSON.stringify(oauthToken())),
  );
  provider.fetch.mockImplementationOnce(async () => {
    const current = loadNativeConnectorRecord(connectionId);
    if (!current) throw new Error("Expected native connection");
    await updateNativeConnector(
      connectionId,
      nativeOAuthGuard(current),
      browserOAuthClassification(current.configuration),
      (record) => {
        const grant = record.privateState.recovery[0]?.grant;
        if (!grant)
          throw new Error("Expected retained grant before verification");
        grant.accessToken = "foreign-rotated-access";
        grant.refreshToken = "foreign-rotated-refresh";
        grant.scopes = ["read_user", "read_api"];
        return record;
      },
    );
    return new Response(JSON.stringify(gitlabAccount));
  });
  provider.replies.push({ body: null, status: 503 });
  await expect(finish()).rejects.toThrow("connector changed");
  expect(readNativeConnector(connectionId)?.status).toBe("cleanup");
  expect(
    loadNativeConnectorRecord(connectionId)?.privateState.recovery[0]?.grant
      ?.refreshToken,
  ).toBe("foreign-rotated-refresh");
  expect(loadNativeConnectorRecord(connectionId)?.privateState.grants).toEqual(
    {},
  );
});
it("resolves an indeterminate exchange only after explicit provider-revocation confirmation, without claiming verified success", async () => {
  const { provider, connectionId, finish } = await startAuthorization();
  provider.replies.push({ body: null, status: 503 });
  await expect(finish()).rejects.toThrow();
  const recoveryId = readNativeConnector(connectionId)?.recovery[0]?.id;
  if (!recoveryId) throw new Error("Expected exchange obligation");
  expect(
    nativeBrowserOAuthRevocationInstructions(connectionId, recoveryId),
  ).toMatchObject({
    url: "https://gitlab.com/-/user_settings/applications",
    canConfirm: false,
  });
  await expect(
    attestNativeBrowserOAuthRevocation(connectionId, recoveryId),
  ).rejects.toThrow("cleanup");
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 61_000);
  expect(
    nativeBrowserOAuthRevocationInstructions(connectionId, recoveryId)
      .canConfirm,
  ).toBe(true);
  const view = await attestNativeBrowserOAuthRevocation(
    connectionId,
    recoveryId,
  );
  expect(view.status).toBe("configuration");
  expect(view.identity).toBeNull();
  expect(view.verifiedAt).toBeNull();
  expect(view.recovery).toEqual([]);
  await beginNativeBrowserAuthorization(connectionId);
  expect(readNativeConnector(connectionId)?.status).toBe("authorizing");
});
it("refuses explicitly deselected account verification permissions instead of adding privileges", async () => {
  oauthAuthority();
  const input = oauthDraft();
  input.requestedScopes.user = [];
  await expect(configureNativeBrowserOAuthConnector(input)).rejects.toThrow(
    "permissions selected",
  );
});

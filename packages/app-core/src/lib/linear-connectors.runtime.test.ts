import { describe, expect, it, vi } from "vitest";
import {
  readDeviceRows,
  readDeviceSecrets,
} from "./device-connector-records.js";
import { deviceConnection } from "./device-connectors.js";
import { kvSeams } from "./kv.js";
import { linearApiSeams } from "./linear-api.js";
import {
  configureLinearConnector,
  readLinearConnector,
} from "./linear-connectors.js";
import { linearCredential } from "./linear-credentials.js";
import { invokeLinearConnector } from "./linear-operations.js";
import {
  recoveryOptions,
  recoveryRequest,
  recoveryResponse,
} from "./linear-recovery.test-support.js";
import { revokeLinearConnector } from "./linear-revoke.js";
import {
  installLinearProvider,
  installLinearRuntimeTests,
  linearAccount,
  linearAnswers,
  linearDraft,
  linearOptions,
} from "./linear-runtime.test-support.js";
import {
  linearGrant,
  linearPublicRecord,
  updateLinearRecord,
} from "./linear-store.js";

installLinearRuntimeTests();

describe("real provider verification before committing Linear", () => {
  it("verifies the actual workspace and saves a usable sealed API key", async () => {
    const fetcher = linearAnswers({ body: { data: linearAccount } });
    const saved = await configureLinearConnector(linearDraft(), linearOptions);
    expect(saved.status).toBe("active");
    expect(saved.accountLabel).toBe("Acme");
    expect(saved.grantedScopes).toEqual([]);
    expect(JSON.stringify(readDeviceRows())).not.toContain("private-api-key");
    expect(linearGrant(saved.connectionId, "app")?.accessToken).toBe(
      "private-api-key",
    );
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.linear.app/graphql");
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("authorization"),
    ).toBe("private-api-key");
  });

  it("does not persist refused credentials or a mismatched workspace", async () => {
    linearAnswers({ body: { error: "invalid" }, status: 401 });
    await expect(
      configureLinearConnector(linearDraft(), linearOptions),
    ).rejects.toMatchObject({ code: "authorization" });
    expect(readDeviceRows()).toEqual([]);
    linearAnswers({ body: { data: linearAccount } });
    await expect(
      configureLinearConnector(linearDraft(), {
        ...linearOptions,
        workspace: "wrong-workspace",
      }),
    ).rejects.toThrow("does not match");
    expect(readDeviceRows()).toEqual([]);
    expect(readDeviceSecrets()).toEqual({});
  });

  it("never claims completion after an encrypted save fails", async () => {
    linearAnswers({ body: { data: linearAccount } });
    vi.mocked(kvSeams.kvSetDurable).mockRejectedValueOnce(
      new Error("Disk refused write"),
    );
    const draft = linearDraft();
    await expect(
      configureLinearConnector(draft, linearOptions),
    ).rejects.toThrow("Disk refused write");
    expect(draft.key).toBe("private-api-key");
    expect(readDeviceRows()).toEqual([]);
  });

  it("invokes actual GraphQL and awaits the provider result", async () => {
    linearAnswers({ body: { data: linearAccount } });
    const saved = await configureLinearConnector(linearDraft(), linearOptions);
    const issue = {
      id: "issue-1",
      identifier: "ENG-1",
      title: "Real task",
      description: null,
      url: "https://linear.app/acme/issue/ENG-1",
    };
    const fetcher = linearAnswers({
      body: { data: { issueCreate: { success: true, issue } } },
    });
    await expect(
      invokeLinearConnector(saved.connectionId, "issue.create", {
        teamId: "team-1",
        title: "Real task",
      }),
    ).resolves.toEqual(issue);
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.linear.app/graphql");
    expect(String(fetcher.mock.calls[0]?.[1]?.body)).toContain(
      "issueCreate(input: $input)",
    );
    linearAnswers({
      body: { errors: [{ extensions: { code: "FORBIDDEN" } }] },
    });
    await expect(
      invokeLinearConnector(saved.connectionId, "issues.list"),
    ).rejects.toMatchObject({ code: "permission" });
  });
});

describe("refresh rotation and webhook lifecycle", () => {
  async function created() {
    linearAnswers({ body: { data: linearAccount } });
    return configureLinearConnector(linearDraft(), linearOptions);
  }

  it("rotates an expired OAuth grant before using it and atomically publishes the new expiry", async () => {
    const saved = await created();
    await updateLinearRecord(saved.connectionId, async (record, runtime) =>
      linearPublicRecord(
        {
          ...record,
          secrets: {
            linear_app_grant: JSON.stringify({
              kind: "oauth",
              accessToken: "expired-access",
              refreshToken: "old-refresh",
              expiresAt: Date.now() - 1,
              scopes: ["read"],
            }),
          },
        },
        {
          ...runtime,
          app: runtime.app
            ? { ...runtime.app, kind: "oauth", expiresAt: Date.now() - 1 }
            : null,
        },
      ),
    );
    const fetcher = linearAnswers({
      body: {
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 86400,
        token_type: "Bearer",
        scope: "read",
      },
    });
    await expect(linearCredential(saved.connectionId, "app")).resolves.toEqual({
      kind: "oauth",
      token: "new-access",
    });
    expect(linearGrant(saved.connectionId, "app")?.refreshToken).toBe(
      "new-refresh",
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    const form = new URLSearchParams(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(form.get("refresh_token")).toBe("old-refresh");
    expect(form.has("client_secret")).toBe(false);
    await linearCredential(saved.connectionId, "app");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not use a refreshed token until the rotated grant has committed", async () => {
    const saved = await created();
    await updateLinearRecord(saved.connectionId, async (record, runtime) =>
      linearPublicRecord(
        {
          ...record,
          secrets: {
            linear_app_grant: JSON.stringify({
              kind: "oauth",
              accessToken: "expired-access",
              refreshToken: "old-refresh",
              expiresAt: Date.now() - 1,
              scopes: ["read"],
            }),
          },
        },
        {
          ...runtime,
          app: runtime.app
            ? { ...runtime.app, kind: "oauth", expiresAt: Date.now() - 1 }
            : null,
        },
      ),
    );
    linearAnswers({
      body: {
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 86400,
        token_type: "Bearer",
        scope: "read",
      },
    });
    vi.mocked(kvSeams.kvSetDurable).mockRejectedValueOnce(
      new Error("Rotation write failed"),
    );
    await expect(linearCredential(saved.connectionId, "app")).rejects.toThrow(
      "Rotation write failed",
    );
    expect(linearGrant(saved.connectionId, "app")?.accessToken).toBe(
      "expired-access",
    );
  });

  it("removes an API-key connection locally without revoking a key the app did not create", async () => {
    const saved = await created();
    const fetcher = linearAnswers();
    await revokeLinearConnector(saved.connectionId);
    expect(deviceConnection(saved.connectionId)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

function replaceKey(
  id: string,
  options: Parameters<typeof configureLinearConnector>[1] = recoveryOptions,
) {
  return configureLinearConnector(
    { ...linearDraft(), key: "replacement-api-key" },
    options,
    id,
  );
}

async function keyFixture(pendingHook = false) {
  const provider = installLinearProvider();
  if (pendingHook)
    provider.onCreate = () =>
      vi
        .mocked(kvSeams.kvSetDurable)
        .mockRejectedValueOnce(new Error("Hook completion failed"));
  const configure = configureLinearConnector(linearDraft(), recoveryOptions);
  let id = "";
  if (pendingHook) {
    await configure.catch(() => undefined);
    id = Object.keys(readDeviceSecrets())[0] ?? "";
    if (!readDeviceSecrets()[id]?.linear_webhook_intent)
      throw new Error("Pending hook required");
  } else id = (await configure).connectionId;
  provider.onCreate = () => {};
  const actualFetch = linearApiSeams.fetch;
  const cleanupActors: string[] = [];
  const fixture = {
    provider,
    id,
    wrongWorkspace: false,
    oldInvalid: true,
    cleanupActors,
  };
  linearApiSeams.fetch = vi.fn(async (url, init) => {
    const token = new Headers(init?.headers).get("authorization") ?? "";
    if (token === "private-api-key" && fixture.oldInvalid)
      return recoveryResponse({}, 401);
    const query = recoveryRequest(init);
    if (
      query.includes("OpenSesameWebhooks") ||
      query.includes("OpenSesameDeleteWebhook")
    )
      fixture.cleanupActors.push(token);
    if (
      token === "replacement-api-key" &&
      query.includes("OpenSesameAccount") &&
      fixture.wrongWorkspace
    )
      return recoveryResponse({
        data: {
          ...linearAccount,
          organization: {
            id: "different-workspace",
            name: "Different",
            urlKey: "different",
          },
        },
      });
    return actualFetch(url, init);
  });
  return fixture;
}

describe("verified API-key replacement webhook cleanup", () => {
  it.each([false, true])(
    "replaces an invalid old key using the verified same-workspace key (pending=%s)",
    async (pendingHook) => {
      const fixture = await keyFixture(pendingHook);
      const connected = await replaceKey(fixture.id);
      expect(connected.status).toBe("active");
      expect(linearGrant(fixture.id, "app")?.accessToken).toBe(
        "replacement-api-key",
      );
      expect(fixture.cleanupActors).toEqual([
        "replacement-api-key",
        "replacement-api-key",
      ]);
      expect(fixture.provider.deleted).toEqual([fixture.provider.created[0]]);
      expect(fixture.provider.created).toHaveLength(2);
      expect(fixture.provider.hooks.size).toBe(1);
      expect(readLinearConnector(fixture.id)?.webhook?.id).toBe(
        fixture.provider.created[1],
      );
    },
  );

  it("never uses a new key from another workspace to clean up the original webhook", async () => {
    const fixture = await keyFixture();
    fixture.wrongWorkspace = true;
    await expect(replaceKey(fixture.id)).rejects.toMatchObject({
      code: "authorization",
    });
    expect(fixture.cleanupActors).toHaveLength(0);
    expect(linearGrant(fixture.id, "app")?.accessToken).toBe("private-api-key");
    expect(fixture.provider.deleted).toHaveLength(0);
    expect(fixture.provider.hooks.size).toBe(1);
  });

  it("uses a healthy original key to remove its subscription before moving to a different workspace", async () => {
    const fixture = await keyFixture();
    fixture.oldInvalid = false;
    fixture.wrongWorkspace = true;
    await replaceKey(fixture.id, { ...recoveryOptions, webhookEnabled: false });
    expect(fixture.cleanupActors).toEqual([
      "private-api-key",
      "private-api-key",
    ]);
    expect(fixture.provider.hooks.size).toBe(0);
    expect(readLinearConnector(fixture.id)?.app?.workspaceId).toBe(
      "different-workspace",
    );
    expect(deviceConnection(fixture.id)?.status).toBe("active");
  });
});

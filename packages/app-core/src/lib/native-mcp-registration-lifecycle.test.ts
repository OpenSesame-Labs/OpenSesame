import { describe, expect, it, vi } from "vitest";
import { kvSeams } from "./kv.js";
import { removeNativeConnectorWithCleanup } from "./native-connector-lifecycle.js";
import { NativePrivateSchema } from "./native-connector-schema.js";
import {
  readNativeConnector,
  updateNativeConnector,
} from "./native-connector-store.js";
import {
  beginNativeMcpAuthorization,
  finishNativeMcpAuthorization,
} from "./native-mcp-authorization.js";
import {
  installNativeMcpConnectorTests,
  mcpConnectorFixture,
} from "./native-mcp-connectors.test-support.js";
import { MCP_CLASSIFICATION } from "./native-mcp-profile.js";
import { requireNativeMcpRecord } from "./native-mcp-records.js";
import { retryRetainedNativeMcpRegistration } from "./native-mcp-registration.js";
import { nativeOAuthGuard } from "./native-oauth-session.js";

installNativeMcpConnectorTests();
async function authorize(id: string) {
  await beginNativeMcpAuthorization(id);
  const pending = requireNativeMcpRecord(id).privateState.pending.user;
  await finishNativeMcpAuthorization(
    `?native_state=${pending.state}&native_code=actual-provider-code`,
  );
}

describe("MCP registration lifecycle", () => {
  it("retains a DCR registration lacking management credentials after revoking a grant", async () => {
    const context = await mcpConnectorFixture();
    await authorize(context.id);
    await expect(
      removeNativeConnectorWithCleanup(context.id),
    ).rejects.toThrow();
    const record = requireNativeMcpRecord(context.id);
    expect(
      record.privateState.recovery.some(
        (entry) => entry.kind === "registration",
      ),
    ).toBe(true);
    expect(record.privateState.credentials.mcp_client).toBeTruthy();
  });
  it("revokes every token before deleting the DCR registration", async () => {
    const context = await mcpConnectorFixture({ management: true });
    await authorize(context.id);
    const initial = requireNativeMcpRecord(context.id);
    const grant = initial.privateState.grants.user;
    await updateNativeConnector(
      context.id,
      nativeOAuthGuard(initial),
      MCP_CLASSIFICATION,
      (current) => {
        current.privateState.recovery.push({
          id: "extra-token-revoke",
          kind: "revoke",
          providerId: grant.providerId,
          actor: grant.actor,
          fingerprint: grant.fingerprint,
          targetId: grant.targetId ?? grant.resource ?? grant.providerId,
          grant,
          credentials: {
            mcp_client: current.privateState.credentials.mcp_client,
          },
        });
        return current;
      },
    );
    const before = context.requests.length;
    expect(await removeNativeConnectorWithCleanup(context.id)).toBe(true);
    const cleanup = context.requests
      .slice(before)
      .filter(
        (request) => request.method === "POST" || request.method === "DELETE",
      );
    expect(
      cleanup.filter((request) => request.method === "POST").length,
    ).toBeGreaterThanOrEqual(2);
    expect(cleanup.at(-1)?.method).toBe("DELETE");
  });
  for (const { title, mode, deletes, options } of [
    {
      title: "forgets a CIMD-only client through the normal removal lifecycle",
      mode: "cimd",
      deletes: 0,
      options: {},
    },
    {
      title:
        "tracks a CIMD provider's live fallback to DCR and deletes that registration",
      mode: "dcr",
      deletes: 1,
      options: {
        management: true,
        liveMetadata: { client_id_metadata_document_supported: false },
      },
    },
  ]) {
    it(title, async () => {
      const context = await mcpConnectorFixture({
        providerId: "airtable",
        ...options,
      });
      await beginNativeMcpAuthorization(context.id);
      expect(
        requireNativeMcpRecord(context.id).privateState.credentials
          .mcp_registration_mode,
      ).toBe(mode);
      expect(await removeNativeConnectorWithCleanup(context.id)).toBe(true);
      expect(
        context.requests.filter((request) => request.method === "DELETE"),
      ).toHaveLength(deletes);
    });
  }
  it("retains a legacy client with unknown DCR provenance when deletion cannot be proved", async () => {
    const context = await mcpConnectorFixture();
    await beginNativeMcpAuthorization(context.id);
    const record = requireNativeMcpRecord(context.id);
    await updateNativeConnector(
      context.id,
      nativeOAuthGuard(record),
      MCP_CLASSIFICATION,
      (current) => {
        const { mcp_registration_mode: _removed, ...credentials } =
          current.privateState.credentials;
        current.privateState.credentials = credentials;
        return current;
      },
    );
    await expect(
      removeNativeConnectorWithCleanup(context.id),
    ).rejects.toThrow();
    const unresolved = requireNativeMcpRecord(context.id);
    expect(unresolved.privateState.credentials.mcp_client).toBeTruthy();
    expect(
      unresolved.privateState.recovery[0].credentials?.registration_mode,
    ).toBe("unknown");
  });
  it("forgets a sealed manual-only client through the removal lifecycle", async () => {
    const context = await mcpConnectorFixture({ providerId: "airtable" });
    await beginNativeMcpAuthorization(context.id);
    const record = requireNativeMcpRecord(context.id);
    await updateNativeConnector(
      context.id,
      nativeOAuthGuard(record),
      MCP_CLASSIFICATION,
      (current) => {
        current.privateState.credentials.mcp_registration_mode = "manual";
        return current;
      },
    );
    expect(await removeNativeConnectorWithCleanup(context.id)).toBe(true);
    expect(
      context.requests.filter((request) => request.method === "DELETE"),
    ).toHaveLength(0);
  });
});

/** The durable write rejects once, after the registration's record encoded. */
function failNextWrite(): void {
  vi.mocked(kvSeams.kvSetDurable).mockRejectedValueOnce(
    new Error("storage unavailable"),
  );
}
/** A transient write failure strands a minted registration in memory. */
async function strandedRegistration(management = false) {
  let fail = true;
  const context = await mcpConnectorFixture({
    management,
    onRegistration: () => {
      if (fail) failNextWrite();
      fail = false;
    },
  });
  await expect(beginNativeMcpAuthorization(context.id)).rejects.toMatchObject({
    code: "storage",
  });
  expect(requireNativeMcpRecord(context.id).privateState.recovery).toEqual([
    expect.objectContaining({ kind: "registration" }),
  ]);
  return context;
}
/** The sealed record refuses any copy of the registration it would carry. */
function refuseSealedRegistration() {
  const parse = NativePrivateSchema.parse;
  return vi.spyOn(NativePrivateSchema, "parse").mockImplementation((state) => {
    if (JSON.stringify(state).includes('"mcp_client"'))
      throw new Error("sealed slot rejected the record");
    return parse(state);
  });
}
function registrations(context: { requests: Request[] }): Request[] {
  return context.requests.filter(
    (request) => request.method === "POST" && request.url.endsWith("/register"),
  );
}

describe("a retained MCP registration that did not seal", () => {
  it("keeps the registration through repeated storage failures and seals the same one", async () => {
    const context = await strandedRegistration();
    failNextWrite();
    await expect(
      retryRetainedNativeMcpRegistration(context.id),
    ).rejects.toMatchObject({ code: "storage" });
    expect(
      requireNativeMcpRecord(context.id).privateState.recovery,
    ).toHaveLength(1);
    await retryRetainedNativeMcpRegistration(context.id);
    await beginNativeMcpAuthorization(context.id);
    expect(registrations(context)).toHaveLength(1);
    expect(readNativeConnector(context.id)?.status).toBe("authorizing");
  });

  it("deletes the stranded registration through its management receipt on removal", async () => {
    const context = await strandedRegistration(true);
    expect(await removeNativeConnectorWithCleanup(context.id)).toBe(true);
    const deletions = context.requests.filter(
      (request) => request.method === "DELETE",
    );
    expect(deletions).toHaveLength(1);
    expect(deletions[0]?.headers.get("authorization")).toBe(
      "Bearer private-management-token",
    );
    expect(registrations(context)).toHaveLength(1);
    expect(readNativeConnector(context.id)).toBeNull();
  });

  it("retains the obligation when a minted registration cannot be sealed", async () => {
    const context = await strandedRegistration();
    refuseSealedRegistration();
    await expect(
      retryRetainedNativeMcpRegistration(context.id),
    ).rejects.toMatchObject({ code: "metadata" });
    expect(
      requireNativeMcpRecord(context.id).privateState.recovery,
    ).toHaveLength(1);
    await expect(removeNativeConnectorWithCleanup(context.id)).rejects.toThrow(
      "Provider cleanup failed",
    );
    expect(
      requireNativeMcpRecord(context.id).privateState.recovery,
    ).toHaveLength(1);
    expect(readNativeConnector(context.id)).not.toBeNull();
  });
});

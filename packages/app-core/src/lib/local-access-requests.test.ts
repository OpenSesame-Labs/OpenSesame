import {
  b64urlToBytes,
  bytesToB64url,
  sha256Base64Url,
} from "@opensesame/sdk-browser";
import { mintVaultKey } from "@opensesame/vault-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listReceipts } from "./device-receipts.js";
import {
  type LocalAccessRequest,
  consumeLocalAccessRequest,
  createLocalAccessRequest,
  decideLocalAccessRequest,
  listLocalAccessRequests,
  removeSettledLocalAccessRequest,
  revokeLocalAccessRequest,
} from "./local-access-requests.js";
import { configureLocalApplication } from "./local-applications.js";
import { revokeLocalPasskey } from "./local-credentials.js";
import { localRequestFixture } from "./local-request.fixture.js";
import {
  localDecisionDigest,
  readLocalRequestRecords,
} from "./local-request-store.js";
import {
  type LocalSession,
  revokeLocalIdentitySession,
} from "./local-sessions.js";
import { vaultStore } from "./vault/store.js";
import { readFile, unlockTomb, vfsSeams, writeFile } from "./vfs.js";

let tomb: string;
let personId: string;
let applicationId: string;
let organizationId: string;
let session: LocalSession;
let device: Awaited<ReturnType<typeof localRequestFixture>>["device"];
function registration() {
  return {
    applicationId,
    organizationId,
    redirectUris: ["https://rp.example.test/callback"],
    scopes: ["openid"],
  };
}
function createRequest() {
  return createLocalAccessRequest(tomb, session, {
    applicationId,
    redirectUri: "https://rp.example.test/callback",
    scopes: ["openid"],
    reason: "Sign in to the test application",
  });
}

function decide(request: LocalAccessRequest, decision: "approve" | "deny") {
  return decideLocalAccessRequest(tomb, {
    ...request,
    principalId: personId,
    decision,
  });
}

beforeEach(async () => {
  ({ tomb, personId, applicationId, organizationId, session, device } =
    await localRequestFixture());
});
afterEach(() => {
  vaultStore.lock();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("persists a real request, verifies bound consent, and consumes its effect once", async () => {
  const pending = await createRequest();
  expect((await listLocalAccessRequests(tomb))[0]).toEqual(pending);
  const approved = await decide(pending, "approve");
  expect(approved.status).toBe("approved");
  expect(JSON.stringify(approved)).not.toContain("publicKeyB64");
  const effect = vi.fn(async () => "completed");
  const results = await Promise.allSettled([
    consumeLocalAccessRequest(tomb, session, approved, effect),
    consumeLocalAccessRequest(tomb, session, approved, effect),
  ]);
  expect(
    results.filter((result) => result.status === "fulfilled"),
  ).toHaveLength(1);
  expect(effect).toHaveBeenCalledOnce();
  expect((await readLocalRequestRecords(tomb))[0]?.status).toBe("consumed");
});

it("denial is terminal and never invokes an effect", async () => {
  const pending = await createRequest();
  const denied = await decide(pending, "deny");
  const effect = vi.fn(async () => undefined);
  await expect(
    consumeLocalAccessRequest(tomb, session, denied, effect),
  ).rejects.toThrow();
  await expect(decide(denied, "approve")).rejects.toThrow();
  expect(effect).not.toHaveBeenCalled();
  await removeSettledLocalAccessRequest(tomb, denied);
  expect(await listLocalAccessRequests(tomb)).toEqual([]);
});

it("rejects stale/swapped request references before opening the authenticator", async () => {
  const first = await createRequest();
  const second = await createRequest();
  const get = vi.spyOn(device, "get");
  await expect(
    decideLocalAccessRequest(tomb, {
      ...first,
      requestDigest: second.requestDigest,
      principalId: personId,
      decision: "approve",
    }),
  ).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
  await expect(removeSettledLocalAccessRequest(tomb, first)).rejects.toThrow();
});

it("rejects a forged requester session and cross-vault references", async () => {
  const approved = await decide(await createRequest(), "approve");
  await expect(
    consumeLocalAccessRequest(
      tomb,
      { ...session },
      approved,
      async () => undefined,
    ),
  ).rejects.toThrow();
  const other = `other-${crypto.randomUUID()}`;
  unlockTomb(other, (await mintVaultKey()).vaultKey);
  await expect(revokeLocalAccessRequest(other, approved)).rejects.toThrow();
});

it.each(["key", "policy"] as const)(
  "refuses a changed %s before consumption",
  async (fault) => {
    const approved = await decide(await createRequest(), "approve");
    const effect = vi.fn(async () => undefined);
    if (fault === "policy")
      await configureLocalApplication(tomb, 1, applicationId, registration());
    else {
      const key = (await readLocalRequestRecords(tomb))[0]?.approval;
      if (!key) throw new Error("Missing approval key");
      await revokeLocalPasskey(tomb, personId, key.credentialId);
    }
    await expect(
      consumeLocalAccessRequest(tomb, session, approved, effect),
    ).rejects.toThrow();
    expect(effect).not.toHaveBeenCalled();
  },
);

it("withdrawal wins while the approver is touching the authenticator", async () => {
  const pending = await createRequest();
  const get = device.get.bind(device);
  vi.spyOn(device, "get").mockImplementation(async (options) => {
    const response = await get(options);
    await revokeLocalAccessRequest(tomb, pending);
    return response;
  });
  await expect(decide(pending, "approve")).rejects.toThrow();
  expect((await listLocalAccessRequests(tomb))[0]?.status).toBe("revoked");
});

it("revoking the requester session prevents an approved effect", async () => {
  const approved = await decide(await createRequest(), "approve");
  await revokeLocalIdentitySession(tomb, session.id);
  const effect = vi.fn(async () => undefined);
  await expect(
    consumeLocalAccessRequest(tomb, session, approved, effect),
  ).rejects.toThrow();
  expect(effect).not.toHaveBeenCalled();
});

it("an owner cannot request a scope that its application policy denies", async () => {
  await configureLocalApplication(tomb, 1, applicationId, {
    ...registration(),
    scopeRoles: [{ scope: "openid", roles: [] }],
  });
  await expect(createRequest()).rejects.toThrow();
  expect(await listLocalAccessRequests(tomb)).toEqual([]);
});

it("concurrent approvers cannot settle the same version twice", async () => {
  const pending = await createRequest();
  const results = await Promise.allSettled([
    decide(pending, "approve"),
    decide(pending, "deny"),
  ]);
  expect(
    results.filter((result) => result.status === "fulfilled"),
  ).toHaveLength(1);
  expect(["approved", "denied"]).toContain(
    (await listLocalAccessRequests(tomb))[0]?.status,
  );
});

it("retains consumed state after an effect fails instead of replaying it", async () => {
  const approved = await decide(await createRequest(), "approve");
  await expect(
    consumeLocalAccessRequest(tomb, session, approved, async () => {
      throw new Error("Effect failed");
    }),
  ).rejects.toThrow("Effect failed");
  expect((await listLocalAccessRequests(tomb))[0]?.status).toBe("consumed");
  await expect(
    consumeLocalAccessRequest(tomb, session, approved, async () => undefined),
  ).rejects.toThrow();
});

it("fails before effects on storage error and refuses corrupted bindings", async () => {
  const approved = await decide(await createRequest(), "approve");
  const effect = vi.fn(async () => undefined);
  const write = vi
    .spyOn(vfsSeams, "writeRaw")
    .mockRejectedValueOnce(new Error("Disk failed"));
  await expect(
    consumeLocalAccessRequest(tomb, session, approved, effect),
  ).rejects.toThrow();
  expect(effect).not.toHaveBeenCalled();
  write.mockRestore();
  const contents = new TextDecoder().decode(
    await readFile(tomb, "config/identity-requests"),
  );
  await writeFile(
    tomb,
    "config/identity-requests",
    new TextEncoder().encode(
      contents.replace("Sign in to the test application", "Altered request"),
    ),
  );
  await expect(listLocalAccessRequests(tomb)).rejects.toThrow(
    "binding is invalid",
  );
});

it("projects expiry and permits deleting expired history without approval", async () => {
  const pending = await createRequest();
  vi.spyOn(Date, "now").mockReturnValue(pending.expiresAt);
  const expired = (await listLocalAccessRequests(tomb))[0];
  expect(expired.status).toBe("expired");
  await expect(decide(expired, "approve")).rejects.toThrow();
  await removeSettledLocalAccessRequest(tomb, expired);
  expect(await listLocalAccessRequests(tomb)).toEqual([]);
});

it("approval opens a fresh authenticator ceremony bound to the decision digest", async () => {
  const pending = await createRequest();
  const row = (await readLocalRequestRecords(tomb))[0];
  if (!row) throw new Error("Missing pending request");
  const decisionDigest = await localDecisionDigest(row, personId, "approve");
  const random = vi.spyOn(crypto, "getRandomValues");
  const get = vi.spyOn(device, "get");
  await decide(pending, "approve");
  expect(get).toHaveBeenCalledOnce();
  const nonce = random.mock.calls[0]?.[0];
  if (!nonce) throw new Error("Missing ceremony nonce");
  const expected = await sha256Base64Url(
    JSON.stringify([
      "opensesame:local-approval:v1",
      bytesToB64url(
        new Uint8Array(nonce.buffer, nonce.byteOffset, nonce.byteLength),
      ),
      decisionDigest,
    ]),
  );
  expect(get.mock.calls[0]?.[0].publicKey?.challenge).toEqual(
    b64urlToBytes(expected),
  );
});

it("a live requester session cannot approve without the authenticator", async () => {
  const pending = await createRequest();
  vi.spyOn(device, "get").mockRejectedValue(
    new Error("no authenticator present"),
  );
  await expect(decide(pending, "approve")).rejects.toThrow();
  expect((await listLocalAccessRequests(tomb))[0]?.status).toBe("pending");
});

it("completes create, approval, and consumption with no Identity or Host backend", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const approved = await decide(await createRequest(), "approve");
  const effect = vi.fn(async () => "done");
  const result = await consumeLocalAccessRequest(
    tomb,
    session,
    approved,
    effect,
  );
  expect(result).toBe("done");
  expect(effect).toHaveBeenCalledOnce();
  expect(fetchSpy).not.toHaveBeenCalled();
});

/**
 * What the request ceremony writes to the receipts (ADR 0162): one line for a
 * request raised, approved, denied or withdrawn, ids only, and none for a
 * decision that was refused.
 */

it("writes a receipt for a request raised, approved, denied and withdrawn, and for no decision that was refused", async () => {
  const kinds = async () =>
    (await listReceipts(tomb, 20)).map((row) => row.eventType);
  const first = await createRequest();
  expect(await kinds()).toEqual(["access.request.created"]);
  const approved = await decide(first, "approve");
  await revokeLocalAccessRequest(tomb, approved);
  const second = await createRequest();
  await decide(second, "deny");
  const [denied, , withdrawn, approvedReceipt, created] = await listReceipts(
    tomb,
    20,
  );
  expect(await kinds()).toEqual([
    "access.request.denied",
    "access.request.created",
    "access.request.withdrawn",
    "access.request.approved",
    "access.request.created",
  ]);
  expect(denied?.outcome).toBe("denied");
  expect(withdrawn?.outcome).toBe("succeeded");
  // The approver is named; the request and its requester are ids.
  expect(approvedReceipt?.metadata).toMatchObject({
    authReqId: first.id,
    subject: personId,
    actor: personId,
    organizationId,
    targetType: "application",
    targetId: applicationId,
  });
  expect(created?.metadata).not.toHaveProperty("actor");
  // Nothing a request holds beyond ids reaches the trail.
  const text = JSON.stringify(await listReceipts(tomb, 20));
  for (const content of [
    first.reason,
    first.redirectUri,
    first.requestDigest,
    "openid",
  ])
    expect(text).not.toContain(content);
  // A decision that was refused is not a receipt.
  await expect(decide(second, "approve")).rejects.toThrow();
  expect((await listReceipts(tomb, 20)).length).toBe(5);
});

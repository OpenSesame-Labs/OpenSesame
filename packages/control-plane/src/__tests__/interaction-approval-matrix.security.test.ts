import { randomBytes } from "node:crypto";
import { ConflictError } from "@opensesame/database";
import { type JsonObject, resolveInteractionRef } from "@opensesame/os-domain";
import { beforeEach, describe, expect, it } from "vitest";
import { resetInteractionLinkBudget } from "../routes/interaction-handoff.js";
import { verifyInteractionBinding } from "../routes/subject-adapters.js";
import {
  FACTORY_DELEGATION as DELEGATION,
  type FactoryPlane as Plane,
  factoryPlane as plane,
} from "./interaction-factory-helpers.js";
import {
  assertionFor,
  beginInteractionActivation,
  completeInteractionActivation,
  enrolPasskey,
} from "./interaction-webauthn-fixture.js";
import { auth, provisional } from "./organization-tenant-fixture.js";
import { seedRaiseSubject } from "./seed-ceremony-subject.js";

const principal = (cp: Plane) => provisional(cp.app);

async function inboxRefOf(cp: Plane, who: { accessToken: string }) {
  const res = await cp.app.request("/v1/authorization-requests/inbox-ref", {
    headers: auth(who.accessToken),
  });
  expect(res.status).toBe(200);
  const inbox: { approverRef: string } = await res.json();
  return inbox.approverRef;
}

function post(token: string, body: JsonObject) {
  return {
    method: "POST",
    headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

let seq = 0;
async function matrix(cp = plane(), prefix = "matrix") {
  const approver = await principal(cp);
  const requester = await principal(cp);
  const approverRef = await inboxRefOf(cp, approver);
  const token = approver.accessToken;

  function raise(overrides: JsonObject = {}, owner = requester) {
    seedRaiseSubject(cp, owner.principalId, overrides);
    return cp.app.request("/v1/interactions", {
      method: "POST",
      headers: {
        ...auth(owner.accessToken),
        "content-type": "application/json",
        "idempotency-key": `${prefix}-${++seq}`,
      },
      body: JSON.stringify({
        kind: "device_authorization",
        subject: { kind: "device_authorization", subjectId: "dev-session-77" },
        approverRef,
        authorizationDetails: [DELEGATION],
        ttlSeconds: 300,
        ...overrides,
      }),
    });
  }

  async function create(overrides?: JsonObject) {
    const response = await raise(overrides);
    expect(response.status).toBe(201);
    const created: { ref: string; requestDigest: string } =
      await response.json();
    const id = resolveInteractionRef(created.ref, cp.ctx.config.claimPepper);
    return { ...created, id: id ?? "" };
  }
  const view = (ref: string) =>
    cp.app.request(`/v1/interactions/${ref}`, { headers: auth(token) });
  return { cp, approver, requester, raise, create, view };
}

async function begin(cp: Plane) {
  const { approver, create, view } = await matrix(cp);
  const { ref, requestDigest } = await create();
  await view(ref);
  const token = approver.accessToken;
  const credentialId = await enrolPasskey(cp, approver.principalId);
  const begun = await beginInteractionActivation(cp, token, ref, requestDigest);
  expect(begun.status).toBe(201);
  const { activationId, challenge } = begun;
  const assertion = () => assertionFor(challenge, credentialId);
  const complete = (proof = assertion()) =>
    completeInteractionActivation(cp, token, ref, activationId, proof);
  const approve = () =>
    cp.app.request(
      `/v1/interactions/${ref}/approve`,
      post(token, { requestDigest, activationId }),
    );
  return { ref, token, assertion, complete, approve };
}

beforeEach(resetInteractionLinkBudget);

describe("interaction approval matrix (ADR 0125)", () => {
  it("T-04: a webauthn approval records mechanism webauthn on the audit row", async () => {
    const cp = plane();
    const { complete, approve } = await begin(cp);
    expect((await complete()).status).toBe(200);
    expect((await approve()).status).toBe(200);
    const events = await cp.ctx.repos.auditEvents.list({ limit: 500 });
    const row = events.find((e) => e.eventType === "interaction.approved");
    expect(row?.metadata?.mechanism).toBe("webauthn");
  });

  it("T-08: revoke during a minted activation refuses complete and approve", async () => {
    const cp = plane();
    const { ref, token, complete, approve } = await begin(cp);
    const revoked = await cp.app.request(`/v1/interactions/${ref}/revoke`, {
      method: "POST",
      headers: auth(token),
    });
    expect(revoked.status).toBe(200);
    expect((await complete()).status).toBeGreaterThanOrEqual(400);
    expect((await approve()).status).toBeGreaterThanOrEqual(400);
  });

  it("T-09: a fabricated authorization_request subject is 404", async () => {
    const { raise } = await matrix();
    const kind = "authorization_request";
    const subject = { kind, subjectId: "areq_does_not_exist" };
    const res = await raise({ kind, subject });
    expect(res.status).toBe(404);
  });

  it("T-10: envelope kind and subject kind mismatch is 400+", async () => {
    const { raise } = await matrix();
    const res = await raise({ kind: "transaction_authorization" });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("T-16: verifyInteractionBinding refuses a resourceRef swap", async () => {
    const { cp, create } = await matrix();
    const { id } = await create();
    const row = await cp.ctx.repos.interactions.getById(id);
    if (!row?.requestDigest) throw new Error("missing interaction");
    const approved = {
      ...row,
      status: "approved" as const,
      approvalProof: {
        mechanism: "webauthn" as const,
        boundDigest: row.requestDigest,
        assurance: "phishing_resistant" as const,
        verifiedAt: cp.ctx.clock(),
      },
    };
    expect(verifyInteractionBinding(cp.ctx, approved).ok).toBe(true);
    expect(
      verifyInteractionBinding(cp.ctx, {
        ...approved,
        resourceRef: "res_swapped",
      }),
    ).toEqual({ ok: false, reason: "digest_recompute_mismatch" });
  });

  it("T-38: committing an expired reservation lease throws", async () => {
    const { cp, create } = await matrix();
    const { id, requestDigest } = await create();
    const reservations = cp.ctx.repos.executionReservations;
    const held = await reservations.acquire({
      id: `xrsv_${randomBytes(12).toString("base64url")}`,
      interactionId: id,
      requestDigest,
      holderRef: "t-38",
      leaseExpiresAt: new Date(Date.now() - 1000),
    });
    await expect(
      reservations.commit(held.id, held.fencingToken, new Date()),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("T-44: a forged assertion fails the factory-wired verifier", async () => {
    const cp = plane();
    expect(cp.ctx.hostAuthorizationPasskeys).not.toBe(cp.ctx.passkeys);
    const { assertion, complete } = await begin(cp);
    const forged = assertion();
    forged.signature = Buffer.from("forged-not-a-webauthn-signature").toString(
      "base64url",
    );
    const completed = await complete(forged);
    expect(completed.status).toBe(401);
    expect(await completed.json()).toEqual({
      error: "activation_verification_failed",
    });
  });
});

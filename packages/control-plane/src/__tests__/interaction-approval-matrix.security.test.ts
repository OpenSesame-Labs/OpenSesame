import { randomBytes } from "node:crypto";
import { ConflictError } from "@opensesame/database";
import {
  type JsonObject,
  overlapCast,
  resolveInteractionRef,
} from "@opensesame/os-domain";
import { beforeEach, describe, expect, it } from "vitest";
import { createControlPlane } from "../create-app.js";
import { resetInteractionLinkBudget } from "../routes/interaction-handoff.js";
import { verifyInteractionBinding } from "../routes/subject-adapters.js";
import {
  assertionFor,
  beginInteractionActivation,
  completeInteractionActivation,
  enrolPasskey,
} from "./interaction-webauthn-fixture.js";
import { seedRaiseSubject } from "./seed-ceremony-subject.js";

type Plane = ReturnType<typeof createControlPlane>;

function plane(): Plane {
  resetInteractionLinkBudget();
  return createControlPlane({
    config: {
      port: 0,
      publicUrl: "http://127.0.0.1:8788",
      issuer: "http://127.0.0.1:8788",
    },
  });
}

async function principal(cp: Plane) {
  const res = await cp.app.request("/v1/principals/provisional", {
    method: "POST",
  });
  expect(res.status).toBe(201);
  const result: { accessToken: string; principalId: string } = overlapCast(
    await res.json(),
  );
  return result;
}

async function inboxRefOf(cp: Plane, who: { accessToken: string }) {
  const res = await cp.app.request("/v1/authorization-requests/inbox-ref", {
    headers: { authorization: `Bearer ${who.accessToken}` },
  });
  expect(res.status).toBe(200);
  const inbox: { approverRef: string } = overlapCast(await res.json());
  return inbox.approverRef;
}

const DELEGATION = {
  type: "connection_delegation",
  actions: ["repository.read"],
  locations: ["repo:acme/catalog"],
};

let seq = 0;
async function raise(
  cp: Plane,
  requester: { accessToken: string; principalId: string },
  approverRef: string,
  overrides: JsonObject = {},
) {
  seedRaiseSubject(cp, requester.principalId, overrides);
  return cp.app.request("/v1/interactions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${requester.accessToken}`,
      "content-type": "application/json",
      "idempotency-key": `matrix-${++seq}`,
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

async function create(cp: Plane) {
  const approver = await principal(cp);
  const requester = await principal(cp);
  const created: { ref: string; requestDigest: string } = overlapCast(
    await (await raise(cp, requester, await inboxRefOf(cp, approver))).json(),
  );
  return { approver, created };
}
async function open(cp: Plane) {
  const { approver, created } = await create(cp);
  await cp.app.request(`/v1/interactions/${created.ref}`, {
    headers: { authorization: `Bearer ${approver.accessToken}` },
  });
  function approve(activationId: string) {
    return cp.app.request(`/v1/interactions/${created.ref}/approve`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${approver.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        requestDigest: created.requestDigest,
        activationId,
      }),
    });
  }
  return { approver, created, approve };
}
beforeEach(() => {
  resetInteractionLinkBudget();
});

describe("interaction approval matrix (ADR 0125)", () => {
  it("T-04: a webauthn approval records mechanism webauthn on the audit row", async () => {
    const cp = plane();
    const { approver, created, approve } = await open(cp);
    const credentialId = await enrolPasskey(cp, approver.principalId);
    const begun = await beginInteractionActivation(
      cp,
      approver.accessToken,
      created.ref,
      created.requestDigest,
    );
    expect(begun.status).toBe(201);
    const completed = await completeInteractionActivation(
      cp,
      approver.accessToken,
      created.ref,
      begun.activationId,
      assertionFor(begun.challenge, credentialId),
    );
    expect(completed.status).toBe(200);
    const approved = await approve(begun.activationId);
    expect(approved.status).toBe(200);
    const events = await cp.ctx.repos.auditEvents.list({ limit: 500 });
    const row = events.find((e) => e.eventType === "interaction.approved");
    expect(row?.metadata?.mechanism).toBe("webauthn");
  });

  it("T-08: revoke during a minted activation refuses complete and approve", async () => {
    const cp = plane();
    const { approver, created, approve } = await open(cp);
    const credentialId = await enrolPasskey(cp, approver.principalId);
    const begun = await beginInteractionActivation(
      cp,
      approver.accessToken,
      created.ref,
      created.requestDigest,
    );
    expect(begun.status).toBe(201);
    expect(
      (
        await cp.app.request(`/v1/interactions/${created.ref}/revoke`, {
          method: "POST",
          headers: { authorization: `Bearer ${approver.accessToken}` },
        })
      ).status,
    ).toBe(200);
    const completed = await completeInteractionActivation(
      cp,
      approver.accessToken,
      created.ref,
      begun.activationId,
      assertionFor(begun.challenge, credentialId),
    );
    expect(completed.status).toBeGreaterThanOrEqual(400);
    const approved = await approve(begun.activationId);
    expect(approved.status).toBeGreaterThanOrEqual(400);
  });

  it("T-09: a fabricated authorization_request subject is 404", async () => {
    const cp = plane();
    const approver = await principal(cp);
    const requester = await principal(cp);
    const res = await raise(cp, requester, await inboxRefOf(cp, approver), {
      kind: "authorization_request",
      subject: {
        kind: "authorization_request",
        subjectId: "areq_does_not_exist",
      },
    });
    expect(res.status).toBe(404);
  });

  it("T-10: envelope kind and subject kind mismatch is 400+", async () => {
    const cp = plane();
    const approver = await principal(cp);
    const requester = await principal(cp);
    const res = await raise(cp, requester, await inboxRefOf(cp, approver), {
      kind: "transaction_authorization",
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("T-16: verifyInteractionBinding refuses a resourceRef swap", async () => {
    const cp = plane();
    const { created } = await create(cp);
    const id = resolveInteractionRef(created.ref, cp.ctx.config.claimPepper);
    const row = await cp.ctx.repos.interactions.getById(id ?? "");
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
    const cp = plane();
    const { created } = await create(cp);
    const id = resolveInteractionRef(created.ref, cp.ctx.config.claimPepper);
    const held = await cp.ctx.repos.executionReservations.acquire({
      id: `xrsv_${randomBytes(12).toString("base64url")}`,
      interactionId: id ?? "",
      requestDigest: created.requestDigest,
      holderRef: "t-38",
      leaseExpiresAt: new Date(Date.now() - 1000),
    });
    await expect(
      cp.ctx.repos.executionReservations.commit(
        held.id,
        held.fencingToken,
        new Date(),
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("T-44: a forged assertion fails the factory-wired verifier", async () => {
    const cp = plane();
    expect(cp.ctx.hostAuthorizationPasskeys).not.toBe(cp.ctx.passkeys);
    const { approver, created } = await open(cp);
    const credentialId = await enrolPasskey(cp, approver.principalId);
    const begun = await beginInteractionActivation(
      cp,
      approver.accessToken,
      created.ref,
      created.requestDigest,
    );
    expect(begun.status).toBe(201);
    const forged = assertionFor(begun.challenge, credentialId);
    forged.signature = Buffer.from("forged-not-a-webauthn-signature").toString(
      "base64url",
    );
    const completed = await completeInteractionActivation(
      cp,
      approver.accessToken,
      created.ref,
      begun.activationId,
      forged,
    );
    expect(completed.status).toBe(401);
    expect(await completed.json()).toEqual({
      error: "activation_verification_failed",
    });
  });
});

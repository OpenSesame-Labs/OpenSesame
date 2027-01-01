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
  activateInteraction,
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

type Interaction = { ref: string; requestDigest: string };
let seq = 0;
async function matrix(cp = plane(), prefix = "matrix") {
  const approver = await principal(cp);
  const requester = await principal(cp);
  let approverRef: string | undefined;
  const token = approver.accessToken;

  async function raise(overrides: JsonObject = {}, owner = requester) {
    approverRef ??= await inboxRefOf(cp, approver);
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
    const created: Interaction = await response.json();
    const id = resolveInteractionRef(created.ref, cp.ctx.config.claimPepper);
    return { ...created, id: id ?? "" };
  }
  const view = (ref: string) =>
    cp.app.request(`/v1/interactions/${ref}`, { headers: auth(token) });
  async function activate({ ref, requestDigest }: Interaction) {
    const credential = await enrolPasskey(cp, approver.principalId);
    return activateInteraction(cp, token, ref, requestDigest, credential);
  }
  function approve(
    { ref, requestDigest }: Interaction,
    actor = approver,
    activationId?: string,
  ) {
    return cp.app.request(
      `/v1/interactions/${ref}/approve`,
      post(actor.accessToken, { requestDigest, activationId }),
    );
  }
  return { cp, approver, requester, raise, create, view, activate, approve };
}

async function begin(cp: Plane) {
  const { approver, create, view, approve } = await matrix(cp);
  const created = await create();
  const { ref, requestDigest } = created;
  await view(ref);
  const token = approver.accessToken;
  const credentialId = await enrolPasskey(cp, approver.principalId);
  const begun = await beginInteractionActivation(cp, token, ref, requestDigest);
  expect(begun.status).toBe(201);
  const { activationId, challenge } = begun;
  const assertion = () => assertionFor(challenge, credentialId);
  const complete = (proof = assertion()) =>
    completeInteractionActivation(cp, token, ref, activationId, proof);
  return {
    ref,
    token,
    assertion,
    complete,
    approve: () => approve(created, approver, activationId),
  };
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

describe("interaction approval matrix rest (ADR 0125)", () => {
  const setup = () => matrix(plane(), "matrix-rest");
  it("T-06: the requester cannot approve with the approver's digest", async () => {
    const { requester, create, approve } = await setup();
    const approved = await approve(await create(), requester);
    expect(approved.status).toBeGreaterThanOrEqual(400);
  });

  it("T-05: an activation for A cannot approve B", async () => {
    const { approver, create, view, activate, approve } = await setup();
    const a = await create();
    const subject = {
      kind: "device_authorization",
      subjectId: "dev-session-b",
    };
    const b = await create({ subject });
    await view(a.ref);
    await view(b.ref);
    const activationId = await activate(a);
    const approved = await approve(b, approver, activationId);
    expect(approved.status).toBeGreaterThanOrEqual(400);
  });

  it("T-09: another principal cannot squat a live device subject", async () => {
    const { cp, raise } = await setup();
    const squatter = await principal(cp);
    expect((await raise()).status).toBe(201);
    expect((await raise({}, squatter)).status).toBe(404);
  });

  it("T-11: GET during a live activation does not consume the proof", async () => {
    const { create, view, activate } = await setup();
    const created = await create();
    await view(created.ref);
    await activate(created);
    const preview = await view(created.ref);
    expect(preview.status).toBe(200);
    const { status } = await preview.json();
    expect(status).not.toBe("consumed");
    expect(status).not.toBe("approved");
  });

  it("T-23: a stranger cannot deny another user's interaction", async () => {
    const { cp, create } = await setup();
    const stranger = await principal(cp);
    const { ref } = await create();
    const denied = await cp.app.request(
      `/v1/interactions/${ref}/deny`,
      post(stranger.accessToken, {}),
    );
    expect(denied.status).toBeGreaterThanOrEqual(400);
  });

  it("T-40: a session_reauth proof cannot consume a high-risk kind", async () => {
    const { cp, requester, create } = await setup();
    const kind = "transaction_authorization";
    const subject = { kind, subjectId: "txn-legacy" };
    const { id, ref, requestDigest } = await create({ kind, subject });
    const row = await cp.ctx.repos.interactions.getById(id);
    if (!row?.approverPrincipalId) throw new Error("missing row");
    const now = cp.ctx.clock();
    await cp.ctx.repos.interactions.updateWithVersion(row.id, row.version, {
      status: "approved",
      approverPrincipalId: row.approverPrincipalId,
      approvalProof: {
        mechanism: "session_reauth",
        boundDigest: requestDigest,
        assurance: "provisional",
        verifiedAt: now,
      },
      decidedAt: now,
    });
    const spent = await cp.app.request(`/v1/interactions/${ref}/consume`, {
      method: "POST",
      headers: auth(requester.accessToken),
    });
    expect(spent.status).toBeGreaterThanOrEqual(400);
    expect(
      cp.ctx.stores.ceremonySubjects.getTransaction("txn-legacy")?.state,
    ).toBe("pending");
  });

  it("T-42: an unknown subject kind is refused, not stub-succeeded", async () => {
    const { raise } = await matrix(plane(), "matrix-unknown");
    const kind = "not_a_kind";
    const res = await raise({ kind, subject: { kind, subjectId: "x" } });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).not.toBe(201);
  });
});

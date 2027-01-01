/**
 * The authorization-request review Pages' `/approve` screen runs
 * (`apps/pages/src/modules/identity.ceremonies/ApproveScreen.tsx`): the order
 * of the ceremony, what never goes on the wire, and the endings.
 */
import { describe, expect, it } from "vitest";
import {
  DIGEST,
  POLICY,
  REQUEST,
  REQUIREMENT,
  SECRET_CODE,
  challenge,
  confirmed,
  json,
  reviewHarness,
} from "./approval-review.fixture.js";
import type { ApprovalStep } from "./approval-review.js";
import { InteractionStepUpError } from "./interaction-approval.js";

const APPROVE = { confirmed: true, comparison: SECRET_CODE };
const PATH = "/v1/authorization-requests/areq_1";
type Options = Parameters<typeof reviewHarness>[0];

async function loaded(options: Options = {}, ...answers: Response[]) {
  const h = reviewHarness(options);
  h.seedLoad();
  h.answer(...answers);
  expect((await h.review.load())?.phase.kind).toBe("review");
  return h;
}

const readyToSettle = (status: "approved" | "denied" = "approved") =>
  loaded({}, challenge(), confirmed(), json({ ...REQUEST, status }));

function ended(step: ApprovalStep | null, words?: RegExp) {
  const ending = { kind: "ended" };
  expect(step?.phase).toMatchObject({ kind: "done", ending });
  if (words)
    expect(step?.phase.kind === "done" && step.phase.ending.words).toMatch(
      words,
    );
}

describe("approval review — the ceremony", () => {
  it("runs activation, then complete, then settle, and settles with the activation id", async () => {
    const h = await readyToSettle();
    const step = await h.review.approve(APPROVE);
    const ending = { kind: "approved" };
    expect(step?.phase).toMatchObject({ kind: "done", ending });
    expect(h.paths()).toEqual([
      PATH,
      `${PATH}/requirement`,
      `${PATH}/activation`,
      `${PATH}/activation/complete`,
      `${PATH}/approve`,
    ]);
    expect(h.assert).toHaveBeenCalledExactlyOnceWith({
      challenge: "Y2hhbGxlbmdl",
      userVerification: "required",
    });
    expect(h.body(2)).toEqual({ decision: "approved", requestDigest: DIGEST });
    expect(h.body(3)).toMatchObject({
      activationId: "act_9",
      signature: "c2ln",
    });
    expect(h.body(4)).toEqual({
      requestDigest: DIGEST,
      activationId: "act_9",
      comparisonValue: SECRET_CODE,
    });
  });

  it("binds a denial's activation to the deny verb", async () => {
    const h = await readyToSettle("denied");
    const step = await h.review.deny({ comparison: SECRET_CODE });
    expect(step?.phase).toMatchObject({ ending: { kind: "denied" } });
    expect(h.body(2)).toEqual({ decision: "denied", requestDigest: DIGEST });
    expect(h.paths().at(-1)).toBe(`${PATH}/deny`);
  });

  it("settles a request that needs nothing extra with the digest alone", async () => {
    const requirement = {
      riskClass: "low",
      policyDigest: POLICY,
      requireTransactionBoundActivation: false,
      requireComparison: false,
      required: ["subject_kind:human"],
      maximumApprovalAgeSeconds: 900,
    };
    const response = json({ ...REQUEST, status: "approved" });
    const h = await loaded({ requirement }, response);
    await h.review.approve({ confirmed: true });
    expect(h.assert).not.toHaveBeenCalled();
    expect(h.body(2)).toEqual({ requestDigest: DIGEST });
  });

  it("never settles when the authenticator is unreachable", async () => {
    const h = await loaded({ authenticator: false });
    const step = await h.review.approve(APPROVE);
    expect(step?.message).toMatch(/credential API is missing/);
    expect(step?.message).toMatch(/Nothing has been approved/);
    expect(h.paths()).toHaveLength(2);
  });

  it.each([
    [
      "requires the explicit confirmation before the passkey step",
      { comparison: SECRET_CODE },
      /Confirm that you have read/,
    ],
    [
      "asks for the six-digit code before any call",
      { confirmed: true, comparison: "12a" },
      /Type the six-digit code/,
    ],
  ] as const)("%s", async (_, input, words) => {
    const h = await loaded();
    const step = await h.review.approve(input);
    expect(step?.message).toMatch(words);
    expect(step?.phase.kind).toBe("review");
    expect(h.paths()).toHaveLength(2);
    expect(h.assert).not.toHaveBeenCalled();
  });

  it("refuses a challenge minted under another policy before any passkey", async () => {
    const h = await loaded({}, challenge({ policyDigest: "a-laxer-policy" }));
    const step = await h.review.approve(APPROVE);
    expect(h.assert).not.toHaveBeenCalled();
    ended(step);
    expect(h.paths().some((path) => path.endsWith("/approve"))).toBe(false);
  });

  it("refuses an activation the authority confirms under another id", async () => {
    const h = await loaded({}, challenge(), confirmed("act_someone_elses"));
    const step = await h.review.approve(APPROVE);
    expect(step?.phase.kind).toBe("review");
    expect(step?.message).toMatch(/passkey touch was not accepted/);
    expect(h.paths().some((path) => path.endsWith("/approve"))).toBe(false);
  });

  it("stays on the review when the passkey sheet is dismissed", async () => {
    const h = await loaded({}, challenge());
    h.assert.mockRejectedValueOnce(new InteractionStepUpError("cancelled"));
    const step = await h.review.approve(APPROVE);
    expect(step?.phase.kind).toBe("review");
    expect(step?.message).toMatch(/Passkey cancelled/);
    expect(h.paths()).toHaveLength(3);
  });

  it("ignores a second decision while one is in flight", async () => {
    const h = await readyToSettle();
    const [first, second] = await Promise.all([
      h.review.approve(APPROVE),
      h.review.approve(APPROVE),
    ]);
    expect(first?.phase.kind).toBe("done");
    expect(second).toBeNull();
    expect(h.assert).toHaveBeenCalledTimes(1);
  });
});

describe("approval review — report", () => {
  it("reports with the digest shown, and leaves nothing settled", async () => {
    const h = await loaded({}, json({ reported: true }));
    const step = await h.review.report();
    expect(step?.phase).toMatchObject({
      ending: { kind: "reported", title: "Refused and reported" },
    });
    expect(h.paths().at(-1)).toBe(`${PATH}/report`);
    expect(h.body(2)).toEqual({
      requestDigest: DIGEST,
      reason: "not_recognized",
    });
    expect(h.paths().some((path) => path.endsWith("/deny"))).toBe(false);
    expect(h.assert).not.toHaveBeenCalled();
  });
});

describe("approval review — a request that changed", () => {
  it("ends a review whose request was rewritten between reads", async () => {
    const h = await loaded();
    const request = { ...REQUEST, requestDigest: "digest-rewritten-000002" };
    h.answer(json(request), json(REQUIREMENT));
    ended(await h.review.load(), /changed since it was shown/);
    expect(await h.review.approve(APPROVE)).toBeNull();
  });
  it("ends a review whose policy changed between reads", async () => {
    const h = await loaded();
    h.answer(json(REQUEST), json({ ...REQUIREMENT, policyDigest: "new" }));
    ended(await h.review.load(), /rules for this request changed/);
  });
});

describe("approval review — refusals in words", () => {
  const refusal = (error: string, status: number) => json({ error }, status);

  it("treats a comparison mismatch as a security signal, not a form error", async () => {
    const mismatch = refusal("comparison_mismatch", 409);
    const h = await loaded({}, challenge(), confirmed(), mismatch);
    const step = await h.review.approve({ ...APPROVE, comparison: "111111" });
    expect(step?.alarm).toBe(true);
    expect(step?.phase.kind).toBe("review");
    expect(step?.message).toContain("That code doesn't match");
    expect(step?.message).toContain(
      "Someone else may have started this request",
    );
    expect(step?.message).not.toMatch(/already decided|changed since/);
  });

  const onLoad = (error: string, status: number, words: RegExp) => async () => {
    const h = reviewHarness();
    h.answer(refusal(error, status));
    ended(await h.review.load(), words);
  };
  const changed = /changed since it was shown.*nothing was decided/;
  it(
    "says a 409 changed since it was shown, and stops",
    onLoad("digest_changed", 409, changed),
  );
  it(
    "says a 410 expired, and stops",
    onLoad("expired", 410, /expired before it was decided/),
  );
  it(
    "says a revoked binding can no longer decide, and stops",
    onLoad("binding_revoked", 403, /has been revoked/),
  );
  it(
    "says an already-decided request changed nothing",
    onLoad("request_not_pending", 422, /already decided/),
  );

  it("says an activation that timed out did not decide anything", async () => {
    const timeout = refusal("activation_expired", 410);
    const h = await loaded({}, challenge(), timeout);
    const step = await h.review.approve(APPROVE);
    expect(step?.message).toMatch(/authenticator touch took too long/);
    expect(step?.phase.kind).toBe("review");
    expect(h.paths().some((path) => path.endsWith("/approve"))).toBe(false);
  });

  it("reads a refused assertion as the passkey step, not a sign-in", async () => {
    const failure = refusal("activation_verification_failed", 401);
    const h = await loaded({}, challenge(), failure);
    const step = await h.review.approve(APPROVE);
    expect(step?.message).toMatch(/passkey touch was not accepted/);
    expect(step?.message).not.toMatch(/Sign in/);
  });

  it("reads a 403 for more assurance as that, not as someone else's request", async () => {
    const failure = refusal("assurance_insufficient", 403);
    const h = await loaded({}, challenge(), confirmed(), failure);
    const step = await h.review.approve(APPROVE);
    expect(step?.message).toMatch(/needs more proof/);
    expect(step?.message).not.toMatch(/not addressed to you/);
  });

  it("stalls rather than ends when the Identity API cannot be reached", async () => {
    const h = reviewHarness();
    h.answer(new TypeError("offline"));
    const step = await h.review.load();
    expect(step?.phase.kind).toBe("stalled");
    expect(step?.message).toMatch(/not reachable/);
  });
});

describe("approval review — what never reaches the screen", () => {
  it("never carries the comparison value back", async () => {
    const leak = { comparisonValue: SECRET_CODE };
    const response = json({ ...REQUEST, status: "approved", ...leak });
    const h = await loaded({}, challenge(leak), confirmed(), response);
    const step = await h.review.approve(APPROVE);
    expect(JSON.stringify(step)).not.toContain(SECRET_CODE);
    expect(JSON.stringify(h.review.phase())).not.toContain(SECRET_CODE);
  });

  it("drops a bearer or a provider subject that came back with the request", async () => {
    const h = reviewHarness();
    const providerSubjectId = "U0FAKESUBJECT";
    const accessToken = "osc_at_leaked";
    const request = { ...REQUEST, providerSubjectId, accessToken };
    h.answer(json(request), json(REQUIREMENT));
    const seen = JSON.stringify(await h.review.load());
    expect(seen).toContain("Deploy the billing service");
    expect(seen).not.toContain(providerSubjectId);
    expect(seen).not.toContain(accessToken);
  });

  it("puts nothing but a request id in a path", async () => {
    const h = await readyToSettle();
    await h.review.approve(APPROVE);
    for (const path of h.paths()) {
      expect(path).not.toContain(SECRET_CODE);
      expect(path).not.toContain("act_9");
      expect(path).not.toContain("?");
    }
  });
});

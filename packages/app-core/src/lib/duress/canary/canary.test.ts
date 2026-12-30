import { afterEach, describe, expect, it } from "vitest";
import { AlertOutbox } from "../alert/outbox.js";
import { importAlertSealingKey } from "../alert/seal.js";
import {
  CANARY_BOUNDS,
  CANARY_CAPABILITY_CEILING,
  CanaryRegistry,
  canaryFalsePositiveBound,
  enrollHoneytokenCanary,
  executeCanary,
  executeCanaryDetection,
  parseCanaryActivation,
  parseCanaryEnrollment,
  recordCanaryHit,
  refuseDestructiveCanaryAction,
  resetCanaryStateForTests,
  revokeCanaryRoute,
} from "./detect.js";

const FP = "fp-honeytoken-deadbeef01";

function receiver(maxRetries = 1, expiryMs = 60_000) {
  return {
    routeRef: "route-alert-1",
    templateRef: "tpl-canary",
    maxRetries,
    expiryMs,
    retainOutboxAcrossRemoval: false,
  };
}

function enroll(canaryId: string, destination?: ReturnType<typeof receiver>) {
  return new CanaryRegistry().enrollHoneytoken({
    canaryId,
    tokenFingerprint: FP,
    ...(destination && { receiver: destination }),
  });
}

function activation(canaryId: string) {
  return {
    version: 1,
    canaryId,
    kind: "honeytoken_open",
    tokenFingerprint: FP,
  } as const;
}

async function alertFixture() {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return {
    sealingKey: await importAlertSealingKey(raw),
    outbox: new AlertOutbox(),
  };
}

afterEach(() => {
  resetCanaryStateForTests();
});

describe("CANARY-A honeytoken enrollment", () => {
  it("enrolls detection-only honeytoken with optional receiver", () => {
    const enrolled = enrollHoneytokenCanary({
      canaryId: "canary-ht-1",
      tokenFingerprint: FP,
      receiver: receiver(2),
    });
    expect(enrolled.kind).toBe("honeytoken_open");
    expect(enrolled.receiver?.routeRef).toBe("route-alert-1");
    expect(CANARY_CAPABILITY_CEILING).toContain("detect");
    const ceiling: readonly string[] = CANARY_CAPABILITY_CEILING;
    expect(ceiling.includes("removal")).toBe(false);
  });

  it("allows enrollment without receiver (local detection only)", () => {
    const enrolled = enroll("canary-local");
    expect(enrolled.receiver).toBeNull();
  });

  it("rejects unknown canary kinds at schema", () => {
    expect(() =>
      parseCanaryEnrollment({
        version: 1,
        canaryId: "canary-x",
        kind: "destructive_wipe",
        tokenFingerprint: FP,
        receiver: null,
      }),
    ).toThrow(/unsupported canary kind/);
  });
});

describe("CANARY-B schema+executor capability ceiling", () => {
  it("schema rejects destructive injection on activation", () => {
    expect(() =>
      parseCanaryActivation({
        version: 1,
        canaryId: "c",
        routeRef: "r",
        wipe: true,
      }),
    ).toThrow(/destructive/);
    expect(() =>
      parseCanaryEnrollment({
        version: 1,
        canaryId: "canary-bad",
        kind: "honeytoken_open",
        tokenFingerprint: FP,
        receiver: null,
        removal: { kind: "local_enumerated" },
      }),
    ).toThrow(/removal/);
  });

  it("executor refuses destructive action bags and params", () => {
    expect(refuseDestructiveCanaryAction({ wipe: true })).toMatchObject({
      ok: false,
      code: "contradictory_actions",
    });
    for (const forbidden of [
      { action: "wipe" },
      { params: { removal: true } },
    ]) {
      expect(
        executeCanary({
          event: { version: 1, canaryId: "c", routeRef: "route-alert-1" },
          enrolledRouteRefs: ["route-alert-1"],
          ...forbidden,
        }),
      ).toEqual({ ok: false, code: "contradictory_actions" });
    }
  });

  it("executor rejects nested destructive injection on activation", async () => {
    const enrolled = enroll("canary-inj");
    const out = await executeCanaryDetection({
      enrollment: enrolled,
      activation: { ...activation("canary-inj"), mintSession: true },
    });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("contradictory_actions");
  });
});

describe("CANARY-C dedup", () => {
  it("dedups repeated hits within the window", () => {
    const a = recordCanaryHit({ canaryId: "c-dedup" });
    const b = recordCanaryHit({ canaryId: "c-dedup" });
    expect(a.kind).toBe("detection_only");
    expect(a.deduped).toBe(false);
    expect(b.deduped).toBe(true);
    expect(canaryFalsePositiveBound([a, b])).toEqual({
      detections: 2,
      notifications: 1,
    });
  });
});

describe("CANARY-D false-positive bounds", () => {
  it("suppresses alerts after false-positive max hits", async () => {
    const enrolled = enroll("canary-fp", receiver());
    const { sealingKey, outbox } = await alertFixture();
    const base = Date.now();

    let last: Awaited<ReturnType<typeof executeCanaryDetection>> | undefined;
    for (let i = 0; i < CANARY_BOUNDS.falsePositiveMaxHits + 2; i++) {
      const now = base + i * (CANARY_BOUNDS.dedupWindowMs + 1);
      last = await executeCanaryDetection({
        enrollment: enrolled,
        activation: {
          ...activation("canary-fp"),
          detectedAt: new Date(now).toISOString(),
        },
        outbox,
        sealingKey,
        now,
      });
      expect(last.ok).toBe(true);
    }
    expect(last?.ok && last.result.alertSuppressed).toBe(true);
    expect(outbox.list().length).toBe(CANARY_BOUNDS.falsePositiveMaxHits);
  });

  it("rejects short fingerprints at enrollment (false-positive bound)", () => {
    expect(() =>
      parseCanaryEnrollment({
        version: 1,
        canaryId: "canary-short",
        kind: "honeytoken_open",
        tokenFingerprint: "too-short",
        receiver: null,
      }),
    ).toThrow(/tokenFingerprint|invalid/);
  });
});

describe("CANARY-E revoke route", () => {
  it("revokes route so detection continues without alerts", async () => {
    const reg = new CanaryRegistry();
    reg.enrollHoneytoken({
      canaryId: "canary-rev",
      tokenFingerprint: FP,
      receiver: receiver(),
    });
    const revoked = reg.revokeRoute("canary-rev");
    expect(revoked.routeRevoked).toBe(true);

    const { sealingKey, outbox } = await alertFixture();
    const out = await executeCanaryDetection({
      enrollment: revoked,
      activation: activation("canary-rev"),
      outbox,
      sealingKey,
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.result.kind).toBe("detection_only");
      expect(out.result.matched).toBe(true);
      expect(out.result.alertQueued).toBe(false);
    }
    expect(outbox.list()).toHaveLength(0);

    revokeCanaryRoute("route-alert-1");
    expect(
      executeCanary({
        event: { version: 1, canaryId: "xx", routeRef: "route-alert-1" },
        enrolledRouteRefs: ["route-alert-1"],
      }).ok,
    ).toBe(true);
  });
});

describe("CANARY-F injection + matched alert path", () => {
  it("queues value-blind alert on matched honeytoken (no production authority)", async () => {
    const enrolled = enroll("canary-ok", receiver(2, 120_000));
    const { sealingKey, outbox } = await alertFixture();
    const out = await executeCanaryDetection({
      enrollment: enrolled,
      activation: activation("canary-ok"),
      outbox,
      sealingKey,
      incidentId: "inc-canary-1",
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.result).toMatchObject({
        kind: "detection_only",
        matched: true,
        alertQueued: true,
        deduped: false,
      });
    }
    expect(outbox.list()).toHaveLength(1);
    expect(outbox.list()[0]?.pkg.routeRef).toBe("route-alert-1");
  });

  it("does not match wrong fingerprint (no false positive alert)", async () => {
    const enrolled = enroll("canary-nomatch", receiver());
    const { sealingKey, outbox } = await alertFixture();
    const out = await executeCanaryDetection({
      enrollment: enrolled,
      activation: {
        ...activation("canary-nomatch"),
        tokenFingerprint: "fp-honeytoken-wrongwrong01",
      },
      outbox,
      sealingKey,
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.result.matched).toBe(false);
      expect(out.result.alertQueued).toBe(false);
    }
    expect(outbox.list()).toHaveLength(0);
  });

  it("rejects unapproved route at executor", () => {
    expect(
      executeCanary({
        event: { version: 1, canaryId: "c", routeRef: "route-other" },
        enrolledRouteRefs: ["route-alert-1"],
      }),
    ).toEqual({ ok: false, code: "unapproved_route" });
  });
});

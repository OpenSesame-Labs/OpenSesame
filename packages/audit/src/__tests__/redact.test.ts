import {
  type AuditEvent,
  type JsonObject,
  overlapCast,
} from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import {
  AUDIT_METADATA_ALLOWLIST,
  AUDIT_VALUE_MAX_LENGTH,
  isDeniedAuditMetadataKey,
  redactAuditMetadata,
} from "../redact.js";

function expectRedaction(kept: JsonObject, dropped: JsonObject = {}) {
  expect(redactAuditMetadata({ ...structuredClone(kept), ...dropped })).toEqual(
    kept,
  );
}

describe("redactAuditMetadata", () => {
  it("keeps allowlisted keys and drops secrets", () => {
    expectRedaction(
      { action: "claim.complete", state: "completed" },
      {
        claimToken: "osc_clm_x.y",
        userCode: "AAAA-BBBB",
        password: "nope",
        unknownField: "drop-me",
      },
    );
  });

  it("keeps the fields that say which identity was linked", () => {
    // The link event carries the assurance upgrade, so an audit trail that drops
    // the issuer and kind on the way in is missing exactly what a reviewer reads.
    expectRedaction({
      action: "principal.link_identity",
      kind: "oidc",
      issuer: "https://idp.example",
      tenant: "acme",
      note: "email_not_used_for_link",
    });
  });

  it("bounds a caller-supplied value", () => {
    const long = "https://idp.example/".padEnd(5_000, "x");
    const out = overlapCast<unknown, { issuer: string }>(
      redactAuditMetadata({ issuer: long }),
    );
    // Truncated, not dropped: a shortened issuer still says what happened, and
    // the store no longer grows to whatever length a caller sends.
    expect(out.issuer.length).toBe(AUDIT_VALUE_MAX_LENGTH + 1);
    expect(out.issuer.startsWith("https://idp.example/")).toBe(true);
    expect(out.issuer.endsWith("…")).toBe(true);
  });

  it("keeps changelog key names and rejects secret-bearing keys", () => {
    expectRedaction(
      {
        configId: "cfg",
        environment: "development",
        keyNames: ["FOO", "BAR"],
        versionId: "v1",
      },
      { value: "plaintext", secret: "s", password: "p", token: "t" },
    );
  });
});

describe("authorization inbox metadata (ADR 0046)", () => {
  it("keeps the ids and digests an approval review needs", () => {
    expectRedaction({
      authReqId: "areq_abc",
      approvalId: "approval_abc",
      requestDigest: "a".repeat(64),
      bindingMessageDigest: "b".repeat(64),
      decidedByKind: "human",
      connectionId: "connection_1",
      delegationId: "dlg_1",
    });
  });

  it("drops inbox keys named for the secret they identify", () => {
    // The deny pass runs before the allowlist, so these never survive however
    // they are listed. Naming a field `userCode` rather than a digest is how a
    // reviewer ends up with a blank event, and this is the guard against it.
    const dropped = redactAuditMetadata({
      userCode: "ABCD-EFGH",
      bindingToken: "osc_dlg_secret",
      approvalSecret: "s",
      deviceCode: "d",
    });
    expect(dropped).toEqual({});
  });
});

describe("link and mint provenance", () => {
  it("keeps `via`, which says what authorised the change", () => {
    // Both call sites that set this — the identity link and the hosted-login
    // mint — were having it dropped here, so the trail recorded that an
    // identity was linked without recording what authorised it. That is the
    // difference between a verified admission and a self-asserted one.
    for (const via of ["id_token", "interaction_login"])
      expectRedaction({ via });
  });
});

describe("redaction boundaries (mutation coverage)", () => {
  it("denies code-shaped keys with or without a separator", () => {
    for (const key of [
      "usercode",
      "user_code",
      "userCode",
      "devicecode",
      "device_code",
      "deviceCode",
      "bearerHint",
      "refreshHandle",
    ]) {
      expect(isDeniedAuditMetadataKey(key), key).toBe(true);
    }
    expect(isDeniedAuditMetadataKey("reason")).toBe(false);
  });

  it("drops a secret-shaped key even when the allowlist names it", () => {
    AUDIT_METADATA_ALLOWLIST.add("bearerHint");
    try {
      expect(redactAuditMetadata({ bearerHint: "x" })).toEqual({});
    } finally {
      AUDIT_METADATA_ALLOWLIST.delete("bearerHint");
    }
  });

  it("keeps a value exactly at the length cap and truncates one past it", () => {
    const exact = "a".repeat(AUDIT_VALUE_MAX_LENGTH);
    expect(redactAuditMetadata({ note: exact })).toEqual({ note: exact });
    const over = "a".repeat(AUDIT_VALUE_MAX_LENGTH + 1);
    expect(redactAuditMetadata({ note: over })).toEqual({ note: `${exact}…` });
  });

  it("keeps null and drops structured values it cannot vouch for", () => {
    expect(redactAuditMetadata({ won: null })).toEqual({ won: null });
    expect(redactAuditMetadata({ note: { nested: 1 } })).toEqual({});
    expect(redactAuditMetadata({ keyNames: [1, 2] })).toEqual({});
    expect(redactAuditMetadata({ keyNames: ["ok", 1] })).toEqual({});
  });

  it("bounds every entry of a string-array value", () => {
    const over = "k".repeat(AUDIT_VALUE_MAX_LENGTH + 1);
    expect(redactAuditMetadata({ keyNames: [over, "SHORT"] })).toEqual({
      keyNames: [`${"k".repeat(AUDIT_VALUE_MAX_LENGTH)}…`, "SHORT"],
    });
  });
});

describe("audit values are scrubbed by shape, not only by key (ADR 0157)", () => {
  it("scrubs an allowlisted free-text value before it is cut", () => {
    const out = redactAuditMetadata({
      reason: "retry https://h.example/cb?code=abc123&page=2 failed",
      note: `${"x".repeat(240)} token=leakedvalue`,
      path: "postgres://app:pw0rd@db/x",
    });
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/abc123|leakedvalue|pw0rd/);
    expect(out.reason).toContain("page=2");
  });

  it("scrubs the id fields a caller supplies", async () => {
    const { appendAuditEvent } = await import("../append.js");
    const rows: AuditEvent[] = [];
    await appendAuditEvent(
      {
        append: async (event) => {
          rows.push(event);
          return event;
        },
      },
      {
        eventType: "claim.failed",
        outcome: "failed",
        actorId: "https://x.example/cb?code=abc123",
        targetId: "osc_clm_AbC.s3cr3tpart",
      },
    );
    expect(JSON.stringify(rows)).not.toMatch(/abc123|s3cr3tpart/);
  });
});

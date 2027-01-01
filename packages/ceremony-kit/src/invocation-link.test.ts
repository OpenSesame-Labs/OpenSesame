import { describe, expect, it } from "vitest";
import {
  approvalRefAt,
  isApprovalRef,
  readApprovalArrival,
} from "./approval-link.js";
import {
  AUTHENTICATOR_INVOCATION_KINDS,
  CEREMONY_ROUTES,
  ceremonyPath,
} from "./ceremony-routes.js";
import {
  INVOCATION_LABELS,
  INVOCATION_WORDS,
  invocationKindAt,
  readInvocationArrival,
} from "./invocation-link.js";

const ORIGIN = "https://opensesame-labs.github.io";
const BASE = "/OpenSesame";

function at(path: string, origin = ORIGIN): string {
  return `${origin}${BASE}${path}`;
}

const ignored = { arrival: { kind: "none" }, scrubbed: null };

describe("the invoke link reader", () => {
  it("hands an MFA user code to the app and names the /device fallback", () => {
    const read = readInvocationArrival(at("/invoke/mfa?user_code=abcd-1234"));
    expect(read.scrubbed).toBe(`${BASE}/invoke/mfa`);
    expect(read.arrival).toEqual({
      kind: "handoff",
      invocation: {
        kind: "mfa",
        handleName: "user_code",
        handle: "ABCD-1234",
        appUrl: "opensesame://invoke/mfa?user_code=ABCD-1234",
        browserFallback: `${ceremonyPath("device")}?user_code=ABCD-1234`,
        requestHost: null,
      },
    });
  });

  it("hands a request URI to the wallet scheme and offers no fallback", () => {
    const read = readInvocationArrival(
      at("/invoke/oid4vp?request_uri=https%3A%2F%2Fverifier.example%2Fr%2F1"),
    );
    expect(read.arrival.kind).toBe("handoff");
    if (read.arrival.kind !== "handoff") return;
    expect(read.arrival.invocation.appUrl).toBe(
      "openid4vp://?request_uri=https%3A%2F%2Fverifier.example%2Fr%2F1",
    );
    expect(read.arrival.invocation.browserFallback).toBeNull();
    expect(read.arrival.invocation.requestHost).toBe("verifier.example");
  });

  it("refuses a kind the spec does not list, read raw", () => {
    for (const kind of ["totp", "MFA", "m%66a", "mfa%2Fx", "mfa.x"]) {
      const read = readInvocationArrival(at(`/invoke/${kind}?user_code=AB`));
      expect(read.arrival, kind).toEqual({
        kind: "refused",
        words: INVOCATION_WORDS.unknownKind,
      });
      expect(read.scrubbed, kind).toBe(`${BASE}/invoke/${kind}`);
    }
  });

  it("refuses what the parser refuses, in its words, and still scrubs", () => {
    const cases = [
      ["/invoke/mfa?user_code=A&request_id=B", "exactly one request handle"],
      ["/invoke/mfa?access_token=x", "credential material"],
      ["/invoke/mfa?utm_source=x", "unsupported parameter"],
      ["/invoke/oid4vci?request_uri=http%3A%2F%2Fx.example%2F", "HTTPS"],
      ["/invoke/mfa", "exactly one request handle"],
    ] as const;
    for (const [path, words] of cases) {
      const read = readInvocationArrival(at(path));
      expect(read.arrival.kind, path).toBe("refused");
      if (read.arrival.kind === "refused")
        expect(read.arrival.words, path).toContain(words);
    }
    expect(
      readInvocationArrival(at("/invoke/mfa?access_token=x")).scrubbed,
    ).toBe(`${BASE}/invoke/mfa`);
    expect(readInvocationArrival(at("/invoke/mfa")).scrubbed).toBeNull();
  });

  it("refuses a fragment the spec does not name, and an overlong link", () => {
    expect(
      readInvocationArrival(at("/invoke/mfa?user_code=AB#token=x")).arrival,
    ).toEqual({ kind: "refused", words: INVOCATION_WORDS.fragment });
    const long = at(`/invoke/mfa?user_code=${"A".repeat(2100)}`);
    expect(readInvocationArrival(long).arrival).toEqual({
      kind: "refused",
      words: INVOCATION_WORDS.tooLong,
    });
  });

  it("leaves every other address alone", () => {
    for (const href of [
      at("/device?user_code=AB"),
      at("/invoke"),
      at("/invoke/"),
      at("/invoke/oid4vci/callback?code=x"),
      at("/?code=x&state=y"),
      "opensesame://invoke/mfa?user_code=AB",
      "not a url",
    ]) {
      expect(readInvocationArrival(href), href).toEqual(ignored);
    }
    expect(invocationKindAt("/invoke/mfa")).toBe("mfa");
    expect(invocationKindAt("/device")).toBeNull();
  });

  it("titles every kind the spec lists, and labels every handle name", () => {
    expect(Object.keys(INVOCATION_LABELS.title)).toEqual([
      ...AUTHENTICATOR_INVOCATION_KINDS,
    ]);
    const names = new Set(
      Object.values(CEREMONY_ROUTES.invoke.kinds ?? {}).flatMap((k) => k.query),
    );
    expect(Object.keys(INVOCATION_LABELS.handle).sort()).toEqual(
      [...names].sort(),
    );
  });
});

const REF = "areq_Abc-123_xyzXYZ0123456789";
const AT = at("", "https://example.test");
const approvalPath = `${BASE}/approve/${REF}`;
const link = `${AT}/approve/${REF}`;

describe("the approve link (ADR 0140 plan step 9)", () => {
  it("reads the reference at the tail of any base", () => {
    expect(approvalRefAt(`/approve/${REF}`)).toBe(REF);
    expect(approvalRefAt(approvalPath)).toBe(REF);
    expect(approvalRefAt("/approve/rz-QHXT-KPLM")).toBe("rz-QHXT-KPLM");
  });

  it("refuses anything but a bounded, URL-safe id — never repairs it", () => {
    for (const bad of [
      "",
      "a%2Fb",
      "..",
      "a.b",
      "a b",
      "x".repeat(129),
      "<script>",
    ]) {
      expect(isApprovalRef(bad), bad).toBe(false);
    }
    expect(approvalRefAt("/approve/a%2F..%2Fb")).toBeNull();
    expect(approvalRefAt("/approve/")).toBeNull();
    expect(approvalRefAt("/approve")).toBeNull();
    expect(approvalRefAt("/i/areq_1")).toBeNull();
  });

  it("leaves every other address alone", () => {
    expect(readApprovalArrival(`${AT}/device?user_code=X`)).toEqual(ignored);
    expect(readApprovalArrival("not a url")).toEqual(ignored);
  });

  it("reads a clean link without touching the address", () => {
    expect(readApprovalArrival(link)).toEqual({
      arrival: { kind: "request", ref: REF },
      scrubbed: null,
    });
  });

  it("takes a query or fragment out, and keeps a harmless one's reference", () => {
    expect(readApprovalArrival(`${link}?utm=chat#x`)).toEqual({
      arrival: { kind: "request", ref: REF },
      scrubbed: approvalPath,
    });
  });

  it("refuses a link that carried credential material, and scrubs it", () => {
    for (const tail of ["?access_token=abc", "#token=osc_clm_x", "#id_token=a"])
      expect(readApprovalArrival(`${link}${tail}`)).toEqual({
        arrival: { kind: "refused" },
        scrubbed: approvalPath,
      });
  });

  it("refuses a reference of the wrong shape", () => {
    expect(readApprovalArrival(`${AT}/approve/a.b`)).toEqual({
      arrival: { kind: "refused" },
      scrubbed: null,
    });
  });

  it("does not read a query longer than a link needs", () => {
    const long = `${link}?pad=${"x".repeat(2100)}`;
    expect(readApprovalArrival(long).arrival).toEqual({ kind: "refused" });
  });
});

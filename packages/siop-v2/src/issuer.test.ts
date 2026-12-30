import { describe, expect, it } from "vitest";
import { isSiopV2Error } from "./errors.js";
import {
  STATIC_SELF_ISSUED_ISSUER,
  assertAllowedIssuer,
  resolveIssuer,
} from "./issuer.js";
import {
  bodyOffersEmailJoin,
  challengeIssuerFromProfile,
  resolveSiopLinkProfile,
} from "./link-profile.js";

const loopbackIssuers = [
  "http://localhost:5180/siop",
  "http://127.0.0.1:8788/siop",
  "http://[::1]:9090/siop",
];

function expectIssuerRefusal(run: () => void): void {
  try {
    run();
    expect.unreachable("expected issuer_mismatch");
  } catch (err) {
    expect(err instanceof Error && isSiopV2Error(err)).toBe(true);
    if (err instanceof Error && isSiopV2Error(err)) {
      expect(err.code).toBe("issuer_mismatch");
      expect(err.checkpoint).toBe("issuer_profile");
    }
  }
}

describe("resolveIssuer — static profile", () => {
  it("returns the static Self-Issued issuer without i_am_siop", () => {
    expect(resolveIssuer({ kind: "static" })).toEqual({
      iss: STATIC_SELF_ISSUED_ISSUER,
      iAmSiop: false,
    });
  });
});

describe("resolveIssuer — dynamic profile", () => {
  it("accepts HTTPS issuers", () => {
    const issuer = "https://siop.example.com/v2";
    expect(resolveIssuer({ kind: "dynamic", issuer })).toEqual({
      iss: issuer,
      iAmSiop: true,
    });
  });

  it("refuses the static issuer URL as dynamic", () => {
    expectIssuerRefusal(() =>
      resolveIssuer({ kind: "dynamic", issuer: STATIC_SELF_ISSUED_ISSUER }),
    );
  });
});

describe("assertAllowedIssuer — URL shape", () => {
  it.each([
    ["refuses non-absolute issuers", ["not-a-url", ""]],
    [
      "refuses embedded credentials",
      [
        "https://user@siop.example.com",
        "https://user:pass@siop.example.com",
        "https://:pass-only@siop.example.com",
      ],
    ],
    [
      "refuses hash and query components",
      ["https://siop.example.com#frag", "https://siop.example.com?x=1"],
    ],
    [
      "refuses HTTPS spelled with wrong scheme casing",
      ["HTTPS://siop.example.com"],
    ],
  ] as const)("%s", (_name, issuers) => {
    for (const issuer of issuers)
      expectIssuerRefusal(() => assertAllowedIssuer(issuer));
  });

  it("accepts lowercase https scheme prefix", () => {
    expect(() =>
      assertAllowedIssuer("https://siop.example.com/path"),
    ).not.toThrow();
  });
});

describe("assertAllowedIssuer — loopback HTTP", () => {
  it("accepts localhost, 127.0.0.1, and [::1]", () => {
    for (const issuer of loopbackIssuers) {
      expect(() => assertAllowedIssuer(issuer)).not.toThrow();
      expect(resolveIssuer({ kind: "dynamic", issuer })).toMatchObject({
        iss: issuer,
      });
    }
  });

  it("accepts loopback hostnames regardless of casing", () => {
    expect(() => assertAllowedIssuer("http://LOCALHOST/siop")).not.toThrow();
  });

  it.each([
    [
      "refuses non-loopback HTTP",
      ["http://evil.example/siop", "http://192.168.1.1/siop"],
    ],
    [
      "refuses non-http(s) protocols",
      ["file:///etc/passwd", "javascript:alert(1)", "ftp://localhost/siop"],
    ],
  ] as const)("%s", (_name, issuers) => {
    for (const issuer of issuers)
      expectIssuerRefusal(() => assertAllowedIssuer(issuer));
  });
});

describe("resolveSiopLinkProfile", () => {
  it("defaults to the static Self-Issued issuer", () => {
    expect(resolveSiopLinkProfile({})).toEqual({ kind: "static" });
    expect(
      resolveSiopLinkProfile({ expectedIssuer: STATIC_SELF_ISSUED_ISSUER }),
    ).toEqual({ kind: "static" });
  });

  it("selects dynamic when expectedIssuer is a non-static URL", () => {
    const issuer = "https://siop.example.com/v2";
    expect(resolveSiopLinkProfile({ expectedIssuer: issuer })).toEqual({
      kind: "dynamic",
      issuer,
    });
  });

  it("requireDynamicSiopMarker refuses missing or static issuers", () => {
    for (const options of [
      {},
      { expectedIssuer: STATIC_SELF_ISSUED_ISSUER },
      { expectedIssuer: "   " },
    ]) {
      expectIssuerRefusal(() =>
        resolveSiopLinkProfile({ requireDynamicSiopMarker: true, ...options }),
      );
    }
  });

  it("requireDynamicSiopMarker trims and accepts a dynamic issuer", () => {
    const issuer = "https://siop.example.com/v2";
    expect(
      resolveSiopLinkProfile({
        requireDynamicSiopMarker: true,
        expectedIssuer: `  ${issuer}  `,
      }),
    ).toEqual({ kind: "dynamic", issuer });
  });

  it("requireDynamicSiopMarker still refuse-checks the issuer URL", () => {
    expectIssuerRefusal(() =>
      resolveSiopLinkProfile({
        requireDynamicSiopMarker: true,
        expectedIssuer: "http://evil.example/siop",
      }),
    );
    expectIssuerRefusal(() =>
      resolveSiopLinkProfile({
        expectedIssuer: "http://evil.example/siop",
      }),
    );
  });

  it("accepts loopback HTTP dynamic issuers", () => {
    for (const issuer of loopbackIssuers) {
      expect(
        resolveSiopLinkProfile({
          requireDynamicSiopMarker: true,
          expectedIssuer: issuer,
        }),
      ).toEqual({ kind: "dynamic", issuer });
    }
  });
});

describe("challengeIssuerFromProfile", () => {
  it("maps static and dynamic profiles to their issuer strings", () => {
    expect(challengeIssuerFromProfile({ kind: "static" })).toBe(
      STATIC_SELF_ISSUED_ISSUER,
    );
    expect(
      challengeIssuerFromProfile({
        kind: "dynamic",
        issuer: "https://siop.example.com/v2",
      }),
    ).toBe("https://siop.example.com/v2");
  });
});

describe("bodyOffersEmailJoin", () => {
  it("is true when either email field is present, including null", () => {
    expect(bodyOffersEmailJoin({})).toBe(false);
    expect(bodyOffersEmailJoin({ email: undefined })).toBe(false);
    expect(bodyOffersEmailJoin({ email: "a@b.c" })).toBe(true);
    expect(bodyOffersEmailJoin({ emailNormalized: "a@b.c" })).toBe(true);
    expect(bodyOffersEmailJoin({ email: null })).toBe(true);
    expect(bodyOffersEmailJoin({ emailNormalized: null })).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { assessExactPaymentCors } from "./cors.js";

describe("assessExactPaymentCors (WAL-E12)", () => {
  const origin = "https://pages.example";
  function assess(
    overrides: Partial<Parameters<typeof assessExactPaymentCors>[0]> = {},
  ) {
    return assessExactPaymentCors({
      requestOrigin: origin,
      accessControlAllowOrigin: origin,
      accessControlExposeHeaders: "PAYMENT-REQUIRED, PAYMENT-SIGNATURE",
      credentialForwardingOnRedirect: false,
      ...overrides,
    });
  }
  it("accepts an exact origin with exposed payment headers and no redirect", () => {
    expect(assess()).toEqual({ ok: true });
  });
  it("refuses wildcard or missing ACAO", () => {
    const refused = { ok: false, code: "CORS_ORIGIN_REFUSED" };
    expect(
      ["*", null].map((accessControlAllowOrigin) =>
        assess({ accessControlAllowOrigin }),
      ),
    ).toEqual([refused, refused]);
  });
  it("refuses unexposed payment headers", () => {
    expect(
      assess({
        accessControlExposeHeaders: "content-type",
      }),
    ).toEqual({ ok: false, code: "CORS_HEADERS_UNEXPOSED" });
  });
  it("refuses forwarding credentials across a redirect", () => {
    expect(
      assess({
        credentialForwardingOnRedirect: true,
        redirectStatus: 302,
      }),
    ).toEqual({ ok: false, code: "REDIRECT_CREDENTIAL_FORWARDING_REFUSED" });
  });
});

import { describe, expect, it } from "vitest";
import {
  ClaimSessionResponseSchema,
  PresentClaimRequestSchema,
  PresentClaimResponseSchema,
} from "../claims.js";
import {
  CreateClaimRequestSchema,
  CreateClaimResponseSchema,
  CreateOAuthClientRequestSchema,
  CreateTemporaryProjectRequestSchema,
  PrincipalMeResponseSchema,
  RegisterAgentRequestSchema,
  isAllowedRedirectUri,
  isAllowedSectorIdentifier,
} from "../index.js";

const claimResponse = {
  claimId: "abc",
  claimToken: "osc_clm_abc.secret",
  userCode: "ABCD-EFGH",
  verificationUri: "https://auth.example.test/claim",
  expiresAt: "2026-08-07T07:00:00.000Z",
  targetManifestDigest: "sha256:deadbeef",
  pollIntervalSeconds: 5,
};

describe("contracts schemas", () => {
  it("refuses a client registration that widens its own flows", () => {
    const base = {
      displayName: "RP",
      redirectUris: ["https://rp.example/cb"],
      sectorIdentifier: "https://rp.example",
    };
    expect(CreateOAuthClientRequestSchema.parse(base).responseTypes).toEqual([
      "code",
    ]);

    for (const invalid of [
      { grantTypes: ["implicit"] },
      { grantTypes: ["urn:ietf:params:oauth:grant-type:token-exchange"] },
      { responseTypes: ["token"] },
      { tokenEndpointAuthMethod: "client_secret_jwt_but_made_up" },
    ]) {
      expect(
        CreateOAuthClientRequestSchema.safeParse({ ...base, ...invalid })
          .success,
        JSON.stringify(invalid),
      ).toBe(false);
    }
    expect(
      CreateOAuthClientRequestSchema.safeParse({
        ...base,
        grantTypes: ["authorization_code", "client_credentials"],
        tokenEndpointAuthMethod: "private_key_jwt",
      }).success,
    ).toBe(true);
  });

  it("holds a sector identifier to a form a registrant can be held to", () => {
    expect(isAllowedSectorIdentifier("https://rp.example")).toBe(true);
    expect(isAllowedSectorIdentifier("https://rp.example/clients")).toBe(true);
    // A sector decides which pairwise subject a client sees, so a bare label, a
    // plaintext origin, or one dressed in credentials will not do.
    for (const bad of [
      "rp.example",
      "sector-a",
      "http://rp.example",
      "https://rp.example?x=1",
      "https://rp.example#f",
      "https://user@rp.example",
    ]) {
      expect(isAllowedSectorIdentifier(bad), bad).toBe(false);
    }
  });

  it("parses create claim request/response", () => {
    const req = CreateClaimRequestSchema.parse({
      type: "project",
      targetManifest: { id: "prj_1" },
    });
    expect(req.type).toBe("project");

    const res = CreateClaimResponseSchema.parse(claimResponse);
    expect(res.claimId).toBe("abc");
    expect(res.verificationUriComplete).toBeUndefined();

    const complete = CreateClaimResponseSchema.parse({
      ...res,
      verificationUriComplete:
        "https://auth.example.test/claim#token=osc_clm_abc.secret",
    });
    expect(complete.verificationUriComplete).toBe(
      "https://auth.example.test/claim#token=osc_clm_abc.secret",
    );
    expect(() =>
      CreateClaimResponseSchema.parse({
        ...res,
        verificationUriComplete: "not a url",
      }),
    ).toThrow();
  });

  it("parses principals/me", () => {
    const me = PrincipalMeResponseSchema.parse({
      id: "prn_1",
      state: "provisional",
      assurance: "provisional",
      createdAt: "2026-08-07T06:00:00.000Z",
      updatedAt: "2026-08-07T06:00:00.000Z",
      version: 1,
    });
    expect(me.identities).toEqual([]);
  });

  it("parses temporary project and agent registration", () => {
    expect(
      CreateTemporaryProjectRequestSchema.parse({ name: "demo" }).name,
    ).toBe("demo");
    expect(
      RegisterAgentRequestSchema.parse({
        displayName: "bot",
        publicKeyJkt: "thumbprint1",
      }).publicKeyJkt,
    ).toBe("thumbprint1");
  });

  it("accepts only safe redirect URI schemes", () => {
    for (const ok of [
      "https://app.example.test/cb",
      "http://127.0.0.1:5173/cb",
      "http://localhost:5173/cb",
      "com.example.app:/oauth",
    ]) {
      expect(isAllowedRedirectUri(ok), ok).toBe(true);
    }
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,<script>1</script>",
      "file:///etc/passwd",
      "http://evil.test/cb",
      "https://app.example.test/cb#frag",
      "https://user:pw@app.example.test/cb",
      "not a url",
    ]) {
      expect(isAllowedRedirectUri(bad), bad).toBe(false);
    }
  });

  it("rejects a javascript: redirect URI on client registration", () => {
    const base = {
      displayName: "app",
      sectorIdentifier: "https://app.example.test",
    };
    expect(() =>
      CreateOAuthClientRequestSchema.parse({
        ...base,
        redirectUris: ["javascript:alert(document.cookie)"],
      }),
    ).toThrow();
    expect(
      CreateOAuthClientRequestSchema.parse({
        ...base,
        redirectUris: ["https://app.example.test/cb"],
      }).redirectUris,
    ).toEqual(["https://app.example.test/cb"]);
  });

  it("rejects invalid claim token shape", () => {
    expect(() =>
      CreateClaimResponseSchema.parse({
        ...claimResponse,
        claimToken: "not-valid",
        targetManifestDigest: "sha256:x",
      }),
    ).toThrow();
  });
});

const session = {
  id: "clm_1",
  type: "resource_bundle",
  state: "presented",
  targetManifestDigest: "digest",
  expiresAt: new Date().toISOString(),
  version: 2,
  items: [],
};

describe("claims contracts", () => {
  const token = "osc_clm_clm_1.secretpart"; // gitleaks:allow -- synthetic security test vector
  it("present accepts the original token-only shape", () => {
    const parsed = PresentClaimRequestSchema.parse({ token });
    expect(parsed.userCode).toBeUndefined();
  });

  it("present accepts an optional user code within the consent-code bounds", () => {
    const parsed = PresentClaimRequestSchema.parse({
      token,
      userCode: "ABCD-EFGH",
    });
    expect(parsed.userCode).toBe("ABCD-EFGH");
  });

  it("present refuses codes outside the consent-code bounds", () => {
    // The bounds mirror CompleteClaimRequestSchema.userCode, so a code the
    // fence would read is never rejected by shape before it reaches it.
    for (const userCode of ["abc", "x".repeat(65)]) {
      expect(
        PresentClaimRequestSchema.safeParse({ token, userCode }).success,
      ).toBe(false);
    }
  });

  it("the present response carries the manifest; every other projection drops it", () => {
    const manifest = { kind: "secret-drop", ciphertext: "Y2lwaGVy" };
    const input = { ...session, targetManifest: manifest };
    const presented = PresentClaimResponseSchema.parse(input);
    expect(presented.targetManifest).toEqual(manifest);

    // Zod strips unknown keys: GET/poll/complete keep seeing only the digest
    // even if a future projection passes the manifest through by mistake.
    const projected = ClaimSessionResponseSchema.parse(input);
    expect("targetManifest" in projected).toBe(false);
  });
});

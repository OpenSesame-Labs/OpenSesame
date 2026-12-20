import { describe, expect, it } from "vitest";
import type { RegistrationDraft } from "./registration-draft.js";
import {
  audienceOf,
  withAudience,
  withReturnAddress,
} from "./registration-plain.js";

const base: RegistrationDraft = {
  organizationId: "org",
  redirects: "https://rp.example.test/callback",
  scopes: "openid",
  scopeRoles: [{ scope: "openid", roles: ["owner", "admin", "member"] }],
};

describe("plain registration view", () => {
  it("reads one audience when every permission admits the same roles", () => {
    expect(audienceOf(base)).toBe("everyone");
    expect(audienceOf(withAudience(base, "owners"))).toBe("owners");
  });

  it("reports custom rules instead of guessing an audience", () => {
    const custom: RegistrationDraft = {
      ...base,
      scopes: "openid records:read",
      scopeRoles: [
        { scope: "openid", roles: ["owner", "admin", "member"] },
        { scope: "records:read", roles: ["owner"] },
      ],
    };
    expect(audienceOf(custom)).toBeNull();
    // A technical scope with no explicit rule admits nobody, so it is custom too.
    expect(audienceOf({ ...base, scopes: "openid records:read" })).toBeNull();
  });

  it("edits the first return address and keeps the others", () => {
    const draft = {
      ...base,
      redirects: "https://a.test/cb\nhttps://b.test/cb",
    };
    expect(withReturnAddress(draft, "https://c.test/cb").redirects).toBe(
      "https://c.test/cb\nhttps://b.test/cb",
    );
  });
});

import { describe, expect, it } from "vitest";
import type { RegistrationDraft } from "./registration-draft.js";
import {
  audienceOf,
  otherScopes,
  withAudience,
  withReturnAddress,
  withScope,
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

  it("gives an added permission the app's audience, and drops a removed one", () => {
    const admins = withAudience(base, "admins");
    const added = withScope(admins, "email", true);
    expect(added.scopes).toBe("openid email");
    expect(added.scopeRoles).toContainEqual({
      scope: "email",
      roles: ["owner", "admin"],
    });
    expect(audienceOf(added)).toBe("admins");
    const removed = withScope(added, "email", false);
    expect(removed.scopes).toBe("openid");
    expect(removed.scopeRoles.map((row) => row.scope)).toEqual(["openid"]);
  });

  it("admits nobody to an added permission while rules differ", () => {
    const custom = withScope(
      { ...base, scopes: "openid records:read" },
      "email",
      true,
    );
    expect(custom.scopeRoles).toContainEqual({ scope: "email", roles: [] });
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

  it("names the permissions it has no plain words for", () => {
    expect(otherScopes("openid email records:read")).toEqual(["records:read"]);
  });
});

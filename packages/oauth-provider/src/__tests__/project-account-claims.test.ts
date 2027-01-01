import { describe, expect, it } from "vitest";
import {
  type AccountPrincipal,
  type ProjectAccountClaimsInput,
  RESERVED_PROTOCOL_CLAIMS,
  ReservedClaimError,
  previewAccountClaims,
  projectAccountClaims,
} from "../claims/project-account-claims.js";

const SUB = "pairwise-sub-1";
const PRINCIPAL = {
  name: "Ada Lovelace",
  email: "ada@example.test",
  emailVerified: true,
  emailAuthoritative: true,
  roles: ["admin"],
  groups: ["eng"],
  orgId: "org-home",
};

describe("projectAccountClaims", () => {
  type Options = Omit<ProjectAccountClaimsInput, "pairwiseSub">;
  const profile = { scope: "openid profile", principal: PRINCIPAL };
  const email = { scope: "openid email" };
  const directory = ["roles", "groups"];
  const name = { name: "Ada Lovelace" };
  type ExpectedClaims = Partial<
    Pick<AccountPrincipal, "name" | "email" | "roles" | "groups">
  > & { email_verified?: boolean };
  function projects(
    title: string,
    input: Options,
    expected: ExpectedClaims = {},
  ) {
    it(title, () => {
      expect(projectAccountClaims({ pairwiseSub: SUB, ...input })).toEqual({
        sub: SUB,
        ...expected,
      });
    });
  }

  projects("emits only pairwise sub by default", {});
  projects(
    "releases name and authoritative email when scopes and mapping allow",
    {
      principal: PRINCIPAL,
      scope: "openid profile email",
      mapping: { allow: ["name", "email", "email_verified"] },
    },
    { ...name, email: "ada@example.test", email_verified: true },
  );
  projects("omits untrusted email even when the email scope is granted", {
    ...email,
    principal: {
      email: "ada@untrusted.test",
      emailVerified: true,
      emailAuthoritative: false,
    },
    mapping: { allow: ["email", "email_verified"] },
  });
  projects("omits unverified email", {
    ...email,
    principal: { email: "ada@example.test", emailVerified: false },
  });
  projects(
    "omits unrelated org groups and roles",
    {
      ...profile,
      mapping: { allow: ["name", ...directory], orgId: "org-other" },
    },
    name,
  );
  projects(
    "releases directory claims only for the mapped org",
    {
      scope: "openid",
      principal: PRINCIPAL,
      mapping: { allow: directory, orgId: "org-home" },
    },
    { roles: ["admin"], groups: ["eng"] },
  );

  it("ADV-16: mapping cannot replace reserved sub or aud", () => {
    for (const [key, value] of [
      ["sub", "attacker"],
      ["aud", "https://evil.test"],
    ] as const) {
      const mapping = { claims: { [key]: value } };
      expect(() => projectAccountClaims({ pairwiseSub: SUB, mapping })).toThrow(
        ReservedClaimError,
      );
    }
  });
  it("ADV-16: other reserved protocol claims are fenced, not copied", () => {
    const claims = projectAccountClaims({
      pairwiseSub: SUB,
      mapping: {
        claims: { iss: "https://evil.test", exp: 1, nickname: "ada" },
      },
    });
    expect(claims).toEqual({ sub: SUB, nickname: "ada" });
    for (const name of RESERVED_PROTOCOL_CLAIMS) {
      if (name === "sub") continue;
      expect(claims).not.toHaveProperty(name);
    }
  });

  it("preview is the same unsigned projector", () => {
    const input = {
      pairwiseSub: SUB,
      ...profile,
      mapping: { allow: ["name"] },
    };
    expect(previewAccountClaims(input)).toEqual(projectAccountClaims(input));
    expect(previewAccountClaims(input)).toEqual({
      sub: SUB,
      name: "Ada Lovelace",
    });
  });
});

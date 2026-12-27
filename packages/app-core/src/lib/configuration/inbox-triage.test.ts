import { describe, expect, it } from "vitest";
import {
  mappingOverridesReserved,
  previewSyntheticClaims,
} from "./claim-preview.js";
import { filterInboxRows } from "./inbox-triage.js";

describe("inbox triage", () => {
  const now = Date.parse("2026-09-17T12:00:00Z");
  const rows = [
    {
      id: "p",
      status: "pending",
      expiresAt: "2026-09-18T00:00:00Z",
      plane: "hosted" as const,
    },
    {
      id: "e",
      status: "pending",
      expiresAt: "2026-09-16T00:00:00Z",
      plane: "local" as const,
    },
    {
      id: "d",
      status: "denied",
      plane: "hosted" as const,
    },
  ];

  it("filters pending, expired, and decided without mixing planes", () => {
    expect(filterInboxRows(rows, "pending", now).map((row) => row.id)).toEqual([
      "p",
    ]);
    expect(filterInboxRows(rows, "expired", now).map((row) => row.id)).toEqual([
      "e",
    ]);
    expect(filterInboxRows(rows, "decided", now).map((row) => row.id)).toEqual([
      "d",
    ]);
    expect(filterInboxRows(rows, "expired", now)[0]?.plane).toBe("local");
  });
});

describe("claim preview", () => {
  it("matches issuance defaults: sub only unless scopes and authority allow more", () => {
    const minimal = previewSyntheticClaims({
      pairwiseSub: "pair-1",
      scopes: ["openid"],
      persona: { name: "Ada", email: "ada@x.test" },
    });
    expect(minimal).toEqual({
      sub: "pair-1",
      omitted: ["name", "email", "groups"],
    });
    const full = previewSyntheticClaims({
      pairwiseSub: "pair-1",
      scopes: ["openid", "profile", "email"],
      persona: {
        name: "Ada",
        email: "ada@x.test",
        emailVerified: true,
        emailAuthoritative: true,
        orgId: "org-a",
        groups: ["ops"],
      },
      mappingOrgId: "org-a",
    });
    expect(full.name).toBe("Ada");
    expect(full.email_verified).toBe(true);
    expect(full.groups).toEqual(["ops"]);
  });

  it("does not treat reserved mapping as allowed", () => {
    expect(mappingOverridesReserved({ sub: "spoof" })).toBe(true);
    expect(mappingOverridesReserved({ name: "Ada" })).toBe(false);
  });
});

import { expect, it } from "vitest";
import {
  defaultScopeRoles,
  isScopeRoles,
  permitsApplicationScopes,
} from "./local-application-policy.js";
import {
  type PendingCodeWindow,
  pendingCodeBudgetFull,
  reclaimPendingCodes,
} from "./local-pending-codes.js";

it("defaults to identity only and never infers authority from owner status", () => {
  const policy = defaultScopeRoles(["openid", "records:read"]);
  expect(permitsApplicationScopes(policy, "owner", ["records:read"])).toBe(
    false,
  );
  expect(permitsApplicationScopes(policy, "member", ["openid"])).toBe(true);
  expect(
    permitsApplicationScopes(
      [{ scope: "records:read", roles: ["member"] }],
      "owner",
      ["records:read"],
    ),
  ).toBe(false);
});

it("rejects missing, duplicated, unknown and malformed scope policies", () => {
  for (const policy of [
    [],
    [{ scope: "openid", roles: ["root"] }],
    [{ scope: "other", roles: ["owner"] }],
    [{ scope: "openid", roles: ["owner", "owner"] }],
    [{ scope: "openid", roles: ["owner"], wildcard: true }],
    [
      { scope: "openid", roles: [] },
      { scope: "openid", roles: [] },
    ],
  ])
    expect(isScopeRoles(policy, ["openid"])).toBe(false);
  expect(isScopeRoles([{ scope: "openid", roles: [] }], ["openid"])).toBe(true);
});

it("bounds pending consent codes at128 and preserves all unexpired requests", () => {
  const codes = new Map<string, PendingCodeWindow>();
  for (let index = 0; index < 127; index++)
    codes.set(String(index), { issuedAt: 1000, expiresAt: 121000 });
  expect(pendingCodeBudgetFull(codes)).toBe(false);
  codes.set("last", { issuedAt: 1000, expiresAt: 121000 });
  expect(pendingCodeBudgetFull(codes)).toBe(true);
  reclaimPendingCodes(codes, 120999);
  expect(codes.size).toBe(128);
  expect(pendingCodeBudgetFull(codes)).toBe(true);
  reclaimPendingCodes(codes, 121000);
  expect(codes.size).toBe(0);
  expect(pendingCodeBudgetFull(codes)).toBe(false);
});
it("reclaims expired and future-issued requests while retaining current authority windows", () => {
  const codes = new Map<string, PendingCodeWindow>([
    ["expired", { issuedAt: 1000, expiresAt: 2000 }],
    ["current", { issuedAt: 1000, expiresAt: 3000 }],
    ["future", { issuedAt: 2001, expiresAt: 4000 }],
  ]);
  reclaimPendingCodes(codes, 2000);
  expect([...codes.keys()]).toEqual(["current"]);
});

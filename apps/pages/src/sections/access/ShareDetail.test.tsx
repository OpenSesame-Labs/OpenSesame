/** @vitest-environment jsdom */

import type { LocalShare } from "@opensesame/app-core/lib/local-share-grants.js";
import type { PendingShare } from "@opensesame/app-core/lib/local-share-grants-approvals.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PendingGrantDecision } from "./local-pending-grant-inbox.js";
import { ShareRow } from "./ShareDetail.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const vaultGrant = {
  principalId: "prn_1",
  resourceKind: "vault",
  resourceId: "personal",
  resourceLabel: "Personal vault",
  policy: "open",
} as const;

const share: LocalShare = {
  id: "share_1",
  ...vaultGrant,
  issuedAt: Date.parse("2026-01-01T00:00:00.000Z"),
  expiresAt: Date.parse("2099-01-01T00:00:00.000Z"),
};

describe("ShareRow revoke", () => {
  it("arms on first press, disarms on blur, revokes on second press", async () => {
    const onRevoke = vi.fn();
    render(
      <ShareRow
        share={share}
        name="Ada"
        principalRole="member"
        busy={false}
        canRevoke
        onRevoke={onRevoke}
      />,
    );
    const key = screen.getByRole("button", { name: "Revoke" });
    await userEvent.click(key);
    expect(key.className).toContain("is-armed");
    expect(onRevoke).not.toHaveBeenCalled();
    fireEvent.blur(key);
    expect(key.className).not.toContain("is-armed");
    await userEvent.click(key);
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm revoke" }),
    );
    expect(onRevoke).toHaveBeenCalledOnce();
  });
});

const pending: PendingShare = {
  id: "pending_1",
  ...vaultGrant,
  durationSeconds: 3600,
  requestedAt: Date.now(),
};

describe("PendingGrantDecision controls", () => {
  it("uses distinct icons for deny and close", () => {
    render(
      <PendingGrantDecision
        tomb="tomb.test"
        pending={pending}
        directory={{ version: 2, revision: 1, entries: [], memberships: [] }}
        busy={false}
        run={async () => true}
        close={vi.fn()}
      />,
    );
    const deny = screen.getByRole("button", { name: "Deny prn_1" });
    const close = screen.getByRole("button", { name: "Close grant request" });
    expect(deny.querySelector("svg")).not.toEqual(close.querySelector("svg"));
  });
});

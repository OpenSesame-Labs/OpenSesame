import { describe, expect, it } from "vitest";
import gate from "../../../../../spec/conformance/cli-app-integration.json" with {
  type: "json",
};
import {
  cliAppIntegrationPolicy,
  isCliAppApprovalBlocked,
} from "./policy-runtime.js";
import { CliAppIntegrationStore } from "./session.js";

describe("cli app integration session store", () => {
  for (const caseRow of gate.sessionCases) {
    it(caseRow.id, () => {
      let now = 1_000_000;
      const store = new CliAppIntegrationStore(() => now);
      const { terminalSessionId } = caseRow;
      const verb = "reveal";
      // Keep lifecycle cases for the eventual provenance-backed implementation.
      if (!gate.approvalAvailable) {
        expect(store.ensure(terminalSessionId, verb).status).toBe("denied");
        return;
      }
      const pending = store.ensure(terminalSessionId, verb);
      if (caseRow.action === "approve") {
        expect(pending.status).toBe("pending");
        const requestId = pending.requestId;
        expect(requestId).toBeTruthy();
        const approved = store.approve(requestId ?? "", terminalSessionId);
        expect(approved.status).toBe("approved");
        if (caseRow.idlePastSeconds) {
          now += caseRow.idlePastSeconds * 1000;
        }
        if ("hardPastSeconds" in caseRow && caseRow.hardPastSeconds) {
          now += caseRow.hardPastSeconds * 1000;
        }
        const queryId =
          caseRow.queryAs === "other"
            ? (caseRow.otherTerminalSessionId ?? "missing")
            : terminalSessionId;
        const check = store.ensure(queryId, verb);
        expect(check.status).toBe(caseRow.expectEnsure);
        return;
      }
      if (caseRow.action === "pendingExpire") {
        expect(pending.status).toBe("pending");
        if (caseRow.pendingPastSeconds) {
          now += caseRow.pendingPastSeconds * 1000;
        }
        expect(store.listPending()).toHaveLength(0);
        expect(store.ensure(terminalSessionId, verb).status).toBe("pending");
        return;
      }
      if (caseRow.action === "deny") {
        const denied = store.deny(pending.requestId ?? "", terminalSessionId);
        expect(denied.status).toBe("denied");
        expect(store.ensure(terminalSessionId, verb).status).toBe("denied");
      }
    });
  }

  it("refuses approve while app approval is paused", () => {
    const store = new CliAppIntegrationStore();
    const pending = store.ensure("term-x", "reveal");
    expect(store.approve(pending.requestId ?? "", "term-y").status).toBe(
      "denied",
    );
  });

  it("refuses all verbs and existing session state while app approval is paused", () => {
    expect(cliAppIntegrationPolicy.approvalAvailable).toBe(
      gate.approvalAvailable,
    );
    expect(isCliAppApprovalBlocked()).toBe(!gate.approvalAvailable);
    const store = new CliAppIntegrationStore(() => 1_000);
    Object.defineProperty(store, "approved", {
      value: new Map([
        [
          "term",
          {
            terminalSessionId: "term",
            approvedAtMs: 1_000,
            lastActivityMs: 1_000,
          },
        ],
      ]),
    });
    for (const verb of [
      "run",
      "pass-reveal",
      "read",
      "reveal",
      "env-resolve",
      "unknown",
    ]) {
      expect(store.ensure("term", verb).status).toBe("denied");
    }
    expect(store.listPending()).toEqual([]);
    expect(store.checkApproved("term")).toBe("denied");
    expect(store.approve("existing", "term").status).toBe("denied");
  });
});

function paused(store: CliAppIntegrationStore): boolean {
  if (cliAppIntegrationPolicy.approvalAvailable) return false;
  expect(store.ensure("pause-check", "read").status).toBe("denied");
  return true;
}

describe("CliAppIntegrationStore hygiene", () => {
  it("keeps every pending request up to the cap", () => {
    const store = new CliAppIntegrationStore(() => 1_000);
    if (paused(store)) return;
    const first = store.ensure("term-a", "read");
    const second = store.ensure("term-b", "read");
    expect(store.listPending().map((row) => row.requestId)).toEqual([
      first.requestId,
      second.requestId,
    ]);
    expect(store.approve(first.requestId ?? "", "term-a").status).toBe(
      "approved",
    );
    expect(store.listPending().map((row) => row.terminalSessionId)).toEqual([
      "term-b",
    ]);

    const capped = new CliAppIntegrationStore(() => 2_000);
    for (let i = 0; i < 8; i += 1) {
      expect(capped.ensure(`term-${i}`, "read").status).toBe("pending");
    }
    expect(capped.ensure("term-overflow", "read").status).toBe("denied");
    expect(capped.listPending()).toHaveLength(8);
    const oldest = capped.listPending()[0];
    expect(oldest?.terminalSessionId).toBe("term-0");
    expect(
      capped.deny(oldest?.requestId ?? "", oldest?.terminalSessionId ?? "")
        .status,
    ).toBe("denied");
    expect(capped.ensure("term-overflow", "read").status).toBe("pending");
    expect(capped.listPending()).toHaveLength(8);
  });

  it("coalesces same verb and reference", () => {
    const store = new CliAppIntegrationStore();
    if (paused(store)) return;
    const first = store.ensure("term-a", "reveal", "x");
    const second = store.ensure("term-a", "reveal", "x");
    expect(first.requestId).toBe(second.requestId);
  });

  it("rate limits ensure for one terminal session", () => {
    let now = 0;
    const store = new CliAppIntegrationStore(() => now);
    if (paused(store)) return;
    for (let i = 0; i < 8; i += 1) {
      expect(store.ensure("term-a", "reveal").status).toBe("pending");
      now += 1;
    }
    expect(store.ensure("term-a", "reveal").status).toBe("denied");
  });
});

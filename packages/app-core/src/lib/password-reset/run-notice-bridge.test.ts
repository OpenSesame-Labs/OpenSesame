import { describe, expect, it, vi } from "vitest";
import { kvSet } from "../kv.js";
import { toastOf } from "../notice-toast.js";
import {
  clearNotices,
  dismissNotice,
  listNotices,
  subscribeNoticeArrivals,
} from "../notices.js";
import {
  type AgentRunView,
  startResetRunNoticeBridge,
  syncResetRunNotices,
} from "./run-notice-bridge.js";
import {
  VAULT_RESET_RUNS_KEY,
  clearVaultResetRunsForTest,
  setVaultResetRunPhase,
  vaultResetRunFor,
} from "./vault-run-tracker.js";

function trackedRun() {
  clearVaultResetRunsForTest();
  clearNotices();
  setVaultResetRunPhase(
    "personal",
    "item-1",
    "in-progress",
    null,
    new Date(),
    "job-1",
  );
}

function deps(runs: AgentRunView[], jobStatus = "requested") {
  return {
    listAgentRuns: vi.fn(async () => runs),
    getRotationJob: vi.fn(async () => ({ id: "job-1", status: jobStatus })),
  };
}

describe("reset run notice bridge", () => {
  it("parked run lands in the notifications queue and rings a toast arrival", async () => {
    trackedRun();
    const arrivals: string[] = [];
    const off = subscribeNoticeArrivals((notice) => {
      arrivals.push(notice.id);
      expect(toastOf(notice).open).toEqual({
        to: "/runs/run-9",
        label: "Take over",
      });
    });
    await syncResetRunNotices(
      deps([
        {
          id: "run-9",
          job_id: "job-1",
          control_state: "awaiting_human",
          blocked_reason: "captcha",
        },
      ]),
    );
    off();
    expect(arrivals).toEqual(["agent-run:job-1"]);
    const notice = listNotices().find((n) => n.id === "agent-run:job-1");
    expect(notice?.tone).toBe("warn");
    expect(notice?.title).toBe("Password reset needs you");
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("needs-you");
    expect(vaultResetRunFor("personal", "item-1")?.runId).toBe("job-1");
  });

  it("keeps one route back through multiple verification steps until release", async () => {
    trackedRun();
    const update = (control_state: string) =>
      syncResetRunNotices(
        deps([
          {
            id: "old",
            job_id: "job-1",
            control_state: "closed",
            closed_at: "earlier",
          },
          {
            id: "current",
            job_id: "job-1",
            control_state,
            blocked_reason: "mfa",
          },
        ]),
      );
    await update("awaiting_human");
    await update("human_driving");
    await update("human_driving");
    expect(listNotices()).toHaveLength(1);
    expect(listNotices()[0]?.open).toEqual({
      to: "/runs/current",
      label: "Continue",
    });
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("needs-you");
    await update("resume_requested");
    expect(listNotices()).toHaveLength(0);
    await update("awaiting_human");
    expect(listNotices()[0]?.open?.label).toBe("Take over");
  });

  it("does not duplicate the notice on repeated polls", async () => {
    trackedRun();
    const parked = deps([
      { id: "run-9", job_id: "job-1", control_state: "awaiting_human" },
    ]);
    await syncResetRunNotices(parked);
    await syncResetRunNotices(parked);
    expect(
      listNotices().filter((n) => n.id === "agent-run:job-1"),
    ).toHaveLength(1);
  });

  it("dismisses the notice and returns to in-progress when the agent resumes", async () => {
    trackedRun();
    await syncResetRunNotices(
      deps([{ id: "run-9", job_id: "job-1", control_state: "awaiting_human" }]),
    );
    await syncResetRunNotices(
      deps([{ id: "run-9", job_id: "job-1", control_state: "agent_driving" }]),
    );
    expect(
      listNotices().find((n) => n.id === "agent-run:job-1"),
    ).toBeUndefined();
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("in-progress");
  });

  it("marks done and dismisses a parked notice even without a Host listing", async () => {
    trackedRun();
    await syncResetRunNotices(
      deps([{ id: "run-9", job_id: "job-1", control_state: "awaiting_human" }]),
    );
    await syncResetRunNotices(deps([], "succeeded"));
    expect(vaultResetRunFor("personal", "item-1")).toBeNull();
    expect(
      listNotices().find((notice) => notice.id === "agent-run:job-1"),
    ).toBeUndefined();
  });

  it("marks failed and announces it once", async () => {
    trackedRun();
    await syncResetRunNotices(deps([], "failed"));
    await syncResetRunNotices(deps([], "failed"));
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("failed");
    const failures = listNotices().filter(
      (notice) => notice.id === "password-reset:job-1:failed",
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]?.tone).toBe("err");
    dismissNotice("password-reset:job-1:failed");
    await syncResetRunNotices(deps([], "failed"));
    expect(
      listNotices().filter(
        (notice) => notice.id === "password-reset:job-1:failed",
      ),
    ).toHaveLength(0);
  });

  it("settles a closed suspended run from its terminal job", async () => {
    trackedRun();
    await syncResetRunNotices(
      deps(
        [
          {
            id: "run-9",
            job_id: "job-1",
            control_state: "suspended",
            closed_at: "2026-10-28T00:00:00Z",
          },
        ],
        "failed",
      ),
    );
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("failed");
    expect(
      listNotices().some((notice) => notice.id === "agent-run:job-1"),
    ).toBe(false);
  });

  it("stays in-progress while the job is requested and no agent run exists yet", async () => {
    trackedRun();
    await syncResetRunNotices(deps([], "requested"));
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("in-progress");
    expect(listNotices()).toHaveLength(0);
  });

  it("tolerates the Host being unreachable", async () => {
    trackedRun();
    await syncResetRunNotices({
      listAgentRuns: vi.fn(async () => {
        throw new Error("offline");
      }),
      getRotationJob: vi.fn(async () => null),
    });
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("in-progress");
  });

  it("ignores a terminal response after the tracked job is retried", async () => {
    trackedRun();
    let answer!: (job: { id: string; status: string }) => void;
    const pending = new Promise<{ id: string; status: string }>((resolve) => {
      answer = resolve;
    });
    const syncing = syncResetRunNotices({
      listAgentRuns: vi.fn(async () => []),
      getRotationJob: () => pending,
    });
    setVaultResetRunPhase(
      "personal",
      "item-1",
      "in-progress",
      null,
      new Date(),
      "job-2",
    );
    answer({ id: "job-1", status: "failed" });
    await syncing;
    expect(vaultResetRunFor("personal", "item-1")).toMatchObject({
      phase: "in-progress",
      runId: "job-2",
    });
    expect(listNotices()).toHaveLength(0);
  });

  it("sleeps while idle, backs off unchanged jobs and stops on failure", async () => {
    clearVaultResetRunsForTest();
    vi.useFakeTimers();
    const host = deps([]);
    const stop = startResetRunNoticeBridge(host);
    try {
      await vi.advanceTimersByTimeAsync(600_000);
      expect(host.listAgentRuns).not.toHaveBeenCalled();
      trackedRun();
      await vi.advanceTimersByTimeAsync(44_999);
      expect(host.listAgentRuns).toHaveBeenCalledTimes(2);
      host.getRotationJob.mockResolvedValue({ id: "job-1", status: "failed" });
      await vi.advanceTimersByTimeAsync(1);
      expect(host.listAgentRuns).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(host.listAgentRuns).toHaveBeenCalledTimes(3);
      trackedRun();
      expect(host.listAgentRuns).toHaveBeenCalledTimes(4);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it("wakes only for a new job during backoff", async () => {
    vi.useFakeTimers();
    trackedRun();
    const host = deps([]);
    const stop = startResetRunNoticeBridge(host);
    try {
      await vi.advanceTimersByTimeAsync(465_000);
      const count = host.listAgentRuns.mock.calls.length;
      const replace = (id: string) =>
        setVaultResetRunPhase(
          "personal",
          "item-1",
          "in-progress",
          null,
          new Date(),
          id,
        );
      replace("job-1");
      expect(host.listAgentRuns).toHaveBeenCalledTimes(count);
      host.listAgentRuns.mockResolvedValueOnce([
        { id: "run-1", job_id: "job-1", control_state: "awaiting_human" },
      ]);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(host.listAgentRuns).toHaveBeenCalledTimes(count + 1);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(host.listAgentRuns).toHaveBeenCalledTimes(count + 2);
      replace("job-2");
      expect(host.listAgentRuns).toHaveBeenCalledTimes(count + 3);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(host.listAgentRuns).toHaveBeenCalledTimes(count + 4);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it("publishes no effects when stopped during a pending Host response", async () => {
    trackedRun();
    let answer!: (runs: AgentRunView[]) => void;
    const pending = new Promise<AgentRunView[]>((resolve) => {
      answer = resolve;
    });
    const stop = startResetRunNoticeBridge({
      listAgentRuns: () => pending,
      getRotationJob: vi.fn(async () => null),
    });
    stop();
    answer([{ id: "run-9", job_id: "job-1", control_state: "awaiting_human" }]);
    await pending;
    await Promise.resolve();
    expect(listNotices()).toHaveLength(0);
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("in-progress");
  });
});

it("keeps the reset start through handoff and parking but not a replacement job", () => {
  clearVaultResetRunsForTest();
  const start = new Date("2026-01-01T00:00:00Z");
  const later = new Date(start.getTime() + 45000);
  setVaultResetRunPhase("personal", "mail", "queued", null, start, null);
  setVaultResetRunPhase(
    "personal",
    "mail",
    "in-progress",
    null,
    later,
    "job-1",
  );
  setVaultResetRunPhase("personal", "mail", "needs-you", null, later);
  expect(vaultResetRunFor("personal", "mail")).toMatchObject({
    startedAt: start.toISOString(),
    updatedAt: later.toISOString(),
  });
  setVaultResetRunPhase(
    "personal",
    "mail",
    "in-progress",
    null,
    later,
    "job-2",
  );
  expect(vaultResetRunFor("personal", "mail")?.startedAt).toBe(
    later.toISOString(),
  );
  clearVaultResetRunsForTest();
});

it.each([undefined, "invalid"])(
  "rejects a persisted run without a valid start: %s",
  (startedAt) => {
    kvSet(
      VAULT_RESET_RUNS_KEY,
      JSON.stringify([
        {
          scope: "personal",
          itemId: "missing-start",
          phase: "needs-you",
          updatedAt: new Date().toISOString(),
          startedAt,
          runId: "job",
        },
      ]),
    );
    expect(vaultResetRunFor("personal", "missing-start")).toBeNull();
    clearVaultResetRunsForTest();
  },
);

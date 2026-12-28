/**
 * Bridges Host agent-run state into the notifications queue (and, through
 * notice arrivals, the toast stack). When a reset run parks for a person,
 * one tray notice with a Take over route arrives; when the run resumes or
 * ends, the notice is dismissed and the vault run phase follows the Host.
 *
 * Metadata only: run ids, control states, and the Host's blocked reason.
 * Never a password, candidate, link, or page body.
 */

import {
  appendStatusNotice,
  dismissNotice,
  listNotices,
  setStatusNotice,
} from "../notices.js";
import {
  listVaultResetRuns,
  setVaultResetRunPhase,
  subscribeVaultResetRuns,
  vaultResetRunFor,
} from "./vault-run-tracker.js";

export type AgentRunView = {
  id: string;
  job_id?: string | null;
  control_state: string;
  blocked_reason?: string | null;
  closed_at?: string | null;
};

export type RotationJobView = {
  id: string;
  status?: string;
};

export type ResetRunNoticeDeps = {
  listAgentRuns: () => Promise<AgentRunView[]>;
  getRotationJob: (jobId: string) => Promise<RotationJobView | null>;
};

const PARKED = new Set([
  "awaiting_human",
  "handoff_requested",
  "suspended",
  "human_driving",
]);

export function agentRunNoticeId(agentRunId: string): string {
  return `agent-run:${agentRunId}`;
}

export function takeoverRoute(agentRunId: string): string {
  return `/runs/${encodeURIComponent(agentRunId)}`;
}

function activeRuns() {
  return listVaultResetRuns().filter(
    (record) =>
      record.runId &&
      (record.phase === "in-progress" || record.phase === "needs-you"),
  );
}

export async function syncResetRunNotices(
  deps: ResetRunNoticeDeps,
  signal?: AbortSignal,
): Promise<void> {
  const tracked = activeRuns();
  if (tracked.length === 0 || signal?.aborted) return;
  let runs: AgentRunView[];
  try {
    runs = await deps.listAgentRuns();
  } catch {
    return;
  }
  for (const record of tracked) {
    if (signal?.aborted) return;
    if (record.runId && record.phase !== "failed")
      await syncOne(deps, record, runs, signal);
  }
}

type TrackedRecord = ReturnType<typeof listVaultResetRuns>[number];

async function syncOne(
  deps: ResetRunNoticeDeps,
  record: TrackedRecord,
  runs: AgentRunView[],
  signal?: AbortSignal,
): Promise<void> {
  if (vaultResetRunFor(record.scope, record.itemId)?.runId !== record.runId)
    return;
  const agentRun =
    runs.find((run) => run.job_id === record.runId && !run.closed_at) ?? null;
  if (signal?.aborted) return;
  if (agentRun && PARKED.has(agentRun.control_state)) {
    parkNotice(record, agentRun);
    return;
  }
  if (agentRun) {
    dismissNotice(agentRunNoticeId(record.runId ?? agentRun.id));
    if (record.phase === "needs-you")
      setVaultResetRunPhase(record.scope, record.itemId, "in-progress", null);
    return;
  }
  await settleFromJob(deps, record, signal);
}

function parkNotice(record: TrackedRecord, agentRun: AgentRunView): void {
  const noticeId = agentRunNoticeId(record.runId ?? agentRun.id);
  const inControl = agentRun.control_state === "human_driving";
  const body = inControl
    ? "Finish the checks on the website, then hand control back to continue."
    : "Open the reset to check the website and complete any verification yourself.";
  const publish = listNotices().some((notice) => notice.id === noticeId)
    ? setStatusNotice
    : appendStatusNotice;
  publish({
    id: noticeId,
    tone: "warn",
    title: "Password reset needs you",
    body,
    open: {
      to: takeoverRoute(agentRun.id),
      label: inControl ? "Continue" : "Take over",
    },
  });
  if (record.phase !== "needs-you" || record.detail !== body)
    setVaultResetRunPhase(record.scope, record.itemId, "needs-you", body);
}

async function settleFromJob(
  deps: ResetRunNoticeDeps,
  record: TrackedRecord,
  signal?: AbortSignal,
): Promise<void> {
  const jobId = record.runId;
  if (!jobId) return;
  const job = await deps.getRotationJob(jobId).catch(() => null);
  if (signal?.aborted) return;
  if (vaultResetRunFor(record.scope, record.itemId)?.runId !== jobId) return;
  if (job?.status !== "succeeded" && job?.status !== "failed") return;
  dismissNotice(agentRunNoticeId(jobId));
  if (job.status === "succeeded") {
    setVaultResetRunPhase(record.scope, record.itemId, "done", null);
  } else {
    setVaultResetRunPhase(
      record.scope,
      record.itemId,
      "failed",
      "The password reset did not complete.",
    );
    const noticeId = `password-reset:${jobId}:failed`;
    if (!listNotices().some((notice) => notice.id === noticeId)) {
      appendStatusNotice({
        id: noticeId,
        tone: "err",
        title: "Password reset failed",
        body: "The password reset did not complete. Review the vault item and try again.",
      });
    }
  }
}

/** Wake on local work. A quiet or unreachable Host gets progressively fewer reads. */
export function startResetRunNoticeBridge(
  deps: ResetRunNoticeDeps,
  intervalMs = 15_000,
): () => void {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  const checked = new Set<TrackedRecord["runId"]>();
  const hasNewJob = (runs: TrackedRecord[]) =>
    runs.some((r) => !checked.has(r.runId));
  let delay = intervalMs;
  const tick = async () => {
    if (running || controller.signal.aborted) return;
    clearTimeout(timer);
    timer = undefined;
    const before = activeRuns();
    if (!before.length) return;
    if (hasNewJob(before)) delay = intervalMs;
    checked.clear();
    for (const run of before) checked.add(run.runId);
    running = true;
    try {
      await syncResetRunNotices(deps, controller.signal);
    } finally {
      running = false;
      const after = activeRuns();
      if (!controller.signal.aborted && after.length) {
        timer = setTimeout(() => void tick(), hasNewJob(after) ? 0 : delay);
        delay =
          JSON.stringify(before) === JSON.stringify(after)
            ? Math.min(delay * 2, 300_000)
            : intervalMs;
      }
    }
  };
  const unsubscribe = subscribeVaultResetRuns(() => {
    if (running) return;
    const active = activeRuns();
    if (!active.length) {
      clearTimeout(timer);
      timer = undefined;
      delay = intervalMs;
    } else if (!timer || hasNewJob(active)) void tick();
  });
  void tick();
  return () => {
    unsubscribe();
    controller.abort();
    clearTimeout(timer);
  };
}

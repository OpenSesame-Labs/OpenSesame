import { useCallback, useRef, useState } from "react";
import { useParams } from "react-router";
import {
  IconPause,
  IconPlay,
  IconRefresh,
  IconUser,
} from "../../components/Icons.js";
import { useFailureNotice } from "../../components/use-failure-notice.js";
import { useVisibleRefresh } from "../../lib/use-visible-refresh.js";
import { type Act, HumanDriving } from "./TakeoverSteps.js";
import {
  type AgentRun,
  type HookRecord,
  type TakeoverClient,
  createHostTakeoverClient,
  takeoverActions,
} from "./takeover-client.js";

function stateWords(state: string): string {
  switch (state) {
    case "awaiting_human":
      return "Waiting for you";
    case "handoff_requested":
      return "Waiting for the agent to pause";
    case "suspended":
      return "Paused. Take over to continue.";
    case "human_driving":
      return "You have control";
    case "resume_requested":
      return "The agent is checking the page";
    case "agent_driving":
      return "The agent has control";
    default:
      return state.replaceAll("_", " ");
  }
}

function useTakeoverRun(client: TakeoverClient, runId: string) {
  const [run, setRun] = useState<AgentRun | null>(null);
  const [records, setRecords] = useState<HookRecord[]>([]);
  const [pollError, setPollError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [busy, setBusy] = useState(false);
  useFailureNotice(
    `takeover-${runId}`,
    "Browser takeover",
    actionError ?? pollError,
  );
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      try {
        const next = await client.getRun(runId);
        if (signal.aborted || next.id !== runId) return;
        const nextRecords = await client.listHookRecords(runId);
        if (signal.aborted) return;
        setRun(next);
        setRecords(nextRecords);
        setPollError(null);
      } catch {
        if (signal.aborted) return;
        setPollError("Can’t open this session. Check your connection.");
      }
    },
    [client, runId],
  );
  useVisibleRefresh(refresh, {
    enabled: !busy && !run?.closed_at,
    fallbackMs: 3_000,
  });
  const act: Act = async (work) => {
    setBusy(true);
    setActionError(null);
    try {
      await work();
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : "That did not go through.",
      );
    } finally {
      setBusy(false);
    }
  };
  const verify = () =>
    act(async () => {
      await client.authenticate();
      setAuthenticated(true);
    });
  return { run, records, busy, authenticated, act, verify };
}

function VerifyButton(props: { busy: boolean; verify: () => Promise<void> }) {
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label="Verify to control"
      title="Verify to control"
      disabled={props.busy}
      onClick={() => void props.verify()}
    >
      <IconUser size={18} />
    </button>
  );
}

function ControlButtons(props: {
  run: AgentRun;
  busy: boolean;
  authenticated: boolean;
  act: Act;
  verify: () => Promise<void>;
  client: TakeoverClient;
  runId: string;
}) {
  const actions = takeoverActions(props.run);
  const { act, client, runId } = props;
  return (
    <div className="keyed-row">
      {actions.length > 0 && !props.authenticated ? (
        <VerifyButton busy={props.busy} verify={props.verify} />
      ) : null}
      {props.authenticated && actions.includes("handoff") ? (
        <button
          type="button"
          className="icon-btn"
          aria-label="Request handoff"
          title="Request handoff"
          disabled={props.busy}
          onClick={() =>
            void act(async () => {
              await client.requestHandoff(runId);
            })
          }
        >
          <IconPause size={18} />
        </button>
      ) : null}
      {props.authenticated && actions.includes("take") ? (
        <button
          type="button"
          className="icon-btn"
          aria-label="Take over"
          title="Take over"
          disabled={props.busy}
          onClick={() => void act(() => client.takeControl(runId))}
        >
          <IconUser size={18} />
        </button>
      ) : null}
      {props.authenticated && actions.includes("release") ? (
        <button
          type="button"
          className="icon-btn"
          aria-label="Hand back & resume"
          title="Hand back & resume"
          disabled={props.busy}
          onClick={() => void act(() => client.release(runId))}
        >
          <IconPlay size={18} />
        </button>
      ) : null}
    </div>
  );
}

function RunRecords({ records }: { records: HookRecord[] }) {
  if (records.length === 0) return null;
  return (
    <>
      <h2>Run record</h2>
      <ul>
        {records.map((record) => (
          <li key={record.sequence}>
            {record.interception_point} · {record.decision}
            {record.reason ? ` · ${record.reason}` : ""}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Takeover for one agent run: the notice's Take over route. The person
 * step-up verifies, takes the control lease (the agent parks and cannot
 * drive), completes the challenge in the live browser session, answers any
 * step the run hands them, then releases the page so the runner re-asserts
 * and resumes the ceremony.
 */
export function TakeoverPanel({
  client: provided,
  checkMail,
}: {
  client?: TakeoverClient;
  checkMail?: (job: string) => Promise<void>;
}) {
  const { runId = "" } = useParams();
  const clientRef = useRef<TakeoverClient | null>(null);
  clientRef.current ??= provided ?? createHostTakeoverClient();
  return (
    <RunPanel
      key={runId}
      runId={runId}
      client={clientRef.current}
      checkMail={checkMail}
    />
  );
}

function RunPanel({
  runId,
  client,
  checkMail,
}: {
  runId: string;
  client: TakeoverClient;
  checkMail?: (job: string) => Promise<void>;
}) {
  const { run, records, busy, authenticated, act, verify } = useTakeoverRun(
    client,
    runId,
  );
  if (!run) {
    // A newly paired browser cannot read the run until it completes
    // browser.authenticate (observe reads need phishing-resistant
    // assurance), so verification must be offered before the run loads;
    // verifying retries the load.
    return (
      <section aria-label="Browser takeover">
        <h1>Browser takeover</h1>
        <p>Loading the session…</p>
        {authenticated ? null : <VerifyButton busy={busy} verify={verify} />}
      </section>
    );
  }
  return (
    <section aria-label="Browser takeover">
      <h1>Browser takeover</h1>
      <p>
        {run.origin ?? "Provider site"} ·{" "}
        {run.closed_at ? "Session ended" : stateWords(run.control_state)}
        {!run.closed_at && run.blocked_reason
          ? run.blocked_reason === "captcha"
            ? " · Complete the security check"
            : ` · ${run.blocked_reason.replaceAll("_", " ")}`
          : null}
      </p>
      <ControlButtons
        run={run}
        busy={busy}
        authenticated={authenticated}
        act={act}
        verify={verify}
        client={client}
        runId={runId}
      />
      {run.control_state === "human_driving" && authenticated ? (
        <HumanDriving
          key={runId}
          busy={busy}
          act={act}
          client={client}
          runId={runId}
        />
      ) : null}
      {authenticated &&
      checkMail &&
      run.job_id &&
      takeoverActions(run).includes("claim") ? (
        <div className="keyed-row">
          <span>Check reset email</span>
          <button
            className="icon-btn"
            type="button"
            aria-label="Check reset email"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const live = await client.getRun(runId);
                if (
                  live.job_id &&
                  live.job_id === run.job_id &&
                  takeoverActions(live).includes("claim")
                )
                  await checkMail(live.job_id);
              })
            }
          >
            <IconRefresh size={18} />
          </button>
        </div>
      ) : null}
      <RunRecords records={records} />
    </section>
  );
}

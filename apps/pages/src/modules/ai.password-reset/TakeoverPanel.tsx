import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import {
  IconPause,
  IconPlay,
  IconRefresh,
  IconUser,
} from "../../components/Icons.js";
import { useFailureNotice } from "../../components/use-failure-notice.js";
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
  const [records, setRecords] = useState<HookRecord[] | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [busy, setBusy] = useState(false);
  useFailureNotice(
    `takeover-${runId}`,
    "Browser takeover",
    actionError ?? pollError,
  );
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await client.getRun(runId);
      if (request !== latest.current || next.id !== runId) return;
      setRun(next);
      setPollError(null);
    } catch {
      if (request !== latest.current) return;
      setRun(null);
      setAuthenticated(false);
      setPollError("Could not check the reset. Verify to try again.");
    }
  }, [client, runId]);
  useEffect(() => {
    void refresh();
    return () => {
      latest.current++;
    };
  }, [refresh]);
  useEffect(() => {
    if (
      !run ||
      run.closed_at ||
      run.control_state !== "human_driving" ||
      !run.lease_expires_at
    )
      return;
    const remaining = Date.parse(run.lease_expires_at) - Date.now();
    if (!(remaining > 0) || remaining > 2_147_483_647) return;
    const timer = setTimeout(() => setRun({ ...run }), remaining);
    return () => clearTimeout(timer);
  }, [run]);
  const act: Act = async (work) => {
    setBusy(true);
    setActionError(null);
    try {
      const updated = await work();
      if (updated && updated.id === runId) {
        latest.current++;
        setRun(updated);
      }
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
      await refresh();
    });
  const history = () =>
    act(async () => setRecords(await client.listHookRecords(runId)));
  return { run, records, history, refresh, busy, authenticated, act, verify };
}

function VerifyButton(props: { busy: boolean; verify: () => Promise<void> }) {
  return (
    <>
      <span>Verify to control</span>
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
    </>
  );
}

function ControlButtons(props: {
  refresh: () => Promise<void>;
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
        <span>Request handoff</span>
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
              await props.refresh();
            })
          }
        >
          <IconPause size={18} />
        </button>
      ) : null}
      {props.authenticated && actions.includes("take") ? (
        <span>Take over</span>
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
        <span>Hand back &amp; resume</span>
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

function runStatus(run: AgentRun, driving: boolean) {
  if (run.closed_at) return "Session ended";
  if (run.control_state === "human_driving" && !driving)
    return "Control expired. Verify again to hand back and resume.";
  const state = stateWords(run.control_state);
  if (!run.blocked_reason) return state;
  const reason =
    run.blocked_reason === "captcha"
      ? "Complete the security check"
      : run.blocked_reason.replaceAll("_", " ");
  return `${state} · ${reason}`;
}

function DrivingInstructions() {
  return (
    <>
      <p>
        Open the website in the paused browser. Complete any human check,
        passkey prompt or verification code there yourself. Only approve a
        request you started.
      </p>
      <p>
        Keep control until all checks finish. Then select Hand back &amp;
        resume. If a check fails or expires, retry on the site first.
      </p>
      <p className="hint">
        Your actions are recorded as yours. Never send a code or password to the
        assistant.
      </p>
    </>
  );
}

function RefreshStatus({
  busy,
  refresh,
}: {
  busy: boolean;
  refresh: () => void;
}) {
  return (
    <div className="keyed-row">
      <span>Refresh status</span>
      <button
        type="button"
        className="icon-btn"
        disabled={busy}
        aria-label="Refresh status"
        onClick={refresh}
      >
        <IconRefresh size={18} />
      </button>
    </div>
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
  const { run, records, history, refresh, busy, authenticated, act, verify } =
    useTakeoverRun(client, runId);
  if (!run) {
    // A newly paired browser cannot read the run until it completes
    // browser.authenticate (observe reads need phishing-resistant
    // assurance), so verification must be offered before the run loads;
    // verifying retries the load.
    return (
      <section aria-label="Browser takeover">
        <h1>Browser takeover</h1>
        <p>Verify to check this reset.</p>
        {authenticated ? null : <VerifyButton busy={busy} verify={verify} />}
      </section>
    );
  }
  const actions = takeoverActions(run);
  const driving = actions.includes("claim");
  return (
    <section aria-label="Browser takeover">
      <h1>Browser takeover</h1>
      <p role="status">
        {run.origin ?? "Provider site"} · {runStatus(run, driving)}
      </p>
      {actions.includes("take") ? (
        <p>
          Check the site address. If you started this reset, take over to finish
          verification on the site.
        </p>
      ) : null}
      {driving && authenticated ? <DrivingInstructions /> : null}
      <ControlButtons
        refresh={refresh}
        run={run}
        busy={busy}
        authenticated={authenticated}
        act={act}
        verify={verify}
        client={client}
        runId={runId}
      />
      {driving && authenticated ? (
        <HumanDriving
          key={runId}
          busy={busy}
          act={act}
          client={client}
          runId={runId}
        />
      ) : null}
      {authenticated && checkMail && run.job_id && driving ? (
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
                return live;
              })
            }
          >
            <IconRefresh size={18} />
          </button>
        </div>
      ) : null}
      {!run.closed_at && (
        <RefreshStatus busy={busy} refresh={() => void act(refresh)} />
      )}
      <details
        onToggle={(event) => {
          if (event.currentTarget.open && !busy) void history();
        }}
      >
        <summary>Reset history</summary>
        <p>First 20 events only. Reopen to refresh this partial history.</p>
        {records ? <RunRecords records={records} /> : null}
      </details>
    </section>
  );
}

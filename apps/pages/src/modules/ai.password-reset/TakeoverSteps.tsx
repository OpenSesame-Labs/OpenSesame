import { useEffect, useReducer, useState } from "react";
import { IconCheck, IconRefresh, IconX } from "../../components/Icons.js";
import {
  type AgentRun,
  type ClaimedStep,
  type TakeoverClient,
  claimExpired,
  expectedOutcome,
} from "./takeover-client.js";

export type Act = (
  run: () => Promise<AgentRun> | Promise<void>,
) => Promise<void>;

const steps = new Map([
  ["navigate", "Open the page"],
  ["wait_for", "Wait for the page"],
  ["submit", "Submit the form"],
  ["fill_credential", "Fill in the sign-in details"],
  ["assert_present", "Check the page"],
  ["read_dom_redacted", "Read the page with private details hidden"],
  ["screenshot_redacted", "Capture the screen with private details hidden"],
  ["verify_login", "Check sign-in"],
  ["capture_credential", "Save the sign-in details"],
  ["capture_download", "Save the download"],
]);

export function useExpiry(deadline?: string | null) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!deadline) return;
    const delay = Date.parse(deadline) - Date.now();
    if (!(delay > 0) || delay > 2_147_483_647) return;
    const timer = setTimeout(redraw, delay);
    return () => clearTimeout(timer);
  }, [deadline]);
}

function ClaimedStepCard(props: {
  step: ClaimedStep;
  busy: boolean;
  settle: (outcome: { outcome: string; error?: string }) => void;
  reacquire: () => void;
}) {
  const expected = expectedOutcome(props.step.request.step);
  useExpiry(props.step.claim_expires_at);
  const expired = claimExpired(props.step);
  return (
    <div>
      <p>
        Step {props.step.seq}:{" "}
        {steps.get(props.step.request.step ?? "") ?? "Check the page"}
        {props.step.request.url ? ` · ${props.step.request.url}` : ""}
      </p>
      {props.step.request.selector ? (
        <details>
          <summary>Page details</summary>
          <code>{props.step.request.selector}</code>
        </details>
      ) : null}
      <div className="keyed-row">
        {expected === "done" ? (
          <button
            type="button"
            className="icon-btn"
            aria-label="I did this"
            title="I did this"
            disabled={props.busy || expired}
            onClick={() => props.settle({ outcome: "done" })}
          >
            <IconCheck size={18} />
          </button>
        ) : null}
        <button
          type="button"
          className="icon-btn"
          aria-label="I can't do this"
          title="I can't do this"
          disabled={props.busy || expired}
          onClick={() =>
            props.settle({ outcome: "failed", error: "challenge" })
          }
        >
          <IconX size={18} />
        </button>
        {expired ? (
          <button
            type="button"
            className="icon-btn"
            aria-label="Restart step"
            title="Restart step"
            disabled={props.busy}
            onClick={() => props.reacquire()}
          >
            <IconRefresh size={18} />
          </button>
        ) : null}
      </div>
      {expired ? <p>This step timed out. Restart it to continue.</p> : null}
      {expected !== null && expected !== "done" ? (
        <p>The browser must complete this step.</p>
      ) : null}
    </div>
  );
}

/** What the person does while they hold the page: answer the steps the run hands them. */
export function HumanDriving(props: {
  busy: boolean;
  act: Act;
  client: TakeoverClient;
  runId: string;
}) {
  const [step, setStep] = useState<ClaimedStep | null>(null);
  const { act, client, runId } = props;
  return (
    <details>
      <summary>Additional steps</summary>
      {step === null ? (
        <button
          type="button"
          className="icon-btn"
          aria-label="Check for a step"
          title="Check for a step"
          disabled={props.busy}
          onClick={() =>
            void act(async () => setStep(await client.claimStep(runId)))
          }
        >
          <IconRefresh size={18} />
        </button>
      ) : (
        <ClaimedStepCard
          step={step}
          busy={props.busy}
          reacquire={() =>
            void act(async () => setStep(await client.claimStep(runId)))
          }
          settle={(outcome) =>
            void act(async () => {
              await client.settleStep(runId, step.seq, outcome);
              setStep(null);
            })
          }
        />
      )}
    </details>
  );
}
